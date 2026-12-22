// Tests for the homunculus (homunculus.ts): starts at 1 everywhere (Patheticism at 99, going down), +1d6 in a random attribute and a 10% chance of +1 in every attribute after each game, stops at the best.

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { instantOf } from "./clock.js";
import { makeSampleLeague } from "./data/sample.js";
import { placeHomunculus, worstFirst } from "./homunculus-setup.js";
import { GROWTH_CHANCE, GROWTH_DIE, REVERSED, grown, growthLog, homunculusGames, startPoints } from "./homunculus.js";
import { runJob } from "./job.js";
import { League } from "./league.js";
import type { PublicData } from "./publicdata.js";
import { makeRng } from "./rng.js";
import { MemorySheets } from "./sheet/memory.js";
import { SheetProblems, teamsFromPlayersTable } from "./sheet/roster.js";
import { playersSheetTable } from "./sheet/template.js";
import { FIELD_POSITIONS, STAT_NAMES, type Player, type Stats, type Team } from "./types.js";

let passed = 0;
let queue: Promise<void> = Promise.resolve();
function test(name: string, fn: () => void | Promise<void>) {
  queue = queue.then(async () => { await fn(); passed++; console.log(`ok  ${name}`); });
}

const ones = Object.fromEntries(STAT_NAMES.map((s) => [s, startPoints(s) / 100])) as Stats;
const hom: Player = { id: "h001", name: "Homunculus", stats: ones, boons: {}, banes: {}, homunculus: true };
const sum = (p: Player) => STAT_NAMES.reduce((n, s) => n + (REVERSED.has(s) ? 100 - Math.round(p.stats[s] * 100) : Math.round(p.stats[s] * 100)), 0);

function sampleTeams(seed: string): Team[] {
  const teams = makeSampleLeague(20, seed);
  for (const t of teams) {
    t.rotation = t.rotation.slice(0, 5);
    t.players = t.players.filter((p) => t.lineup.includes(p.id) || t.rotation.includes(p.id));
    t.bullpen = [];
    t.positions = Object.fromEntries(t.lineup.map((id, i) => [id, FIELD_POSITIONS[i]!]));
  }
  return teams;
}

/** The Players tab with the third batter of `team` replaced by the homunculus (same batting order, position and number). */
function withHomunculus(table: string[][], team: string): string[][] {
  const h = [...table[0]!, "Homunculus"];
  const col = (n: string) => h.indexOf(n);
  let done = false;
  return [h, ...table.slice(1).map((r) => {
    const row = [...r, ""];
    if (!done && row[col("Team")] === team && row[col("Batting order")] === "3") {
      done = true;
      row[col("ID")] = hom.id; row[col("Name")] = hom.name; row[col("Homunculus")] = "yes";
      for (const s of STAT_NAMES) row[col(s)] = String(startPoints(s));
    }
    return row;
  })];
}

test("growth: after each game 1d6 to one attribute, plus a 10% chance of +1 for every attribute; nobody else grows", () => {
  assert.equal(sum(grown(hom, 0, "s")), 26);
  const log = growthLog(hom, 200, "s");
  assert.equal(log.length, 200);
  assert.deepEqual([...new Set(log.map((g) => g.die.points))].sort(), Array.from({ length: GROWTH_DIE }, (_, i) => i + 1));
  assert.equal(new Set(log.map((g) => g.die.stat)).size, 26);
  const extra = log.reduce((n, g) => n + g.extra.length, 0);
  assert.ok(Math.abs(extra / (200 * 26) - GROWTH_CHANCE) < 0.02);
  assert.ok(STAT_NAMES.every((s) => log.some((g) => g.extra.includes(s))));
  assert.ok(log.some((g) => g.extra.includes(g.die.stat))); // the picked attribute can get the extra point too
  assert.equal(sum(grown(hom, 200, "s")), 26 + extra + log.reduce((n, g) => n + g.die.points, 0));
  assert.deepEqual(growthLog(hom, 90, "s"), log.slice(0, 90)); // earlier gains never change
  const { homunculus: _h, ...plain } = hom;
  assert.equal(grown(plain, 200, "s"), plain);
  assert.equal(sum(hom), 26); // the starting row is left alone
});

