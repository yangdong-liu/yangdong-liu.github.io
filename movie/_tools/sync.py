"""Refresh the public Douban collection without credentials.

Run --full to recheck old ratings, --incremental for a quick recent refresh.
Use a fresh cache per run. --cache can resume an interrupted run.
"""

import argparse
import json
import re
import tempfile
import time
from datetime import date, datetime
from pathlib import Path
from urllib.parse import parse_qs, urljoin, urlsplit
from zoneinfo import ZoneInfo

from bs4 import BeautifulSoup
import requests

BASE = Path(__file__).resolve().parents[1]
USER = "policat"
URL = f"https://movie.douban.com/people/{USER}/collect"
PAGE = 15
UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"


def fetch(session, url):
    """Retry only transport errors, never a login wall, rate limit or redirect."""
    for attempt in range(3):
        try:
            response = session.get(url, timeout=25, allow_redirects=False)
            response.raise_for_status()
            if response.status_code != 200:
                raise ValueError(f"Unexpected Douban status {response.status_code}")
            return response.content
        except (requests.ConnectionError, requests.Timeout):
            if attempt == 2:
                raise
            time.sleep(6 + 10 * attempt)


def parse_page(src, start, known):
    soup = BeautifulSoup(src, "html.parser", from_encoding="utf-8")
    title = soup.select_one("h1")
    match = title and re.search(r"看过的影视\((\d+)\)", title.get_text(strip=True))
    rows = soup.select(".grid-view .comment-item")
    if not (match and rows and soup.select_one(f'a[href="/people/{USER}/collect"]')):
        raise ValueError(f"Expected the public {USER} collection at offset {start}")
    total = int(match[1])
    if len(rows) > min(total - start, PAGE) or len(rows) != len(
        soup.select(".grid-view .item")
    ):
        raise ValueError(f"Inconsistent row count at offset {start}")
    current = soup.select_one(".paginator .thispage")
    if total > PAGE and (
        not current
        or current.get_text(strip=True) != str(start // PAGE + 1)
        or current.get("data-total-page") != str((total + PAGE - 1) // PAGE)
    ):
        raise ValueError(f"Invalid page index at offset {start}")

    link = soup.select_one(".paginator .next a[href]")
    if bool(link) != (start + PAGE < total):
        raise ValueError(f"Missing or unexpected next page at offset {start}")
    following = None
    if link:
        following = urljoin(URL, link["href"])
        query = parse_qs(urlsplit(following).query, keep_blank_values=True)
        if not following.startswith(URL + "?") or query != {
            "start": [str(start + PAGE)],
            "sort": ["time"],
            "mode": ["grid"],
            "filter": ["all"],
            "type": ["all"],
        }:
            raise ValueError(f"Unexpected next page URL at offset {start}")
    batch = [parse(row) for row in rows]
    for film in batch:
        # Douban can rotate image CDN hosts without changing the poster.
        old = known.get(film["douban"])
        if old and urlsplit(old["poster"]).path == urlsplit(film["poster"]).path:
            film["poster"] = old["poster"]
    return total, batch, following


# Douban grid summaries separate fields with slashes. Languages and writers
# follow the genres. Region names may include historical designations.
COUNTRIES = set(
    """美国 英国 西德 东德 墨西哥 中国大陆 中国香港 中国台湾 中国澳门 中国 俄罗斯 苏联 法国 印度 比利时 日本 韩国 朝鲜 加拿大 秘鲁 阿根廷 瑞士 波兰 西班牙 丹麦 德国 意大利 马来西亚 新加坡 捷克斯洛伐克 伊朗 塞浦路斯 阿联酋 黎巴嫩 土耳其 匈牙利 卢森堡 奥地利 罗马尼亚 南斯拉夫 保加利亚 荷兰 挪威 瑞典 泰国 斯洛文尼亚 希腊 哈萨克斯坦 缅甸 卡塔尔 爱尔兰 克罗地亚 冰岛 新西兰 巴西 以色列 埃及 越南 波黑 摩洛哥 巴哈马 巴勒斯坦 塞尔维亚 奥地利 约旦 南非 菲律宾 葡萄牙 澳大利亚 捷克 智利 芬兰 斯洛伐克 立陶宛 乌克兰 古巴 印尼 印度尼西亚 阿尔及利亚 阿富汗 拉脱维亚 叙利亚 冰岛 爱沙尼亚 阿尔巴尼亚 沙特阿拉伯 委内瑞拉 哥伦比亚""".split()
)
GENRES = set(
    "剧情 科幻 战争 爱情 喜剧 动画 悬疑 恐怖 家庭 犯罪 历史 动作 传记 冒险 奇幻 惊悚 同性 灾难 短片 纪录片 武侠 古装 音乐 运动 儿童 黑色电影 歌舞 西部 情色 真人秀 脱口秀 戏曲 舞台艺术 综艺".split()
)


def parse(row):
    def read(selector):
        elem = row.select_one(selector)
        return elem.get_text(strip=True) if elem else ""

    subject = row.select_one(".pic a[href]")
    link = subject and re.fullmatch(
        r"https://movie\.douban\.com/subject/([0-9]+)/?", subject["href"]
    )
    image = row.select_one(".pic img[src]")
    name, _, original = read(".title em").partition(" / ")
    intro = read(".intro")
    marked = read(".date")
    if not (
        link
        and name
        and image
        and image["src"]
        and intro
        and re.fullmatch(r"\d{4}-\d\d-\d\d", marked)
    ):
        raise ValueError("Incomplete film in public Douban collection")
    date.fromisoformat(marked)
    sid = link[1]
    parts = [p.strip() for p in intro.split(" / ")]
    dates = [int(p[:4]) for p in parts if re.match(r"^(?:18|19|20)\d{2}(?:-|\(|$)", p)]
    # The public grid omits release dates for these three titles.
    years = {"11593060": 2002, "1466263": 1922, "1299103": 1984}
    year = min(dates) if dates else years.get(sid)
    end = next(
        (i for i, p in enumerate(parts) if re.search(r"\d+\s*(分钟|秒)", p)), len(parts)
    )
    runtime = parts[end] if end < len(parts) else ""
    genres = [p for p in parts[end + 1 :] if p in GENRES and p != name]
    places = [i for i, p in enumerate(parts[:end]) if p in COUNTRIES]
    region = parts[places[0] : places[-1] + 1] if places else []
    directors = (
        [
            p
            for p in parts[places[-1] + 1 : end]
            if "." not in p and not re.match(r"^\d{4}-", p)
        ]
        if places
        else []
    )
    actors = (
        [p for p in parts[: places[0]] if not re.match(r"^(18|19|20)\d\d", p)][:6]
        if places
        else []
    )
    score = row.select_one('span[class*="rating"]')
    stars = 0
    if score:
        rating = re.search(r"\brating([1-5])-t\b", " ".join(score["class"]))
        if not rating:
            raise ValueError(f"Unknown rating for {sid}")
        stars = int(rating[1])
    return dict(
        douban=sid,
        title=name,
        original=original,
        year=year,
        director=" / ".join(directors),
        runtime=runtime,
        genres=genres,
        cast=actors,
        countries=region,
        stars=stars,
        date=marked,
        note=read(".comment"),
        poster=image["src"],
    )


def join_recent(total, recent, previous):
    """Only reuse the tail when all old IDs match, after any new entries."""
    delta = total - previous["total"]
    old = previous["films"]
    if delta < 0 or len(recent) - delta < PAGE:
        return None
    overlap = len(recent) - delta
    if [f["douban"] for f in recent[delta:]] != [f["douban"] for f in old[:overlap]]:
        return None
    if {f["douban"] for f in recent[:delta]} & {f["douban"] for f in old}:
        return None
    return recent + old[overlap:]


def validate(total, films, previous):
    ids = {f["douban"] for f in films}
    if len(ids) != len(films):
        raise ValueError("Duplicate film IDs")
    if any(a["date"] < b["date"] for a, b in zip(films, films[1:])):
        raise ValueError("Unstable chronological order")
    if not total * 0.95 <= len(films) <= total:
        raise ValueError("Unexpected number of unavailable films")
    if not previous:
        return
    old = {f["douban"]: f for f in previous["films"]}
    # Small removals and corrections are expected. A large loss often means
    # a partial page, new markup or a change to what logged-out visitors see.
    if len(old.keys() - ids) > max(1, len(old) // 50):
        raise ValueError("Too many missing records, review collection manually")
    for field in ("note", "stars", "director", "year"):
        lost = sum(
            1 for f in films if not f[field] and old.get(f["douban"], {}).get(field)
        )
        if lost > max(1, len(old) // 100):
            raise ValueError(f"Unexpected loss of {field} data")


def collect(session, cache, previous, incremental):
    url, total, films = URL, None, []
    known = {f["douban"]: f for f in previous["films"]} if previous else {}
    sparse = []
    start = 0
    while url:
        path = cache / f"{start}.html"
        if path.exists():
            src = path.read_bytes()
        else:
            if start:
                time.sleep(2.5)
            src = fetch(session, url)
        count, batch, following = parse_page(src, start, known)
        if total is not None and count != total:
            raise ValueError("Collection changed during refresh")
        total = count
        if not path.exists():
            path.write_bytes(src)
        if len(batch) != min(total - start, PAGE):
            sparse.append((start, url, batch))
        films.extend(batch)
        start += PAGE
        url = following
        print(f"{len(films)} visible / {total} reported", flush=True)
        if incremental and previous and url and start >= 2 * PAGE and not sparse:
            merged = join_recent(total, films, previous)
            if merged is not None:
                print(
                    f"Verified prefix, reusing {len(merged)-len(films)} older entries"
                )
                return total, merged

    # Douban includes unavailable entries in its header. If the gap grows,
    # confirm the shortened pages again before removing any public records.
    if previous and total - len(films) > previous["total"] - len(previous["films"]):
        validate(total, films, previous)
        for offset, source, batch in sparse:
            time.sleep(2.5)
            count, again, _ = parse_page(fetch(session, source), offset, known)
            if count != total or again != batch:
                raise ValueError("Public page changed during verification")
    return total, films


def sync(cache, dest, incremental=False):
    previous = json.loads(dest.read_text(encoding="utf-8")) if dest.exists() else None
    if previous and previous.get("user") != USER:
        raise ValueError("Unexpected snapshot owner")
    cache.mkdir(exist_ok=True, parents=True)
    with requests.Session() as session:
        session.headers.update({"User-Agent": UA, "Accept-Language": "zh-CN,zh;q=0.9"})
        total, films = collect(session, cache, previous, incremental)
    validate(total, films, previous)
    if previous and previous["total"] == total and previous["films"] == films:
        print("No changes. Snapshot untouched.")
        return False
    today = datetime.now(ZoneInfo("Asia/Shanghai")).date().isoformat()
    data = dict(user=USER, updated=today, total=total, films=films)
    with tempfile.TemporaryDirectory(dir=dest.parent) as tmp:
        pending = Path(tmp) / dest.name
        pending.write_text(
            json.dumps(data, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )
        pending.replace(dest)
    print(f"{len(films)} public entries, {total-len(films)} unavailable")
    return True


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument(
        "--incremental", action="store_true", help="Check recent records first"
    )
    mode.add_argument("--full", action="store_true", help="Read every page (default)")
    args = parser.parse_args()
    cache = args.cache or Path(tempfile.mkdtemp(prefix="movie-"))
    print(f"Douban cache: {cache}", flush=True)
    sync(cache, BASE / "data" / "watched.json", args.incremental)
