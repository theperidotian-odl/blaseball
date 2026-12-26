// Tests for concessions (concessions.ts): eating, digesting, Tummy Aches and the menu tab.

import assert from "node:assert/strict";
import { instantOf } from "./clock.js";
import { CONFIG } from "./config.js";
import {
  afterGame, DEFAULT_MENU_ROWS, defaultMenu, digestingOf, eatOne, menuFromTable, parseEffects, publicDigest, TUMMY_ACHE, type Meal,
} from "./concessions.js";
import { makeSampleLeague } from "./data/sample.js";
import { packDayBuffer, unpackDayBuffer } from "./daybuffer.js";
import { simulateGame } from "./engine.js";
import { League, type GameRecord } from "./league.js";
import { effectiveStats } from "./modifiers.js";
import { renderGame, recorder, type Announcement, type Template } from "./announce.js";
import { readFileSync } from "node:fs";

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`ok  ${name}`);
}

const SEED = "snacks";
const START = "2026-12-07";
const menu = defaultMenu();
let expectAfter: Meal[] = [];
const league = (m = true, seed = SEED) => new League(makeSampleLeague(10, seed), { seed, startDate: START, ...(m ? { menu } : {}) });

test("effects cells read attributes, groups and multipliers", () => {
  const { effect, problems } = parseEffects("musclitude +30, groundFriction −20; batting +5, everything x1.15");
  assert.deepEqual(problems, []);
  assert.equal(effect.points.musclitude, 35);
  assert.equal(effect.points.groundFriction, -20);
  assert.equal(effect.points.moxie, 5);
  assert.ok(Math.abs(effect.multiplier - 0.15) < 1e-9);
  assert.equal(parseEffects("speediness +3").problems.length, 1);
  assert.equal(parseEffects("moxie x2").problems.length, 1);
  assert.equal(parseEffects("moxie lots").problems.length, 1);
});

test("the placeholder menu reads back from a sheet table without problems; bad rows are skipped and named", () => {
  const read = menuFromTable(DEFAULT_MENU_ROWS);
  assert.deepEqual(read.problems, []);
  assert.equal(read.menu.items.length, DEFAULT_MENU_ROWS.length - 2);
  assert.equal(read.menu.tummyAche.name, TUMMY_ACHE);
  const bad = menuFromTable([...DEFAULT_MENU_ROWS, ["Churro", "🥖", "zero", "1", "moxie +5", ""], ["Taco", "🌮", "2", "1", "flavor +5", ""]]);
  assert.equal(bad.problems.length, 2);
  assert.ok(bad.problems[0]!.includes("Churro") && bad.problems[1]!.includes("Taco"));
  assert.equal(bad.menu.items.length, read.menu.items.length);
});

test("digesting counts down only in games the player plays; the same item restarts; a Tummy Ache empties the stomach", () => {
  let m: Meal[] = afterGame([], new Set(["a", "b"]), { p: "a", item: "Hot Dog", emoji: "🌭", left: 4 }, "g1");
  assert.deepEqual(m, [{ p: "a", item: "Hot Dog", left: 4, g: "g1" }]); // nothing off in the game it was eaten in
  m = afterGame(m, new Set(["b"]), undefined, "g2");
  assert.equal(m[0]!.left, 4); // a did not play
  m = afterGame(m, new Set(["a"]), { p: "a", item: "Popcorn", emoji: "🍿", left: 4 }, "g3");
  assert.deepEqual(m.map((x) => [x.item, x.left]), [["Hot Dog", 3], ["Popcorn", 4]]);
  m = afterGame(m, new Set(["a"]), { p: "a", item: "Hot Dog", emoji: "🌭", left: 4 }, "g4");
  assert.deepEqual(m.map((x) => [x.item, x.left]), [["Popcorn", 3], ["Hot Dog", 4]]);
  m = afterGame(m, new Set(["a"]), { p: "a", item: "Pretzel", emoji: "🥨", left: 2, tummy: 1 }, "g5");
  assert.deepEqual(m.map((x) => [x.item, x.left]), [[TUMMY_ACHE, 2]]);
  m = afterGame(afterGame(m, new Set(["a"]), undefined, "g6"), new Set(["a"]), undefined, "g7");
  assert.deepEqual(m, []);
});

