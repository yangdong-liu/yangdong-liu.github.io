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

export function intersect(films, ids, threshold, status) {
  const matches = [];
  for (const f of films) {
    if ((status === "seen" && !f.date) || (status === "unseen" && f.date)) continue;
    const hits = ids.filter((id) => Object.hasOwn(f.lists, id)).length;
    if (hits >= threshold) matches.push({ ...f, hits });
  }
  return matches;
}

// The baseline is this viewer's own scoring scale. A small, bounded recency
// weight lets a new interest show up without discarding older favorites.
const pair = (a, b) => a.flatMap((x) => b.map((y) => x + " / " + y));
function features(f) {
  const era = decade(f) ? [decade(f) + " 年代"] : [];
  return [
    directors(f),
    f.countries,
    f.genres,
    era,
    pair(f.countries, f.genres),
    pair(f.countries, era),
    f.genres.flatMap((a, i) => f.genres.slice(i + 1).map((b) => [a, b].sort().join(" / "))),
    Object.keys(f.lists),
  ];
}
const dimensions = [
  // weight, prior observations at the overall mean
  [2.45, 2],
  [0.53, 10],
  [0.62, 12],
  [0.55, 10],
  [0.89, 6],
  [0.77, 6],
  [0.65, 6],
  [0.48, 8],
];
function scoreFilms(watched, unseen, lists) {
  const rated = watched.filter((f) => f.stars);
  const known = new Set(watched.flatMap(directors));
  const mean = rated.reduce((s, f) => s + f.stars, 0) / (rated.length || 1);
  const groups = dimensions.map(() => new Map());
  const referenceDate = Date.parse(watched[0]?.date) || 0;
  for (const f of rated) {
    const days = Math.max(0, (referenceDate - Date.parse(f.date)) / 86400000) || 0;
    const weight = 1 + 0.48 * Math.exp(-days / 180);
    features(f).forEach((names, i) => {
      for (const name of new Set(names)) {
        const g = groups[i].get(name) || { n: 0, weight: 0, delta: 0, stars: 0, high: 0, best: null };
        g.n++;
        g.weight += weight;
        g.delta += weight * (f.stars - mean);
        g.stars += f.stars;
        if (f.stars >= 4) {
          g.high++;
          if (!g.best || f.stars > g.best.stars) g.best = f;
        }
        groups[i].set(name, g);
      }
    });
  }
  for (const f of unseen) {
    let taste = 0;
    const evidence = [];
    features(f).forEach((names, i) => {
      const [scale, prior] = dimensions[i];
      let sum = 0;
      for (const name of names) {
        const g = groups[i].get(name);
        if (!g) continue;
        const affinity = g.delta / (g.weight + prior);
        // Repeatedly returning to a filmmaker is useful only alongside good ratings.
        const repeat = i === 0 && g.delta >= 0 ? 0.12 * Math.log1p(g.high) : 0;
        sum += scale * affinity + repeat;
        if (!g.best) continue;
        const title = i === 7 ? lists.find((l) => l.id === name).name : name;
        const specificity = [4, 0.05, 0.04, 0.03, 0.66, 0.73, 0.61, 0.04][i];
        if (i !== 0 && g.n < 2) continue;
        evidence.push({ i, g, title, strength: specificity + affinity + 0.09 * Math.log1p(g.high) });
      }
      if (names.length) taste += sum / names.length;
    });
    const bestRank = Math.max(
      0,
      ...lists.filter((l) => l.ranked && f.lists[l.id]).map((l) => 1 - (f.lists[l.id] - 1) / l.size)
    );
    // Festival and poll consensus breaks ties, it cannot grow linearly with the catalog.
    f.taste = taste;
    f.newDirector = directors(f).every((d) => !known.has(d));
    f.score = taste + 0.14 * Math.log1p(f.hits) + 0.1 * bestRank;
    const why = evidence.sort((a, b) => b.strength - a.strength)[0];
    if (!why) {
      const list = lists.find((l) => f.lists[l.id]);
      f.reason = "选自「" + list.name + "」";
      f.explanation = "这部作品在你的评分记录里少有直接参照，来自「" + list.name + "」。";
      continue;
    }
    const { i, g, title } = why;
    const liked = g.best;
    f.related = key(liked);
    const favorite = "《" + liked.title + "》";
    const rating = "你给" + favorite + "打了 " + liked.stars + " 星";
    f.byFavorite = i === 0;
    if (i === 0) {
      f.reason = title + " · 你给" + favorite + " " + liked.stars + " 星";
      f.explanation = rating + "。这两部作品都由" + title + "执导。";
    } else {
      const label = i === 7 ? "「" + title + "」" : title;
      f.reason = label + " · 你给 " + g.high + " 部打过四星以上";
      f.explanation = rating + "。" + (i === 7 ? "两部都入选了" : "两部影片共有的标签是 ") + label + "。";
    }
    if (g.n > 1)
      f.explanation +=
        "你给 " +
        g.n +
        " 部" +
        (i === 0 ? "该导演的作品" : i === 7 ? "同片单作品" : "同类影片") +
        "打出的平均分是 " +
        (g.stars / g.n).toFixed(1) +
        " 星。";
  }
}

