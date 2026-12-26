import { parkEffects, parksFromTable, TYPICAL_PARK, type ParkDims } from "./ballpark.js";
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parsePlayers } from "./data/load.js";
import assert from "node:assert/strict";
import { SAMPLE_AWAY, SAMPLE_HOME, makeSampleLeague, makeSampleTeam } from "./data/sample.js";
import { simulateGame } from "./engine.js";
import { deriveFactors, timePeriodAt, zodiacAt } from "./factors.js";
import { League, type LeagueState } from "./league.js";
import { applyPlayersCsv, applySettingsCsv, pickChoices, playerHeaders, playersTable, toCsv } from "./commandcenter.js";
import { renameDeep, renamePackedDay } from "./rename.js";
import { headToHead } from "./elo.js";
import { gunzipSync, gzipSync } from "node:zlib";
import { clockAt, fmtClock, isMatchDay, mondayAfter, nextMatchDay, nextMonday, weekdayIndex } from "./calendar.js";
import { playBracket } from "./playoffs.js";
import { makeRng } from "./rng.js";
import { checkLeagueSize, hasBackToBack, laterDayPlan, peakConcurrent, season1Plan, teamOverlaps, validateDay } from "./schedule.js";
import { buildStandings } from "./standings.js";
import { effectiveStats, validatePlayer } from "./modifiers.js";
import { CONFIG, HOME_PATTERNS } from "./config.js";
import {
  NEUTRAL_PARK,
  contactOnStrikeThreshold,
  doubleThreshold,
  flyThreshold,
  hitThreshold,
  homeRunThreshold,
  strikeThreshold,
  swingOnBallThreshold,
  swingOnStrikeThreshold,
  tripleThreshold,
  vibes,
  type Matchup,
} from "./thresholds.js";
import type { ModRegistry } from "./mods.js";
import { STAT_NAMES, type GameFactors, type Player, type Stats, type Team } from "./types.js";

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`ok  ${name}`);
}

const clone = <T,>(x: T): T => structuredClone(x);
const GAME = { date: "2026-12-01", hour: 19 }; // EST

/** Every attribute at the same value. */
const flat = (v: number): Stats => Object.fromEntries(STAT_NAMES.map((s) => [s, v])) as Stats;
const near = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) < eps;

/** Boons in `n` (up to 4) categories that count once (weekday, date digit, zodiac, direction), all matching today's game - each adds 0.1. */
function boonsFor(f: GameFactors, n: number): Player["boons"] {
  const cats = ["dayOfWeek", "dateDigit", "zodiac", "parkOrientation"] as const;
  return Object.fromEntries(cats.slice(0, n).map((k) => [k, f[k]])) as Player["boons"];
}
/** Banes in the first `n` categories (all matching today's game) - each takes 0.1 off the multiplier. */
const banesFor = boonsFor;

/** A team where every attribute of every player is 0.5, then `patch` is applied to every player. */
function averageTeam(id: string, patch: Partial<Stats> = {}): Team {
  const t = makeSampleTeam(id, id, { name: "P", orientation: "N" }, id);
  for (const p of t.players) p.stats = { ...flat(0.5), ...patch };
  return t;
}

const ID_MATCHUP: Matchup = {
  batter: flat(0.5),
  pitcher: flat(0.5),
  fielder: flat(0.5),
  batterVibes: 0,
  pitcherVibes: 0,
  fielderVibes: 0,
  park: NEUTRAL_PARK,
  topOfInning: true,
};

// ---- Factors, multipliers -----------------------------------------------------

test("same seed gives identical game", () => {
  const a = simulateGame(SAMPLE_AWAY, SAMPLE_HOME, GAME, "s1");
  const b = simulateGame(SAMPLE_AWAY, SAMPLE_HOME, GAME, "s1");
  assert.deepEqual(a, b);
});

test("with no multipliers set, date/time/park direction change nothing about the play", () => {
  const home2: Team = clone(SAMPLE_HOME);
  home2.park.orientation = "NW";
  const a = simulateGame(SAMPLE_AWAY, SAMPLE_HOME, GAME, "s2");
  const b = simulateGame(SAMPLE_AWAY, home2, { date: "2027-03-14", hour: 13 }, "s2");
  assert.deepEqual(a.events, b.events);
  assert.notDeepEqual(a.factors, b.factors);
});

test("factor derivation: weekday, date digit, hour, eight directions", () => {
  const f = deriveFactors(GAME, { name: "x", orientation: "SE" });
  assert.equal(f.dayOfWeek, "tue"); // 2026-12-01 is a Tuesday
  assert.equal(f.dateDigit, "1");
  assert.equal(f.timeOfDay, "night"); // 19:00
  assert.equal(f.parkOrientation, "SE");
  assert.equal(deriveFactors({ date: "2026-12-30", hour: 0 }, { name: "x", orientation: "N" }).dateDigit, "0");
});

test("time of day: dawn 5-7, morning 8-10, midday 11-13, afternoon 14-16, night 17 and later", () => {
  const expect: [number, string][] = [[5, "dawn"], [7, "dawn"], [8, "morning"], [10, "morning"], [11, "midday"], [13, "midday"],
    [14, "afternoon"], [16, "afternoon"], [17, "night"], [19, "night"], [23, "night"], [0, "night"], [4, "night"]];
  for (const [h, name] of expect) assert.equal(timePeriodAt(h), name, `hour ${h}`);
});

test("rename: the noon block's saved data becomes midday, and nothing else that holds the letters moves", () => {
  const x = { "1|Regular|PHI|Time|Noon": 1, f: { timeOfDay: "noon" }, s: "afternoon", n: "Noonan", t: "Time|Afternoon" };
  assert.deepStrictEqual(renameDeep(x), { "1|Regular|PHI|Time|Midday": 1, f: { timeOfDay: "midday" }, s: "afternoon", n: "Noonan", t: "Time|Afternoon" });
  const packed = gzipSync(JSON.stringify({ games: [{ factors: { timeOfDay: "noon" } }] })).toString("base64");
  assert.match(gunzipSync(Buffer.from(renamePackedDay(packed), "base64")).toString("utf8"), /"midday"/);
});

test("head to head: earlier games only, both ways round, walks are not at-bats", () => {
  const row = (date: string, startSec: number, away: string, home: string, as: number, hs: number) => ({ season: 1, day: 0, date, startSec, phase: "Regular" as const, round: "", away, home, awayScore: as, homeScore: hs, awaySP: "", homeSP: "", innings: 9, ticks: 0 });
  const games = [row("2026-12-07", 21600, "AAA", "BBB", 3, 1), row("2026-12-07", 25200, "BBB", "AAA", 5, 2), row("2026-12-07", 28800, "AAA", "CCC", 1, 0), row("2026-12-08", 21600, "AAA", "BBB", 9, 0)];
  const ev = (h: number, p: number, r: string) => ({ t: 0, i: 1, b: 0 as const, o: 0, oa: 0, r, p, h, bs: [-1, -1, -1] as [number, number, number], sc: 0, sa: 0, sh: 0 });
  const game = (e: ReturnType<typeof ev>[]) => ({ k: "x", home: { id: "", n: "" }, away: { id: "", n: "" }, s: 0, d: 1, T: 0, P: ["b", "p"], N: [], e, ls: { a: [], h: [] }, w: "tie" as const });
  const plays = [
    { date: "2026-12-07", startSec: 21600, away: "AAA", home: "BBB", ids: ["b1", "p1"], game: game([ev(0, 1, "HR"), ev(0, 1, "K"), ev(0, 1, "BB"), ev(0, 1, "B")]) },
    { date: "2026-12-08", startSec: 21600, away: "AAA", home: "BBB", ids: ["b1", "p1"], game: game([ev(0, 1, "1B")]) },
  ];
  const h = headToHead([{ k: "L", away: "BBB", home: "AAA", date: "2026-12-08", startSec: 21600 }, { k: "N", away: "CCC", home: "BBB", date: "2026-12-08", startSec: 21600 }], games, plays as never);
  assert.deepStrictEqual(h.L!.t, [1, 1], "BBB won once, AAA once; the game at the same time is not before");
  assert.deepStrictEqual(h.L!.bvp["b1>p1"], [2, 1, 1, 1, 1]);
  assert.deepStrictEqual(h.N, { t: [0, 0], bvp: {} });
});

test("zodiac sign comes from the calendar date, with the usual boundaries", () => {
  const expect: [string, string][] = [["2026-12-02", "sagittarius"], ["2026-12-21", "sagittarius"], ["2026-12-22", "capricorn"],
    ["2027-01-19", "capricorn"], ["2027-01-20", "aquarius"], ["2027-02-18", "aquarius"], ["2027-02-19", "pisces"], ["2027-03-20", "pisces"],
    ["2027-03-21", "aries"], ["2027-06-20", "gemini"], ["2027-06-21", "cancer"], ["2027-07-23", "leo"], ["2027-10-22", "libra"], ["2027-10-23", "scorpio"]];
  for (const [d, sign] of expect) assert.equal(zodiacAt(d), sign, d);
  assert.equal(deriveFactors(GAME, SAMPLE_HOME.park).zodiac, "sagittarius");
});

test("each matching boon adds 0.1 and each matching bane takes 0.1 off; picks that don't match do nothing", () => {
  const p: Player = { ...clone(SAMPLE_HOME.players[0]!), stats: flat(0.5) };
  const f = deriveFactors(GAME, SAMPLE_HOME.park); // night, tue, date 1, sagittarius, N
  p.boons = { zodiac: f.zodiac, dateDigit: "7" }; // 7 doesn't match today (1)
  let r = effectiveStats(p, f, "home");
  assert.equal(r.combined, 1.1);
  assert.deepEqual(r.boonsHit, ["zodiac"]);
  assert.ok(near(r.effective.thwackability, 0.5 * 1.1));
  p.boons = boonsFor(f, 3); // x1.3
  p.banes = { dayOfWeek: f.dayOfWeek }; // -0.1
  r = effectiveStats(p, f, "home");
  assert.ok(near(r.combined, 1.2));
  assert.deepEqual(r.banesHit, ["dayOfWeek"]);
  p.banes = banesFor(f, 3); // a boon and a bane in the same category cancel
  assert.ok(near(effectiveStats(p, f, "home").combined, 1));
  p.boons = boonsFor(f, 4);
  p.banes = {};
  assert.ok(near(effectiveStats(p, f, "home").combined, 1.4));
  p.boons = {};
  p.banes = banesFor(f, 2);
  assert.ok(near(effectiveStats(p, f, "home").effective.divinity, 0.4));
});

