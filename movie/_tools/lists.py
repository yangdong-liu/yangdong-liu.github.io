"""Build the film-list snapshot offline with the Python standard library.

    python movie/_tools/lists.py --check
    python movie/_tools/lists.py

lists_sources.json identifies the editions, source pages and expected totals.
Edit lists.tsv to update an edition. Each row is a distinct IMDb title. The
on_* cells hold published ranks (ties included), annual selection years, or
the source order for a ballot explicitly marked unranked. A blank
means no membership. Keep the date and expected size in sync with the new source.
The cover column stores Douban's image hostname number and photo number.

Film identification and catalog data used for this edition:
  https://www.bfi.org.uk/sight-and-sound/greatest-films-all-time/all-voters
  https://huggingface.co/datasets/YUEMING2/douban_movie_info
  https://www.wikidata.org/ (P345, P4529, P4947, P57, P495, P136)
  https://grouplens.org/datasets/movielens/32m/ (name/year disambiguation)
  https://movie.douban.com/awards/ (festival records and title identifiers)
Rows with no reliable Douban equivalent retain just their IMDb identity for
matching. In particular the BFI lists West of the Tracks as a whole whereas
the Douban entry 1309215 covers only the first part.
"""

import argparse
import csv
import json
import re
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUTPUT = HERE.parent / "data" / "lists.json"


def poster(code, imdb):
    if not code:
        return f"https://images.metahub.space/poster/medium/{imdb}/img"
    if not re.fullmatch(r"[1-9]:[0-9]+", code):
        raise ValueError(f"Invalid cover reference for {imdb}")
    domain, photo = code.split(":")
    return f"https://img{domain}.doubanio.com/view/photo/s_ratio_poster/public/p{photo}.jpg"


def read_films(sources):
    keys = [s["id"] for s in sources]
    ids = {"imdb": set(), "douban": set(), "tmdb": set()}
    with (HERE / "lists.tsv").open(encoding="utf-8", newline="") as fp:
        rows = csv.DictReader(fp, delimiter="\t")
        columns = [col[3:] for col in rows.fieldnames if col.startswith("on_")]
        if sorted(columns) != sorted(set(keys)) or len(keys) != len(set(keys)):
            raise ValueError("Membership columns must match the source IDs")
        for row in rows:
            if None in row or None in row.values():
                raise ValueError(f"Invalid field count on line {rows.line_num}")
            imdb = row["imdb"]
            if not re.fullmatch(r"tt[0-9]{7,}", imdb):
                raise ValueError(f"Invalid IMDb ID on line {rows.line_num}")
            film = {}
            for field, seen in ids.items():
                value = row[field]
                if not value:
                    continue
                if value in seen or (field != "imdb" and not value.isdecimal()):
                    raise ValueError(f"Duplicate or malformed {field} {value} for {imdb}")
                seen.add(value)
                film[field] = value
            for field in ("title", "original", "year", "director", "genres", "countries"):
                if not row[field].strip():
                    raise ValueError(f"Missing {field} for {imdb}")
                film[field] = row[field]
            film["year"] = int(film["year"])
            for field in ("genres", "countries"):
                film[field] = film[field].split("/")
            film["poster"] = poster(row["cover"], imdb)
            film["lists"] = {
                k: int(row["on_" + k]) for k in keys if row["on_" + k]
            }
            if not film["lists"]:
                raise ValueError(f"No list membership for {imdb}")
            yield film


def build():
    sources = json.loads((HERE / "lists_sources.json").read_text(encoding="utf-8"))
    films = list(read_films(sources))
    for source in sources:
        key = source["id"]
        values = sorted(f["lists"][key] for f in films if key in f["lists"])
        if not values or len(values) != source["size"]:
            raise ValueError(f"Unexpected {key} total {len(values)}")
        if source.get("unranked"):
            if source["ranked"] or values != list(range(1, len(values) + 1)):
                raise ValueError(f"Invalid ballot order for {key}")
        elif source["ranked"]:
            # Collapse one multi-film slot before validating competition ranks.
            # Both Chinese polls grouped A Chinese Odyssey. BIFF grouped the
            # Apu trilogy. The individual films remain searchable in the UI.
            grouped = {"goldenhorse": (78, 2), "hkfa": (19, 2), "busan": (4, 3)}
            if key in grouped:
                rank, parts = grouped[key]
                if values.count(rank) != parts:
                    raise ValueError(f"Missing part of a series at {key} #{rank}")
                for _ in range(parts - 1):
                    values.remove(rank)
            if values[0] != 1 or any(
                rank != index and rank != values[index - 2]
                for index, rank in enumerate(values[1:], 2)
            ):
                raise ValueError(f"Missing or invalid rank on {key}")
            if key not in {"bfict", "bfidir", "busan", "bbccen"} and len(set(values)) != len(values):
                raise ValueError(f"Unexpected tie on {key}")
        else:
            start, end = map(int, source["edition"].split("–"))
            if values[0] != start or values[-1] != end:
                raise ValueError(f"Selection years differ from {key} edition")
            if key in {"kinema", "nsfc"} and set(values) != set(range(start, end + 1)):
                raise ValueError(f"Missing annual selection on {key}")
    return {"lists": sources, "films": films}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Verify without writing")
    args = parser.parse_args()
    catalog = build()
    if args.check:
        if json.loads(OUTPUT.read_text(encoding="utf-8")) != catalog:
            raise SystemExit("lists.json differs from the sources. Rebuild with lists.py")
    else:
        data = json.dumps(catalog, ensure_ascii=False, separators=(",", ":"))
        pending = OUTPUT.with_suffix(".tmp")
        pending.write_text(data + "\n", encoding="utf-8")
        pending.replace(OUTPUT)
    total = sum(s["size"] for s in catalog["lists"])
    print(f'{len(catalog["lists"])} lists, {total} entries, {len(catalog["films"])} unique films')
