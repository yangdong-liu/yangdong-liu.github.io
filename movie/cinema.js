import { createSpotlight, customArt } from "./spotlight.js";
import {
  buildLibrary,
  key,
  counts,
  decade,
  directors,
  intersect,
  search,
  normalize,
  newEdition,
  trailFor,
} from "./library.js";

const $ = (s, base = document) => base.querySelector(s);
const $$ = (s, base = document) => [...base.querySelectorAll(s)];
const esc = (text) =>
  String(text ?? "").replace(
    /[&<>"']/g,
    (chr) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[chr]
  );
const paths = {
  play: '<path d="M7 4l12 8-12 8z" fill="currentColor" stroke="none"/>',
  pause: '<path d="M8 5v14 M16 5v14" stroke-width="3"/>',
  search: '<circle cx="10.6" cy="10.6" r="7.6"/><path d="m16.3 16.3 5 5"/>',
  bookmark: '<path d="M5 4q0-1.5 1.5-1.5h11Q19 2.5 19 4v17.5L12 17l-7 4.5Z"/>',
  left: '<path d="m15 5-7 7 7 7"/>',
  right: '<path d="m9 5 7 7-7 7"/>',
  arrow: '<path d="M3 12h17m-6-6 6 6-6 6"/>',
  external: '<path d="M6 18 18 6M6 6h12v12"/>',
  down: '<path d="m5 9 7 7 7-7"/>',
  close: '<path d="m5 5 14 14M19 5 5 19"/>',
  grid: '<g fill="currentColor" stroke="none"><rect x="2" y="2" width="8.5" height="8.5" rx="1.3"/><rect x="13.5" y="2" width="8.5" height="8.5" rx="1.3"/><rect x="2" y="13.5" width="8.5" height="8.5" rx="1.3"/><rect x="13.5" y="13.5" width="8.5" height="8.5" rx="1.3"/></g>',
  rows: '<path d="M3 5h2m4 0h12M3 12h2m4 0h12M3 19h2m4 0h12" stroke-width="2"/>',
  sort: '<path d="M7 21V3L3 7m4-4 4 4m6-4v18l4-4m-4 4-4-4"/>',
  filter: '<path d="M2 7h4m5 0h11M2 17h11m5 0h4"/><circle cx="8.5" cy="7" r="2.5"/><circle cx="15.5" cy="17" r="2.5"/>',
  star: '<path fill="currentColor" stroke="none" d="m12 1 3.36 6.92 7.64 1.1-5.53 5.38 1.3 7.6L12 18.42 5.23 22l1.3-7.6L1 9.02l7.64-1.1Z"/>',
  plus: '<path d="M12 4v16M4 12h16"/>',
  check: '<path d="m3 12 6 6 12-12"/>',
  shuffle: '<path d="M3 6h2c7 0 7 12 14 12h2l-3-3m0 6 3-3M3 18c5 0 5-1 7-3.5M14 9c1-2 3-3 7-3l-3-3m0 6 3-3"/>',
  note: '<path d="M4 3h16v14H9l-5 4ZM8 8h8m-8 4h5"/>',
};
const icon = (id, size = 20) =>
  '<svg width="' +
  size +
  '" height="' +
  size +
  '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  paths[id] +
  "</svg>";
const goldStars = (n) =>
  '<span class="stars" aria-label="' +
  n +
  ' 星">' +
  icon("star", 15).repeat(n) +
  "<span>" +
  icon("star", 15).repeat(5 - n) +
  "</span></span>";
const dotDate = (d) => esc(d).replaceAll("-", ".");
const sections = { archive: "观影记录", lists: "榜单交集", discover: "未看推荐", stats: "观影统计", saved: "我的想看" };
const SHELF_SIZE = 36;
const BATCH = 12;
const HISTORY = "liuying:recent:v1";
const STORAGE = "liuying:watchlist:v1";
const ui = {
  page: "archive",
  selected: [],
  limit: SHELF_SIZE,
  threshold: "1",
  status: "",
  layout: "grid",
  expanded: false,
  filters: {},
  sort: "recent",
  q: "",
};
let db,
  source,
  covers,
  art,
  edition = [],
  recent = [],
  drawn = [],
  inspiration,
  seed,
  saved = [],
  spotlight,
  toastTimer;
try {
  const ids = JSON.parse(localStorage.getItem(STORAGE) ?? localStorage.getItem("cinefolio:watchlist:v1"));
  if (Array.isArray(ids)) saved = ids;
} catch {}
try {
  const ids = JSON.parse(localStorage.getItem(HISTORY));
  if (Array.isArray(ids)) recent = ids.slice(0, BATCH * 8);
} catch {}

function recordShown(films) {
  const next = films.map(key).reverse();
  recent = [...new Set([...next, ...recent])].slice(0, BATCH * 8);
  try {
    localStorage.setItem(HISTORY, JSON.stringify(recent));
  } catch {}
}
function curate() {
  const pool = seed ? trailFor(seed, db.unseen) : db.unseen;
  edition = newEdition(pool, recent, saved, Math.random, !seed);
  const possible = db.watched.filter(
    (f) => f.stars === 5 && (customArt[key(f)] || Object.hasOwn(art, key(f))) && f !== inspiration
  );
  inspiration = seed || possible[Math.floor(Math.random() * possible.length)];
}
const toast = (text) => {
  clearTimeout(toastTimer);
  $("#notice").textContent = text;
  $("#notice").classList.add("visible");
  toastTimer = setTimeout(() => $("#notice").classList.remove("visible"), 2300);
};
const profileLink = "https://movie.douban.com/people/policat/collect";
const pageLink = (f) =>
  f.douban ? "https://movie.douban.com/subject/" + f.douban + "/" : "https://www.imdb.com/title/" + f.imdb + "/";
const outside = (url, title) =>
  '<a class="out" href="' +
  esc(url) +
  '" target="_blank" rel="noopener noreferrer">' +
  esc(title) +
  icon("external", 15) +
  "</a>";

async function loadJson(name) {
  const res = await fetch("./data/" + name + ".json", { cache: "no-cache" });
  if (!res.ok) throw Error("Unavailable data: " + name);
  return res.json();
}
async function start() {
  $$("[data-icon]").forEach((el) => (el.innerHTML = icon(el.dataset.icon, 22)));
  const [snapshot, catalog, missing, positions] = await Promise.all([
    loadJson("watched"),
    loadJson("lists"),
    loadJson("missing").catch(() => []),
    loadJson("stills").catch(() => ({})),
  ]);
  art = positions;
  covers = new Set(missing);
  source = snapshot;
  db = buildLibrary(snapshot, catalog);
  // Keep bookmarks made before the audience charts were retired. These
  // titles never enter the new lists or the recommendation pool.
  if (saved.some((id) => !db.byId.has(id))) {
    const prior = await loadJson("bookmarks").catch(() => []);
    for (const f of prior)
      if (saved.includes(key(f)) && !db.byId.has(key(f)))
        db.byId.set(key(f), { ...f, lists: {}, hits: 0, reason: "此前加入想看" });
  }
  saved = [...new Set(saved)].filter((id) => db.byId.has(id) && !db.byId.get(id).date);
  updateBookmark();
  spotlight = createSpotlight(db.watched, art, { esc, icon, goldStars, dotDate });
  $("#sync").innerHTML = outside(profileLink, "豆瓣 · policat") + "<span>更新于 " + dotDate(source.updated) + "</span>";
  navigate();
  window.addEventListener("hashchange", navigate);
}
function navigate() {
  const [route, params] = location.hash.slice(1).split("?");
  ui.page = Object.hasOwn(sections, route) ? route : "archive";
  const query = new URLSearchParams(params);
  const lists = (query.get("list") || "").split(",");
  const group = query.get("group");
  ui.group = ui.page === "lists" && Object.hasOwn(categories, group) ? group : "all";
  ui.selected = db.lists.filter((l) => lists.includes(l.id)).map((l) => l.id);
  clearFilters();
  const anchor = db.byId.get(query.get("from"));
  seed = ui.page === "discover" && anchor?.date ? anchor : null;
  if (ui.page === "discover") curate();
  if (ui.page === "lists") {
    const threshold = Number(query.get("min"));
    if (Number.isInteger(threshold) && threshold > 0 && threshold <= chosenLists().length)
      ui.threshold = String(threshold);
    if (["seen", "unseen"].includes(query.get("status"))) ui.status = query.get("status");
  }
  if (ui.page === "archive") {
    for (const k of ["year", "decade", "director", "genre", "country", "stars", "note"]) {
      if (query.get(k)) ui.filters[k] = query.get(k);
    }
    ui.expanded = Object.keys(ui.filters).some((k) => k !== "stars");
  }
  for (const d of $$("dialog[open]")) d.close();
  document.body.dataset.page = ui.page;
  document.title = sections[ui.page] + " · 留影室 / policat";
  for (const a of $$('#mast a[href^="#"]')) {
    if (a.hash === "#" + ui.page) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  paint();
  window.scrollTo(0, 0);
  if ((params && ui.page === "archive") || location.hash === "#shelf") $("#shelf").scrollIntoView();
}
function clearFilters() {
  ui.filters = {};
  ui.q = "";
  ui.limit = ui.page === "discover" ? BATCH : SHELF_SIZE;
  ui.expanded = false;
  ui.sort = { archive: "recent", discover: "match", lists: "hits", saved: "added" }[ui.page];
  ui.status = "";
  ui.threshold = "1";
}
const jump = (hash) => {
  if (location.hash === hash) navigate();
  else location.hash = hash;
};
const categories = { all: "全部", polls: "影史票选", annual: "年度佳片", festival: "电影节", ballots: "导演十佳" };
const category = (l) =>
  l.unranked ? "ballots" : l.ranked ? "polls" : ["cannes", "goldenbear", "lion"].includes(l.id) ? "festival" : "annual";
const shortNames = {
  goldenhorse: "金马华语百佳",
  hkfa: "金像奖华语百佳",
  kinema: "电影旬报年度第一",
  nsfc: "NSFC 年度最佳",
  bbcff: "BBC 非英语百佳",
  scorsese: "斯科塞斯的十佳",
};
const listChoices = () =>
  db.lists.filter((l) => ui.group === "all" || category(l) === ui.group || ui.selected.includes(l.id));
const elFocusGroup = (group) => $('[data-group="' + group + '"]').focus({ preventScroll: true });
const chosenLists = () => (ui.selected.length ? ui.selected : listChoices().map((l) => l.id));
function candidates() {
  if (ui.page === "saved") return saved.map((id) => db.byId.get(id));
  if (ui.page === "archive") return db.watched;
  if (ui.page === "discover") return edition;
  return intersect(db.ranked, chosenLists(), +ui.threshold, ui.status);
}
function visibleFilms() {
  const filters = ui.filters;
  const list = search(candidates(), ui.q).filter(
    (f) =>
      (!filters.genre || f.genres.includes(filters.genre)) &&
      (!filters.country || f.countries.includes(filters.country)) &&
      (!filters.stars || String(f.stars) === filters.stars) &&
      (!filters.year || f.date?.startsWith(filters.year)) &&
      (!filters.decade || String(decade(f)) === filters.decade) &&
      (!filters.director || directors(f).includes(filters.director)) &&
      (!filters.note || f.note) &&
      (!filters.related || f.byFavorite) &&
      (!filters.unfamiliar || f.newDirector) &&
      (!filters.multi || f.hits >= 2)
  );
  const single = ui.page === "lists" && ui.selected.length === 1 ? db.lists.find((l) => l.id === ui.selected[0]) : null;
  const rank = (a, b) =>
    single ? (single.ranked || single.unranked ? 1 : -1) * (a.lists[single.id] - b.lists[single.id]) : 0;
  const sort = {
    recent: (a, b) => b.date.localeCompare(a.date),
    oldest: (a, b) => a.date.localeCompare(b.date),
    rating: (a, b) => b.stars - a.stars,
    hits: (a, b) => b.hits - a.hits || rank(a, b) || (b.score || 0) - (a.score || 0) || b.year - a.year,
    year: (a, b) => b.year - a.year,
    early: (a, b) => a.year - b.year,
    name: (a, b) => a.title.localeCompare(b.title, "zh-CN"),
  }[ui.sort];
  return sort ? list.sort(sort) : list;
}

function heading(title, sub) {
  return '<div class="heading"><h1>' + title + "</h1><p>" + sub + "</p></div>";
}
function renderIntro() {
  const area = $("#intro");
  if (ui.page === "archive") {
    area.innerHTML = "";
    return;
  }
  if (ui.page === "stats") {
    area.innerHTML = statistics();
    return;
  }
  if (ui.page === "lists") {
    const n = db.ranked.length - db.unseen.length;
    area.innerHTML =
      heading(
        "榜单交集",
        db.lists.length +
          " 份片单收录 " +
          db.ranked.length +
          " 部，已看 " +
          n +
          " 部。可跨分类选择，查看共同收录的电影。"
      ) +
      '<div class="categories" role="group" aria-label="片单分类">' +
      Object.entries(categories)
        .map(
          ([group, name]) =>
            '<button data-group="' + group + '" aria-pressed="' + (group === ui.group) + '">' + name + "</button>"
        )
        .join("") +
      "</div>" +
      '<div class="list-grid">' +
      listChoices()
        .map(
          (l) =>
            '<button class="list-box" aria-pressed="' +
            ui.selected.includes(l.id) +
            '" data-list="' +
            l.id +
            '">' +
            '<span class="box-name">' +
            esc(shortNames[l.id] || l.name) +
            "<i>" +
            icon("check", 14) +
            "</i></span>" +
            '<span class="box-numbers">' +
            esc(l.edition) +
            "<b>" +
            l.seen +
            " <small>/ " +
            l.size +
            "</small></b></span>" +
            '<span class="track"><i style="width:' +
            (100 * l.seen) / l.size +
            '%"></i></span></button>'
        )
        .join("") +
      "</div>" +
      '<div class="choice-line"><span>' +
      (ui.selected.length ? "已选 " + ui.selected.length + " 份" : "当前统计 " + chosenLists().length + " 份片单") +
      "</span>" +
      (ui.selected.length ? '<button data-action="allLists">清除选择</button>' : "") +
      '<button data-action="about">榜单来源 ' +
      icon("external", 14) +
      "</button></div>";
    return;
  }
  if (ui.page === "discover") {
    const id = inspiration && key(inspiration);
    const still = id && (customArt[id] || (Object.hasOwn(art, id) && "stills/" + id));
    const image = still ? "./art/" + still + ".webp" : id && !covers.has(id) ? "./p/" + id + ".webp" : "";
    const caption = inspiration ? "《" + esc(inspiration.title) + "》" : "";
    const link = seed ? "#discover" : "#discover?from=" + id;
    area.innerHTML =
      '<section class="recs">' +
      (image ? '<img class="recs-still" alt="" src="' + image + '">' : "") +
      '<div class="rec-copy">' +
      heading(
        seed ? "相似影片" : "未看推荐",
        seed
          ? "从" + caption + "出发，寻找导演、年代或风格相近的作品。"
          : "结合你的 " + db.watched.filter((f) => f.stars).length + " 条评分，每次新选 12 部。"
      ) +
      '<div class="rec-actions"><button class="primary" data-action="shuffle">' +
      icon("shuffle", 18) +
      '换一批</button><button class="pick-one" data-action="random">' +
      icon("play", 15) +
      "今晚看什么</button></div></div>" +
      (inspiration
        ? '<a class="trail" href="' +
          link +
          '">' +
          (seed ? "回到未看推荐" : "<span>从" + caption + "出发</span>") +
          icon("arrow", 16) +
          "</a>"
        : "") +
      "</section>";
    return;
  }
  area.innerHTML = heading("我的想看", "在影片详情中加入想看。清单仅保存在当前浏览器，不会改动豆瓣记录。");
}
const select = (field, title, options, chosen = "", extra = "") =>
  '<label class="select ' +
  extra +
  '">' +
  (field === "sort" ? icon("sort", 17) : "") +
  '<select aria-label="' +
  title +
  '" data-field="' +
  field +
  '">' +
  options
    .map(
      ([value, label]) =>
        '<option value="' +
        esc(value) +
        '" ' +
        (String(value) === chosen ? "selected" : "") +
        ">" +
        esc(label) +
        "</option>"
    )
    .join("") +
  "</select>" +
  icon("down", 14) +
  "</label>";
function filters() {
  const archive = ui.page === "archive";
  const items = archive ? db.watched : db.ranked;
  function menu(k, title, values, format = String) {
    return select(k, title, [["", title], ...values.map((v) => [v, format(v)])], ui.filters[k] || "");
  }
  const names = (access) => counts(items.flatMap(access)).map(([v]) => v);
  const toggle = (field, label) =>
    '<button data-toggle="' + field + '" aria-pressed="' + !!ui.filters[field] + '">' + label + "</button>";
  return (
    '<div class="extras"><label class="local-search">' +
    icon("search", 16) +
    '<input id="narrow" type="search" placeholder="在结果中搜索…" aria-label="在结果中搜索" value="' +
    esc(ui.q) +
    '"></label>' +
    menu(
      "genre",
      "全部类型",
      names((f) => f.genres)
    ) +
    menu(
      "country",
      "全部地区",
      names((f) => f.countries)
    ) +
    menu(
      "decade",
      "上映年代",
      names(decade).sort((a, b) => b - a),
      (n) => n + " 年代"
    ) +
    (archive
      ? menu(
          "year",
          "标记年份",
          names((f) => f.date.slice(0, 4))
            .sort()
            .reverse(),
          (v) => v + " 年"
        ) +
        menu("director", "全部导演", names(directors)) +
        toggle("note", "有短评")
      : "") +
    (ui.page === "discover"
      ? toggle("related", "高分导演") + toggle("unfamiliar", "没看过的导演") + toggle("multi", "多榜收录")
      : "") +
    '<button data-action="reset" class="clear">重置筛选</button></div>'
  );
}
function toolbar() {
  const archive = ui.page === "archive";
  const lists = ui.page === "lists";
  const discover = ui.page === "discover";
  const single = lists && ui.selected.length === 1 ? db.lists.find((l) => l.id === ui.selected[0]) : null;
  const sorting = archive
    ? [
        ["recent", "最近标记"],
        ["oldest", "最早标记"],
        ["rating", "我的评分"],
      ]
    : [
        ...(discover ? [["match", "为我推荐"]] : ui.page === "saved" ? [["added", "最近加入"]] : []),
        ["hits", single ? (single.unranked ? "片单顺序" : single.ranked ? "榜单排名" : "评选年份") : "收录最多"],
      ];
  sorting.push(["year", "上映最晚"], ["early", "上映最早"], ["name", "按片名"]);
  const count = Object.keys(ui.filters).filter((k) => ui.filters[k] && k !== "stars").length;
  const total = chosenLists().length;
  const thresholds = Array.from({ length: total }, (_, i) => [
    i + 1,
    i === 0 ? "任一收录" : i + 1 === total ? "全部共同收录" : "至少 " + (i + 1) + " 榜",
  ]);
  return (
    '<div class="toolbar"><h2>' +
    (archive ? "观影记录" : lists ? "收录影片" : discover ? "为你挑选" : "待看影片") +
    ' <span id="total" aria-live="polite"></span></h2>' +
    '<div class="tools">' +
    (archive
      ? select(
          "stars",
          "全部评分",
          [["", "全部评分"], ...[5, 4, 3, 2, 1].map((n) => [n, n + " 星"])],
          ui.filters.stars || ""
        )
      : "") +
    (lists
      ? (single ? "" : select("threshold", "共同收录", thresholds, ui.threshold)) +
        select(
          "status",
          "观看状态",
          [
            ["", "全部状态"],
            ["unseen", "只看未看"],
            ["seen", "只看已看"],
          ],
          ui.status
        )
      : "") +
    '<button class="filters" data-action="expand" aria-expanded="' +
    ui.expanded +
    '">' +
    icon("filter", 18) +
    " 筛选" +
    (count ? " (" + count + ")" : "") +
    "</button>" +
    select("sort", "排序", sorting, ui.sort, "sorting") +
    '<div class="layout">' +
    ["grid", "rows"]
      .map(
        (l, i) =>
          '<button aria-pressed="' +
          (ui.layout === l) +
          '" data-layout="' +
          l +
          '" aria-label="' +
          (i ? "列表视图" : "海报视图") +
          '">' +
          icon(l, 20) +
          "</button>"
      )
      .join("") +
    "</div></div></div>" +
    (ui.expanded
      ? filters()
      : ui.q
        ? '<button class="active-search" data-action="clearQuery">搜索 · ' + esc(ui.q) + icon("close", 14) + "</button>"
        : "")
  );
}
function poster(f, lazy = true) {
  const id = key(f);
  const art =
    '<span aria-hidden="true" class="type-cover tone' +
    (Number(id.slice(-1)) % 5) +
    '"><small>留影室</small><b>' +
    esc(f.title) +
    "</b><em>" +
    esc(f.year) +
    "</em></span>";
  return (
    art +
    (covers.has(id)
      ? ""
      : "<img " + (lazy ? 'loading="lazy"' : "") + ' decoding="async" alt="" src="./p/' + id + '.webp">')
  );
}
function labelFor(f) {
  if (ui.page === "lists" && ui.selected.length === 1) {
    const l = db.lists.find((l) => l.id === ui.selected[0]);
    return l.unranked ? "入选" : (l.ranked ? "#" : "") + f.lists[l.id];
  }
  return f.hits + " 榜";
}
function card(f, index) {
  const id = key(f);
  const archive = ui.page === "archive";
  const text = archive
    ? f.note
    : ui.page === "discover"
      ? f.reason
      : db.lists
          .filter((l) => f.lists[l.id] && (ui.page !== "lists" || chosenLists().includes(l.id)))
          .map((l) => l.name)
          .join(" · ");
  return (
    '<article class="film"><button data-film="' +
    id +
    '" aria-label="查看' +
    esc(f.title) +
    '详情">' +
    '<div class="poster">' +
    poster(f, index >= 6) +
    (!archive && f.hits ? '<span class="label">' + labelFor(f) + "</span>" : "") +
    (f.date && !archive ? '<span class="watched">' + icon("check", 13) + " 已看</span>" : "") +
    (f.note && archive ? '<span class="noted" title="有短评">' + icon("note", 15) + "</span>" : "") +
    "</div>" +
    '<div class="description"><div class="film-name"><h3>' +
    esc(f.title) +
    "</h3><span>" +
    esc(f.year) +
    "</span></div>" +
    '<p class="credit-line">' +
    esc([f.original, f.director].filter(Boolean).join("　/　")) +
    "</p>" +
    (f.date ? '<div class="rating">' + goldStars(f.stars) + "<time>" + dotDate(f.date) + "</time></div>" : "") +
    (text ? '<p class="snippet">' + esc(text) + "</p>" : "") +
    "</div></button>" +
    (!f.date ? bookmarkButton(id, true) : "") +
    "</article>"
  );
}
function bookmarkButton(id, small = false) {
  const active = saved.includes(id);
  const label = active ? "移出想看" : "加入想看";
  return (
    '<button data-save="' +
    id +
    '" aria-pressed="' +
    active +
    '" title="' +
    label +
    '" aria-label="' +
    label +
    '" class="' +
    (small ? "save" : "primary") +
    '">' +
    icon(small ? "bookmark" : active ? "check" : "plus", 18) +
    (small ? "" : active ? "已加入想看" : label) +
    "</button>"
  );
}
function empty() {
  return ui.page === "saved" && !saved.length
    ? '<div class="empty">还没有加入想看的影片<a href="#discover">去挑一部 ' + icon("arrow", 16) + "</a></div>"
    : '<div class="empty">没有符合条件的影片<button data-action="reset">重置筛选</button></div>';
}
function paint() {
  renderIntro();
  $("#controls").innerHTML = ui.page === "stats" ? "" : toolbar();
  if (ui.page === "stats") {
    $("#results").innerHTML = "";
    return;
  }
  results();
}
function results() {
  const films = visibleFilms();
  $("#total").textContent = films.length;
  const visible = films.slice(0, ui.limit);
  if (ui.page === "discover" && !ui.q && ui.sort === "match") recordShown(visible.slice(-BATCH));
  $("#results").className = ui.page;
  $("#results").innerHTML = films.length
    ? '<div class="films ' +
      ui.layout +
      '">' +
      visible.map(card).join("") +
      "</div>" +
      (films.length > ui.limit
        ? '<button data-action="more" class="load">加载更多 <span>' +
          ui.limit +
          " / " +
          films.length +
          "</span>" +
          icon("down", 15) +
          "</button>"
        : "")
    : empty();
  if (ui.page === "discover" && films.length > 1) {
    const more = $("#results .load");
    if (more)
      more.insertAdjacentHTML(
        "beforebegin",
        '<button class="load next-batch" data-action="shuffle">' + icon("shuffle", 17) + "换一批</button>"
      );
    else if (seed && films.length <= BATCH)
      $("#results").insertAdjacentHTML("beforeend", '<a class="load" href="#discover">回到未看推荐</a>');
  }
}

function statistics() {
  const films = db.watched;
  const withNotes = films.filter((f) => f.note).length;
  const fives = films.filter((f) => f.stars === 5).length;
  const seen = db.ranked.length - db.unseen.length;
  const yearCounts = counts(films.map((f) => f.date.slice(0, 4))).sort();
  const yearlyMax = Math.max(...yearCounts.map(([, n]) => n));
  const chart = yearCounts
    .map(
      ([y, n]) =>
        '<a href="#archive?year=' +
        y +
        '" style="--h:' +
        (70 * n) / yearlyMax +
        '%"><span>' +
        n +
        "</span><i></i>" +
        y +
        "</a>"
    )
    .join("");
  const panel = (title, key, values, fn = String) =>
    "<section><h2>" +
    title +
    "</h2>" +
    values
      .map(
        ([v, n]) =>
          '<a class="stat-row" href="#archive?' +
          key +
          "=" +
          encodeURIComponent(v) +
          '"><span>' +
          esc(fn(v)) +
          "</span>" +
          '<i class="track"><i style="width:' +
          (100 * n) / values[0][1] +
          '%"></i></i><b>' +
          n +
          "</b></a>"
      )
      .join("") +
    "</section>";
  return (
    heading(
      "观影统计",
      dotDate(films.at(-1).date) + " — " + dotDate(films[0].date) + "　按豆瓣标记日期统计。点击数据查看对应影片。"
    ) +
    '<div class="numbers">' +
    [
      [films.length, "看过", "#archive"],
      [fives, "五星私藏", "#archive?stars=5"],
      [withNotes, "条短评", "#archive?note=1"],
      [seen, "榜单影片", "#lists?status=seen"],
    ]
      .map(
        ([n, title, link]) =>
          '<a href="' + link + '"><strong>' + n + "</strong>" + title + icon("external", 15) + "</a>"
      )
      .join("") +
    "</div>" +
    '<div class="timeline"><h2>每年看过</h2><div>' +
    chart +
    '</div></div><div class="charts">' +
    panel("个人评分", "stars", counts(films.map((f) => f.stars)), (v) => v + " 星") +
    panel("常看导演", "director", counts(films.flatMap(directors)).slice(0, 6)) +
    panel("影片类型", "genre", counts(films.flatMap((f) => f.genres)).slice(0, 8)) +
    panel("制片地区", "country", counts(films.flatMap((f) => f.countries)).slice(0, 8)) +
    '</div><p class="muted">同一影片可包含多名导演、多个类型和制片地区，各项分别计入。</p>'
  );
}
const closeButton = '<button class="close" aria-label="关闭" data-action="close">' + icon("close") + "</button>";
function showDetail(html, label) {
  const d = $("#detail");
  d.setAttribute("aria-label", label);
  d.innerHTML = closeButton + html;
  if (!d.open) d.showModal();
  d.scrollTop = 0;
  $(".close", d).focus({ preventScroll: true });
}
function filmDetails(id) {
  const f = (ui.page === "discover" && seed && edition.find((x) => key(x) === id)) || db.byId.get(id);
  if (!f) return;
  const matches = db.lists.filter((l) => f.lists[l.id]);
  const meta = [f.year, ...f.genres, f.runtime].filter(Boolean);
  const fields = [
    ["导演", f.director],
    ["地区", f.countries.join(" / ")],
    ["主演", f.cast?.join(" / ")],
  ];
  const ranks = matches
    .map(
      (l) =>
        '<button data-single="' +
        esc(l.id) +
        '">' +
        esc(l.name) +
        "<b>" +
        (l.unranked ? "入选" : (l.ranked ? "#" : "") + f.lists[l.id]) +
        icon("right", 14) +
        "</b></button>"
    )
    .join("");
  showDetail(
    '<div class="movie-page"><div class="facts"><div class="poster">' +
      poster(f, false) +
      "</div><div>" +
      "<h2>" +
      esc(f.title) +
      '</h2><p class="alt">' +
      esc(f.original !== f.title ? f.original : "") +
      "</p>" +
      '<p class="meta">' +
      esc(meta.join("  ·  ")) +
      "</p><dl>" +
      fields
        .filter((x) => x[1])
        .map(([a, b]) => "<dt>" + a + "</dt><dd>" + esc(b) + "</dd>")
        .join("") +
      "</dl>" +
      (f.date
        ? '<p class="seen">' + goldStars(f.stars) + "<span>" + dotDate(f.date) + " 看过</span></p>"
        : bookmarkButton(id)) +
      "</div></div>" +
      (f.note ? '<section><h3>我的短评</h3><p class="review">' + esc(f.note) + "</p></section>" : "") +
      (f.date && trailFor(f, db.unseen).length
        ? '<a class="out similar" href="#discover?from=' + key(f) + '">找相似影片 ' + icon("arrow", 16) + "</a>"
        : "") +
      (!f.date && f.explanation
        ? '<section><h3>推荐理由</h3><p class="review">' +
          esc(f.explanation) +
          (f.hits > 1 ? "共有 " + f.hits + " 份榜单收录。" : "") +
          "</p>" +
          (f.related
            ? '<button data-film="' +
              f.related +
              '" class="out">查看《' +
              esc(db.byId.get(f.related).title) +
              "》的记录 " +
              icon("arrow", 16) +
              "</button>"
            : "") +
          "</section>"
        : "") +
      (ranks ? '<section class="ranks"><h3>榜单收录 · ' + matches.length + "</h3>" + ranks + "</section>" : "") +
      '<div class="bottom">' +
      outside(pageLink(f), f.douban ? "在豆瓣查看" : "在 IMDb 查看") +
      "</div></div>",
    f.title
  );
}
function about() {
  const hidden = source.total - source.films.length;
  showDetail(
    '<div class="about"><h2>关于本馆</h2><p>policat 的私人电影收藏馆 · ' +
      dotDate(source.updated) +
      " 更新</p>" +
      "<p>" +
      outside(profileLink, "豆瓣「看过」") +
      " 显示 " +
      source.total +
      " 条，其中 " +
      source.films.length +
      " 条可公开读取。" +
      (hidden ? "另有 " + hidden + " 条未在分页中展示，不计入统计。" : "") +
      "每天自动核对公开观影记录，包括旧片改分。标记时间、个人评分与短评来自豆瓣。所有「未看」均指未出现在这份公开快照中。</p>" +
      "<h3>榜单与片单</h3><p>按影片编号匹配。榜单保留并列名次，年度评选以年份标记。导演个人片单只标注是否入选。同一影片在一份榜单中只计一次。</p>" +
      db.lists
        .map(
          (l) =>
            '<div class="citation"><div class="source">' +
            outside(l.url, l.name) +
            "<span>" +
            esc(l.edition) +
            " · " +
            l.size +
            " 部</span></div>" +
            (l.note ? "<small>" + esc(l.note) + "</small>" : "") +
            (l.snapshot ? outside(l.snapshot, "收录版本") : "") +
            "</div>"
        )
        .join("") +
      "<h3>推荐依据</h3><p>以你的平均分为基准，比较同导演、类型、地区、年代和片单的评分，也会考虑这些特征的组合。近期评分权重略高，低分会减少相似推荐，样本少的偏好影响较小。榜单名次和收录次数只作补充。</p>" +
      "<p>每次进入未看推荐或点「换一批」，都会从未看影片里重新挑选，尽量避开最近展示的 96 部，同一批也会错开导演和年代。「今晚看什么」从本批中抽一部。想看清单和推荐浏览记录仅存于当前浏览器。</p>" +
      "<p>灵感来自 " +
      outside("https://www.jimmyweber.com/lists", "Lists, Targets & Types") +
      "。海报和剧照来自豆瓣、TheTVDB、TMDB、Cinemeta 及 GentextS6 电影海报数据集，版权归原权利人所有。</p></div>",
    "关于本馆"
  );
}
function finder() {
  const d = $("#finder");
  d.innerHTML =
    '<div class="field">' +
    icon("search", 22) +
    '<input id="query" type="search" aria-label="搜索全馆" placeholder="搜索片名、导演、演员或短评…" autocomplete="off">' +
    closeButton +
    '</div><div id="found"></div>';
  d.showModal();
  const input = $("#query", d);
  input.focus();
  input.oninput = () => find(input.value);
  input.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) $("#found button[data-film]")?.click();
  };
  find("");
}
function find(q, limit = 24) {
  const value = normalize(q);
  const films = value
    ? search(db.all, q).sort(
        (a, b) => Number(normalize(b.title).includes(value)) - Number(normalize(a.title).includes(value))
      )
    : db.watched.slice(0, 6);
  $("#found").innerHTML =
    "<p>" +
    (value ? "找到 " + films.length + " 部影片" : "最近标记") +
    "</p>" +
    films
      .slice(0, limit)
      .map(
        (f) =>
          '<button data-film="' +
          key(f) +
          '"><span class="poster">' +
          poster(f) +
          "</span>" +
          '<span class="search-info"><strong>' +
          esc(f.title) +
          "</strong><small>" +
          esc([f.year, f.director].filter(Boolean).join(" · ")) +
          "</small></span>" +
          (f.date ? goldStars(f.stars) : "<small>未看</small>") +
          "</button>"
      )
      .join("") +
    (films.length > limit ? '<button data-action="findMore" data-limit="' + (limit + 24) + '">查看更多</button>' : "");
}
function updateBookmark() {
  $(".bookmark").classList.toggle("filled", saved.length > 0);
  $(".bookmark").title = "我的想看 · " + saved.length;
  $(".bookmark").setAttribute("aria-label", $(".bookmark").title);
}
function saveFilm(id) {
  const wasSaved = saved.includes(id);
  const next = wasSaved ? saved.filter((v) => v !== id) : [id, ...saved];
  try {
    localStorage.setItem(STORAGE, JSON.stringify(next));
  } catch {
    toast("当前浏览器无法保存想看清单");
    return;
  }
  saved = next;
  updateBookmark();
  $$('[data-save="' + id + '"]').forEach((btn) => {
    const focused = btn === document.activeElement;
    const tmp = document.createElement("div");
    tmp.innerHTML = bookmarkButton(id, btn.classList.contains("save"));
    const replacement = tmp.firstElementChild;
    btn.replaceWith(replacement);
    if (focused) replacement.focus({ preventScroll: true });
  });
  if (ui.page === "saved") results();
  if (!$("#detail").open) toast(wasSaved ? "已移出想看" : "已加入想看");
}
// Preserve the list comparison across reloads without adding a history
// entry for every checkbox. Never put full-text searches in the address.
function refresh() {
  ui.limit = ui.page === "discover" ? BATCH : SHELF_SIZE;
  if (ui.page === "lists" || ui.page === "archive") {
    const query = new URLSearchParams();
    if (ui.page === "lists") {
      if (ui.selected.length) query.set("list", ui.selected.join(","));
      if (ui.group !== "all") query.set("group", ui.group);
      if (ui.status) query.set("status", ui.status);
      if (+ui.threshold > 1) query.set("min", ui.threshold);
    } else {
      for (const [key, value] of Object.entries(ui.filters)) if (value) query.set(key, value);
    }
    const next = "#" + ui.page + (query.toString() ? "?" + query : "");
    if (next !== location.hash) history.replaceState(null, "", next);
  }
  paint();
}
const actions = {
  playback: () => spotlight?.toggle(),
  next: () => spotlight?.step(1),
  previous: () => spotlight?.step(-1),
  more: () => {
    const before = ui.limit;
    ui.limit += ui.page === "discover" ? BATCH : SHELF_SIZE;
    results();
    $$(".film>button[data-film]")[before]?.focus({ preventScroll: true });
  },
  up: () => window.scrollTo(0, 0),
  expand: () => {
    ui.expanded = !ui.expanded;
    $("#controls").innerHTML = toolbar();
    $("[data-action=expand]").focus({ preventScroll: true });
  },
  clearQuery: () => {
    ui.q = "";
    refresh();
  },
  allLists: () => {
    ui.selected = [];
    ui.threshold = "1";
    refresh();
  },
  reset: () => {
    clearFilters();
    ui.group = "all";
    ui.selected = [];
    refresh();
  },
  about,
  search: finder,
  findMore: (el) => find($("#query").value, +el.dataset.limit),
  close: (el) => el.closest("dialog").close(),
  shuffle: (el) => {
    const fromBottom = el.classList.contains("next-batch");
    const previous = visibleFilms().slice(0, BATCH);
    if (!previous.length) return toast("当前筛选没有结果，请调整条件");
    if (previous.length === 1) return toast("只找到一部，请放宽筛选条件");
    recordShown(previous);
    ui.sort = "match";
    curate();
    refresh();
    if (fromBottom) $("#shelf").scrollIntoView();
    $("[data-action=shuffle]").focus({ preventScroll: true });
  },
  random: () => {
    const batch = visibleFilms().slice(0, BATCH);
    let options = batch.filter((f) => !drawn.includes(key(f)));
    if (!options.length) {
      options = batch.length > 1 ? batch.filter((f) => key(f) !== drawn.at(-1)) : batch;
      drawn = [];
    }
    if (options.length) {
      const id = key(options[Math.floor(Math.random() * options.length)]);
      drawn.push(id);
      filmDetails(id);
    } else toast("当前筛选没有结果，请调整条件");
  },
};