test("the Tummy Ache chance rises with every item being digested, and a 4th item always gives one", () => {
  const playing = ["a"];
  const rate = (n: number): number => {
    const meals: Meal[] = ["Wings", "Pretzel", "Snow Cone"].slice(0, n).map((item) => ({ p: "a", item, left: 3, g: "x" }));
    let t = 0;
    for (let i = 0; i < 4000; i++) if (eatOne(SEED, `k${i}`, playing, meals.filter((x) => x.item !== "never"), menu)?.tummy) t++;
    return t / 4000;
  };
  const r = [0, 1, 2, 3].map(rate);
  // eating an item already being digested does not count it, so the 1-3 item rates sit a little under the setting
  assert.ok(Math.abs(r[0]! - CONFIG.concessions.tummyChance[0]!) < 0.02, `0 items: ${r[0]}`);
  assert.ok(r[0]! < r[1]! && r[1]! < r[2]! && r[2]! < r[3]!, r.join(", "));
  assert.ok(r[3]! > 0.85, `3 items: ${r[3]}`);
});

test("food helps: points add after the multiplier (lowering Patheticism), the multiplier adds to boons", () => {
  const p = makeSampleLeague(2, SEED)[0]!.players[0]!;
  const factors = { timeOfDay: "x", dayOfWeek: "x", dateDigit: "x", zodiac: "x", parkOrientation: "x" };
  const plain = effectiveStats(p, factors, "home").effective;
  const fed = effectiveStats({ ...p, digesting: { points: { musclitude: 0.2, patheticism: 0.2 }, multiplier: 0.15 } }, factors, "home").effective;
  assert.ok(Math.abs(fed.musclitude - Math.min(1, p.stats.musclitude * 1.15 + 0.2)) < 1e-9);
  assert.ok(Math.abs(fed.patheticism - Math.max(0, p.stats.patheticism / 1.15 - 0.2)) < 1e-9);
  assert.ok(fed.moxie >= plain.moxie);
  const d = digestingOf([{ p: p.id, item: "Hot Dog", left: 2, g: "x" }, { p: p.id, item: TUMMY_ACHE, left: 1, g: "y" }], p.id, menu)!;
  assert.equal(d.points.moxie, 0.15);
  assert.ok(Math.abs(d.multiplier + 0.25) < 1e-9);
});

test("off (no menu), the league plays exactly as before", () => {
  const a = league(false), b = new League(makeSampleLeague(10, SEED), { seed: SEED, startDate: START });
  const x = a.simulateDay(), y = b.simulateDay();
  assert.equal(JSON.stringify(x), JSON.stringify(y));
  assert.ok(x.games.every((g) => !g.eaten && !g.result.events.some((e) => e.outcome === "EVENT")));
});

test("on: one eating line per game, in the play feed, and the eating itself changes nothing in that game", () => {
  const on = league(), off = league(false);
  const a = on.simulateDay(), b = off.simulateDay();
  for (const [i, g] of a.games.entries()) {
    assert.ok(g.eaten, "every game has someone eating");
    const evs = g.result.events.filter((e) => e.outcome === "EVENT");
    assert.equal(evs.length, 1);
    assert.ok(evs[0]!.note!.includes(g.eaten!.item));
    const playing = [...g.homeLineup, g.homeStarterId, ...g.awayLineup, g.awayStarterId];
    assert.ok(playing.includes(g.eaten!.p));
    const base = b.games[i]!;
    // day 1: nobody is digesting yet in a team's first game, so those games are the same as with concessions off
    if (!a.games.some((x) => x.startSec < g.startSec && [x.homeId, x.awayId].some((t) => t === g.homeId || t === g.awayId))) {
      assert.deepEqual(g.result.score, base.result.score);
      assert.equal(g.result.events.length, base.result.events.length + 1);
    }
  }
});

test("food eaten in a team's first game of the day is digesting in its next game the same day", () => {
  const l = league();
  const buf = l.simulateDay();
  const byStart = [...buf.games].sort((a, b) => a.startSec - b.startSec);
  const g1 = byStart.find((g) => g.eaten && !g.eaten.tummy && buf.games.some((x) => x.startSec > g.startSec && [...x.homeLineup, ...x.awayLineup].includes(g.eaten!.p)))!;
  assert.ok(g1, "a hitter ate in a first game");
  const g2 = byStart.find((x) => x.startSec > g1.startSec && [...x.homeLineup, ...x.awayLineup].includes(g1.eaten!.p))!;
  // replay g2 without the food: a different game (food is drastic)
  const teams = makeSampleLeague(10, SEED);
  const home = teams.find((t) => t.id === g2.homeId)!, away = teams.find((t) => t.id === g2.awayId)!;
  const plain = simulateGame(away, home, { date: g2.date, hour: g2.hour, day: g2.day }, `${SEED}|${g2.key}`, { homeStarterId: g2.homeStarterId, awayStarterId: g2.awayStarterId });
  const fedPlays = g2.result.events.filter((e) => e.outcome !== "EVENT").map((e) => e.outcome).join();
  assert.notEqual(fedPlays, plain.events.map((e) => e.outcome).join());
});

