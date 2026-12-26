// Hold out rated, listed films from both the taste model and the unseen-film
// exclusion. Compare only pairs scored by one model. No network or stored results.
import { readFileSync } from "node:fs";
import { key, buildLibrary } from "../library.js";

const load = (name) => JSON.parse(readFileSync(new URL("../data/" + name + ".json", import.meta.url), "utf8"));
const snapshot = load("watched");
const catalog = load("lists");
const eligible = buildLibrary(snapshot, catalog).ranked.filter((f) => f.date && f.stars);
const wins = { personal: 0, memberships: 0 };
let pairs = 0;
const compare = (a, b) => (a > b ? 1 : a === b ? 0.5 : 0);
for (let fold = 0; fold < 8; fold++) {
  const test = eligible.filter((f, i) => i % 8 === fold);
  const held = new Set(test.map(key));
  const train = buildLibrary({ films: snapshot.films.filter((f) => !held.has(key(f))) }, catalog);
  for (const a of test)
    for (const b of test) {
      if (a.stars <= b.stars) continue;
      const left = train.byId.get(key(a)),
        right = train.byId.get(key(b));
      if (left.date || right.date) throw Error("Leaked test observation");
      pairs++;
      wins.personal += compare(left.score, right.score);
      wins.memberships += compare(left.hits, right.hits);
    }
}
console.log("Rated, listed films:", eligible.length, "different-rating pairs within 8 folds:", pairs);
for (const [name, value] of Object.entries(wins)) {
  console.log(
    name,
    "higher personal rating ranked first (score ties worth half):",
    ((100 * value) / pairs).toFixed(1) + "%"
  );
}
