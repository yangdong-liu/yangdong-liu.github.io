// Every five-star entry participates, including new films without a widescreen still.
export function shuffledFavorites(watched, last = "") {
  const reel = watched.filter((film) => film.stars === 5);
  for (let i = reel.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [reel[i], reel[j]] = [reel[j], reel[i]];
  }
  if (reel.length > 1 && reel[0].douban === last) {
    const j = 1 + Math.floor(Math.random() * (reel.length - 1));
    [reel[0], reel[j]] = [reel[j], reel[0]];
  }
  return reel;
}

const interval = 10000;
export const customArt = {
  1302061: "paris",
  2222996: "walking",
  1361276: "eight",
  35902857: "perfect",
  26683290: "name",
};

// Alternate display titles for the marquee. The record retains Douban's original-language title.
const alternate = {
  37116612: "The World of Love",
  2072153: "Battles Without Honor and Humanity: Final Episode",
  36044640: "Remembering Every Night",
  1300738: "Samurai Rebellion",
  4832288: "I Wish",
  36890035: "By the Stream",
  37040125: "Teki Cometh",
  36809928: "Doraemon: Nobita’s Art World Tales",
  1304665: "Cure",
  35743103: "The Novelist’s Film",
  1294615: "The Hunters",
  1295759: "The Travelling Players",
  1293414: "Center Stage",
  36684858: "All About Suomi",
  1292340: "Like Asura",
  26550176: "Happy Hour",
  1295399: "Seven Samurai",
  1296798: "Typhoon Club",
  1291556: "Nostalghia",
  25934339: "The Postman’s White Nights",
  1303521: "Close-Up",
  1401240: "Moving",
  36135198: "All the Long Nights",
  1294573: "Ulysses’ Gaze",
  1308807: "Howl’s Moving Castle",
  6006335: "Robo-G",
  1298063: "Good Morning",
  26683290: "Your Name.",
  1304476: "A Confucian Confusion",
  26925611: "The Boy and the Heron",
  1845757: "Something Like It",
  2567646: "Evangelion: 2.0 You Can (Not) Advance",
  36015057: "Walk Up",
  26848504: "What a Wonderful Family! 2",
  1291850: "Platform",
  1291851: "Xiao Wu",
  1301359: "Waterboys",
  2361266: "Love Exposure",
  3073912: "Happy Flight",
  30463670: "Wild Tour",
  26969120: "And Your Bird Can Sing",
  26694988: "After the Storm",
  2222996: "Still Walking",
  1292337: "Nobody Knows",
  1291583: "Castle in the Sky",
  26020796: "What a Wonderful Family!",
  35727254: "Small, Slow but Steady",
  1296177: "Taste of Cherry",
  1303465: "Through the Olive Trees",
  35267208: "The Wandering Earth II",
  35360296: "Wheel of Fortune and Fantasy",
  1432669: "I Am Cuba",
  1293663: "High and Low",
  26935251: "Night Is Short, Walk On Girl",
  7152895: "The Kirishima Thing",
  6880497: "Key of Life",
  30292843: "Hit Me Anyone One More Time",
  1300299: "Memories of Murder",
  1432699: "Linda Linda Linda",
  1419479: "When a Woman Ascends the Stairs",
  26252157: "Ryuzo and the Seven Henchmen",
  1291561: "Spirited Away",
  1865703: "Paprika",
  1291879: "Rashomon",
  3660428: "Golden Slumber",
  24284844: "Airport 2013",
  1299436: "The Boys from Fengkuei",
  26266893: "The Wandering Earth",
  1304626: "Welcome Back, Mr. McDonald",
  30234315: "One Cut of the Dead",
  1305261: "The Terrorizers",
  2279152: "The Last Wizard of the Century",
  1292330: "Dust in the Wind",
  1862151: "Crazy Stone",
  27059130: "The Great Buddha+",
  1298898: "Running Out of Time",
  1307914: "Infernal Affairs",
  3742360: "Let the Bullets Fly",
  1291858: "Devils on the Doorstep",
  1291875: "In the Heat of the Sun",
  1292328: "Ashes of Time",
  1291999: "Chungking Express",
  1292329: "A Brighter Summer Day",
  1292434: "Yi Yi",
  26752088: "Dying to Survive",
  1291546: "Farewell My Concubine",
  26337866: "Kaili Blues",
  2303845: "The Assassin",
  26874505: "Life Is Fruity",
  1308741: "Waiting Alone",
};