test("growth: stops for good when the first attribute reaches its best, and never passes it", () => {
  for (const seed of ["a", "b", "c", "d"]) {
    const p = grown(hom, 5000, seed);
    assert.equal(STAT_NAMES.filter((s) => p.stats[s] === (REVERSED.has(s) ? 0 : 1)).length >= 1, true);
    assert.ok(STAT_NAMES.every((s) => p.stats[s] >= 0 && p.stats[s] <= 1));
    assert.deepEqual(p, grown(hom, 9000, seed));
  }
});

test("players tab: the Homunculus column is optional, yes or blank", () => {
  const table = playersSheetTable(sampleTeams("t"));
  assert.ok(teamsFromPlayersTable(table).every((t) => t.players.every((p) => !p.homunculus)));
  const h = withHomunculus(table, "FLA");
  assert.deepEqual(teamsFromPlayersTable(h).flatMap((t) => t.players.filter((p) => p.homunculus).map((p) => `${t.id} ${p.id}`)), ["FLA h001"]);
  h[1]![h[0]!.length - 1] = "maybe";
  assert.throws(() => teamsFromPlayersTable(h), SheetProblems);
});

test("league: a homunculus grows between two games on the same day, and the other teams' games do not change", () => {
  const teams = teamsFromPlayersTable(withHomunculus(playersSheetTable(sampleTeams("g")), "FLA"));
  const mk = (ts: Team[]) => new League(ts, { seed: "g", startDate: "2026-12-07" });
  const league = mk(teams);
  const buf = league.simulateDay();
  const mine = buf.games.filter((g) => g.homeId === "FLA" || g.awayId === "FLA").sort((a, b) => a.startSec - b.startSec);
  assert.ok(mine.length >= 2);
  // the day's last game is the one a team with the attributes after the earlier games plays
  const last = mine.at(-1)!;
  const fixed = teams.map((t) => ({ ...t, players: t.players.map((p) => { const q = { ...grown(p, mine.length - 1, "g") }; delete q.homunculus; return q; }) }));
  const same = mk(fixed).simulateDay().games.find((g) => g.key === last.key)!;
  assert.deepEqual(same.result, last.result);
  // everyone else's games are what they would have been without the homunculus
  const plain = mk(teamsFromPlayersTable(playersSheetTable(sampleTeams("g")))).simulateDay();
  for (const g of plain.games) if (g.homeId !== "FLA" && g.awayId !== "FLA") assert.deepEqual(buf.games.find((x) => x.key === g.key)!.result, g.result);
  league.reveal(buf);
  assert.equal(homunculusGames(teams, league.book).get("h001"), mine.length);
  const now = league.currentTeams().find((t) => t.id === "FLA")!.players.find((p) => p.id === "h001")!;
  assert.deepEqual(now, grown(teams.find((t) => t.id === "FLA")!.players.find((p) => p.id === "h001")!, mine.length, "g"));
});

test("growth: Patheticism starts at 99 and only goes down", () => {
  const seen = [0, 50, 200, 400].map((n) => grown(hom, n, "s").stats.patheticism);
  assert.equal(seen[0], 0.99);
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i]! <= seen[i - 1]!);
  assert.ok(seen.at(-1)! < 0.99);
});