test("what is digesting after revealing a day (in pieces, saved and loaded) matches the day's own count, and carries on", () => {
  const l = league();
  for (let d = 0; d < 3; d++) {
    const buf = unpackDayBuffer(packDayBuffer(l.simulateDay()));
    const ends = buf.games.map((g) => instantOf(buf.date, g.endSec));
    l.reveal(buf, Math.min(...ends));
    l.reveal(buf, Math.max(...ends));
    // the stomachs after the day, worked out game by game in start order
    let expect: Meal[] = d === 0 ? [] : expectAfter;
    for (const g of [...buf.games].sort((a, b) => a.startSec - b.startSec || (a.key < b.key ? -1 : 1))) {
      expect = afterGame(expect, new Set([...g.homeLineup, g.homeStarterId, ...g.awayLineup, g.awayStarterId]), g.eaten, g.key);
    }
    const sort = (m: Meal[]) => JSON.stringify([...m].sort((a, b) => (a.p + a.item < b.p + b.item ? -1 : 1)));
    assert.equal(sort(l.meals), sort(expect));
    expectAfter = l.meals;
    assert.ok(l.meals.length > 0);
    assert.ok(l.meals.every((m) => m.left > 0 && l.meals.filter((x) => x.p === m.p).length <= CONFIG.concessions.maxDigesting));
  }
  // saved and loaded through the public state
  const again = League.fromPublicState(JSON.parse(JSON.stringify(l.toPublicState())), makeSampleLeague(10, SEED), SEED, { menu });
  assert.deepEqual(again.meals, l.meals);
  assert.equal(JSON.stringify(again.simulateDay()), JSON.stringify(l.simulateDay()));
});
test("the feed says a, an or some", () => {
  const as = (name: string) => eatOne(SEED, "k", ["a"], [], { items: [{ ...menu.items[0]!, name }], tummyAche: menu.tummyAche })!.as;
  assert.equal(as("Hot Dog"), "a Hot Dog");
  assert.equal(as("Ice Pop"), "an Ice Pop");
  assert.equal(as("Peanuts"), "some Peanuts");
  assert.equal(as("Nachos Supreme"), "a Nachos Supreme"); // the Eats column fixes this one
  assert.equal(eatOne(SEED, "k", ["a"], [], { items: [{ ...menu.items[0]!, eats: "a bag of Chips" }], tummyAche: menu.tummyAche })!.as, "a bag of Chips");
});

test("the player page shows items, emoji, games left and flavor, never numbers about attributes", () => {
  const d = publicDigest([{ p: "a", item: "Hot Dog", left: 2, g: "x" }, { p: "b", item: "Popcorn", left: 1, g: "x" }], "a", menu);
  assert.deepEqual(d, [{ i: "Hot Dog", e: "🌭", left: 2, f: "Sits heavy. Swings heavier." }]);
});

test("Discord: the game post gets an eating line; without one the line is left out", () => {
  const l = league();
  const buf = l.simulateDay();
  const out: Announcement[] = [];
  const teams = makeSampleLeague(10, SEED);
  const rec = recorder(teams, buf, out);
  const g = buf.games.find((x) => x.eaten?.tummy) ?? buf.games[0]!;
  rec(g, [], []);
  const t = JSON.parse(readFileSync("data/discord-template.json", "utf8")) as Template;
  const text = renderGame(out[0]!, t).description;
  const who = teams.flatMap((x) => x.players).find((p) => p.id === g.eaten!.p)!.name;
  assert.ok(text.includes(`${g.eaten!.emoji} `) && text.includes(who) && text.includes(` ate ${g.eaten!.as}.`), text);
  if (g.eaten!.tummy) assert.ok(text.includes("🤢 Tummy Ache!"));
  const plain: GameRecord = { ...g };
  delete plain.eaten;
  const out2: Announcement[] = [];
  recorder(teams, buf, out2)(plain, [], []);
  assert.ok(!renderGame(out2[0]!, t).description.includes(" ate "));
});

console.log(`\n${passed} concession tests passed`);