// A trail from a particular favorite uses actual shared credits or a combination
// of production, genre, era and lists. Never count drama alone as evidence.
export function trailFor(seed, unseen) {
  const crew = directors(seed);
  const common = (a, b) => a.filter((v) => b.includes(v));
  const matches = [];
  for (const f of unseen) {
    const same = common(crew, directors(f))[0];
    const genres = common(f.genres, seed.genres);
    const countries = common(f.countries, seed.countries);
    const lists = common(Object.keys(f.lists), Object.keys(seed.lists));
    const era = decade(f) && decade(f) === decade(seed);
    const facets = [countries[0], ...genres, era ? decade(f) + " 年代" : ""].filter(Boolean);
    const specific = genres.filter((g) => g !== "剧情").length;
    if (!same && (facets.length < 2 || (!specific && !era && !lists.length))) continue;
    const similarity =
      (same ? 2.4 : 0) +
      0.6 * Number(!!countries.length) +
      0.6 * specific +
      0.28 * genres.length +
      (era ? 0.5 : 0) +
      0.32 * Math.min(2, lists.length);
    const reason = same ? "同导演 · " + same : facets.join(" · ");
    matches.push({
      ...f,
      score: 0.55 * f.score + similarity,
      reason,
      explanation:
        "与《" + seed.title + "》的共同点是" + reason + "。" + (f.related === key(seed) ? "" : f.explanation),
    });
  }
  return matches;
}

// Draw a fresh order once per visit or explicit refresh. UI changes (e.g.
// switching display mode, opening a film or loading more) keep this order.
// Use several recent shelves as a cooldown and diversify the leading slots.
export function newEdition(films, recent = [], saved = [], random = Math.random, explore = true) {
  const cooldown = new Map(recent.map((id, i) => [id, i]));
  const onShelf = new Set(saved);
  const ranked = films.map((f) => {
    const id = key(f);
    const novelty = cooldown.has(id) ? 1 + Math.floor((recent.length - 1 - cooldown.get(id)) / 12) : 0;
    const noise = -Math.log(-Math.log(0.001 + 0.998 * random()));
    return {
      f,
      novelty,
      score: f.score + 0.33 * noise - (onShelf.has(id) ? 1.15 : 0),
      director: directors(f)[0],
      region: f.countries[0],
      era: decade(f),
    };
  });
  ranked.sort((a, b) => a.novelty - b.novelty || b.score - a.score);
  const chosen = [];
  const repeat = new Map();
  const count = (k) => repeat.get(k) || 0;
  while (ranked.length && chosen.length < 48) {
    if (chosen.length % 12 === 0) repeat.clear();
    // Leave room for discoveries beyond films by a familiar director.
    const discovery =
      explore && chosen.length % 4 === 2 && ranked.some((r) => r.novelty === ranked[0].novelty && r.f.newDirector);
    let best = -Infinity,
      at = 0;
    for (let i = 0; i < ranked.length && ranked[i].novelty === ranked[0].novelty; i++) {
      const r = ranked[i];
      if (discovery && !r.f.newDirector) continue;
      if (r.score < best) break;
      const value =
        r.score - 1.15 * count(r.director) - 0.21 * count(r.region) - 0.12 * count(r.era) - 0.38 * count(r.f.related);
      if (value > best) {
        best = value;
        at = i;
      }
    }
    const [picked] = ranked.splice(at, 1);
    chosen.push(picked.f);
    for (const k of [picked.director, picked.region, picked.era, picked.f.related]) {
      if (k) repeat.set(k, count(k) + 1);
    }
  }
  return chosen.concat(ranked.map((r) => r.f));
}