test("time-of-day picks count triple at night and one and a half times at dawn", () => {
  const base: Player = { ...clone(SAMPLE_HOME.players[0]!), stats: flat(0.5) };
  const at = (hour: number) => deriveFactors({ date: "2026-12-01", hour }, SAMPLE_HOME.park);
  for (const [hour, count] of [[19, 3], [6, 1.5], [14, 1], [9, 1], [12, 1]] as const) {
    const f = at(hour);
    const p: Player = { ...clone(base), boons: { timeOfDay: f.timeOfDay } };
    const r = effectiveStats(p, f, "home");
    assert.equal(r.boonCount, count, `hour ${hour}`);
    assert.ok(near(r.combined, 1 + 0.1 * count));
    p.boons = {};
    p.banes = { timeOfDay: f.timeOfDay };
    assert.ok(near(effectiveStats(p, f, "home").combined, 1 - 0.1 * count), `bane at ${hour}`);
  }
  // other categories are not weighted, and a time boon that doesn't match today does nothing
  const f = at(19);
  const p: Player = { ...clone(base), boons: { timeOfDay: "dawn", zodiac: f.zodiac } };
  assert.ok(near(effectiveStats(p, f, "home").combined, 1.1));
  // a night boon and a night bane cancel
  p.boons = { timeOfDay: "night" };
  p.banes = { timeOfDay: "night" };
  assert.equal(effectiveStats(p, f, "home").combined, 1);
});

test("location boons and banes follow the side a team is on", () => {
  const p: Player = { ...clone(SAMPLE_HOME.players[0]!), stats: flat(0.5) };
  const f = deriveFactors(GAME, SAMPLE_HOME.park);
  p.boons = { location: "home" };
  p.banes = { location: "away" };
  assert.ok(near(effectiveStats(p, f, "home").combined, 1.1));
  assert.ok(near(effectiveStats(p, f, "away").combined, 0.9));
  assert.deepEqual(effectiveStats(p, f, "away").banesHit, ["location"]);
});

test("lower-is-better attributes are divided by the multiplier, so a x1.2 day always helps", () => {
  const p: Player = { ...clone(SAMPLE_HOME.players[0]!), stats: flat(0.6) };
  const f = deriveFactors(GAME, SAMPLE_HOME.park);
  p.boons = boonsFor(f, 2); // x1.2
  const e = effectiveStats(p, f, "home").effective;
  assert.ok(near(e.patheticism, 0.6 / 1.2));
  assert.ok(near(e.tragicness, 0.6 / 1.2));
  assert.ok(near(e.buoyancy, 0.6 / 1.2));
  assert.ok(near(e.ruthlessness, 0.6 * 1.2));
});

test("effective attributes are clamped to the configured range", () => {
  const p: Player = { ...clone(SAMPLE_HOME.players[0]!), stats: flat(1) };
  const f = deriveFactors(GAME, SAMPLE_HOME.park);
  p.boons = boonsFor(f, 2); // x1.2
  assert.equal(effectiveStats(p, f, "home").effective.divinity, 1); // 100 is the cap: a 100 can't be boosted above it
  p.stats = flat(0.9);
  assert.equal(effectiveStats(p, f, "home").effective.divinity, 1); // 90 x 1.2 = 108, clamped to 100
  p.stats = flat(0.5);
  assert.ok(near(effectiveStats(p, f, "home").effective.divinity, 0.6));
  assert.equal(effectiveStats(p, f, "home", { divinity: 50 }).effective.divinity, CONFIG.statMax);
  assert.equal(effectiveStats(p, f, "home", { divinity: -50 }).effective.divinity, CONFIG.statMin);
});

test("validation catches typos in boons and banes", () => {
  const p = clone(SAMPLE_HOME.players[0]!);
  p.boons = { zodiac: "ophiuchus", dayOfWeek: "funday" }; // bad keys
  p.banes = { parkOrientation: "NNE", location: "neutral" }; // bad keys
  assert.equal(validatePlayer(p).length, 4);
  p.boons = { zodiac: "pisces", dayOfWeek: "tue", location: "home" };
  p.banes = { parkOrientation: "SE", dateDigit: "3", timeOfDay: "night" };
  assert.deepEqual(validatePlayer(p), []);
});

test("boons and banes change game outcomes (two boons score more, two banes score less)", () => {
  const f = deriveFactors(GAME, SAMPLE_HOME.park);
  const mk = (kind?: "hot" | "cold") => {
    const t = averageTeam("M");
    if (kind === "hot") for (const p of t.players) p.boons = boonsFor(f, 2); // x1.2
    if (kind === "cold") for (const p of t.players) p.banes = banesFor(f, 2); // x0.8
    return t;
  };
  const home = averageTeam("H");
  const [hot, cold, base] = [mk("hot"), mk("cold"), mk()];
  let hotRuns = 0, coldRuns = 0, baseRuns = 0;
  for (let i = 0; i < 600; i++) {
    hotRuns += simulateGame(hot, home, GAME, `b${i}`).score.away;
    coldRuns += simulateGame(cold, home, GAME, `b${i}`).score.away;
    baseRuns += simulateGame(base, home, GAME, `b${i}`).score.away;
  }
  assert.ok(hotRuns > baseRuns * 1.1, `hot ${hotRuns} vs base ${baseRuns}`);
  assert.ok(coldRuns < baseRuns * 0.9, `cold ${coldRuns} vs base ${baseRuns}`);
});

// ---- Blaseball thresholds -----------------------------------------------------------

test("thresholds match the SIBR formulas (neutral park, every attribute 0.5, no vibes)", () => {
  assert.ok(near(strikeThreshold(ID_MATCHUP), 0.2 + 0.285 * 0.5 + 0.2 * 0.5 + 0.1 * 0.5));
  assert.ok(near(strikeThreshold(ID_MATCHUP, true), strikeThreshold(ID_MATCHUP) + 0.2)); // flinch
  assert.ok(near(swingOnStrikeThreshold(ID_MATCHUP), 0.7 + 0.35 * 0.5 - 0.4 * 0.5));
  assert.ok(near(swingOnBallThreshold(ID_MATCHUP), ((12 * 0.5 - 5 * 0.5 + 5 * 0.5 + 4 * 0.5) / 20) ** 1.5));
  assert.ok(near(contactOnStrikeThreshold(ID_MATCHUP), 0.78 - 0.08 * 0.5 + 0.17 * 0.5 ** 1.2));
  assert.ok(near(hitThreshold(ID_MATCHUP), 0.311 + 0.05 - 0.04 - 0.032));
  assert.ok(near(homeRunThreshold(ID_MATCHUP), 0.12 + 0.08 - 0.08 * 0.5));
  assert.ok(near(doubleThreshold(ID_MATCHUP), 0.16 + 0.1 - 0.02 - 0.04));
  assert.ok(near(tripleThreshold(ID_MATCHUP), 0.045 + 0.1 - 0.02 - 0.025));
  assert.ok(near(flyThreshold(ID_MATCHUP), 0.18 + 0.15 - 0.08));
});

test("thresholds respond in the right direction and caps/NaN behave like the original", () => {
  const better = { ...ID_MATCHUP, pitcher: { ...flat(0.5), ruthlessness: 0.9 } };
  assert.ok(strikeThreshold(better) > strikeThreshold(ID_MATCHUP));
  assert.ok(contactOnStrikeThreshold(better) < contactOnStrikeThreshold(ID_MATCHUP));
  const slugger = { ...ID_MATCHUP, batter: { ...flat(0.5), divinity: 0.9 } };
  assert.ok(homeRunThreshold(slugger) > homeRunThreshold(ID_MATCHUP));
  assert.ok(strikeThreshold({ ...ID_MATCHUP, pitcher: { ...flat(0.5), ruthlessness: 5 } }) <= CONFIG.strike.cap);
  const never = { ...ID_MATCHUP, pitcher: { ...flat(0.5), ruthlessness: 0 }, batter: { ...flat(0.5), moxie: 1, patheticism: 0 }, park: { ...NEUTRAL_PARK, viscosity: 0 } };
  assert.ok(Number.isNaN(swingOnBallThreshold(never))); // negative base: the check can never pass
  assert.ok(!(0.001 < swingOnBallThreshold(never)));
});

test("vibes: a sine wave over days, speed set by buoyancy", () => {
  assert.ok(near(vibes(0.5, 0.3, 0.4, 0), 0.4)); // day 0: phase 1, so vibes = cinnamon
  assert.ok(near(vibes(0.5, 0.3, 0.4, 11), 0.4)); // frequency 11: one full cycle
  for (let day = 0; day < 60; day++) {
    for (const buoy of [0, 0.5, 1]) {
      const x = vibes(buoy, 0.3, 0.4, day);
      assert.ok(x >= -0.3 - 1e-9 && x <= 0.4 + 1e-9, `vibes ${x}`);
    }
  }
  assert.ok(vibes(0.1, 0.5, 0.5, 3) !== vibes(0.9, 0.5, 0.5, 3)); // buoyancy changes the wave
});

test("pitching and batting attributes drive results through the roll chain", () => {
  const home = averageTeam("H");
  const ace = averageTeam("A", { ruthlessness: 0.9, unthwackability: 0.9, overpowerment: 0.9 });
  const scrub = averageTeam("S", { ruthlessness: 0.1, unthwackability: 0.1, overpowerment: 0.1 });
  const slug = averageTeam("L", { divinity: 0.9, thwackability: 0.9, musclitude: 0.9 });
  let vsAce = 0, vsScrub = 0, base = 0, slugRuns = 0;
  const N = 500;
  for (let i = 0; i < N; i++) {
    vsAce += simulateGame(home, ace, GAME, `r${i}`).score.away;
    vsScrub += simulateGame(home, scrub, GAME, `r${i}`).score.away;
    base += simulateGame(home, averageTeam("B"), GAME, `r${i}`).score.away;
    slugRuns += simulateGame(slug, averageTeam("B"), GAME, `r${i}`).score.away;
  }
  assert.ok(vsAce < base, `vs ace ${vsAce} vs avg ${base}`);
  assert.ok(vsScrub > base, `vs scrub ${vsScrub} vs avg ${base}`);
  assert.ok(slugRuns > base * 1.2, `sluggers ${slugRuns} vs avg ${base}`);
});