export function createSpotlight(watched, art, { esc, icon, goldStars, dotDate }) {
  const feature = document.querySelector("#feature");
  const stage = feature.querySelector("#spotlight");
  const back = feature.querySelector(".backdrops");
  const pager = feature.querySelector(".pager");
  const toggle = pager.querySelector('[data-action="playback"]');
  const number = pager.querySelector("#frame");
  const lessMotion = matchMedia("(prefers-reduced-motion: reduce)");
  let last = "";
  try {
    last = sessionStorage.getItem("liuying:last");
  } catch {}
  const reel = shuffledFavorites(watched, last);
  if (!reel.length) {
    feature.hidden = true;
    return;
  }
  feature.classList.add("has-reel");
  let paused = lessMotion.matches;
  let current = 0,
    version = 0,
    timer,
    visible = false;
  pager.hidden = reel.length < 2;

  function schedule() {
    clearTimeout(timer);
    const running =
      !paused &&
      visible &&
      !document.hidden &&
      reel.length > 1 &&
      !document.querySelector("dialog[open]") &&
      !stage.querySelector(":focus-visible");
    stage.setAttribute("aria-live", running ? "off" : "polite");
    number.toggleAttribute("data-playing", running);
    if (running) timer = setTimeout(() => step(1), interval);
  }

  function controls() {
    const label = paused ? "开始自动轮播" : "暂停自动轮播";
    toggle.title = label;
    toggle.setAttribute("aria-label", label);
    toggle.innerHTML = icon(paused ? "play" : "pause", 16);
    schedule();
  }

  async function display(index) {
    const token = ++version;
    clearTimeout(timer);
    const film = reel[index];
    const id = film.douban;
    const preset = customArt[id];
    const img = new Image();
    img.alt = "";
    img.fetchPriority = "high";
    const full = preset || Object.hasOwn(art, id);
    let image;
    if (full) {
      img.className = preset || "still";
      img.src = "./art/" + (preset || "stills/" + id) + ".webp";
      if (!preset) img.style.setProperty("--focus", art[id] + "%");
      try {
        await img.decode();
        image = img;
      } catch {}
    }
    if (!image) {
      // Use a framed poster on a colour wash for entries without a suitable still.
      image = document.createElement("div");
      image.className = "poster-scene";
      image.style.setProperty("--cover", "url(./p/" + id + ".webp)");
      img.className = "";
      img.src = "./p/" + id + ".webp";
      image.append(img);
      try {
        await img.decode();
      } catch {
        img.remove();
      }
    }
    if (token !== version) return;
    try {
      sessionStorage.setItem("liuying:last", id);
    } catch {}
    const previous = back.lastElementChild;
    back.append(image);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        image.classList.add("visible");
        previous?.classList.remove("visible");
        if (previous) setTimeout(() => previous.remove(), 600);
      })
    );
    const intl = alternate[id] || film.original;
    const runtime = film.runtime.split("(")[0].replace(/\s*分钟/, " 分钟");
    const note = film.note.length > 32 ? film.note.split("；")[0] : film.note;
    const caption =
      note || [dotDate(film.date) + " 看过", film.genres.slice(0, 3).join(" / ")].filter(Boolean).join("　·　");
    const units = Array.from(film.title).reduce((sum, ch) => sum + (/[0-9a-zA-Z]/.test(ch) ? 0.62 : 1), 0);
    const split = units > 9.5 && film.title.includes("：");
    const heading = split ? esc(film.title).replace("：", "：<br>") : esc(film.title);
    const cols = split
      ? Math.max(film.title.indexOf("：") + 1, film.title.length - film.title.indexOf("：") - 1)
      : units > 9.5
        ? Math.ceil(units / 2) + 0.75
        : units;
    stage.style.setProperty("--title-size", 94 / cols + "cqw");
    stage.style.setProperty("--alt-size", 166 / Math.max(intl.length, 1) + "cqw");
    stage.innerHTML =
      '<div class="kicker"><i></i> 五星私藏 <span>SPOTLIGHT</span></div>' +
      '<h1><button data-film="' +
      id +
      '" aria-label="查看' +
      esc(film.title) +
      '详情">' +
      heading +
      "</button></h1>" +
      '<p class="international">' +
      esc(intl) +
      "</p>" +
      '<div class="credits">' +
      film.year +
      '<b>·</b><span class="director">' +
      esc(film.director) +
      "</span><b>·</b>" +
      esc(runtime) +
      "<i></i>" +
      goldStars(film.stars) +
      "</div>" +
      '<p class="caption">' +
      esc(caption) +
      "</p>" +
      '<button data-film="' +
      id +
      '" class="more-info">影片详情 ' +
      icon("arrow", 17) +
      "</button>";
    number.innerHTML = "<strong>" + String(index + 1).padStart(2, "0") + "</strong><i></i>" + reel.length;
    schedule();
  }
  function step(offset) {
    current = (current + offset + reel.length) % reel.length;
    display(current);
  }
  function setPaused(value) {
    paused = value;
    controls();
  }
  new IntersectionObserver(
    ([entry]) => {
      visible = entry.isIntersecting && entry.intersectionRatio >= 0.25;
      schedule();
    },
    { threshold: [0, 0.25] }
  ).observe(feature);
  document.addEventListener("visibilitychange", schedule);
  document.querySelectorAll("dialog").forEach((dialog) => {
    new MutationObserver(schedule).observe(dialog, { attributes: true, attributeFilter: ["open"] });
  });
  stage.addEventListener("focusin", schedule);
  stage.addEventListener("focusout", () => queueMicrotask(schedule));
  lessMotion.addEventListener("change", (event) => setPaused(event.matches));
  feature.style.setProperty("--duration", interval + "ms");
  controls();
  display(0);
  return { step, toggle: () => setPaused(!paused) };
}
