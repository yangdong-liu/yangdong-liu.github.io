"""Cache thumbnails from Douban's public collection and public ranking sources.

    python posters.py --mobile
    python posters.py --collection /path/to/sync/cache  # optional desktop fallback
    python posters.py --lists
    python posters.py --supplement /path/to/images.zip
    python posters.py  # update local missing.json only

Install prerequisites: pip install playwright requests beautifulsoup4
                        playwright install chromium
Also install cwebp for converting larger public film-list covers.
Only requests publicly visible material and uses a fresh, signed-out browser.
"""

import argparse
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import re
import subprocess
import tempfile
import time
from urllib.parse import urlparse
from zipfile import ZipFile

from bs4 import BeautifulSoup
import requests

BASE = Path(__file__).resolve().parents[1]
OUT = BASE / "p"
URL = "https://movie.douban.com/people/policat/collect"
MOBILE = "https://m.douban.com/people/policat/movie/done"


def accept_image(key, data, width=340):
    """Store normal WebP responses as-is, or resize other formats via cwebp."""
    if not key or not re.fullmatch(r"(tt)?[0-9]+", key) or len(data) < 512:
        return False
    if data[:4] != b"RIFF" or data[8:12] != b"WEBP" or len(data) > 65000:
        with tempfile.TemporaryDirectory() as tmp:
            src, dst = Path(tmp) / "original", Path(tmp) / "poster.webp"
            src.write_bytes(data)
            subprocess.run(
                [
                    "cwebp",
                    "-quiet",
                    "-q",
                    "84",
                    "-resize",
                    str(width),
                    "0",
                    str(src),
                    "-o",
                    str(dst),
                ],
                check=True,
            )
            data = dst.read_bytes()
    out = OUT / f"{key}.webp"
    pending = out.with_suffix(".tmp")
    pending.write_bytes(data)
    pending.replace(out)
    return True


def mobile():
    """Follow the visible 'show more' buttons in the public mobile collection."""
    from playwright.sync_api import sync_playwright

    films = json.loads((BASE / "data/watched.json").read_text(encoding="utf-8"))[
        "films"
    ]
    # Match by the source poster name (independent of host and image size).
    photos = {
        Path(urlparse(f["poster"]).path).stem: f["douban"]
        for f in films
        if f.get("poster") and not (OUT / (f["douban"] + ".webp")).exists()
    }
    if not photos:
        return
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        page = browser.new_page(**playwright.devices["Pixel 5"])
        responses = []

        def collect_image(response):
            u = urlparse(response.url)
            if (
                (u.hostname or "").endswith(".doubanio.com")
                and response.ok
                and "/view/photo/" in u.path
            ):
                responses.append(response)

        page.on("response", collect_image)
        nav = page.goto(MOBILE, wait_until="load")
        if not nav or not nav.ok:
            raise RuntimeError("Douban did not display the mobile collection.")
        previous = 0
        while True:
            page.wait_for_timeout(2800)
            total = page.locator('[style*="ratio_poster"]').count()
            for response in responses:
                name = Path(urlparse(response.url).path).stem
                key = photos.get(name)
                if key and accept_image(key, response.body()):
                    del photos[name]
            print(
                f"Mobile: {total} visible, {len(responses)} new responses", flush=True
            )
            responses.clear()
            more = page.get_by_text("显示更多", exact=True)
            if (
                not photos
                or total <= previous
                or not more.count()
                or not more.first.is_visible()
            ):
                break
            previous = total
            more.first.click(timeout=5000)
        browser.close()


def collection(cache):
    """Visit only the profile pages still missing covers in the most recent sync."""
    from playwright.sync_api import sync_playwright

    pages = sorted(cache.glob("[0-9]*.html"), key=lambda file: int(file.stem))
    if not pages:
        raise FileNotFoundError("No public collection HTML found in cache")
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        page = browser.new_page()
        page.set_default_timeout(30000)
        for path in pages:
            soup = BeautifulSoup(
                path.read_bytes(), "html.parser", from_encoding="utf-8"
            )
            want = {}
            for a in soup.select(".grid-view .comment-item .pic a"):
                key = re.search(r"/subject/(\d+)/", a["href"])[1]
                if (OUT / f"{key}.webp").exists():
                    continue
                fname = Path(urlparse(a.img["src"]).path).stem
                if re.fullmatch(r"p[0-9]+", fname):
                    want[fname] = key
            if not want:
                continue
            start = int(path.stem)
            url = (
                URL
                if not start
                else f"{URL}?start={start}&sort=time&mode=grid&filter=all&type=all"
            )
            responses = []

            def collect_image(response):
                u = urlparse(response.url)
                if (
                    (u.hostname or "").endswith(".doubanio.com")
                    and response.ok
                    and Path(u.path).stem in want
                ):
                    responses.append(response)

            page.on("response", collect_image)
            try:
                nav = page.goto(url, wait_until="domcontentloaded")
                if (
                    not nav
                    or not nav.ok
                    or not page.query_selector(".grid-view .comment-item")
                ):
                    raise RuntimeError(
                        f"Douban did not display collection at {url}. Stopped."
                    )
                page.wait_for_function(
                    """() => [...document.querySelectorAll(".grid-view .comment-item img")].every(i=>i.complete)"""
                )
            finally:
                page.remove_listener("response", collect_image)
            for response in responses:
                fname = Path(urlparse(response.url).path).stem
                if fname not in want:
                    continue
                if accept_image(want[fname], response.body()):
                    del want[fname]
            print(
                f"Page {start//15+1}: {len(responses)} images, missing {list(want.values())}",
                flush=True,
            )
            time.sleep(2.5)
        browser.close()