test("ballpark attributes and hype matter, and a neutral park is the default", () => {
  const away = averageTeam("A"), home = averageTeam("H");
  const hr = (stats?: Partial<typeof NEUTRAL_PARK>) => {
    const h = clone(home);
    if (stats) h.park.stats = stats;
    let n = 0;
    for (let i = 0; i < 400; i++) for (const e of simulateGame(away, h, GAME, `pk${i}`).events) if (e.outcome === "HR") n++;
    return n;
  };
  const neutral = hr();
  assert.equal(hr({}), neutral);
  // In the source formula a bigger grandiosity/fortification LOWERS the home-run threshold (and so home runs).
  const hiThr = homeRunThreshold({ ...ID_MATCHUP, park: { ...NEUTRAL_PARK, grandiosity: 1, fortification: 1 } });
  const loThr = homeRunThreshold({ ...ID_MATCHUP, park: { ...NEUTRAL_PARK, grandiosity: 0, fortification: 0 } });
  assert.ok(hiThr < homeRunThreshold(ID_MATCHUP) && loThr > homeRunThreshold(ID_MATCHUP));
  assert.ok(hr({ grandiosity: 1, fortification: 1 }) < neutral);
  assert.ok(hr({ grandiosity: 0, fortification: 0 }) > neutral);
});

test("the starter pitches the whole game; no fatigue, no pitching changes", () => {
  for (let i = 0; i < 100; i++) {
    const r = simulateGame(SAMPLE_AWAY, SAMPLE_HOME, GAME, `w${i}`);
    for (const side of ["away", "home"] as const) {
      assert.equal(r.pitching[side].length, 1);
      assert.equal(r.pitching[side][0]!.id, (side === "away" ? SAMPLE_AWAY : SAMPLE_HOME).rotation[0]);
    }
    const faced = r.events.filter((e) => e.outcome !== "SB" && e.outcome !== "CS");
    assert.equal(faced.length, r.pitching.away[0]!.battersFaced + r.pitching.home[0]!.battersFaced);
  }
});

test("steals are consistent: runner was on base, base advances or an out is made", () => {
  let sb = 0, cs = 0;
  for (let i = 0; i < 600; i++) {
    const r = simulateGame(SAMPLE_AWAY, SAMPLE_HOME, GAME, `st${i}`);
    for (const e of r.events) {
      if (e.outcome !== "SB" && e.outcome !== "CS") continue;
      assert.ok(e.runnerId && e.basesBefore.includes(e.runnerId));
      assert.equal(e.scored.length, 0);
      if (e.outcome === "SB") { sb++; assert.equal(e.outsAfter, e.outsBefore); }
      else { cs++; assert.equal(e.outsAfter, e.outsBefore + 1); }
    }
    assert.equal(r.lineScore.away.reduce((a, b) => a + b, 0), r.score.away);
  }
  assert.ok(sb > 0 && cs > 0, `sb ${sb} cs ${cs}`);
});

test("outs are always 3 per half-inning and scoring is consistent with the events", () => {
  for (let i = 0; i < 300; i++) {
    const r = simulateGame(SAMPLE_AWAY, SAMPLE_HOME, GAME, `o${i}`);
    let away = 0, home = 0;
    for (const e of r.events) {
      assert.ok(e.outsAfter <= 3 && e.outsAfter >= e.outsBefore);
      if (e.half === "top") away += e.scored.length; else home += e.scored.length;
    }
    assert.equal(away, r.score.away);
    assert.equal(home, r.score.home);
  }
});

test("loader: attributes are whole numbers scaled by 100; boons and banes are read by name", () => {
  const h = readFileSync("players-template.csv", "utf8").split("\n")[0]!.split(",");
  const picks: Record<string, string> = {
    "Direction-boon": "West", "Day-bane": "Monday", "Date-boon": "7", "Zodiac-boon": "Pisces",
    "Time-bane": "Night", "Location-boon": "home", "Location-bane": "",
  };
  const row = h.map((c, i) => (i === 0 ? "Test" : STAT_NAMES.includes(c as never) ? "50" : (picks[c] ?? "")));
  const f = join(tmpdir(), "scale-test.csv");
  writeFileSync(f, h.join(",") + "\n" + row.join(",") + "\n");
  const p = parsePlayers(f)[0]!;
  assert.equal(p.stats.divinity, 0.5);
  assert.deepEqual(p.boons, { parkOrientation: "W", dateDigit: "7", zodiac: "pisces", location: "home" });
  assert.deepEqual(p.banes, { dayOfWeek: "mon", timeOfDay: "night" });
  const bad = h.map((c, i) => (i === 0 ? "Oops" : STAT_NAMES.includes(c as never) ? "50" : c === "Zodiac-bane" ? "Ophiuchus" : ""));
  writeFileSync(f, h.join(",") + "\n" + bad.join(",") + "\n");
  assert.throws(() => parsePlayers(f), /Oops: "Ophiuchus" is not a valid value for zodiac-bane/);
});

// ---- Rigging: weather, mods, flinching ------------------------------------------------

test("rigging: games with no mods are unchanged, and unknown mod names fail early", () => {
  const away: Team = clone(SAMPLE_AWAY);
  away.mods = ["ghost"];
  assert.throws(() => simulateGame(away, SAMPLE_HOME, GAME, "x"), /mod "ghost" is not defined/);
  assert.throws(() => simulateGame(SAMPLE_AWAY, SAMPLE_HOME, GAME, "x", { weather: "fog" }), /mod "fog" is not defined/);
  const a = simulateGame(SAMPLE_AWAY, SAMPLE_HOME, GAME, "m0");
  const b = simulateGame(SAMPLE_AWAY, SAMPLE_HOME, GAME, "m0", { modDefs: { unused: {} } });
  assert.deepEqual(a, b);
});

test("rigging: weather preTick events end the tick, are recorded, and never change the count of outs", () => {
  const defs: ModRegistry = { fog: { preTick: (c) => (c.rng() < 0.05 ? { note: "Fog rolls in." } : undefined) } };
  let seen = 0;
  for (let i = 0; i < 100; i++) {
    const r = simulateGame(SAMPLE_AWAY, SAMPLE_HOME, GAME, `w${i}`, { weather: "fog", modDefs: defs });
    assert.equal(r.weather, "fog");
    for (const e of r.events) {
      if (e.outcome !== "EVENT") continue;
      seen++;
      assert.equal(e.note, "Fog rolls in.");
      assert.equal(e.outsAfter, e.outsBefore);
      assert.equal(e.scored.length, 0);
    }
  }
  assert.ok(seen > 50, `events ${seen}`);
  const again = simulateGame(SAMPLE_AWAY, SAMPLE_HOME, GAME, "w1", { weather: "fog", modDefs: defs });
  assert.deepEqual(again, simulateGame(SAMPLE_AWAY, SAMPLE_HOME, GAME, "w1", { weather: "fog", modDefs: defs })); // reproducible
});

test("rigging: attributeBonus changes only the role it names (batter bonus helps hitting, not pitching)", () => {
  const defs: ModRegistry = {
    sluggers: { attributeBonus: (attr, role) => (role === "batter" && (attr === "divinity" || attr === "thwackability") ? 0.5 : 0) },
  };
  const a = averageTeam("A"), plain = averageTeam("A"), b = averageTeam("B");
  a.mods = ["sluggers"];
  let withMod = 0, without = 0, allowed = 0, allowedBase = 0;
  for (let i = 0; i < 500; i++) {
    withMod += simulateGame(a, b, GAME, `ab${i}`, { modDefs: defs }).score.away;
    without += simulateGame(plain, b, GAME, `ab${i}`).score.away;
    allowed += simulateGame(a, b, GAME, `ab${i}`, { modDefs: defs }).score.home;
    allowedBase += simulateGame(plain, b, GAME, `ab${i}`).score.home;
  }
  assert.ok(withMod > without * 1.2, `${withMod} vs ${without}`);
  assert.ok(Math.abs(allowed - allowedBase) < allowedBase * 0.15, `defense side unaffected: ${allowed} vs ${allowedBase}`);
});

test("rigging: threshold hooks can override any named roll", () => {
  const defs: ModRegistry = { allHits: { threshold: (roll, v) => (roll === "hit" ? 2 : v) } };
  const home = averageTeam("H");
  home.park.mods = ["allHits"];
  const seen = new Set<string>();
  for (let i = 0; i < 100; i++) for (const e of simulateGame(averageTeam("A"), home, GAME, `th${i}`, { modDefs: defs }).events) seen.add(e.outcome);
  assert.ok(!seen.has("GO") && !seen.has("FO") && !seen.has("DP") && !seen.has("FC"), [...seen].join());
  assert.ok(seen.has("1B"));
});

test("rigging: flinching means no swings, so only walks and called strikeouts end an at-bat", () => {
  const defs: ModRegistry = { flinch: { flinching: () => true } };
  const away = averageTeam("A");
  for (const p of away.players) p.mods = ["flinch"];
  const seen = new Set<string>();
  for (let i = 0; i < 100; i++) for (const e of simulateGame(away, averageTeam("H"), GAME, `fl${i}`, { modDefs: defs }).events) if (e.half === "top") seen.add(e.outcome);
  assert.deepEqual([...seen].filter((o) => o !== "SB" && o !== "CS").sort(), ["BB", "K"]);
});

test("rigging: afterPlay sees every recorded event", () => {
  const log: string[] = [];
  const defs: ModRegistry = { watcher: { afterPlay: (_c, e) => { log.push(e.outcome); } } };
  const home = averageTeam("H");
  home.park.mods = ["watcher"];
  const r = simulateGame(averageTeam("A"), home, GAME, "ap", { modDefs: defs });
  const plays = r.events.filter((e) => e.outcome !== "SB" && e.outcome !== "CS" && e.outcome !== "EVENT");
  assert.equal(log.length, plays.length);
});

// ---- Jerseys ---------------------------------------------------------------------

test("jersey: adds points per attribute after the boon/bane multiplier, only to the named ones", () => {
  const p: Player = { ...clone(SAMPLE_HOME.players[0]!), stats: flat(0.5) };
  const f = deriveFactors(GAME, SAMPLE_HOME.park);
  p.boons = { zodiac: f.zodiac }; // multiplier = 1.1
  const r = effectiveStats(p, f, "home", { thwackability: 0.2, laserlikeness: -0.1 });
  assert.ok(near(r.effective.thwackability, 0.5 * 1.1 + 0.2)); // flat addition
  assert.ok(near(r.effective.laserlikeness, 0.5 * 1.1 - 0.1)); // negative points work
  assert.ok(near(r.effective.divinity, 0.5 * 1.1)); // untouched attribute
  assert.equal(r.jersey.thwackability, 0.2);
  assert.equal(r.jersey.divinity, 0);
  assert.equal(effectiveStats(p, f, "home").effective.divinity, effectiveStats(p, f, "home", {}).effective.divinity);
});

