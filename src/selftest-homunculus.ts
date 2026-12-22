// Tests for the homunculus (homunculus.ts): starts at 1 everywhere, +1d4 in a random attribute after each game, stops at 100.

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { instantOf } from "./clock.js";
import { makeSampleLeague } from "./data/sample.js";
import { GROWTH_DIE, grown, growthLog, homunculusGames } from "./homunculus.js";
import { runJob } from "./job.js";
import { League } from "./league.js";
import type { PublicData } from "./publicdata.js";
import { MemorySheets } from "./sheet/memory.js";
import { SheetProblems, teamsFromPlayersTable } from "./sheet/roster.js";
import { playersSheetTable } from "./sheet/template.js";
import { FIELD_POSITIONS, STAT_NAMES, type Player, type Stats, type Team } from "./types.js";

let passed = 0;
let queue: Promise<void> = Promise.resolve();
function test(name: string, fn: () => void | Promise<void>) {
  queue = queue.then(async () => { await fn(); passed++; console.log(`ok  ${name}`); });
}

const ones = Object.fromEntries(STAT_NAMES.map((s) => [s, 0.01])) as Stats;
const hom: Player = { id: "h001", name: "Homunculus", stats: ones, boons: {}, banes: {}, homunculus: true };
const sum = (p: Player) => STAT_NAMES.reduce((n, s) => n + Math.round(p.stats[s] * 100), 0);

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
      for (const s of STAT_NAMES) row[col(s)] = "1";
    }
    return row;
  })];
}

test("growth: one attribute per game, 1 to 4 points, nobody else grows", () => {
  assert.equal(sum(grown(hom, 0, "s")), 26);
  const log = growthLog(hom, 300, "s");
  assert.equal(log.length, 300);
  assert.ok(log.every((g) => g.points >= 1 && g.points <= GROWTH_DIE));
  assert.equal(new Set(log.map((g) => g.points)).size, 4);
  assert.equal(new Set(log.map((g) => g.stat)).size, 26);
  assert.equal(sum(grown(hom, 300, "s")), 26 + log.reduce((n, g) => n + g.points, 0));
  assert.deepEqual(growthLog(hom, 120, "s"), log.slice(0, 120)); // earlier gains never change
  const { homunculus: _h, ...plain } = hom;
  assert.equal(grown(plain, 300, "s"), plain);
  assert.equal(sum(hom), 26); // the starting row is left alone
});

test("growth: stops for good when the first attribute reaches 100, and never passes it", () => {
  for (const seed of ["a", "b", "c", "d"]) {
    const p = grown(hom, 5000, seed);
    assert.equal(STAT_NAMES.filter((s) => p.stats[s] === 1).length, 1);
    assert.ok(STAT_NAMES.every((s) => p.stats[s] <= 1));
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
  // everyone else's games are what they would have been without him
  const plain = mk(teamsFromPlayersTable(playersSheetTable(sampleTeams("g")))).simulateDay();
  for (const g of plain.games) if (g.homeId !== "FLA" && g.awayId !== "FLA") assert.deepEqual(buf.games.find((x) => x.key === g.key)!.result, g.result);
  league.reveal(buf);
  assert.equal(homunculusGames(teams, league.book).get("h001"), mine.length);
  const now = league.currentTeams().find((t) => t.id === "FLA")!.players.find((p) => p.id === "h001")!;
  assert.deepEqual(now, grown(teams.find((t) => t.id === "FLA")!.players.find((p) => p.id === "h001")!, mine.length, "g"));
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
