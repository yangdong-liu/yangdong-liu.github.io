"""Refresh the public Douban collection. Writes only complete, unique snapshots."""

import argparse, json, re, time, tempfile
from pathlib import Path
from datetime import date
from bs4 import BeautifulSoup
import requests

BASE = Path(__file__).resolve().parents[1]
USER = "policat"
URL = f"https://movie.douban.com/people/{USER}/collect"
UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"


def get_pages(cache):
    s = requests.Session()
    s.headers.update({"User-Agent": UA, "Accept-Language": "zh-CN,zh;q=0.9"})
    cache.mkdir(exist_ok=True, parents=True)
    url = URL
    start = 0
    while True:
        page = cache / f"{start}.html"
        if page.exists():
            src = page.read_bytes()
        else:
            if start:
                time.sleep(2.5)
            for i in range(3):
                try:
                    resp = s.get(url, timeout=25)
                    resp.raise_for_status()
                    src = resp.content
                    break
                except (requests.ConnectionError, requests.Timeout):
                    if i == 2:
                        raise
                    time.sleep(6 + i * 10)
        soup = BeautifulSoup(src, "html.parser", from_encoding="utf-8")
        title = soup.select_one("h1")
        rows = soup.select(".grid-view .comment-item")
        if not title or not rows:
            raise ValueError(f"Douban did not return records for {url}, stopped")
        total = int(re.search(r"\((\d+)\)", title.text)[1])
        if len(rows) != min(total - start, 15):
            print("visible", start, len(rows), total)
        if not page.exists():
            page.write_bytes(src)
        print(f"{start + len(rows)}/{total}", flush=True)
        yield total, rows
        start += 15
        if start >= total:
            break
        url = requests.compat.urljoin(URL, soup.select_one(".next a")["href"])
        assert url.startswith(URL + "?") and f"start={start}" in url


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

    sid = row.select_one(".pic a")["href"].rstrip("/").split("/")[-1]
    assert sid.isdecimal()
    name, _, original = read(".title em").partition(" / ")
    parts = [p.strip() for p in read(".intro").split(" / ")]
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
    score = re.search(r"rating([1-5])-t", str(row))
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
        stars=int(score[1]) if score else 0,
        date=read(".date"),
        note=read(".comment"),
        poster=row.select_one(".pic img")["src"],
    )


def save(pages):
    first = pages[0][0]
    assert all(t == first for t, rows in pages), "Collection changed during refresh"
    films = [parse(row) for _, rows in pages for row in rows]
    assert len({f["douban"] for f in films}) == len(films)
    assert all(f["date"] for f in films)
    assert all(films[i]["date"] >= films[i + 1]["date"] for i in range(len(films) - 1))
    assert (first + 14) // 15 == len(pages)
    assert (
        len(films) >= first * 0.95
    ), "Too many unavailable entries, check the pages manually"
    data = dict(user=USER, updated=date.today().isoformat(), total=first, films=films)
    dest = BASE / "data" / "watched.json"
    tmp = dest.with_suffix(".tmp")
    tmp.write_text(
        json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
    )
    tmp.replace(dest)
    print(f"{len(films)} public entries, {first-len(films)} unavailable")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--cache", type=Path)
    args = parser.parse_args()
    cache = args.cache or Path(tempfile.mkdtemp(prefix="movie-"))
    print(f"Douban cache: {cache}", flush=True)
    pages = list(get_pages(cache))
    save(pages)