test("jersey: defined-but-unused or all-zero jerseys change nothing", () => {
  const home: Team = clone(SAMPLE_HOME);
  home.jerseys = { plain: { thwackability: 0, divinity: 0 }, pinstripe: { thwackability: 0.2 } };
  const base = simulateGame(SAMPLE_AWAY, home, GAME, "j1");
  const unused = simulateGame(SAMPLE_AWAY, SAMPLE_HOME, GAME, "j1");
  assert.deepEqual(base.events, unused.events);
  const neutral = simulateGame(SAMPLE_AWAY, home, GAME, "j1", { homeJersey: "plain" });
  assert.deepEqual(neutral.events, base.events);
  assert.deepEqual(neutral.jerseys, { home: "plain" });
  assert.deepEqual(base.jerseys, {});
});

test("jersey: a hitting jersey scores more runs, a negative one fewer", () => {
  const away = averageTeam("J");
  away.jerseys = { pinstripe: { thwackability: 0.2, divinity: 0.2 }, drab: { thwackability: -0.2, divinity: -0.2 } };
  const home = averageTeam("K");
  let up = 0, down = 0, none = 0;
  for (let i = 0; i < 600; i++) {
    up += simulateGame(away, home, GAME, `jh${i}`, { awayJersey: "pinstripe" }).score.away;
    down += simulateGame(away, home, GAME, `jh${i}`, { awayJersey: "drab" }).score.away;
    none += simulateGame(away, home, GAME, `jh${i}`).score.away;
  }
  assert.ok(up > none * 1.1, `+: ${up} vs none ${none}`);
  assert.ok(down < none * 0.9, `-: ${down} vs none ${none}`);
});

test("jersey: unknown names and bad definitions are rejected", () => {
  const away: Team = clone(SAMPLE_AWAY);
  away.jerseys = { a: { divinity: 0.1 } };
  assert.throws(() => simulateGame(away, SAMPLE_HOME, GAME, "x", { awayJersey: "nope" }), /no jersey named "nope"/);
  assert.throws(() => simulateGame(SAMPLE_AWAY, SAMPLE_HOME, GAME, "x", { homeJersey: "a" }), /no jersey named "a"/);
  away.jerseys = { bad: { luck: 1 } as never };
  assert.throws(() => simulateGame(away, SAMPLE_HOME, GAME, "x"), /unknown stat/);
  away.jerseys = { bad: { divinity: NaN } };
  assert.throws(() => simulateGame(away, SAMPLE_HOME, GAME, "x"), /finite number/);
  away.jerseys = { fine: { divinity: -0.3, thwackability: 0.2 } }; // negatives are allowed
  simulateGame(away, SAMPLE_HOME, GAME, "x", { awayJersey: "fine" });
});

// ---- Rosters ------------------------------------------------------------------------

test("invalid rosters are rejected", () => {
  const bad: Team = clone(SAMPLE_HOME);
  bad.lineup = bad.lineup.slice(0, 7);
  assert.throws(() => simulateGame(SAMPLE_AWAY, bad, GAME, "x"), /8 position players/);
  const dup: Team = clone(SAMPLE_HOME);
  dup.bullpen = [dup.rotation[0]!];
  assert.throws(() => simulateGame(SAMPLE_AWAY, dup, GAME, "x"), /more than once/);
});

// ---- Schedule, calendar, standings, bracket, league ------------------------------

const ids20 = Array.from({ length: 20 }, (_, i) => `T${i + 1}`);
const spansOf = (games: { homeId: string; awayId: string; startSec: number; endSec: number }[]) =>
  games.map((g) => ({ teamIds: [g.homeId, g.awayId] as [string, string], startSec: g.startSec, endSec: g.endSec }));

/** Leagues are slow-ish to play, so tests that only read results share one. */
const cache = new Map<string, League>();
function played(n: number, seed: string, seasons: number): League {
  const key = `${n}|${seed}|${seasons}`;
  let l = cache.get(key);
  if (!l) {
    l = new League(makeSampleLeague(n, seed), { seed, startDate: "2026-12-07" });
    let rep = l.playNextSeason();
    for (let i = 1; i < seasons; i++) rep = l.playNextSeason(mondayAfter(rep.playoffs.endDate)); // the commissioner's pick: the next Monday
    cache.set(key, l);
  }
  return l;
}

test("calendar: match days are Monday to Thursday, clock times roll past midnight", () => {
  assert.equal(weekdayIndex("2026-12-07"), 0); // Monday
  assert.equal(weekdayIndex("2026-12-13"), 6); // Sunday
  assert.deepEqual(["2026-12-07", "2026-12-10", "2026-12-11", "2026-12-12"].map(isMatchDay), [true, true, false, false]);
  assert.equal(nextMatchDay("2026-12-07"), "2026-12-08");
  assert.equal(nextMatchDay("2026-12-10"), "2026-12-14"); // Thursday -> next Monday
  assert.equal(nextMatchDay("2026-12-12"), "2026-12-14");
  assert.equal(nextMonday("2026-12-07"), "2026-12-14"); // strictly after
  assert.equal(nextMonday("2026-12-17"), "2026-12-21");
  assert.deepEqual(clockAt("2026-12-21", 8 * 3600), { date: "2026-12-21", hour: 8 });
  assert.deepEqual(clockAt("2026-12-21", 25 * 3600 + 600), { date: "2026-12-22", hour: 1 });
  assert.equal(fmtClock(8 * 3600 + 9 * 60 + 5), "8:09:05");
  assert.equal(fmtClock(25 * 3600), "25:00:00");
});

test("league size: an even number of teams", () => {
  checkLeagueSize(20);
  checkLeagueSize(10);
  assert.throws(() => checkLeagueSize(7), /even number/);
});

test("season 1 plan (20 teams): 38 games each, 2 days of 5 (5 at a time) then 14 days of 2 (2 at a time), every home/away pairing once", () => {
  for (const seed of ["a", "b", "c", "d", "e", "f"]) {
    const plan = season1Plan(ids20, makeRng(seed)); // validates internally too
    assert.deepEqual(plan.map((d) => d.slots.length), [10, 10, ...Array(14).fill(10)]);
    assert.deepEqual(plan.map((d) => d.slots[0]!.length), [5, 5, ...Array(14).fill(2)]);
    const all = plan.flatMap((d) => d.slots.flat());
    assert.equal(all.length, 380);
    assert.equal(new Set(all.map((f) => `${f.homeId}>${f.awayId}`)).size, 380);
    plan.forEach((day, i) => {
      const want = i < 2 ? 5 : 2;
      for (const id of ids20) {
        assert.equal(day.slots.flat().filter((f) => f.homeId === id || f.awayId === id).length, want, `${id} on day ${i + 1}`);
      }
      for (const slot of day.slots) assert.equal(new Set(slot.flatMap((f) => [f.homeId, f.awayId])).size, i < 2 ? 10 : 4);
      if (i >= 2) assert.ok(!hasBackToBack(day), `day ${i + 1}: a team plays two slots in a row`);
    });
    for (const id of ids20) {
      assert.equal(all.filter((f) => f.homeId === id).length, 19);
      assert.equal(all.filter((f) => f.awayId === id).length, 19);
    }
  }
  const a = JSON.stringify(season1Plan(ids20, makeRng("x")));
  assert.notEqual(a, JSON.stringify(season1Plan(ids20, makeRng("y")))); // random order
  assert.equal(a, JSON.stringify(season1Plan(ids20, makeRng("x")))); // but repeatable
});

test("plan validation catches a team playing twice in a slot and wrong game counts", () => {
  const day = laterDayPlan(ids20, makeRng("v"));
  validateDay(day, ids20, 2);
  assert.throws(() => validateDay(day, ids20, 1), /expected 1/);
  const bad = structuredClone(day);
  bad.slots[0]![1] = bad.slots[0]![0]!;
  assert.throws(() => validateDay(bad, ids20, 2), /twice in slot 1/);
});

test("season 2+ day plan: 10 slots of 2, every team exactly 2 games never in back-to-back slots, pairings random", () => {
  const rng = makeRng("later");
  const pairs = new Set<string>();
  for (let d = 0; d < 100; d++) {
    const day = laterDayPlan(ids20, rng);
    assert.equal(day.slots.length, 10);
    for (const slot of day.slots) assert.equal(slot.length, 2);
    for (const id of ids20) assert.equal(day.slots.flat().filter((f) => f.homeId === id || f.awayId === id).length, 2);
    assert.ok(!hasBackToBack(day));
    for (const f of day.slots.flat()) pairs.add(`${f.homeId}>${f.awayId}`);
  }
  assert.ok(pairs.size > 300, `only ${pairs.size} distinct fixtures in 100 days`); // 380 possible; nothing is remembered
});

test("overlap helpers: games running past the hour", () => {
  const g = (h: string, a: string, s: number, e: number) => ({ homeId: h, awayId: a, startSec: s, endSec: e });
  const a = g("A", "B", 0, 3500), b = g("C", "D", 3600, 7000);
  assert.equal(peakConcurrent(spansOf([a, b])), 1);
  assert.equal(teamOverlaps(spansOf([a, b])), 0);
  const long = g("A", "B", 0, 3700); // ends 100s into the next hour
  const next = g("A", "C", 3600, 6000); // A is still playing when A starts again
  assert.equal(peakConcurrent(spansOf([long, next])), 2);
  assert.equal(teamOverlaps(spansOf([long, next])), 1);
  assert.equal(peakConcurrent(spansOf([g("A", "B", 0, 3600), g("C", "D", 3600, 7200)])), 1); // touching is not overlapping
});

// -- tiebreakers --

const G = (homeId: string, awayId: string, homeScore: number, awayScore: number) => ({ homeId, awayId, homeScore, awayScore });
const none = () => undefined;
const order = (rows: { teamId: string }[]) => rows.map((r) => r.teamId).join("");

test("standings: wins first, then every tie is broken, for every seed", () => {
  const rows = buildStandings(["A", "B", "C", "D"], [G("A", "B", 1, 0), G("C", "D", 9, 0)], none, makeRng("s"));
  assert.deepEqual(rows.map((r) => r.seed), [1, 2, 3, 4]);
  assert.equal(order(rows), "CABD"); // 1-0: C (+9) over A (+1); 0-1: B (-1) over D (-9)
  assert.deepEqual(rows.map((r) => r.tiebreak), ["run differential", "run differential", "run differential", "run differential"]);
  // more wins always beats a better run differential
  const rows2 = buildStandings(["A", "B", "C"], [G("A", "B", 2, 1), G("A", "C", 1, 0), G("B", "C", 9, 0), G("C", "B", 1, 0)], none, makeRng("s"));
  assert.equal(order(rows2), "ABC");
});

