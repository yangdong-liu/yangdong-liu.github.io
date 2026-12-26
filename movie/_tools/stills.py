"""Fetch banner artwork from a public movie identifier. No user data is sent.

stills.tsv contains public film identifiers only. Sources for the local mapping:
- movie/data/lists.json
- https://huggingface.co/datasets/YUEMING2/douban_movie_info
- https://huggingface.co/datasets/ada-datadruids/full_tmdb_movies_dataset
- Wikidata public movie identifiers (P4529 / P345)
- https://m.douban.com/photos/photo/{douban_photo}/

Run: python movie/_tools/stills.py
Requires requests, Pillow (for dimensions) and cwebp (for size and encoding).
For missing Douban stills install playwright and its Chromium browser.
"""

from concurrent.futures import ThreadPoolExecutor
import csv
from io import BytesIO
from pathlib import Path
import re
import subprocess
import tempfile
import time
from urllib.parse import urlparse

from PIL import Image, UnidentifiedImageError
import requests

HERE = Path(__file__).resolve().parent
OUT = HERE.parent / "art" / "stills"


def encode(data, dest):
    with Image.open(BytesIO(data)) as picture:
        w, h = picture.size
        if w < 900 or h < 370 or not 1.28 < w / h < 3.15:
            return False
        picture.verify()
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
            )
            if target.stat().st_size <= 210000:
                break
        if target.stat().st_size < 5000:
            return False
        dest.write_bytes(target.read_bytes())
    return True


def douban_stills(catalog):
    """Display public album links without account credentials."""
    pending = [
        r
        for r in catalog
        if r.get("douban_photo") and not (OUT / (r["douban"] + ".webp")).exists()
    ]
    if not pending:
        return
    from playwright.sync_api import sync_playwright

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        page = browser.new_page(**playwright.devices["Pixel 5"])
        pictures = []

        def receive(response):
            u = urlparse(response.url)
            if (
                response.ok
                and (u.hostname or "").endswith(".doubanio.com")
                and "/view/photo/l/" in u.path
            ):
                pictures.append(response)

        page.on("response", receive)
        for row in pending:
            film, photo = row["douban"], row["douban_photo"]
            assert film.isdecimal() and photo.isdecimal()
            pictures.clear()
            url = f"https://m.douban.com/photos/photo/{photo}/"
            nav = page.goto(url, wait_until="load")
            if not nav or not nav.ok:
                break
            page.wait_for_timeout(1800)
            if film not in page.title():
                continue
            for response in pictures:
                if Path(urlparse(response.url).path).stem == "p" + photo:
                    encode(response.body(), OUT / (film + ".webp"))
                    break
        browser.close()


def fetch(row):
    key, imdb = row["douban"], row["imdb"]
    assert re.fullmatch(r"[0-9]+", key)
    dest = OUT / (key + ".webp")
    if dest.exists():
        return True
    urls = []
    if re.fullmatch(r"tt[0-9]+", imdb):
        urls.append(f"https://images.metahub.space/background/large/{imdb}/img")
    artwork = row.get("backdrop", "")
    if re.fullmatch(r"/[A-Za-z0-9]+\.jpg", artwork):
        urls.append("https://image.tmdb.org/t/p/original" + artwork)
    if row.get("source") == "tmdb":
        urls.reverse()
    for url in urls:
        try:
            r = requests.get(
                url, timeout=20, headers={"User-Agent": "MovieArchive/1.0"}
            )
            if r.status_code in (403, 429):
                r.raise_for_status()
            if (
                r.ok
                and r.headers.get("Content-Type", "").startswith("image/")
                and encode(r.content, dest)
            ):
                return True
            print("No suitable still:", key, r.status_code, flush=True)
        except (
            requests.ConnectionError,
            requests.Timeout,
            UnidentifiedImageError,
        ) as exc:
            print(key, type(exc).__name__, flush=True)
        finally:
            time.sleep(0.4)
    return False


if __name__ == "__main__":
    OUT.mkdir(exist_ok=True, parents=True)
    with (HERE / "stills.tsv").open() as file:
        catalog = list(csv.DictReader(file, delimiter="\t"))
    douban_stills(catalog)
    saved = 0
    with ThreadPoolExecutor(max_workers=3) as pool:
        for i in range(0, len(catalog), 3):
            saved += sum(pool.map(fetch, catalog[i : i + 3]))
            if i % 15 == 12 or i + 3 >= len(catalog):
                print(
                    f"{saved} stills stored for {min(i+3,len(catalog))} films",
                    flush=True,
                )