test("setup: replaces the worst fielder or pitcher in their exact spot, with random boons and banes", () => {
  const table = playersSheetTable(sampleTeams("p"));
  const league = new League(teamsFromPlayersTable(table), { seed: "p", startDate: "2026-12-07" });
  for (let i = 0; i < 6; i++) league.reveal(league.simulateDay());
  for (const kind of ["fielder", "pitcher"] as const) {
    const was = league.teams.find((t) => t.id === "FLA")!;
    const list = worstFirst(was, kind, league.book);
    assert.ok(kind === "fielder" ? list.length === 8 : list.length >= 3); // a pitcher who has not started yet is not ranked
    assert.ok(kind === "fielder" ? list[0]!.value <= list.at(-1)!.value : list[0]!.value >= list.at(-1)!.value);
    const done = placeHomunculus(table, { team: "Florida Mutineers", kind, name: "New One", number: 7 }, league.book, makeRng("picks"));
    assert.equal(done.replaced.id, list[0]!.id);
    const now = teamsFromPlayersTable(done.table).find((t) => t.id === "FLA")!;
    const h = now.players.find((p) => p.homunculus)!;
    assert.equal(h.id, "h001"); assert.equal(h.number, 7);
    const swap = (ids: string[]) => ids.map((id) => (id === list[0]!.id ? "h001" : id));
    assert.deepEqual(now.lineup, swap(was.lineup)); assert.deepEqual(now.rotation, swap(was.rotation));
    assert.ok(STAT_NAMES.every((s) => Math.round(h.stats[s] * 100) === startPoints(s)));
    assert.equal(Object.keys(h.boons).length, 6); assert.equal(Object.keys(h.banes).length, 6);
    assert.ok(done.table.some((r) => r[0] === list[0]!.id && r[2] === "")); // a free agent now
    // a second one on the same team gets its own ID and never replaces the first
    const two = placeHomunculus(done.table, { team: "FLA", kind, name: "Another", number: 8 }, league.book, makeRng("x"));
    assert.equal(two.id, "h002"); assert.equal(two.replaced.id, list[1]!.id);
    assert.throws(() => placeHomunculus(done.table, { team: "FLA", kind, name: "New One", number: 8 }, league.book, makeRng("x")), /two players are named/);
    assert.throws(() => placeHomunculus(done.table, { team: "FLA", kind, name: "Third", number: 7 }, league.book, makeRng("x")), /already wears/);
  }
});

const at = (date: string, h: number, m = 0) => new Date(instantOf(date, h * 3600 + m * 60));

test("job: joins mid-season between match days; the old player's stats stay and no growth is published", async () => {
  const dir = mkdtempSync(join(tmpdir(), "odl-h-"));
  const table = playersSheetTable(sampleTeams("j"));
  const sheets = new MemorySheets({ Players: table, Settings: [["setting", "value"], ["next_season_start", "2026-12-07"]] });
  const run = (now: Date) => runJob({ sheets, dataDir: join(dir, "data"), siteDataDir: join(dir, "site"), now });
  const state = () => JSON.parse(readFileSync(join(dir, "data", "state.json"), "utf8")) as PublicData;
  assert.ok((await run(at("2026-12-07", 23))).ok);
  const replaced = table.slice(1).find((r) => r[2] === "FLA" && r[table[0]!.indexOf("Batting order")] === "3")![0]!;
  const before = state().league.book.bat[`1|Regular|${replaced}`]!;
  sheets.setTab("Players", withHomunculus(table, "FLA"));
  for (const h of [7, 12, 23]) {
    const rep = await run(at("2026-12-08", h));
    assert.ok(rep.ok, rep.warnings.join());
  }
  const s = state();
  assert.deepEqual(s.league.book.bat[`1|Regular|${replaced}`], before);
  assert.ok(s.directory.players[replaced]);
  assert.equal(s.directory.players["h001"]!.team, "FLA");
  assert.ok(s.league.book.bat["1|Regular|h001"]!.g >= 2);
  assert.ok(!JSON.stringify(s).includes("omunculus\":")); // the mark itself is never public
  assert.ok(existsSync(join(dir, "site", "roster.json")));
  assert.equal(sheets.rows("Players").find((r) => r[0] === "h001")![4], "1"); // the sheet row is not written to
  rmSync(dir, { recursive: true, force: true });
});

await queue;
console.log(`\n${passed} homunculus tests passed`);