document.addEventListener("click", (e) => {
  if (e.target.matches("dialog")) {
    const box = e.target.getBoundingClientRect();
    if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom)
      e.target.close();
    return;
  }
  const el = e.target.closest("button,a");
  if (!el || !db) return;
  const d = el.dataset;
  if (el.matches(".skip")) {
    e.preventDefault();
    $("#shelf").focus();
    $("#shelf").scrollIntoView();
    return;
  }
  if (d.film) filmDetails(d.film);
  else if (d.save) saveFilm(d.save);
  else if (d.single) jump("#lists?list=" + d.single);
  else if (d.group) {
    ui.group = d.group;
    if (!ui.selected.length) ui.threshold = "1";
    refresh();
    elFocusGroup(d.group);
  } else if (d.list) {
    const all = !ui.selected.length || +ui.threshold === ui.selected.length;
    const selected = new Set(ui.selected);
    selected.has(d.list) ? selected.delete(d.list) : selected.add(d.list);
    ui.selected = [...selected];
    ui.threshold = ui.selected.length ? String(all ? selected.size : Math.min(+ui.threshold, selected.size)) : "1";
    refresh();
    const again = $('[data-list="' + d.list + '"]');
    if (again) again.focus({ preventScroll: true });
    else elFocusGroup(ui.group);
  } else if (d.layout) {
    ui.layout = d.layout;
    paint();
  } else if (d.toggle) {
    ui.filters[d.toggle] = !ui.filters[d.toggle];
    if (ui.filters[d.toggle] && d.toggle === "unfamiliar") ui.filters.related = false;
    if (ui.filters[d.toggle] && d.toggle === "related") ui.filters.unfamiliar = false;
    refresh();
  } else if (d.action) actions[d.action]?.(el);
  else if (el.matches('a[href^="#"]') && el.hash === location.hash) navigate();
});
document.addEventListener("input", (e) => {
  if (e.target.id === "narrow") {
    ui.q = e.target.value;
    ui.limit = ui.page === "discover" ? BATCH : SHELF_SIZE;
    results();
  }
});
document.addEventListener("change", (e) => {
  const field = e.target.dataset.field;
  if (!field) return;
  if (["sort", "threshold", "status"].includes(field)) ui[field] = e.target.value;
  else ui.filters[field] = e.target.value;
  refresh();
  $('[data-field="' + field + '"]')?.focus({ preventScroll: true });
});
document.addEventListener(
  "error",
  (e) => {
    if (e.target.matches?.(".poster img")) e.target.remove();
  },
  true
);
document.addEventListener("keydown", (e) => {
  if (!db || e.metaKey || e.ctrlKey || e.altKey || $("dialog[open]") || e.target.matches("select,input,textarea"))
    return;
  if (e.key === "/") {
    e.preventDefault();
    finder();
  }
  if (ui.page === "archive" && spotlight && $("#feature").getBoundingClientRect().bottom > 150) {
    if (e.key === "ArrowRight") actions.next();
    if (e.key === "ArrowLeft") actions.previous();
  }
});
let startX, startY;
$("#feature").addEventListener(
  "touchstart",
  (e) => {
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
  },
  { passive: true }
);
$("#feature").addEventListener("touchend", (e) => {
  const dx = e.changedTouches[0].clientX - startX;
  const dy = e.changedTouches[0].clientY - startY;
  if (spotlight && Math.abs(dx) > 55 && Math.abs(dx) > 1.6 * Math.abs(dy)) dx < 0 ? actions.next() : actions.previous();
});
start().catch((err) => {
  console.error(err);
  $("#results").innerHTML =
    '<p class="empty">影库暂时无法加载，请检查连接后刷新页面。<a href="' + profileLink + '">前往豆瓣记录</a></p>';
});
