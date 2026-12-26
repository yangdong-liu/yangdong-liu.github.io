"""Cache thumbnails from Douban's public collection and public ranking sources.

    python posters.py --needs-browser  # yes/no, covers and unillustrated favorites
    python posters.py --auto  # incrementally fetch missing artwork, no credentials
    python posters.py --mobile
    python posters.py --collection /path/to/sync/cache  # optional desktop fallback
    python posters.py --lists
    python posters.py --supplement /path/to/images.zip
    python posters.py  # update local missing.json only

Install prerequisites: pip install playwright requests beautifulsoup4 Pillow
                        playwright install chromium
Also install cwebp for converting larger public film-list covers.
Only requests publicly visible material and uses a fresh, signed-out browser.
"""

import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from io import BytesIO
import json
from pathlib import Path
import re
import subprocess
import tempfile
import time
from urllib.parse import urlparse
from zipfile import ZipFile

from bs4 import BeautifulSoup
from PIL import Image
import requests

BASE = Path(__file__).resolve().parents[1]
OUT = BASE / "p"
URL = "https://movie.douban.com/people/policat/collect"
MOBILE = "https://m.douban.com/people/policat/movie/done"
SPECIAL = {
    "1302061": "paris",
    "2222996": "walking",
    "1361276": "eight",
    "35902857": "perfect",
    "26683290": "name",
}
MAX_BYTES = 12 * 1024 * 1024
KEY = re.compile(r"(?:tt)?[0-9]{1,12}")
DB = re.compile(r"[0-9]{1,12}")
IMDB = re.compile(r"tt[0-9]{7,10}")
ASSETS = re.compile(
    r"https://(?:(?:images|live)\.metahub\.space/(?:poster/medium|background/large)/tt[0-9]{7,10}/img"
    r"|image\.tmdb\.org/t/p/original/[A-Za-z0-9]+\.jpg)"
)
STOPPED = set()
# MetaHub's poster for this 2014 miniseries was an unrelated sponsor logo.
# The official IMDb listing links to this cover instead.
POSTER_OVERRIDES = {
    "tt3053694": "https://m.media-amazon.com/images/M/MV5BNzU4Mjg3NjgzN15BMl5BanBnXkFtZTgwMzg0NzY4MzE@._V1_.jpg",
}


def write_bytes(dest, data):
    """Validate before replacing. Keep an existing asset intact on failures."""
    with tempfile.TemporaryDirectory(dir=dest.parent) as tmp:
        candidate = Path(tmp) / dest.name
        candidate.write_bytes(data)
        candidate.replace(dest)


def image_size(data):
    if not 512 <= len(data) <= MAX_BYTES:
        raise ValueError("Invalid image size")
    with Image.open(BytesIO(data), formats=("JPEG", "PNG", "WEBP")) as im:
        if im.width * im.height > 32_000_000 or getattr(im, "n_frames", 1) > 1:
            raise ValueError("Oversized or animated source")
        im.load()
        return im.size


def artwork(url):
    """Fetch a public asset by its validated file name. No account or page data."""
    if not ASSETS.fullmatch(url) and url not in POSTER_OVERRIDES.values():
        return b""
    host = urlparse(url).hostname
    if host in STOPPED:
        return b""
    with requests.get(
        url,
        timeout=(5, 14),
        stream=True,
        allow_redirects=False,
        auth=lambda req: req,
        headers={"User-Agent": "MovieArchive/1.0"},
    ) as r:
        # A cold MetaHub asset redirects to the live endpoint with an identical path.
        if host == "images.metahub.space" and r.status_code in (301, 302, 307, 308):
            live = url.replace("https://images.", "https://live.", 1)
            if r.headers.get("Location") == live:
                return artwork(live)
        if r.status_code in (401, 403, 418, 429):
            STOPPED.add(host)
        if r.status_code != 200 or not r.headers.get("Content-Type", "").startswith(
            "image/"
        ):
            return b""
        data = bytearray()
        for chunk in r.iter_content(65536):
            if len(data) + len(chunk) > MAX_BYTES:
                return b""
            data.extend(chunk)
        return bytes(data)


