"""Fetch banner artwork from a public movie identifier. No user data is sent.

stills.tsv contains public film identifiers only. Sources for the local mapping:
- movie/data/lists.json
- https://huggingface.co/datasets/YUEMING2/douban_movie_info
- https://huggingface.co/datasets/ada-datadruids/full_tmdb_movies_dataset
- Wikidata public movie identifiers (P4529 / P345)
- https://m.douban.com/photos/photo/{douban_photo}/

Run: python movie/_tools/stills.py  # restore curated stills
     python movie/_tools/stills.py --auto  # include new favorites and refresh stills.json
Requires requests, Pillow (for dimensions) and cwebp (for size and encoding).
For missing Douban stills install playwright and its Chromium browser.
"""

from concurrent.futures import ThreadPoolExecutor
import argparse
import json
import csv
from pathlib import Path
import re
import subprocess
import tempfile
import time
from urllib.parse import urlparse

from PIL import Image
import posters
import requests

HERE = Path(__file__).resolve().parent
OUT = HERE.parent / "art" / "stills"
FOCUS = HERE.parent / "data" / "stills.json"


def encode(data, dest):
    w, h = posters.image_size(data)
    if w < 900 or h < 370 or not 1.28 < w / h < 3.15:
        return False
    with tempfile.TemporaryDirectory() as work:
        src = Path(work) / "banner"
        target = Path(work) / "scaled.webp"
        src.write_bytes(data)
        for quality in (81, 72, 65):
            subprocess.run(
                [
                    "cwebp",
                    "-quiet",
                    "-q",
                    str(quality),
                    "-resize",
                    str(min(1600, w)),
                    "0",
                    str(src),
                    "-o",
                    str(target),
                ],
                check=True,
                timeout=30,
            )
            if target.stat().st_size <= 210000:
                break
        if target.stat().st_size < 5000:
            return False
        posters.write_bytes(dest, target.read_bytes())
    return True


def public_photo(page, film):
    """Choose a landscape still from a public Douban subject page."""
    nav = page.goto(f"https://m.douban.com/movie/subject/{film}/", wait_until="load")
    if (
        not nav
        or not nav.ok
        or urlparse(page.url).path.rstrip("/") != f"/movie/subject/{film}"
    ):
        return None
    thumbnails = page.locator('img[src*="/view/photo/s/public/"]').evaluate_all(
        "images => images.map(i => [i.closest('a')?.href, i.naturalWidth, i.naturalHeight])"
    )
    for url, width, height in thumbnails:
        link = re.fullmatch(
            r"https://m\.douban\.com/photos/photo/([0-9]{1,13})/?(?:\?.*)?",
            url or "",
        )
        if link and height and 1.32 <= width / height <= 2.6:
            return link.group(1)
    return None


def douban_stills(catalog, discover=False):
    """Only accept the chosen image, after checking the album belongs to the film."""
    pending = [
        r
        for r in catalog
        if (discover or r.get("douban_photo"))
        and posters.DB.fullmatch(r["douban"])
        and not (OUT / (r["douban"] + ".webp")).exists()
    ]
    if not pending:
        return
    with posters.public_browser() as page:
        pictures = []

        def receive(response):
            if posters.source_image(
                response, r"/view/photo/l/public/p[0-9]+\.(?:jpe?g|webp)"
            ):
                pictures.append(response)

        page.on("response", receive)
        for row in pending:
            film = row["douban"]
            try:
                photo = row.get("douban_photo") or public_photo(page, film)
                if not re.fullmatch(r"[0-9]{1,13}", photo or ""):
                    continue
                time.sleep(0.8)
                pictures.clear()
                nav = page.goto(
                    f"https://m.douban.com/photos/photo/{photo}/", wait_until="load"
                )
                if not nav or not nav.ok:
                    break
                page.wait_for_timeout(900)
                if "(" + film + ")" not in page.title():
                    continue
                for response in pictures:
                    if Path(urlparse(response.url).path).stem == "p" + photo:
                        encode(response.body(), OUT / (film + ".webp"))
                        break
            except Exception as exc:
                print("Album unavailable:", type(exc).__name__)
            finally:
                time.sleep(0.8)


def fetch(row):
    key, imdb = row["douban"], row["imdb"]
    if not posters.DB.fullmatch(key):
        return False
    dest = OUT / (key + ".webp")
    if dest.exists():
        return True
    urls = []
    if posters.IMDB.fullmatch(imdb or ""):
        urls.append(f"https://images.metahub.space/background/large/{imdb}/img")
    artwork = row.get("backdrop", "")
    if re.fullmatch(r"/[A-Za-z0-9]+\.jpg", artwork):
        urls.append("https://image.tmdb.org/t/p/original" + artwork)
    if row.get("source") == "tmdb":
        urls.reverse()
    for url in urls:
        try:
            data = posters.artwork(url)
            if data and encode(data, dest):
                return True
        except (
            requests.RequestException,
            ValueError,
            OSError,
            Image.DecompressionBombError,
            subprocess.SubprocessError,
        ) as exc:
            print("No suitable still:", type(exc).__name__)
        finally:
            time.sleep(0.4)
    return False


def refresh_positions():
    """Keep manual focus settings and never advertise a nonexistent still."""
    old = json.loads(FOCUS.read_text(encoding="utf-8")) if FOCUS.is_file() else {}
    positions = {}
    for image in sorted(OUT.glob("*.webp")):
        key = image.stem
        if not posters.DB.fullmatch(key):
            continue
        value = old.get(key, 50)
        positions[key] = (
            value if isinstance(value, (int, float)) and 0 <= value <= 100 else 50
        )
    if positions != old or not FOCUS.is_file():
        posters.write_bytes(
            FOCUS, (json.dumps(positions, separators=(",", ":")) + "\n").encode()
        )


def restore(catalog, auto=False):
    # Use exact keys only. Do not infer a match from titles and release years.
    catalog = {r["douban"]: r for r in catalog if posters.DB.fullmatch(r["douban"])}
    if auto:
        ranked = {r.get("douban"): r.get("imdb") for r in posters.films("lists")}
        keys = {
            f["douban"]
            for f in posters.films("watched")
            if f.get("stars") == 5 and posters.DB.fullmatch(f.get("douban", ""))
        }
        keys.difference_update(posters.SPECIAL)
        catalog = {
            k: catalog.get(k, {"douban": k, "imdb": ranked.get(k) or ""})
            for k in sorted(keys)
        }
    todo = [r for k, r in catalog.items() if not (OUT / f"{k}.webp").exists()]
    if not todo:
        return
    try:
        douban_stills(todo)
    except Exception as error:
        print("Curated album unavailable:", type(error).__name__)
    with ThreadPoolExecutor(max_workers=3) as pool:
        for i in range(0, len(todo), 3):
            list(pool.map(fetch, todo[i : i + 3]))
    if auto:
        try:
            douban_stills(todo, discover=True)
        except Exception as error:
            print("Using poster fallback:", type(error).__name__)
    saved = sum((OUT / f"{key}.webp").is_file() for key in catalog)
    print(
        f"{saved}/{len(catalog)} stills available, {len(catalog)-saved} using poster fallback."
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--auto",
        action="store_true",
        help="Try public artwork for all new five-star entries",
    )
    args = parser.parse_args()
    OUT.mkdir(exist_ok=True, parents=True)
    with (HERE / "stills.tsv").open(encoding="utf-8") as file:
        catalog = list(csv.DictReader(file, delimiter="\t"))
    try:
        restore(catalog, args.auto)
    finally:
        if args.auto:
            refresh_positions()
