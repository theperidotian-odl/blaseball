// Tests for WAR (war.ts): the league totals come out as defined, better play means more WAR, and a career is the sum of its seasons.
import assert from "node:assert/strict";
import { buildTables } from "./export.js";
import { blankBat, blankPit, emptyBook, type Book } from "./stats.js";
import { seasonWar, WAR, warByScope, winsAboveAverage, type WarPlayer } from "./war.js";

let n = 0;
const test = (name: string, f: () => void): void => { f(); n++; console.log(`ok  ${name}`); };

/** Two teams, 20 games: a good, an average and a poor hitter each, and one pitcher each (A's allows fewer runs). */
function sample(season = 1, book: Book = emptyBook()): Book {
  for (const t of ["A", "B"]) {
    [36, 28, 20].forEach((h, i) => {
      book.bat[`${season}|Regular|${t}${i}`] = { ...blankBat(), g: 20, pa: 120, ab: 110, bb: 10, h, d2: 6, hr: 4, k: 25, gdp: 2, sb: 2, cs: 1 };
      (book.fld ??= {})[`${season}|Regular|${t}${i}`] = { g: 20, ch: 60, pm: 42 };
    });
    book.bat[`${season}|Regular|${t}P`] = { ...blankBat(), g: 20, pa: 60, ab: 55, bb: 5, h: 10, k: 20 };
    book.pit[`${season}|Regular|${t}P`] = { ...blankPit(), g: 20, outs: 540, bf: 750, h: 170, bb: 60, k: 150, hr: 20, r: t === "A" ? 70 : 110 };
  }
  for (let i = 0; i < 20; i++) book.games.push({ season, day: i, date: "2026-12-07", startSec: 0, phase: "Regular", round: "", away: "A", home: "B", awayScore: 5, homeScore: 4, awaySP: "AP", homeSP: "BP", innings: 9, ticks: 1 });
  return book;
}
const players = new Map<string, WarPlayer>(["A", "B"].flatMap((t) => [0, 1, 2].map((i): [string, WarPlayer] => [`${t}${i}`, { team: t }]).concat([[`${t}P`, { team: t }]])));
const near = (a: number, b: number): void => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
const total = (m: Map<string, { [k: string]: number }>, k: string): number => [...m.values()].reduce((a, w) => a + w[k]!, 0);
const warOf = (b: Book): Map<string, any> => seasonWar(b, 1, players);

test("the league's WAR is the wins above a .294 team, 59% to fielders", () => {
  const w = warOf(sample()), target = 40 * (0.5 - WAR.replacementPct);
  const hitters = [...w].filter(([id]) => !id.endsWith("P")).reduce((a, [, l]) => a + l.batWar, 0);
  near(hitters, target * WAR.fielderShare);
  near(total(w, "pitWar"), target * (1 - WAR.fielderShare));
});
test("every kind of run adds up to zero across the league", () => {
  const w = warOf(sample());
  for (const k of ["batting", "baserunning", "doublePlays", "fielding", "pitching"]) near(total(w, k), 0);
});
test("better hitters and pitchers have more WAR; pitchers' batting is judged against pitchers", () => {
  const w = warOf(sample());
  assert.ok(w.get("A0").war > w.get("A1").war && w.get("A1").war > w.get("A2").war);
  assert.ok(w.get("AP").pitWar > w.get("BP").pitWar);
  near(w.get("AP").batting, 0);
});
test("more plays made is worth more, and takes credit from that team's pitcher", () => {
  const b = sample(), before = warOf(b);
  b.fld!["1|Regular|A1"]!.pm += 6;
  const after = warOf(b);
  assert.ok(after.get("A1").war > before.get("A1").war);
  assert.ok(after.get("AP").pitWar < before.get("AP").pitWar);
});
test("the team a player had that season counts, not the one he has now", () => {
  const b = sample();
  b.fld!["1|Regular|A1"]!.pm += 6;
  const before = warOf(b);
  b.spot = { "1|A1": ["B", "CF"] };
  const after = warOf(b);
  assert.ok(after.get("BP").pitWar < before.get("BP").pitWar && after.get("AP").pitWar > before.get("AP").pitWar);
});
test("runs turn into wins at about ten to one, more of them cheaper", () => {
  near(winsAboveAverage(20, 0, 0, 4.5), 0);
  const w = winsAboveAverage(162, 10, 0, 4.5);
  assert.ok(w > 0.9 && w < 1.15, String(w));
  assert.equal(winsAboveAverage(0, 5, 5, 4.5), 0);
});
test("a career is the sum of its seasons; playoffs don't count; no games, no WAR", () => {
  const b = sample(2, sample());
  b.bat["1|Playoffs|A2"] = { ...blankBat(), g: 5, pa: 25, ab: 25, h: 25, hr: 25 };
  const w = warByScope(b, players);
  near(w.get("Career|A0")!.war, w.get("Season 1|A0")!.war + w.get("Season 2|A0")!.war);
  near(w.get("Season 1|A2")!.war, w.get("Season 2|A2")!.war);
  assert.equal(seasonWar(emptyBook(), 1, players).size, 0);
});
test("the tables: a WAR column on Batting and Pitching (blank for playoffs) and a WAR table, best first", () => {
  const b = sample();
  b.bat["1|Playoffs|A2"] = { ...blankBat(), g: 1, pa: 4, ab: 4 };
  const teams = ["A", "B"].map((id) => ({
    id, name: `Team ${id}`, positions: { [`${id}0`]: "SS", [`${id}1`]: "CF", [`${id}2`]: "1B" },
    players: [0, 1, 2, "P"].map((x) => ({ id: `${id}${x}`, name: `Player ${id}${x}` })),
  }));
  const tables = buildTables({ book: b, teams, standings: () => [] });
  const get = (name: string) => tables.find((t) => t.name === name)!;
  const col = (t: ReturnType<typeof get>, r: any[], h: string) => r[t.header.indexOf(h)];
  const bat = get("Batting"), war = get("WAR");
  for (const r of bat.rows) assert.equal(col(bat, r, "WAR") === null, col(bat, r, "Phase") === "Playoffs");
  assert.ok(get("Pitching").rows.every((r) => typeof col(get("Pitching"), r, "WAR") === "number"));
  const vals = war.rows.filter((r) => r[0] === "Career").map((r) => col(war, r, "WAR") as number);
  assert.equal(vals.length, 8);
  assert.deepEqual(vals, [...vals].sort((x, y) => y - x));
  assert.equal(col(war, war.rows.find((r) => r[1] === "Player A0")!, "Pos"), "SS");
  assert.equal(col(war, war.rows.find((r) => r[1] === "Player AP")!, "Pos"), "P");
});

console.log(`\n${n} WAR tests passed`);