def source_image(response, pattern):
    """Accept only the actual, visible Douban CDN response for this image."""
    u = urlparse(response.url)
    return (
        response.status == 200
        and u.scheme == "https"
        and re.fullmatch(r"img[0-9]*\.doubanio\.com", u.hostname or "")
        and re.fullmatch(pattern, u.path)
        and response.headers.get("content-type", "").startswith("image/")
        and int(response.headers.get("content-length", "0") or 0) <= MAX_BYTES
    )


@contextmanager
def public_browser():
    """Fresh mobile session. Block ads, analytics and outside destinations."""
    from playwright.sync_api import sync_playwright

    def route_request(route):
        u = urlparse(route.request.url)
        host = u.hostname or ""
        if (
            u.scheme == "https"
            and u.port in (None, 443)
            and host.endswith((".douban.com", ".doubanio.com"))
            and route.request.resource_type not in ("media", "font", "websocket")
        ):
            route.continue_()
        else:
            route.abort()

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        try:
            context = browser.new_context(
                **playwright.devices["Pixel 5"],
                service_workers="block",
                accept_downloads=False,
            )
            context.route("**/*", route_request)
            page = context.new_page()
            page.set_default_timeout(18000)
            yield page
        finally:
            browser.close()


def films(name):
    return json.loads((BASE / "data" / (name + ".json")).read_text(encoding="utf-8"))[
        "films"
    ]


def needs_browser():
    """Run before installing Chromium in CI, also accounting for rating changes."""
    for film in films("watched"):
        key = film.get("douban", "")
        if not DB.fullmatch(key):
            continue
        if not (OUT / f"{key}.webp").exists():
            return True
        if (
            film.get("stars") == 5
            and key not in SPECIAL
            and not (BASE / "art" / "stills" / f"{key}.webp").exists()
        ):
            return True
    for film in films("lists"):
        key = film.get("douban") or film.get("imdb") or ""
        if KEY.fullmatch(key) and not (OUT / f"{key}.webp").exists():
            return True
    return False


def accept_image(key, data, width=340):
    """Store normal WebP responses as-is, or resize other formats via cwebp."""
    if not key or not KEY.fullmatch(key):
        return False
    try:
        w, h = image_size(data)
    except (ValueError, OSError, Image.DecompressionBombError):
        return False
    if w < 150 or h < 200 or not 0.38 <= w / h <= 1.05:
        return False
    width = min(width, w)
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
                timeout=30,
            )
            data = dst.read_bytes()
    write_bytes(OUT / f"{key}.webp", data)
    return True