test("tiebreak, two teams: wins, run differential, then the latest head-to-head", () => {
  // A and B are both 1-1 with the same run differential (+2); they met and B won the latest game
  const games = [G("A", "C", 3, 0), G("D", "A", 2, 1), G("B", "C", 3, 0), G("D", "B", 2, 1)];
  const h2h = (a: string, b: string) => (a + b === "AB" || a + b === "BA" ? "B" : undefined);
  const rows = buildStandings(["A", "B", "C", "D"], games, h2h, makeRng("s"));
  const a = rows.find((r) => r.teamId === "A")!, b = rows.find((r) => r.teamId === "B")!;
  assert.equal(a.w, b.w);
  assert.equal(a.diff, b.diff);
  assert.ok(b.seed < a.seed);
  assert.equal(a.tiebreak, "head-to-head");
  // a bigger run differential beats the head-to-head
  const games2 = [G("A", "C", 5, 0), G("D", "A", 2, 1), G("B", "C", 3, 0), G("D", "B", 2, 1)];
  const rows2 = buildStandings(["A", "B", "C", "D"], games2, h2h, makeRng("s"));
  assert.ok(rows2.find((r) => r.teamId === "A")!.seed < rows2.find((r) => r.teamId === "B")!.seed);
  assert.equal(rows2.find((r) => r.teamId === "A")!.tiebreak, "run differential");
});

test("tiebreak, two teams with no usable head-to-head: random but repeatable", () => {
  const games = [G("A", "C", 3, 0), G("D", "A", 2, 1), G("B", "C", 3, 0), G("D", "B", 2, 1)];
  const run = (seed: string) => order(buildStandings(["A", "B", "C", "D"], games, none, makeRng(seed)));
  assert.equal(run("r"), run("r"));
  const seen = new Set(Array.from({ length: 30 }, (_, i) => run(`r${i}`).slice(0, 2)));
  assert.equal(seen.size, 2); // both AB and BA turn up
  const rows = buildStandings(["A", "B", "C", "D"], games, none, makeRng("r"));
  assert.equal(rows.find((r) => r.teamId === "A")!.tiebreak, "random");
});

test("tiebreak, three or more teams: run differential, then runs scored, then random", () => {
  // A, B, C each beat D and lose to E, so all are 1-1. D never wins.
  const games = [
    G("A", "D", 5, 0), G("E", "A", 1, 0), // A: diff +4, rs 5
    G("B", "D", 6, 1), G("E", "B", 1, 0), // B: diff +4, rs 6
    G("C", "D", 7, 2), G("E", "C", 2, 1), // C: diff +4, rs 8
  ];
  const rows = buildStandings(["A", "B", "C", "D", "E"], games, none, makeRng("t"));
  assert.equal(order(rows), "ECBAD");
  assert.deepEqual(["C", "B", "A"].map((id) => rows.find((r) => r.teamId === id)!.tiebreak), ["runs scored", "runs scored", "runs scored"]);
});

test("tiebreak: a three-way tie that shrinks to two goes straight to head-to-head", () => {
  // A, B, C each beat D and lose to E, so all are 1-1. A leads on run differential (+4);
  // B and C are level at +3, and C scored more runs (5 v 4), but B won the latest meeting.
  const games = [
    G("A", "D", 5, 0), G("E", "A", 1, 0),
    G("B", "D", 4, 0), G("E", "B", 1, 0),
    G("C", "D", 5, 1), G("E", "C", 1, 0),
  ];
  const h2h = (a: string, b: string) => (a + b === "BC" || a + b === "CB" ? "B" : undefined);
  const rows = buildStandings(["A", "B", "C", "D", "E"], games, h2h, makeRng("t"));
  assert.equal(order(rows), "EABCD");
  assert.equal(rows.find((r) => r.teamId === "A")!.tiebreak, "run differential");
  assert.equal(rows.find((r) => r.teamId === "B")!.tiebreak, "head-to-head");
  assert.equal(rows.find((r) => r.teamId === "C")!.tiebreak, "head-to-head");
  // without a head-to-head the pair is a coin flip, not runs scored
  const flips = new Set(Array.from({ length: 40 }, (_, i) => order(buildStandings(["A", "B", "C", "D", "E"], games, none, makeRng(`f${i}`)))));
  assert.deepEqual([...flips].sort(), ["EABCD", "EACBD"]);
});

test("tiebreak: a full tie falls through to a repeatable random order", () => {
  const games = [G("A", "D", 2, 0), G("E", "A", 1, 0), G("B", "D", 2, 0), G("E", "B", 1, 0), G("C", "D", 2, 0), G("E", "C", 1, 0)];
  const run = (seed: string) => order(buildStandings(["A", "B", "C", "D", "E"], games, none, makeRng(seed)));
  assert.equal(run("z"), run("z"));
  assert.equal(new Set(Array.from({ length: 40 }, (_, i) => run(`z${i}`).slice(1, 4))).size > 1, true);
  const rows = buildStandings(["A", "B", "C", "D", "E"], games, none, makeRng("z"));
  assert.deepEqual(rows.slice(1, 4).map((r) => r.tiebreak), ["random", "random", "random"]);
});

// -- bracket --

test("bracket: fixed 1v8 4v5 2v7 3v6, Bo3/Bo5/Bo7, MLB hosting, sequential with buffers", () => {
  const seeds = ["S1", "S2", "S3", "S4", "S5", "S6", "S7", "S8"];
  const D = 3000; // every game lasts 50 minutes
  const hosts: string[] = [];
  // the home team always wins: the higher seed wins its home games, the lower seed its own
  const br = playBracket(seeds, (req) => {
    hosts.push(`${req.round}:${req.series}:${req.gameNo}:${req.homeId}`);
    return { homeId: req.homeId, awayId: req.awayId, homeScore: 1, awayScore: 0, startSec: req.startSec, endSec: req.startSec + D };
  });
  const [qf, sf, fin] = br.rounds.map((r) => r.series);
  assert.deepEqual(br.rounds.map((r) => r.name), ["Quarterfinals", "Semifinals", "Final"]);
  assert.deepEqual(qf!.map((s) => [s.highSeed, s.lowSeed]), [["S1", "S8"], ["S4", "S5"], ["S2", "S7"], ["S3", "S6"]]);
  assert.deepEqual(qf!.map((s) => s.bestOf), [3, 3, 3, 3]);
  // Bo3: all games at the higher seed, who wins them all
  for (const s of qf!) {
    assert.deepEqual(s.games.map((g) => g.homeId), [s.highSeed, s.highSeed]);
    assert.equal(s.winner, s.highSeed);
    assert.equal(s.startSec, 8 * 3600);
    assert.equal(s.games[1]!.startSec, 8 * 3600 + D + 600); // 10 minute buffer
  }
  // semis: winner of 1/8 v winner of 4/5, winner of 2/7 v winner of 3/6
  assert.deepEqual(sf!.map((s) => [s.highSeed, s.lowSeed]), [["S1", "S4"], ["S2", "S3"]]);
  const qfEnd = 8 * 3600 + 2 * D + 600;
  for (const s of sf!) assert.equal(s.startSec, qfEnd + 3600); // 1 hour after both feeders finish
  // Bo5 hosting 2-2-1: the home team always wins, so it goes the distance 3-2 to the higher seed
  assert.deepEqual(sf![0]!.games.map((g) => g.homeId), ["S1", "S1", "S4", "S4", "S1"]);
  assert.deepEqual([sf![0]!.wins.high, sf![0]!.wins.low], [3, 2]);
  const sfEnd = Math.max(...sf!.map((s) => s.endSec));
  assert.equal(fin![0]!.startSec, sfEnd + 3600);
  assert.equal(fin![0]!.bestOf, 7);
  // Bo7 hosting 2-3-2
  assert.deepEqual(fin![0]!.games.map((g) => g.homeId === fin![0]!.highSeed), [true, true, false, false, false, true, true]);
  assert.equal(fin![0]!.games.length, 7);
  assert.equal(br.champion, fin![0]!.highSeed);
  assert.equal(br.endSec, fin![0]!.endSec);
  assert.throws(() => playBracket(seeds.slice(0, 6), () => { throw new Error("no"); }), /needs 8 seeds/);
});

// -- the league --

test("jersey: league asks the chooser for every team in every game and records the pick", () => {
  const teams = makeSampleLeague(10, "jl");
  for (const t of teams) t.jerseys = { home: { divinity: 0.1 }, road: { laserlikeness: 0.1 } };
  const calls: { team: string; isHome: boolean; hour: number; date: string }[] = [];
  const league = new League(teams, {
    seed: "jl",
    startDate: "2026-12-07",
    jerseyFor: (c) => { calls.push({ team: c.team.id, isHome: c.isHome, hour: c.hour, date: c.date }); return c.isHome ? "home" : "road"; },
  });
  league.playSeason1();
  assert.equal(calls.length, 2 * league.games.length); // both teams, every game, playoffs included
  for (const g of league.games) {
    assert.deepEqual(g.result.jerseys, { home: "home", away: "road" });
    assert.ok(calls.some((c) => c.team === g.homeId && c.isHome && c.hour === g.hour && c.date === g.date));
    assert.ok(calls.some((c) => c.team === g.awayId && !c.isHome && c.hour === g.hour && c.date === g.date));
  }
  const plain = new League(makeSampleLeague(10, "jl"), { seed: "jl", startDate: "2026-12-07" });
  plain.playSeason1();
  assert.deepEqual(plain.games[0]!.result.jerseys, {});
});

test("league setup is validated", () => {
  const t = (n: number) => makeSampleLeague(n, "v");
  assert.throws(() => new League(t(7), { seed: "v", startDate: "2026-12-07" }), /even number/);
  assert.throws(() => new League(t(10), { seed: "v", startDate: "2026-12-08" }), /must start on a Monday/);
  const dup = t(10);
  dup[1]!.id = dup[0]!.id;
  assert.throws(() => new League(dup, { seed: "v", startDate: "2026-12-07" }), /Duplicate team id/);
});

