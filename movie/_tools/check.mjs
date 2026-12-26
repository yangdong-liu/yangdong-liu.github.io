// Run with Node.js 22. This checks the offline data, artwork and UI calculations.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { shuffledFavorites, customArt } from "../spotlight.js";
import { buildLibrary, key, intersect, search } from "../library.js";

const root = new URL("../", import.meta.url);
const read = (name) => JSON.parse(readFileSync(new URL("data/" + name + ".json", root), "utf8"));
const snapshot = read("watched"),
  catalog = read("lists");
const db = buildLibrary(snapshot, catalog);
const watched = new Set(snapshot.films.map(key));
assert.equal(watched.size, snapshot.films.length);
assert.ok(snapshot.total >= watched.size);
assert.ok(
  db.watched.every(
    (f, i) =>
      /^\d{4}-\d{2}-\d{2}$/.test(f.date) &&
      f.stars >= 0 &&
      f.stars <= 5 &&
      (!i || db.watched[i - 1].date >= f.date) &&
      !/\d{4}-\d\d/.test(f.director)
  )
);
for (const f of db.unseen) {
  assert.ok(!watched.has(key(f)));
  assert.ok(Number.isFinite(f.score) && f.reason);
  if (f.related) assert.ok(db.byId.get(f.related)?.stars >= 4);
}
const keys = new Set(db.byId.keys());
const posters = new Set(
  readdirSync(new URL("p/", root))
    .filter((n) => n.endsWith(".webp"))
    .map((s) => s.slice(0, -5))
);
assert.deepEqual(read("missing"), [...keys].filter((k) => !posters.has(k)).sort());
for (const f of db.lists) {
  const movies = catalog.films.filter((m) => m.lists[f.id]);
  assert.equal(f.seen, movies.filter((m) => watched.has(key(m))).length);
  assert.equal(f.size, movies.length);
  assert.equal(f.size, catalog.lists.find((l) => l.id === f.id).size);
}
for (const list of db.lists) {
  for (const other of db.lists) {
    if (list.id === other.id) continue;
    const ids = [list.id, other.id];
    const members = catalog.films.filter((f) => ids.every((id) => f.lists[id]));
    const results = intersect(db.ranked, ids, 2, "unseen");
    assert.deepEqual(
      results.map(key),
      members.map(key).filter((id) => !watched.has(id))
    );
    assert.ok(results.every((f) => f.hits === 2));
  }
}
for (const f of db.watched.slice(0, 25)) assert.ok(search(db.all, f.title).includes(f));
console.log(
  "Validated",
  db.watched.length,
  "public entries,",
  db.lists.length,
  "lists,",
  db.ranked.length,
  "unique listed films,",
  db.unseen.length,
  "unseen,",
  read("missing").length,
  "missing covers."
);

const favorites = db.watched.filter((f) => f.stars === 5);
const reel = shuffledFavorites(db.watched);
assert.deepEqual(reel.map(key).sort(), favorites.map(key).sort());
if (reel.length > 1) assert.notEqual(shuffledFavorites(db.watched, key(reel[0]))[0].douban, key(reel[0]));
const art = read("stills");
const available = new Set(readdirSync(new URL("art/stills/", root)));
for (const [id, position] of Object.entries(art)) {
  assert.ok(available.has(id + ".webp") && position >= 0 && position <= 100);
}
for (const file of Object.values(customArt)) assert.ok(readdirSync(new URL("art/", root)).includes(file + ".webp"));
console.log(
  reel.length,
  "five-star films,",
  reel.filter((f) => art[key(f)] !== undefined || customArt[key(f)]).length,
  "widescreen banners."
);