def mobile():
    """Follow the visible 'show more' buttons in the public mobile collection."""
    films = json.loads((BASE / "data/watched.json").read_text(encoding="utf-8"))[
        "films"
    ]
    # Match by the source poster name (independent of host and image size).
    photos = {
        Path(urlparse(f["poster"]).path).stem: f["douban"]
        for f in films
        if f.get("poster")
        and DB.fullmatch(f["douban"])
        and not (OUT / (f["douban"] + ".webp")).exists()
    }
    if not photos:
        return
    with public_browser() as page:
        responses = []

        def collect_image(response):
            if source_image(
                response,
                r"/view/photo/[sm]_ratio_poster/public/p[0-9]+\.(?:jpe?g|webp)",
            ):
                responses.append(response)

        page.on("response", collect_image)
        nav = page.goto(MOBILE, wait_until="load")
        if not nav or not nav.ok:
            raise RuntimeError("Douban did not display the mobile collection.")
        previous = 0
        for _ in range(len(films) // 20 + 2):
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


def subject_covers(records):
    """Fill gaps from the movie's own cover link, never an adjacent recommendation."""
    pending = {
        row["douban"]
        for row in records
        if DB.fullmatch(row.get("douban") or "")
        and not (OUT / (row["douban"] + ".webp")).exists()
    }
    if not pending:
        return
    with public_browser() as page:
        images = {}

        def capture(response):
            if source_image(
                response,
                r"/view/photo/[sm]_ratio_poster/public/p[0-9]+\.(?:jpe?g|webp)",
            ):
                images[response.url] = response

        page.on("response", capture)
        count = 0
        for key in sorted(pending):
            images.clear()
            url = f"https://m.douban.com/movie/subject/{key}/"
            try:
                nav = page.goto(url, wait_until="load")
                if nav and nav.status in (401, 403, 418, 429):
                    break
                if (
                    not nav
                    or not nav.ok
                    or page.url.split("?")[0].rstrip("/") != url.rstrip("/")
                ):
                    continue
                covers = page.locator("a.sub-cover img").evaluate_all(
                    "images=>images.map(i=>i.currentSrc)"
                )
                if len(covers) == 1 and covers[0] in images:
                    count += int(accept_image(key, images[covers[0]].body()))
            except Exception as exc:
                print("Public cover unavailable:", type(exc).__name__)
            finally:
                time.sleep(1)
        print(f"Retrieved {count} of {len(pending)} additional public covers.")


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
        if not IMDB.fullmatch(imdb or "") or not KEY.fullmatch(identifier or ""):
            continue
        if (OUT / f"{identifier}.webp").exists():
            continue
        pending.append((imdb, identifier))

    def fetch(item):
        imdb, identifier = item
        saved = cache / (f"{imdb}.jpg" if imdb in POSTER_OVERRIDES else f"{imdb}.webp")
        try:
            if saved.is_file():
                return accept_image(identifier, saved.read_bytes())
            data = artwork(
                POSTER_OVERRIDES.get(
                    imdb, f"https://images.metahub.space/poster/medium/{imdb}/img"
                )
            )
            if data and accept_image(identifier, data):
                write_bytes(saved, data)
                return True
        except (
            requests.RequestException,
            ValueError,
            OSError,
            subprocess.SubprocessError,
            Image.DecompressionBombError,
        ):
            pass
        finally:
            time.sleep(0.35)
        return False

    count = 0
    with ThreadPoolExecutor(max_workers=3) as pool:
        for pos in range(0, len(pending), 3):
            batch = pending[pos : pos + 3]
            count += sum(pool.map(fetch, batch))
            if "images.metahub.space" in STOPPED:
                print("Image host not available. Keeping existing covers.")
                break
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
    write_bytes(dest, (json.dumps(missing, separators=(",", ":")) + "\n").encode())
    print(
        f"Posters: {len(keys)-len(missing)} of {len(keys)} present; {len(missing)} missing."
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--needs-browser",
        action="store_true",
        help="Print yes/no before installing Playwright",
    )
    parser.add_argument(
        "--auto",
        action="store_true",
        help="Refresh missing covers and keep unavailable images as fallbacks",
    )
    parser.add_argument("--mobile", action="store_true")
    parser.add_argument("--collection", type=Path)
    parser.add_argument("--lists", action="store_true")
    parser.add_argument("--cache", type=Path)
    parser.add_argument("--supplement", type=Path)
    args = parser.parse_args()
    if args.needs_browser:
        print("yes" if needs_browser() else "no")
        raise SystemExit
    OUT.mkdir(exist_ok=True)
    try:
        if args.auto:
            try:
                mobile()
            except Exception as error:
                # Playwright failures and upstream access issues are optional.
                print("No mobile covers available:", type(error).__name__)
        elif args.mobile:
            mobile()
        if args.collection:
            collection(args.collection)
        if args.lists or args.auto:
            with tempfile.TemporaryDirectory() as tmp:
                rankings(BASE / "data" / "lists.json", args.cache or Path(tmp))
        if args.supplement:
            supplement(args.supplement)
        if args.auto:
            try:
                subject_covers(films("watched") + films("lists"))
            except Exception as error:
                print("Using cover fallbacks:", type(error).__name__)
    finally:
        write_missing()