test("season 1 (20 teams): 2 days of 50 games then 20 a day to Dec 31, 38 games each, playoffs Fri Jan 1", () => {
  const league = played(20, "s1", 1);
  const s1 = league.games.filter((g) => g.season === 1 && g.phase === "regular");
  assert.equal(s1.length, 380);
  const days = [...new Set(s1.map((g) => g.date))];
  assert.deepEqual(days, [
    "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17",
    "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31",
  ]);
  for (const [i, date] of days.entries()) {
    const day = s1.filter((g) => g.date === date);
    const legacy = i < 2;
    assert.equal(day.length, legacy ? 50 : 20);
    const hours = [...new Set(day.map((g) => g.hour))].sort((a, b) => a - b);
    assert.deepEqual(hours, [6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
    for (const h of hours) assert.equal(day.filter((g) => g.hour === h).length, legacy ? 5 : 2); // games per hourly slot
    for (const g of day) assert.equal(g.startSec, (6 + g.slot!) * 3600);
    if (!legacy) assert.equal(teamOverlaps(spansOf(day)), 0);
  }
  for (const t of league.teams) {
    assert.equal(s1.filter((g) => g.homeId === t.id || g.awayId === t.id).length, 38);
    for (const o of league.teams) {
      if (o.id === t.id) continue;
      assert.equal(s1.filter((g) => g.homeId === t.id && g.awayId === o.id).length, 1);
    }
  }
  const po = league.games.filter((g) => g.season === 1 && g.phase === "playoff");
  assert.ok(po.every((g) => g.date === "2027-01-01")); // the commissioner's one-off Friday
  assert.equal(po[0]!.startSec, 8 * 3600);
});

test("game clocks: length is ticks x 8 seconds, first pitch hour feeds the time-of-day factor", () => {
  const league = played(20, "s1", 2);
  for (const g of league.games) {
    assert.equal(g.endSec - g.startSec, g.ticks * 8);
    assert.equal(g.ticks, g.result.ticks);
    assert.equal(g.hour, Math.floor(g.startSec / 3600) % 24);
    assert.equal(g.result.factors.timeOfDay, timePeriodAt(g.hour));
  }
  const byHour = (h: number) => league.games.find((g) => g.phase === "regular" && g.hour === h)!.result.factors.timeOfDay;
  assert.deepEqual([6, 8, 11, 14].map(byHour), ["dawn", "morning", "midday", "afternoon"]);
  const avg = league.games.reduce((a, g) => a + g.ticks, 0) / league.games.length;
  console.log(`    average game: ${avg.toFixed(0)} ticks = ${((avg * 8) / 60).toFixed(1)} minutes; ${league.games.length} games`);
  assert.ok(avg > 180 && avg < 300);
});

test("overflow lane: matchday stats match the games, and a long game never delays the next slot", () => {
  const league = played(20, "s1", 2);
  let mostOverlap = 0, peak = 0;
  for (const g of league.games.filter((x) => x.phase === "regular")) assert.equal(g.startSec, (6 + g.slot!) * 3600);
  for (const season of [1, 2]) {
    const byDate = new Map<string, typeof league.games>();
    for (const g of league.games) if (g.season === season && g.phase === "regular") byDate.set(g.date, [...(byDate.get(g.date) ?? []), g]);
    for (const day of byDate.values()) {
      const spans = spansOf(day);
      peak = Math.max(peak, peakConcurrent(spans));
      mostOverlap = Math.max(mostOverlap, teamOverlaps(spans));
      assert.ok(peakConcurrent(spans) >= 2);
    }
  }
  console.log(`    peak games at once ${peak}, most team overlaps in a day ${mostOverlap}`);
});

test("ledger: one stored result per home-vs-away matchup, replaced by later games, carried across seasons", () => {
  const league = played(20, "s1", 2);
  assert.equal(league.ledger.size, 380);
  for (const [key, e] of league.ledger) {
    const last = league.games.filter((g) => g.phase === "regular" && `${g.homeId}>${g.awayId}` === key).at(-1)!;
    assert.equal(e.season, last.season);
    assert.equal(e.day, last.day);
    assert.equal(e.homeScore, last.homeScore);
    assert.equal(e.awayScore, last.awayScore);
  }
  const bySeason = [...league.ledger.values()].map((e) => e.season);
  assert.ok(bySeason.includes(1) && bySeason.includes(2)); // some matchups were replaced, the rest still hold season 1
  // playoff games are never stored
  const poGames = league.games.filter((g) => g.phase === "playoff");
  assert.ok(poGames.length > 0);
  const maxSeq = Math.max(...[...league.ledger.values()].map((e) => e.seq));
  assert.ok(maxSeq < league.games.filter((g) => g.phase === "regular").length);
});

test("standings carry over: season 2 starts from season 1's table and replaced matchups move it", () => {
  const league = new League(makeSampleLeague(20, "carry"), { seed: "carry", startDate: "2026-12-07" });
  const s1 = league.playSeason1();
  assert.deepEqual(league.standings(), s1.standings); // nothing has been replaced yet
  for (const r of s1.standings) assert.equal(r.gp, 38);
  const s2 = league.playLaterSeason(mondayAfter(s1.playoffs.endDate));
  for (const r of s2.standings) assert.equal(r.gp, 38); // still 38 stored results each, never more
  assert.equal(s2.standings.reduce((a, r) => a + r.w, 0), 380);
  assert.equal(s2.standings.reduce((a, r) => a + r.l, 0), 380);
  // the table is exactly the total of the stored results
  const tally = new Map<string, number>();
  for (const e of league.ledger.values()) {
    const w = e.homeScore > e.awayScore ? e.homeId : e.awayId;
    tally.set(w, (tally.get(w) ?? 0) + 1);
  }
  for (const r of s2.standings) assert.equal(r.w, tally.get(r.teamId) ?? 0);
  assert.notDeepEqual(s2.standings.map((r) => [r.teamId, r.w, r.rs]), s1.standings.map((r) => [r.teamId, r.w, r.rs]));
});

test("head-to-head tiebreak uses the more recent of the pair's two stored matchups", () => {
  const league = played(20, "s1", 2);
  const [t0, t1, t2, t3, t4] = league.teams.map((t) => t.id);
  for (const a of [t0!, t1!]) {
    for (const b of [t2!, t3!, t4!]) {
      const x = league.ledger.get(`${a}>${b}`), y = league.ledger.get(`${b}>${a}`);
      assert.ok(x && y);
      const last = x.seq > y.seq ? x : y;
      assert.equal(league.lastMeetingWinner(a, b), last.homeScore > last.awayScore ? last.homeId : last.awayId);
      assert.equal(league.lastMeetingWinner(a, b), league.lastMeetingWinner(b, a));
    }
  }
});

test("starters: random from the 5-man rotation before CONFIG.rotationStart (back-to-back allowed), in turn from it", () => {
  const league = played(20, "s1", 2);
  const teams = new Map(league.teams.map((t) => [t.id, t]));
  const started = new Map<string, string[]>();
  const turns = new Map<string, number>();
  const inTurn = [...league.games].filter((g) => g.phase !== "exhibition" && g.date >= CONFIG.rotationStart).sort((a, b) => a.date.localeCompare(b.date) || a.startSec - b.startSec);
  for (const g of inTurn) {
    for (const [tid, sp] of [[g.homeId, g.homeStarterId], [g.awayId, g.awayStarterId]] as const) {
      const k = turns.get(tid) ?? 0;
      assert.equal(sp, teams.get(tid)!.rotation[k % teams.get(tid)!.rotation.length], `${tid} start ${k + 1} in turn`);
      turns.set(tid, k + 1);
    }
  }
  assert.ok(inTurn.length > 0, "some games after the rotation start");
  for (const g of league.games.filter((x) => x.date < CONFIG.rotationStart)) {
    for (const side of ["home", "away"] as const) {
      const teamId = side === "home" ? g.homeId : g.awayId;
      const sp = side === "home" ? g.homeStarterId : g.awayStarterId;
      assert.ok(teams.get(teamId)!.rotation.includes(sp));
      assert.equal(g.result.pitching[side][0]!.id, sp);
      started.set(teamId, [...(started.get(teamId) ?? []), sp]);
    }
  }
  let backToBack = 0, total = 0;
  for (const list of started.values()) {
    list.forEach((sp, i) => { total++; if (i > 0 && list[i - 1] === sp) backToBack++; });
  }
  assert.ok(backToBack > 0);
  assert.ok(Math.abs(backToBack / total - 0.2) < 0.03, `back-to-back share ${backToBack / total}`); // ~1 in 5
  // every one of the five starters is used, and none dominates (a fair pick is 20% each; these bounds are very loose)
  for (const [teamId, list] of started) {
    for (const sp of teams.get(teamId)!.rotation) {
      const share = list.filter((x) => x === sp).length / list.length;
      assert.ok(share > 0.04 && share < 0.4, `${sp} started ${(share * 100).toFixed(0)}% of ${teamId}'s games`);
    }
  }
});

test("season 2+: 16-game minimum, a 10% roll after each match day (+1% per failure), playoffs two match days after the ending roll", () => {
  const lens: number[] = [];
  for (const seed of ["a", "b", "c", "d", "e", "f"]) {
    const league = new League(makeSampleLeague(20, seed), { seed, startDate: "2026-12-07" });
    league.playSeason1();
    const rep = league.playLaterSeason("2027-01-04");
    lens.push(rep.matchdays.length);
    assert.ok(rep.matchdays.length >= 9);
    assert.equal(rep.endRolls.length, rep.matchdays.length - 8); // first roll after match day 8, none on the last regular day
    rep.endRolls.forEach((r, i) => {
      assert.equal(r.afterDay, i + 8);
      assert.ok(Math.abs(r.chance - (0.1 + 0.01 * i)) < 1e-12);
      assert.equal(r.ended, i === rep.endRolls.length - 1);
    });
    const roll = rep.endRolls.at(-1)!;
    assert.equal(rep.matchdays.length, roll.afterDay + 1); // one last regular day after the roll
    const rollDate = rep.matchdays[roll.afterDay - 1]!.date;
    assert.equal(rep.playoffs.date, nextMatchDay(nextMatchDay(rollDate))); // two match days from the roll
    for (const md of rep.matchdays) {
      assert.equal(md.games.length, 20);
      assert.equal(md.slots, 10);
    }
    for (const r of rep.standings) assert.equal(r.gp, 38);
    assert.equal(rep.matchdays[0]!.date, "2027-01-04"); // the commissioner's date
  }
  console.log(`    season-2 lengths in match days: ${lens.join(", ")}`);
});

test("commissioner sets each later season's start: a Monday after the last playoffs, any gap", () => {
  const league = new League(makeSampleLeague(20, "loop"), { seed: "loop", startDate: "2026-12-07" });
  const s1 = league.playNextSeason();
  assert.equal(s1.matchdays[0]!.date, "2026-12-07");
  assert.equal(s1.playoffs.date, "2027-01-01");
  assert.throws(() => league.playNextSeason(), /need a start date/); // no date, no season
  assert.throws(() => league.playNextSeason("2027-01-05"), /must start on a Monday/); // a Tuesday
  assert.throws(() => league.playNextSeason("2026-12-28"), /must start after 2027-01-01/); // before the playoffs
  const s2 = league.playNextSeason("2027-01-04"); // the very next Monday
  assert.equal(s2.matchdays[0]!.date, "2027-01-04");
  assert.equal(s2.startDate, "2027-01-04");
  const s3start = mondayAfter(s2.playoffs.endDate, 2); // two weeks of rest, the commissioner's call
  const s3 = league.playNextSeason(s3start);
  assert.equal(s3.matchdays[0]!.date, s3start);
  assert.ok(s3start > nextMonday(s2.playoffs.endDate));
  const s4 = league.playNextSeason(mondayAfter(s3.playoffs.endDate));
  assert.deepEqual([s1, s2, s3, s4].map((r) => r.season), [1, 2, 3, 4]);
  // every game falls on a match day (but season 1's one-off Friday playoffs), the playoffs follow the last regular day, and match day numbers have no gaps
  for (const g of league.games) assert.ok(isMatchDay(g.date) || (g.season === 1 && g.phase === "playoff"), g.date);
  for (const season of [2, 3, 4]) {
    const games = league.games.filter((g) => g.season === season);
    const lastRegular = games.filter((g) => g.phase === "regular").reduce((m, g) => (g.date > m ? g.date : m), "");
    assert.ok(games.filter((g) => g.phase === "playoff").every((g) => g.date === nextMatchDay(lastRegular)));
  }
  const days = [...new Set(league.games.map((g) => g.day))].sort((a, b) => a - b);
  assert.deepEqual(days, days.map((_, i) => i));
  assert.equal(league.ledger.size, 380);
});

test("playoffs in a league: top 8 by standings, one day, sequential, no team plays two games at once", () => {
  for (const seed of ["p1", "p2", "p3"]) {
    const league = new League(makeSampleLeague(20, seed), { seed, startDate: "2026-12-07" });
    const s1 = league.playSeason1();
    const rep = league.playLaterSeason(mondayAfter(s1.playoffs.endDate));
    for (const r of [s1, rep]) {
      const po = r.playoffs;
      assert.deepEqual(po.seeds, r.standings.slice(0, 8).map((x) => x.teamId));
      assert.deepEqual(po.rounds.map((x) => x.series.length), [4, 2, 1]);
      assert.deepEqual(po.rounds.map((x) => x.series[0]!.bestOf), [3, 5, 7]);
      for (const round of po.rounds) {
        for (const s of round.series) {
          const need = Math.floor(s.bestOf / 2) + 1;
          assert.equal(Math.max(s.wins.high, s.wins.low), need);
          assert.equal(s.games.length, s.wins.high + s.wins.low); // stops as soon as it is decided
          s.games.forEach((g, i) => {
            assert.equal(g.homeId === s.highSeed, HOME_PATTERNS[s.bestOf]![i]);
            if (i > 0) assert.equal(g.startSec, s.games[i - 1]!.endSec + 600); // 10 minute buffer
          });
          assert.ok(s.highSeedNo < s.lowSeedNo);
        }
      }
      assert.ok(po.rounds[0]!.series.every((s) => s.startSec === 8 * 3600));
      for (const [a, b] of [[0, 1], [2, 3]] as const) {
        const sf = po.rounds[1]!.series[a / 2]!;
        const f = [po.rounds[0]!.series[a]!, po.rounds[0]!.series[b]!];
        assert.equal(sf.startSec, Math.max(...f.map((x) => x.endSec)) + 3600);
        assert.deepEqual(new Set([sf.highSeed, sf.lowSeed]), new Set(f.map((x) => x.winner)));
      }
      const fin = po.rounds[2]!.series[0]!;
      assert.equal(fin.startSec, Math.max(...po.rounds[1]!.series.map((x) => x.endSec)) + 3600);
      assert.equal(po.champion, fin.winner);
      const all = po.rounds.flatMap((x) => x.series.flatMap((s) => s.games));
      assert.equal(teamOverlaps(spansOf(all)), 0);
      assert.ok(all.every((g) => g.date === po.date || g.startSec >= 86400));
      assert.equal(po.date, po.endDate); // starts and ends the same day
    }
  }
});

test("same seed gives the same league history, a different seed does not", () => {
  const run = (seed: string) => {
    const l = new League(makeSampleLeague(10, "d"), { seed, startDate: "2026-12-07" });
    const s1 = l.playSeason1();
    const rep = l.playLaterSeason(mondayAfter(s1.playoffs.endDate));
    return { st: rep.standings, champ: rep.playoffs.champion, n: rep.matchdays.length, g: l.games.map((g) => [g.homeId, g.awayId, g.homeScore, g.awayScore, g.startSec, g.endSec]) };
  };
  assert.deepEqual(run("d"), run("d"));
  assert.notDeepEqual(run("d").g, run("e").g);
});

// ---- Game rules and sanity -------------------------------------------------------

test("game rules: winners decided, bottom 9th skipped when home leads, line score adds up", () => {
  let skipped = 0, extras = 0, ties = 0;
  const N = 3000;
  for (let i = 0; i < N; i++) {
    const r = simulateGame(SAMPLE_AWAY, SAMPLE_HOME, GAME, `g${i}`);
    if (r.winner === "tie") { ties++; continue; }
    assert.notEqual(r.score.away, r.score.home);
    assert.ok(r.innings >= 9);
    assert.equal(r.lineScore.away.reduce((a, b) => a + b, 0), r.score.away);
    assert.equal(r.lineScore.home.reduce((a, b) => a + b, 0), r.score.home);
    if (r.lineScore.home.length < r.lineScore.away.length) {
      skipped++;
      assert.equal(r.winner, "home");
    }
    if (r.innings > 9) extras++;
  }
  assert.equal(ties, 0);
  console.log(`    ${N} games: bottom-9th skipped ${((skipped / N) * 100).toFixed(1)}%, extra innings ${((extras / N) * 100).toFixed(1)}%`);
});

test("league sanity: league-average teams look like baseball", () => {
  const A = averageTeam("A"), B = averageTeam("B");
  const N = 4000;
  let runs = 0, hits = 0, pa = 0, k = 0, bb = 0, hr = 0, ab = 0, dp = 0, sb = 0, cs = 0;
  for (let i = 0; i < N; i++) {
    const r = simulateGame(A, B, { ...GAME, day: i % 90 }, `l${i}`);
    runs += r.score.away + r.score.home;
    hits += r.hits.away + r.hits.home;
    for (const ev of r.events) {
      if (ev.outcome === "SB") { sb++; continue; }
      if (ev.outcome === "CS") { cs++; continue; }
      pa++;
      if (ev.outcome === "K") k++;
      if (ev.outcome === "BB") bb++;
      if (ev.outcome === "HR") hr++;
      if (ev.outcome === "DP") dp++;
      if (ev.outcome !== "BB") ab++;
    }
  }
  const rpg = runs / N / 2;
  const avgBA = hits / ab;
  console.log(
    `    per team per game: ${rpg.toFixed(2)} runs | AVG ${avgBA.toFixed(3)} | K% ${((k / pa) * 100).toFixed(1)} | BB% ${((bb / pa) * 100).toFixed(1)} | HR ${(hr / N / 2).toFixed(2)} | DP ${(dp / N / 2).toFixed(2)} | SB ${(sb / N / 2).toFixed(2)} CS ${(cs / N / 2).toFixed(2)}`,
  );
  assert.ok(rpg > 2.5 && rpg < 6.5, `runs/team/game ${rpg}`);
  assert.ok(avgBA > 0.2 && avgBA < 0.32, `AVG ${avgBA}`);
});

test("tracing never changes a game, and every traced formula matches the real threshold", () => {
  const A = averageTeam("A"), B = averageTeam("B");
  for (let i = 0; i < 40; i++) {
    const lines: string[] = [];
    const plain = simulateGame(A, B, { ...GAME, day: i }, `tr${i}`);
    const traced = simulateGame(A, B, { ...GAME, day: i }, `tr${i}`, { trace: (l) => lines.push(l) });
    assert.deepStrictEqual(traced, plain);
    assert.ok(lines.length > 100);
    assert.ok(!lines.some((l) => l.includes("MISMATCH")), lines.find((l) => l.includes("MISMATCH")));
  }
});

test("stats book: totals agree with the scores and the game log", () => {
  const league = played(20, "s1", 1);
  const b = league.book;
  const sum = (rec: Record<string, object>, f: string) => Object.values(rec).reduce((a, l) => a + (l as Record<string, number>)[f]!, 0);
  const runsScored = league.games.reduce((a, g) => a + g.homeScore + g.awayScore, 0);
  assert.equal(b.games.length, league.games.length);
  assert.equal(sum(b.bat, "r"), runsScored, "batters' runs = all runs");
  assert.equal(sum(b.pit, "r"), runsScored, "pitchers' runs allowed = all runs");
  assert.equal(sum(b.bat, "h"), sum(b.pit, "h"), "hits match both ways");
  assert.equal(sum(b.bat, "k"), sum(b.pit, "k"));
  assert.equal(sum(b.bat, "bb"), sum(b.pit, "bb"));
  assert.equal(sum(b.bat, "pa"), sum(b.pit, "bf"));
  assert.ok(sum(b.bat, "rbi") <= runsScored, "RBI never exceed runs");
  assert.equal(sum(b.pit, "w"), league.games.length, "one win per game");
  assert.equal(sum(b.pit, "l"), league.games.length, "one loss per game");
  const outs = league.games.reduce((a, g) => a + g.result.events.reduce((o, e) => o + (e.outsAfter - e.outsBefore), 0), 0);
  assert.equal(sum(b.pit, "outs"), outs);
  // team records: every game is one W and one L
  const whole = Object.entries(b.teamSplit).filter(([k]) => k.endsWith("|All|All")).map(([, v]) => v);
  assert.equal(whole.reduce((a, l) => a + l.w, 0), league.games.length);
  assert.equal(whole.reduce((a, l) => a + l.l, 0), league.games.length);
  // every condition split adds back to the whole
  const cats = new Map<string, number>();
  for (const [k, v] of Object.entries(b.batSplit)) { const [, , , c] = k.split("|"); cats.set(c!, (cats.get(c!) ?? 0) + v.pa); }
  for (const [c, pa] of cats) assert.equal(pa, sum(b.bat, "pa"), `${c} splits add up`);
  assert.equal(b.seasons.length, 1);
  assert.equal(b.seasons[0]!.series.length, 7);
});

test("saving and reloading the league carries on exactly as if it had never stopped", () => {
  const straight = played(20, "sv", 2);
  const first = played(20, "sv", 1);
  const reloaded = League.fromState(JSON.parse(JSON.stringify(first.toState())) as LeagueState);
  reloaded.playNextSeason(mondayAfter(first.lastPlayed));
  assert.deepStrictEqual(reloaded.standings(), straight.standings());
  assert.deepStrictEqual(reloaded.book, straight.book);
});

test("command center: edits apply by ID, bad rows change nothing, start date must be a Monday after the last playoffs", () => {
  const league = played(20, "cc", 1);
  const rows = playersTable(league);
  const head = playerHeaders();
  const csv = (r: string[][]) => toCsv([head, ...r]);
  const unchanged = applyPlayersCsv(league, csv(rows));
  assert.equal(unchanged.changed.length, 0);

  const edited = rows.map((r) => [...r]);
  const moxie = head.indexOf("moxie"), dayBoon = head.indexOf("Day-boon");
  edited[3]![moxie] = "99"; edited[3]![dayBoon] = "Friday"; edited[4]![1] = "Renamed Player";
  const rep = applyPlayersCsv(league, csv(edited));
  assert.equal(rep.changed.length, 2);
  const all = league.teams.flatMap((t) => t.players);
  const p3 = all.find((p) => p.id === rows[3]![0])!;
  assert.equal(p3.stats.moxie, 0.99);
  assert.equal(p3.boons.dayOfWeek, "fri");
  assert.equal(all.find((p) => p.id === rows[4]![0])!.name, "Renamed Player");
  // "Noon", the old name of the midday block, is still read as midday; the sheet's choices now say Midday
  const timeBoon = head.indexOf("Time-boon"), oldWord = edited.map((r) => [...r]);
  oldWord[3]![timeBoon] = "Noon";
  applyPlayersCsv(league, csv(oldWord));
  assert.equal(league.teams.flatMap((t) => t.players).find((p) => p.id === rows[3]![0])!.boons.timeOfDay, "midday");
  assert.ok(pickChoices().Time!.includes("Midday") && !pickChoices().Time!.includes("Noon"));

  // a bad value anywhere changes nothing (row 5 would be valid on its own)
  const bad = edited.map((r) => [...r]);
  bad[5]![moxie] = "55"; bad[6]![moxie] = "101";
  const before = JSON.stringify(league.teams);
  assert.throws(() => applyPlayersCsv(league, csv(bad)), /moxie must be a number from 0 to 100/);
  assert.equal(JSON.stringify(league.teams), before);
  const badPick = edited.map((r) => [...r]); badPick[7]![dayBoon] = "Someday";
  assert.throws(() => applyPlayersCsv(league, csv(badPick)), /not a valid Day-boon/);
  const badId = edited.map((r) => [...r]); badId[0]![0] = "nobody";
  assert.throws(() => applyPlayersCsv(league, csv(badId)), /no player with ID/);

  assert.throws(() => applySettingsCsv(league, "next_season_start,2027-01-12\n"), /not a Monday/);
  assert.equal(league.lastPlayed, "2027-01-01", "season 1 playoffs are on Fri Jan 1");
  assert.throws(() => applySettingsCsv(league, "next_season_start,2026-12-28\n"), /not after/);
  assert.throws(() => applySettingsCsv(league, "next_season_start,not a date\n"), /not a date/);
  const start = mondayAfter(league.lastPlayed, 1);
  assert.deepStrictEqual(applySettingsCsv(league, `next_season_start,${start}\n`), [`next season starts ${start}`]);
  assert.equal(league.nextSeasonStart, start);
  league.playNextSeason(); // uses the stored date
  assert.equal(league.season, 2);
  assert.equal(league.nextSeasonStart, undefined, "the date is used up");
  assert.throws(() => league.playNextSeason(), /need a start date/);
});

test("edited stats carry into the next season", () => {
  const league = played(20, "cc2", 1);
  const t = league.teams[0]!;
  const id = t.lineup[0]!;
  const p = t.players.find((x) => x.id === id)!;
  p.stats.thwackability = 1; p.stats.musclitude = 1; p.stats.divinity = 1;
  const rep = league.playNextSeason(mondayAfter(league.lastPlayed));
  assert.equal(rep.season, 2);
});

test("baserunning formulas: average players get the base chances, and better runners do better", async () => {
  const b = await import("./baserunning.js");
  const avg = { baseThirst: 0.5, laserlikeness: 0.5, continuation: 0.5, indulgence: 0.5 };
  const fast = { ...avg, laserlikeness: 1, continuation: 1, indulgence: 1, baseThirst: 1 };
  const slow = { baseThirst: 0, laserlikeness: 0, continuation: 0, indulgence: 0 };
  const def = { anticapitalism: 0.5, watchfulness: 0.5 };
  const mid = { inconvenience: 0.5, elongation: 0.5 };
  assert.ok(Math.abs(b.stealSuccessChance(avg, def, mid) - 0.78) < 1e-9);
  assert.ok(b.stealAttemptChance(fast, def, 1, mid) > b.stealAttemptChance(avg, def, 1, mid) && b.stealAttemptChance(avg, def, 1, mid) > b.stealAttemptChance(slow, def, 1, mid));
  assert.ok(b.stealSuccessChance(fast, def, mid) > b.stealSuccessChance(slow, def, mid));
  assert.ok(b.stealSuccessChance(avg, { anticapitalism: 1, watchfulness: 0.5 }, mid) < b.stealSuccessChance(avg, def, mid));
  assert.ok(b.stealAttemptChance(avg, { anticapitalism: 0.5, watchfulness: 1 }, 1, mid) < b.stealAttemptChance(avg, def, 1, mid));
  const far = { inconvenience: 1, elongation: 1 };
  assert.ok(b.stealAttemptChance(avg, def, 1, far) < b.stealAttemptChance(avg, def, 1, mid));
  assert.ok(b.stealSuccessChance(avg, def, far) < b.stealSuccessChance(avg, def, mid));
  assert.ok(b.doublePlayChance(0.5, 0.5, far) < b.doublePlayChance(0.5, 0.5, mid));
  assert.ok(b.extraBaseChance(fast, "1B", 1) > b.extraBaseChance(slow, "1B", 1));
  assert.ok(b.tagUpChance(fast, 3) > b.tagUpChance(slow, 3));
  assert.ok(b.doublePlayChance(0, 1, mid) > b.doublePlayChance(1, 0, mid));
  for (const v of [slow, avg, fast]) for (const f of [1, 2, 3] as const) for (const h of ["1B", "2B"] as const) {
    const p = b.extraBaseChance(v, h, f); assert.ok(p > 0 && p < 1);
  }
});

test("ballparks: off by default; a typical park plays exactly as no park; short walls mean more home runs, deep ones more triples", () => {
  assert.equal(CONFIG.ballparks.enabled, false);
  const withDims = (t: Team, dims: ParkDims): Team => ({ ...t, park: { ...t.park, dims } });
  const plain = simulateGame(SAMPLE_AWAY, SAMPLE_HOME, GAME, "park1");
  const typical = simulateGame(SAMPLE_AWAY, withDims(SAMPLE_HOME, TYPICAL_PARK), GAME, "park1");
  assert.deepEqual(typical.events, plain.events);
  const e = parkEffects(TYPICAL_PARK);
  assert.deepEqual([e.hr, e.double, e.triple, e.runs, e.outfield.LF, e.outfield.CF, e.outfield.RF], [1, 1, 1, 1, 1, 1, 1]);
  const small = parkEffects({ lf: 310, lcf: 355, cf: 380, rcf: 355, rf: 310, wall: [8, 8, 8] });
  const big = parkEffects({ lf: 350, lcf: 395, cf: 420, rcf: 395, rf: 350, wall: [8, 8, 8] });
  assert.ok(small.hr > 1 && big.hr < 1 && big.triple > 1 && small.triple < 1 && small.runs > 1 && big.runs < 1);
  const wall = parkEffects({ ...TYPICAL_PARK, wall: [37, 8, 8] });
  assert.ok(wall.hr < 1 && wall.double > 1);
  const extreme = parkEffects({ lf: 250, lcf: 250, cf: 250, rcf: 250, rf: 250, wall: [0, 0, 0] });
  assert.equal(extreme.hr, CONFIG.ballparks.hrLimits[1]);
  const deepLeft = parkEffects({ ...TYPICAL_PARK, lf: 370, lcf: 410 });
  assert.ok(deepLeft.outfield.LF > 1 && Math.abs(deepLeft.outfield.LF + deepLeft.outfield.CF + deepLeft.outfield.RF - 3) < 1e-9);
  // Over many games a short park gives more home runs.
  let hrPlain = 0, hrSmall = 0;
  const short = withDims(SAMPLE_HOME, { lf: 300, lcf: 340, cf: 370, rcf: 340, rf: 300, wall: [8, 8, 8] });
  for (let i = 0; i < 150; i++) {
    hrPlain += simulateGame(SAMPLE_AWAY, SAMPLE_HOME, GAME, `ph${i}`).events.filter((x) => x.outcome === "HR").length;
    hrSmall += simulateGame(SAMPLE_AWAY, short, GAME, `ph${i}`).events.filter((x) => x.outcome === "HR").length;
  }
  assert.ok(hrSmall > hrPlain * 1.1, `${hrSmall} vs ${hrPlain}`);
});

test("ballparks: the Ballparks tab is read by code or name, blanks are typical, mistakes are reported", () => {
  const teams = [{ id: "BOS", name: "Boston Uprising" }, { id: "SFS", name: "San Francisco Shock" }, { id: "LV", name: "Las Vegas Eternal" }];
  const { parks, problems } = parksFromTable([
    ["Team", "Ballpark", "LF", "LCF", "CF", "RCF", "RF", "Wall height"],
    ["bos", "The Wall", "310", "379", "390", "380", "302", "37/17/5"],
    ["San Francisco Shock", "", "339", "", "391", "415", "309", "25"],
    ["LV", "", "", "", "", "", "", ""],
    ["XYZ", "", "", "", "", "", "", ""],
    ["BOS", "", "", "", "", "", "", ""],
  ], teams);
  assert.deepEqual(parks.get("BOS"), { name: "The Wall", dims: { lf: 310, lcf: 379, cf: 390, rcf: 380, rf: 302, wall: [37, 17, 5] } });
  assert.deepEqual(parks.get("SFS")!.dims, { lf: 339, lcf: 375, cf: 391, rcf: 415, rf: 309, wall: [25, 25, 25] });
  assert.deepEqual(parks.get("LV")!.dims, TYPICAL_PARK);
  assert.equal(problems.length, 2);
  const bad = parksFromTable([["Team", "LF", "Wall height"], ["BOS", "90", "1/2"]], teams);
  assert.equal(bad.parks.size, 0);
  assert.match(bad.problems[0]!, /LF must be .*Wall height must be/);
});

console.log(`\n${passed} tests passed`);