def rankings(source, cache):
    """Use only the public lists (never the user's viewing file) for MetaHub."""
    cache.mkdir(parents=True, exist_ok=True)
    records = sorted(
        json.loads(source.read_text())["films"], key=lambda film: -len(film["lists"])
    )
    pending = []
    for film in records:
        imdb = film.get("imdb", "")
        identifier = film.get("douban") or imdb
        if not re.fullmatch("tt[0-9]+", imdb or ""):
            continue
        if (OUT / f"{identifier}.webp").exists():
            continue
        pending.append((imdb, identifier))

    def fetch(item):
        imdb, identifier = item
        saved = cache / f"{imdb}.webp"
        if not saved.exists():
            try:
                response = requests.get(
                    f"https://images.metahub.space/poster/medium/{imdb}/img",
                    timeout=20,
                    headers={"User-Agent": "PolicatArchive/1.0"},
                )
                if response.status_code in (403, 429):
                    response.raise_for_status()
                if not response.ok or not response.headers.get(
                    "Content-Type", ""
                ).startswith("image/"):
                    print("No cover", imdb, response.status_code, flush=True)
                    return False
                saved.write_bytes(response.content)
            except (requests.ConnectionError, requests.Timeout) as exc:
                print("Unavailable", imdb, exc, flush=True)
                return False
            finally:
                time.sleep(0.5)
        return accept_image(identifier, saved.read_bytes())

    count = 0
    with ThreadPoolExecutor(max_workers=3) as pool:
        for pos in range(0, len(pending), 3):
            batch = pending[pos : pos + 3]
            count += sum(pool.map(fetch, batch))
            i = pos + len(batch)
            if i % 30 == 0 or i == len(pending):
                print(f"Public lists: {i}/{len(pending)}, {count} stored", flush=True)


def supplement(archive):
    """Seven manually verified matches in a bulk poster archive, matched offline.

    https://huggingface.co/datasets/GentextS6/10k_movie_posters/tree/9b7cef1
    """
    files = {
        "10598440": 3,  # Non-Stop
        "24404677": 7,  # Lucy
        "25881247": 37,  # Sicario
        "21324900": 46,  # Arrival
        "26389148": 283,  # Hell or High Water
        "6875451": 344,  # Holy Motors
        "26600786": 471,  # The Sisters Brothers
    }
    with ZipFile(archive) as z:
        for identifier, image in files.items():
            if not (OUT / f"{identifier}.webp").exists():
                accept_image(identifier, z.read(f"images/{image}.jpg"), width=300)


def write_missing():
    """A small local exception list avoids requesting nonexistent images."""
    keys = set()
    for name in ("watched", "lists"):
        source = BASE / "data" / f"{name}.json"
        if source.exists():
            records = json.loads(source.read_text(encoding="utf-8"))["films"]
            keys.update(f.get("douban") or f["imdb"] for f in records)
    if not keys:
        raise ValueError("No films found in movie/data")
    missing = sorted(keys - {path.stem for path in OUT.glob("*.webp")})
    dest = BASE / "data" / "missing.json"
    dest.write_text(json.dumps(missing, separators=(",", ":")) + "\n", encoding="utf-8")
    print(
        f"Posters: {len(keys)-len(missing)} of {len(keys)} present; {len(missing)} missing."
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--mobile", action="store_true")
    parser.add_argument("--collection", type=Path)
    parser.add_argument("--lists", action="store_true")
    parser.add_argument("--cache", type=Path)
    parser.add_argument("--supplement", type=Path)
    args = parser.parse_args()
    OUT.mkdir(exist_ok=True)
    try:
        if args.mobile:
            mobile()
        if args.collection:
            collection(args.collection)
        if args.lists:
            with tempfile.TemporaryDirectory() as tmp:
                rankings(BASE / "data" / "lists.json", args.cache or Path(tmp))
        if args.supplement:
            supplement(args.supplement)
    finally:
        write_missing()
