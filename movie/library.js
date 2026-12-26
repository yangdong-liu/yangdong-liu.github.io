// All matching and recommendation logic runs on this device.
export const key = (film) => film.douban || film.imdb;
export const decade = (f) => f.year && Math.floor(f.year / 10) * 10;
// Alternative Chinese credits found on matching Douban IDs across editions.
const creditAliases = new Map([
  ["卡迪亚·兰德", "卡蒂亚·伦德"],
  ["尼瑟兰·史瓦米纳森", "尼蒂兰·萨米纳坦"],
  ["约翰·卡萨维蒂", "约翰·卡萨韦蒂斯"],
  ["亚利桑德罗·冈萨雷斯·伊纳里多", "亚历杭德罗·冈萨雷斯·伊尼亚里图"],
  ["贾法尔·帕纳希", "贾法·帕纳西"],
  ["克里斯蒂安·蒙久", "克里斯蒂安·蒙吉"],
  ["佩德罗·阿尔莫多瓦尔", "佩德罗·阿莫多瓦"],
]);
export const directors = (f) =>
  (f.director || "")
    .split(/\s*[/、]\s*/)
    .filter(Boolean)
    .map((d) => creditAliases.get(d) || d);
export const counts = (values) => {
  const tally = new Map();
  for (const v of values) if (v) tally.set(v, (tally.get(v) || 0) + 1);
  return [...tally].sort((a, b) => b[1] - a[1]);
};
export const normalize = (text) =>
  String(text)
    .normalize("NFKD")
    .toLocaleLowerCase()
    .replace(/[\p{M}\p{P}\s]/gu, "");
export function search(films, input) {
  const terms = input.trim().split(/\s+/).map(normalize).filter(Boolean);
  if (!terms.length) return films;
  return films.filter((f) => terms.every((t) => f.search.includes(t)));
}

export function buildLibrary(snapshot, catalog) {
  const seen = new Map(snapshot.films.map((f) => [key(f), { ...f, lists: {} }]));
  const ranked = catalog.films.map((f) => {
    const match = seen.get(key(f));
    if (!match) return { ...f, stars: 0 };
    // Keep Douban's exact titles, notes, dates and personal ratings.
    Object.assign(match, { lists: f.lists, imdb: f.imdb, alternate: f.original });
    return match;
  });
  const watched = [...seen.values()];
  const unseen = ranked.filter((f) => !f.date);
  const all = [...watched, ...unseen];
  for (const f of all) {
    f.countries ||= [];
    f.genres ||= [];
    f.director ||= "";
    f.search = normalize(
      [
        f.title,
        f.original,
        f.alternate,
        f.year,
        f.director,
        ...directors(f),
        ...(f.cast || []),
        ...f.countries,
        ...f.genres,
        f.note,
        f.douban,
        f.imdb,
      ]
        .filter(Boolean)
        .join("|")
    );
    f.hits = Object.keys(f.lists).length;
  }
  const lists = catalog.lists.map((l) => {
    const members = ranked.filter((f) => Object.hasOwn(f.lists, l.id));
    return { ...l, size: members.length, seen: members.filter((f) => f.date).length };
  });
  const byId = new Map(all.map((f) => [key(f), f]));
  if (byId.size !== all.length || !all.every(key)) throw Error("Duplicate or empty film ID");
  scoreFilms(watched, unseen, lists);
  return { watched, unseen, all, ranked, byId, lists };
}

// Estimate taste from personal ratings. Shrink sparse groups back towards
// the user's mean. A single shared credit should never dominate consensus.
function scoreFilms(watched, unseen, lists) {
  const rated = watched.filter((f) => f.stars);
  const mean = rated.reduce((sum, f) => sum + f.stars, 0) / (rated.length || 1);
  function affinity(get) {
    const groups = new Map();
    for (const film of rated) {
      for (const name of get(film)) {
        if (!name) continue;
        const g = groups.get(name) || { count: 0, sum: 0 };
        g.count++;
        g.sum += film.stars - mean;
        groups.set(name, g);
      }
    }
    return (f) => {
      const values = get(f).map((name) => {
        const g = groups.get(name);
        return g ? g.sum / (g.count + 8) + Math.log1p(g.count) * 0.04 : 0;
      });
      return values.length ? values.reduce((s, v) => s + v, 0) / values.length : 0;
    };
  }
  const genre = affinity((f) => f.genres);
  const region = affinity((f) => f.countries);
  const era = affinity((f) => [decade(f)]);
  const director = affinity(directors);
  const favorites = rated.filter((f) => f.stars >= 4).sort((a, b) => b.stars - a.stars);
  const favoriteDirs = new Map();
  for (const f of favorites) {
    for (const d of directors(f)) if (!favoriteDirs.has(d)) favoriteDirs.set(d, f);
  }
  for (const f of unseen) {
    const dir = directors(f).find((d) => favoriteDirs.has(d));
    const related = favoriteDirs.get(dir);
    const ranks = lists.filter((l) => l.ranked && f.lists[l.id]);
    const best = Math.max(0, ...ranks.map((l) => 1 - (f.lists[l.id] - 1) / l.size));
    f.taste =
      1.6 * director(f) + 0.8 * genre(f) + region(f) + 0.7 * era(f) + (related?.stars === 5 ? 1 : related ? 0.36 : 0);
    f.score = f.taste + 0.62 * f.hits + 0.44 * best;
    if (related) {
      f.related = key(related);
      f.reason = "你给同导演的《" + related.title + "》打了 " + related.stars + " 星";
    } else {
      const first = ranks.sort((a, b) => f.lists[a.id] - f.lists[b.id])[0];
      const prize = lists.find((l) => !l.ranked && f.lists[l.id]);
      f.reason = first
        ? first.name + " · 第 " + f.lists[first.id] + " 名"
        : prize
          ? f.lists[prize.id] + " · " + prize.name
          : "";
    }
  }
}

export function intersect(films, ids, threshold, status) {
  const matches = [];
  for (const f of films) {
    if ((status === "seen" && !f.date) || (status === "unseen" && f.date)) continue;
    const hits = ids.filter((id) => Object.hasOwn(f.lists, id)).length;
    if (hits >= threshold) matches.push({ ...f, hits });
  }
  return matches;
}
