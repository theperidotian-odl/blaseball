// Tests for the daily job and the Command Center sheet, with the sheet replaced by an in-memory one.

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CONFIG } from "./config.js";
import { easternOffsetMinutes, instantOf, simNow } from "./clock.js";
import { decodeLive } from "./live.js";
import { reorderHeadToHead } from "./rename.js";
import { gunzipSync, gzipSync } from "node:zlib";
import { unpackDayBuffer } from "./daybuffer.js";
import { makeSampleLeague } from "./data/sample.js";
import { runJob, type JobReport } from "./job.js";
import { League } from "./league.js";
import type { PublicData } from "./publicdata.js";
import { dayKey, PRIVATE_TAB, PrivateStore } from "./sheet/private.js";
import { MemorySheets } from "./sheet/memory.js";
import { SheetProblems, teamsFromPlayersTable } from "./sheet/roster.js";
import { addRosterColumns, playersSheetTable } from "./sheet/template.js";
import { GoogleSheetsApi, sheetIdFrom } from "./sheet/api.js";
import { FIELD_POSITIONS, STAT_NAMES, type Team } from "./types.js";

let passed = 0;
let queue: Promise<void> = Promise.resolve();
/** Tests run one after another (they are async because the sheet is). */
function test(name: string, fn: () => void | Promise<void>) {
  queue = queue.then(async () => {
    await fn();
    passed++;
    console.log(`ok  ${name}`);
  });
}

const json = (x: unknown) => JSON.stringify(x);

/** The sample league with fielding positions on the lineups, as the sheet will hold them. */
function sampleTeams(seed: string, n = 20): Team[] {
  const teams = makeSampleLeague(n, seed);
  for (const t of teams) {
    // a team is 13 players: 8 fielders and 5 pitchers, no bullpen and no bench
    t.rotation = t.rotation.slice(0, 5);
    t.players = t.players.filter((p) => t.lineup.includes(p.id) || t.rotation.includes(p.id));
    t.bullpen = [];
  }
  for (const t of teams) t.positions = Object.fromEntries(t.lineup.map((id, i) => [id, FIELD_POSITIONS[i]!]));
  return teams;
}

const settingsTab = (start = ""): string[][] => [
  ["setting", "value", "notes"], ["next_season_start", start, "A Monday"], [], ["Last playoffs ended", ""], ["Seasons played", ""],
];

function makeSheets(teams: Team[], start = ""): MemorySheets {
  return new MemorySheets({ Players: playersSheetTable(teams), Settings: settingsTab(start) });
}

/** A time on the sim's clock: date and "H:MM". */
const at = (date: string, hhmm: string): Date => {
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  return new Date(instantOf(date, h * 3600 + m * 60));
};

function tmp(): { dir: string; site: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "odl-"));
  return { dir: join(dir, "data"), site: join(dir, "site"), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

const readState = (dir: string): PublicData => JSON.parse(readFileSync(join(dir, "state.json"), "utf8")) as PublicData;
const setCell = (sheets: MemorySheets, tab: string, row: number, header: string, value: string) => {
  const rows = sheets.rows(tab);
  const col = rows[0]!.indexOf(header);
  assert.ok(col >= 0, header);
  const r = rows[row] ?? [];
  while (r.length <= col) r.push("");
  r[col] = value;
  rows[row] = r;
  sheets.setTab(tab, rows);
};
const settingsValue = (sheets: MemorySheets, label: string): string => sheets.rows("Settings").find((r) => r[4] === label)?.[5] ?? "";

/** The seed the job made for itself (kept in the hidden tab). */
const seedOf = async (sheets: MemorySheets): Promise<string> => (await new PrivateStore(sheets).loadSeed())!;

test("clock: Eastern time with daylight saving, match days never straddle a change", () => {
  assert.equal(easternOffsetMinutes(Date.UTC(2026, 11, 7, 12)), -300);
  assert.equal(easternOffsetMinutes(Date.UTC(2027, 6, 12, 12)), -240);
  assert.equal(new Date(instantOf("2026-12-07", 6 * 3600)).toISOString(), "2026-12-07T11:00:00.000Z"); // 6am EST
  assert.equal(new Date(instantOf("2027-07-12", 6 * 3600)).toISOString(), "2027-07-12T10:00:00.000Z"); // 6am EDT
  assert.equal(new Date(instantOf("2027-03-15", 0)).toISOString(), "2027-03-15T04:00:00.000Z"); // the Monday after spring forward
  assert.equal(new Date(instantOf("2027-03-14", 0)).toISOString(), "2027-03-14T05:00:00.000Z"); // the changeover Sunday starts in winter time
  assert.equal(new Date(instantOf("2027-11-08", 0)).toISOString(), "2027-11-08T05:00:00.000Z"); // the Monday after fall back
  assert.deepStrictEqual(simNow(Date.UTC(2027, 6, 12, 10, 5, 30)), { date: "2027-07-12", sec: 6 * 3600 + 5 * 60 + 30 });
  assert.deepStrictEqual(simNow(Date.UTC(2026, 11, 8, 4, 59, 59)), { date: "2026-12-07", sec: 86399 });
  assert.deepStrictEqual(simNow(Date.UTC(2026, 11, 8, 5, 0, 0)), { date: "2026-12-08", sec: 0 });
});

test("players tab: builds the teams in the league's order, columns found by header", () => {
  const teams = sampleTeams("tab");
  const table = playersSheetTable(teams);
  const built = teamsFromPlayersTable(table);
  assert.equal(built.length, 20);
  assert.deepStrictEqual(built.map((t) => t.id), makeSampleLeague(20, "tab").map((t) => t.id));
  assert.deepStrictEqual(built[0]!.lineup, teams[0]!.lineup);
  assert.deepStrictEqual(built[0]!.rotation, teams[0]!.rotation);
  assert.equal(built[0]!.players.length, 13);
  assert.equal(built[0]!.positions![built[0]!.lineup[3]!], "3B");
  assert.equal(json(built[0]!.players[0]!.stats), json(teams[0]!.players[0]!.stats));
  // column order does not matter
  const flip = table.map((r) => [...r].reverse());
  assert.equal(json(teamsFromPlayersTable(flip).map((t) => t.lineup)), json(built.map((t) => t.lineup)));
  // a free agent (blank team) is left out
  const withFa = [...table, [...table[1]!]];
  withFa[withFa.length - 1]![0] = "px"; withFa[withFa.length - 1]![1] = "Free Agent"; withFa[withFa.length - 1]![2] = "";
  for (let i = 4; i < withFa[0]!.length; i++) withFa[withFa.length - 1]![i] = i < 4 + STAT_NAMES.length ? "50" : "";
  assert.equal(teamsFromPlayersTable(withFa).flatMap((t) => t.players).length, built.flatMap((t) => t.players).length);
});

test("players tab: every mistake is listed, and nothing is built", () => {
  const table = playersSheetTable(sampleTeams("bad"));
  const h = table[0]!;
  const col = (n: string) => h.indexOf(n);
  const bad = table.map((r) => [...r]);
  bad[1]![col("Batting order")] = "2"; // two players with 2 in PHI's batting order, nobody with 1
  bad[9]![col("moxie")] = "101";
  bad[12]![col("Team")] = "XXX";
  bad[14]![col("Rotation spot")] = "7";
  try {
    teamsFromPlayersTable(bad);
    assert.fail("should have thrown");
  } catch (e) {
    assert.ok(e instanceof SheetProblems);
    assert.match(e.message, /moxie must be a number from 0 to 100/); // the first problem stops the tab being read at all
  }
  const orders = table.map((r) => [...r]);
  orders[1]![col("Batting order")] = "2";
  orders[12]![col("Team")] = "XXX";
  orders[14]![col("Rotation spot")] = "7";
  orders[15]![col("Fielding position")] = "QB";
  try {
    teamsFromPlayersTable(orders);
    assert.fail("should have thrown");
  } catch (e) {
    assert.ok(e instanceof SheetProblems);
    const all = e.problems.join("\n");
    assert.match(all, /"XXX" is not a team/);
    assert.match(all, /rotation spot 7 .* is too high/);
    assert.match(all, /batting order 2 is used twice/);
    assert.match(all, /"QB" is not a fielding position/);
  }
  const big = table.map((r) => [...r]);
  big[table.findIndex((r, i) => i > 0 && r[col("Rotation spot")] !== "")]![col("Rotation spot")] = ""; // a pitcher with no spot
  assert.throws(() => teamsFromPlayersTable(big), /neither a batting order nor a rotation spot|rotation needs 5/);
  const extra = [...table, [...table[1]!]];
  extra[extra.length - 1]![0] = "px"; extra[extra.length - 1]![1] = "Extra Guy"; extra[extra.length - 1]![col("Batting order")] = ""; extra[extra.length - 1]![col("Rotation spot")] = "";
  assert.throws(() => teamsFromPlayersTable(extra), /has 14 players; a team has 13/);
  const noCol = table.map((r) => r.filter((_, i) => i !== col("Rotation spot")));
  assert.throws(() => teamsFromPlayersTable(noCol), /missing column\(s\): Rotation spot/);
});

test("old Players tab gains the roster columns from Role and row order", () => {
  const teams = sampleTeams("old");
  const full = playersSheetTable(teams);
  const old = full.map((r) => r.slice(0, r.length - 3));
  const h = old[0]!, role = h.indexOf("Role");
  old.slice(1).forEach((r, i) => { const t = teams.find((x) => x.id === r[2])!; const id = r[0]!; r[role] = t.positions?.[id] ?? (t.rotation.includes(id) ? "starter" : "bench"); void i; });
  const upgraded = addRosterColumns(old);
  assert.deepStrictEqual(upgraded[0]!.slice(-4), ["Batting order", "Rotation spot", "Fielding position", "Number"]);
  const back = teamsFromPlayersTable(upgraded);
  assert.deepStrictEqual(back.map((t) => t.lineup), teams.map((t) => t.lineup));
  assert.deepStrictEqual(back.map((t) => t.rotation), teams.map((t) => t.rotation));
});

test("google sheets client: signs a token, asks for values, and reports a refused request clearly", async () => {
  const { generateKeyPairSync } = await import("node:crypto");
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const key = { client_email: "bot@example.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString() };
  const seen: { url: string; method: string; auth: string | null; body: string }[] = [];
  const fake = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    const headers = new Headers(init?.headers);
    seen.push({ url: u, method: init?.method ?? "GET", auth: headers.get("authorization"), body: String(init?.body ?? "") });
    if (u.includes("oauth2")) return new Response(JSON.stringify({ access_token: "tok", expires_in: 3600 }), { status: 200 });
    if (u.includes("/values/Players")) return new Response(JSON.stringify({ values: [["a", 1], ["b"]] }), { status: 200 });
    if (u.includes("Nope")) return new Response("not found", { status: 404 });
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  const api = new GoogleSheetsApi("sheet123", key, fake);
  assert.deepStrictEqual(await api.getValues("Players"), [["a", "1"], ["b"]]);
  const tokenCall = seen[0]!;
  const assertion = new URLSearchParams(tokenCall.body).get("assertion")!;
  const [head, claims] = assertion.split(".").slice(0, 2).map((p) => JSON.parse(Buffer.from(p, "base64url").toString()) as Record<string, string>) as [Record<string, string>, Record<string, string>];
  assert.equal(head.alg, "RS256");
  assert.equal(claims.iss, key.client_email);
  assert.equal(claims.scope, "https://www.googleapis.com/auth/spreadsheets");
  assert.equal(seen[1]!.auth, "Bearer tok");
  assert.ok(seen[1]!.url.startsWith("https://sheets.googleapis.com/v4/spreadsheets/sheet123/values/Players"));
  await api.setValues("Settings!B4", [["x"]]);
  assert.equal(seen.at(-1)!.method, "PUT");
  assert.ok(seen.at(-1)!.url.includes("valueInputOption=RAW"));
  await assert.rejects(api.getValues("Nope"), /404.*shared with the service account/);
  assert.equal(seen.filter((s) => s.url.includes("oauth2")).length, 1, "the token is reused");
});

test("job: before any season it makes the league, hides the seed, and says what is missing", async () => {
  const t = tmp();
  const sheets = makeSheets(sampleTeams("j1"));
  const rep = await runJob({ sheets, dataDir: t.dir, siteDataDir: t.site, now: at("2026-12-01", "10:00") });
  assert.equal(rep.ok, true);
  assert.equal(rep.revealed, 0);
  assert.match(rep.warnings.join(), /No season has started/);
  assert.equal(sheets.isHidden(PRIVATE_TAB), true);
  assert.ok((await seedOf(sheets)).length >= 16);
  assert.equal(settingsValue(sheets, "Warning").includes("No season has started"), true);
  assert.ok(settingsValue(sheets, "Last run (Eastern)").startsWith("2026-12-01 10:00"));
  assert.ok(existsSync(join(t.dir, "state.json")) && existsSync(join(t.site, "index.json")) && existsSync(join(t.site, "standings.json")));
  assert.equal(sheets.rows("Settings")[1]![1], "", "the commissioner's cells are not touched");
  t.cleanup();
});

test("job: a whole season, hour by hour, with edits, missed runs and nothing revealed early", async () => {
  const t = tmp();
  const teams = sampleTeams("j2");
  const sheets = makeSheets(teams, "2026-12-07");
  const run = (date: string, hhmm: string): Promise<JobReport> => runJob({ sheets, dataDir: t.dir, siteDataDir: t.site, now: at(date, hhmm) });
  const store = new PrivateStore(sheets);

  // The day before: nothing happens.
  let rep = await run("2026-12-06", "12:00");
  assert.deepStrictEqual([rep.simulated, rep.revealed], [[], 0]);

  // Day 1, first run (6:05): the day is simulated and kept in the hidden tab; the public state learns nothing about its games.
  rep = await run("2026-12-07", "06:05");
  assert.deepStrictEqual(rep.simulated, ["2026-12-07"]);
  assert.equal(rep.revealed, 0);
  assert.equal(rep.live, true, "the live view's data is published with the website as soon as the day is simulated");
  const liveText = readFileSync(join(t.site, "live.dat"), "utf8");
  assert.equal(decodeLive(liveText).games.length, 50);
  assert.ok(!existsSync(join(t.dir, "live.dat")), "the live data is never put in the committed data folder");
  let state = readState(t.dir);
  assert.equal(state.league.book.games.length, 0);
  assert.equal(state.league.ledger.length, 0);
  assert.equal(state.league.open?.revealed, 0);
  const text1 = await store.loadDay(dayKey({ season: 1, day: 0, date: "2026-12-07", kind: "regular" }));
  assert.ok(text1, "the day is saved privately");
  const day1 = unpackDayBuffer(text1);
  assert.equal(day1.games.length, 50);
  const seed = await seedOf(sheets);
  assert.ok(!readFileSync(join(t.dir, "state.json"), "utf8").includes(seed));
  assert.equal(settingsValue(sheets, "Last match day simulated"), "2026-12-07, season 1 day 1");

  // Later the same morning: exactly the games that have ended are public.
  const due = (now: Date) => day1.games.filter((g) => instantOf("2026-12-07", g.endSec) <= now.getTime()).length;
  const t730 = at("2026-12-07", "07:30");
  rep = await run("2026-12-07", "07:30");
  const rep0730 = rep.revealed;
  assert.equal(rep.simulated.length, 0, "the day is not simulated twice");
  assert.equal(rep.revealed, due(t730));
  assert.ok(rep.revealed > 0 && rep.revealed < 50);
  state = readState(t.dir);
  assert.equal(state.league.book.games.length, rep.revealed);
  assert.deepStrictEqual(state.league.book.games.map((g) => `${g.home}>${g.away}`), day1.games.slice(0, rep.revealed).map((g) => `${g.homeId}>${g.awayId}`), "in the order the games ended");
  rep = await run("2026-12-07", "07:30");
  assert.deepStrictEqual([rep.revealed, rep.changed], [0, false], "a repeated run changes nothing");
  {
    // Discord: every revealed game (and only those) waits to be posted, once, and the file holds no attributes or unrevealed games.
    const ann = JSON.parse(readFileSync(join(t.dir, "announce.json"), "utf8")) as { posted: object; pending: { id: string; endMs: number }[] };
    assert.equal(ann.pending.length, state.league.book.games.length);
    assert.ok(ann.pending.every((a) => a.endMs <= t730.getTime()), "nothing that has not ended is in it");
    const annText = readFileSync(join(t.dir, "announce.json"), "utf8");
    assert.ok(!annText.includes(seed) && !annText.includes('"stats"') && !annText.includes("boons"));
    assert.equal(new Set(ann.pending.map((a) => a.id)).size, ann.pending.length);
    const grid = JSON.parse(readFileSync(join(t.site, "grid.json"), "utf8")) as { results: unknown[] };
    assert.equal(grid.results.length, state.league.book.games.length, "the standings grid holds exactly the revealed games");
    assert.ok(!existsSync(join(t.dir, "grid.json")), "the grid goes to the website only");
    // Saved play-by-play: one committed file per ended game, and none for a game still to end. The grid points at each one.
    const files = readdirSync(join(t.dir, "plays", "2026-12-07"));
    assert.equal(files.length, rep0730);
    for (const g of day1.games) {
      const f = join(t.dir, "plays", "2026-12-07", `${g.startSec}-${g.awayId}-${g.homeId}.json`);
      assert.equal(existsSync(f), instantOf("2026-12-07", g.endSec) <= t730.getTime(), f);
    }
    const g0 = JSON.parse(readFileSync(join(t.dir, "plays", "2026-12-07", files[0]!), "utf8")) as { e: unknown[]; ls: unknown };
    assert.ok(g0.e.length > 0 && g0.ls);
    const r0 = (grid.results as unknown[][])[0]!;
    assert.ok(existsSync(join(t.dir, "plays", String(r0[6]), `${r0[7]}-${r0[1]}-${r0[0]}.json`)), "a grid result names its game's file");
  }

  // The commissioner edits attributes and the batting order after the day began: the day's games are not affected.
  const first = sheets.rows("Players");
  for (let r = 1; r <= 18 && r < first.length; r++) { // the first team: all 18 of its players
    setCell(sheets, "Players", r, "thwackability", "100");
    setCell(sheets, "Players", r, "musclitude", "100");
    setCell(sheets, "Players", r, "unthwackability", "0");
  }
  const swapped = sheets.rows("Players");
  const bo = swapped[0]!.indexOf("Batting order");
  const [a, b] = [swapped[1]!, swapped[2]!];
  [a[bo], b[bo]] = [b[bo]!, a[bo]!];
  sheets.setTab("Players", swapped);

  rep = await run("2026-12-07", "20:00");
  assert.equal(rep.revealed, 50 - due(t730));
  state = readState(t.dir);
  assert.equal(state.league.book.games.length, 50);
  assert.equal(state.league.open, undefined);
  assert.equal(state.league.day, 1);

  // The control: the same league, played directly with the same edits at the same moments, must match the public data.
  const control = new League(sampleTeams("j2"), { seed, startDate: "2026-12-07" });
  const c1 = control.simulateDay();
  control.reveal(c1);
  assert.equal(json(control.book), json(state.league.book), "day 1 ignores the edits made after it was simulated");

  // Day 2 uses the edited players.
  const edited = teamsFromPlayersTable(sheets.rows("Players"));
  const control2 = League.fromPublicState(control.toPublicState(), edited, seed);
  rep = await run("2026-12-08", "06:05");
  assert.deepStrictEqual(rep.simulated, ["2026-12-08"]);
  rep = await run("2026-12-08", "21:00");
  const d2 = control2.simulateDay();
  control2.reveal(d2);
  state = readState(t.dir);
  assert.equal(json(state.league.book), json(control2.book));
  assert.equal(json(state.league.ledger), json(control2.toPublicState().ledger));

  // Wednesday's runs are all missed: Thursday's first run plays Wednesday (all of it) and Thursday (what has ended).
  rep = await run("2026-12-10", "12:00");
  assert.deepStrictEqual(rep.simulated, ["2026-12-09", "2026-12-10"]);
  state = readState(t.dir);
  assert.equal(state.league.day, 3);
  assert.equal(state.league.open?.date, "2026-12-10");
  assert.ok(state.league.open!.revealed > 0 && state.league.open!.revealed < 50);
  await run("2026-12-10", "23:00");
  state = readState(t.dir);
  assert.equal(state.league.day, 4);

  // Weeks two to four at 20 games a day, then the playoffs on Fri Jan 1 (season 1's one-off date).
  for (const d of ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31"]) {
    await run(d, "06:05");
    await run(d, "23:00");
  }
  state = readState(t.dir);
  assert.equal(state.league.run?.phase, "playoffs");
  assert.equal(state.league.run?.nextDate, "2027-01-01");
  assert.equal(state.league.book.games.length, 38 * 10);
  assert.equal(state.league.book.seasons.length, 0);

  assert.equal(state.league.run?.standings?.length, 20);
  assert.deepStrictEqual((JSON.parse(readFileSync(join(t.site, "eliminated.json"), "utf8")) as { teams: string[] }).teams, state.league.run!.standings!.slice(8).map((r) => r.teamId), "the website is told who missed the playoffs");
  await run("2027-01-01", "08:00");
  rep = await run("2027-01-02", "03:00"); // everything has ended by the small hours
  state = readState(t.dir);
  assert.ok(state.league.book.games.filter((g) => g.phase === "Playoffs").length >= 2 * 2 + 4 + 2 + 3, "at least the shortest bracket");
  assert.equal(state.league.run, undefined);
  assert.equal(state.league.book.seasons.length, 1);
  assert.equal(state.league.lastPlayedDate, "2027-01-01");
  assert.match(rep.warnings.join(), /Season 1 is over/);
  assert.equal(settingsValue(sheets, "Season"), "Season 1 is over");
  assert.equal(sheets.rows("Settings")[3]![1], "2027-01-01", "B4: last playoffs ended");
  assert.equal(sheets.rows("Settings")[4]![1], "1", "B5: seasons played");
  // The stale start date left in B2 is not used again.
  assert.match(rep.warnings.join(), /not after 2027-01-01/);

  // Season 2 starts on the date the commissioner sets.
  setCell(sheets, "Settings", 1, "value", "2027-01-04");
  rep = await run("2027-01-02", "09:00");
  assert.deepStrictEqual(rep.simulated, []);
  rep = await run("2027-01-04", "06:05");
  assert.deepStrictEqual(rep.simulated, ["2027-01-04"]);
  state = readState(t.dir);
  assert.equal(state.league.run?.season, 2);

  // What is public holds no attributes, picks or seed - not in the state, not in the website data.
  for (const f of ["state.json", "../site/index.json", "../site/batting.json", "../site/game-log.json", "../site/standings.json"]) {
    const text = readFileSync(join(t.dir, f), "utf8");
    assert.ok(!text.includes(seed), f);
    assert.ok(!/thwackability|boons|banes|unthwackability|Batting order/.test(text), f);
  }
  const batting = JSON.parse(readFileSync(join(t.site, "batting.json"), "utf8")) as { header: string[]; rows: (string | number | null)[][] };
  const avg = batting.header.indexOf("AVG");
  assert.ok(batting.rows.length > 0 && batting.rows.every((r) => r[avg] === null), "rates are left for the page to compute");
  assert.ok(batting.rows.some((r) => typeof r[batting.header.indexOf("H")] === "number"));
  t.cleanup();
});

test("job: a team renamed mid-match-day (MIA to FLA) carries on exactly as if it had always been FLA", async () => {
  // Two copies of the same league. B's saved data is turned back into the old code after the first reveal, as it was on
  // 2026-12-07; the next runs must give B exactly what A gets.
  const a = tmp(), b = tmp();
  const sheetsA = makeSheets(sampleTeams("rn"), "2026-12-07"), sheetsB = makeSheets(sampleTeams("rn"), "2026-12-07");
  for (const sh of [sheetsA, sheetsB]) { await new PrivateStore(sh).ensure(); await new PrivateStore(sh).saveSeed("rename-seed"); }
  const runA = (d: string, h: string) => runJob({ sheets: sheetsA, dataDir: a.dir, siteDataDir: a.site, now: at(d, h) });
  const runB = (d: string, h: string) => runJob({ sheets: sheetsB, dataDir: b.dir, siteDataDir: b.site, now: at(d, h) });
  for (const [d, h] of [["2026-12-07", "06:05"], ["2026-12-07", "07:30"]] as const) { await runA(d, h); await runB(d, h); }

  const toOld = (text: string): string => text.replace(/(^|[|>"-])FLA(?=$|[|>"-])/g, "$1MIA").replace(/Florida Mutineers/g, "Miami Mutineers");
  const st = JSON.parse(toOld(readFileSync(join(b.dir, "state.json"), "utf8"))) as PublicData;
  st.league.book = reorderHeadToHead(st.league.book);
  writeFileSync(join(b.dir, "state.json"), JSON.stringify(st));
  writeFileSync(join(b.dir, "announce.json"), toOld(readFileSync(join(b.dir, "announce.json"), "utf8")));
  const playsDir = join(b.dir, "plays", "2026-12-07");
  let renamedFiles = 0;
  for (const f of readdirSync(playsDir)) {
    const to = toOld(f.replace(/\.json$/, "")).replace(/-FLA-|-FLA$/g, (m) => m.replace("FLA", "MIA")) + ".json";
    const text = toOld(readFileSync(join(playsDir, f), "utf8"));
    rmSync(join(playsDir, f)); writeFileSync(join(playsDir, to), text);
    if (to !== f) renamedFiles++;
  }
  const store = new PrivateStore(sheetsB);
  const key = dayKey({ season: 1, day: 0, date: "2026-12-07", kind: "regular" });
  const packed = (await store.loadDay(key))!;
  const oldDay = gzipSync(toOld(gunzipSync(Buffer.from(packed, "base64")).toString("utf8"))).toString("base64");
  await store.saveDay(key, 0, oldDay);
  const rows = sheetsB.rows("Players"), col = rows[0]!.indexOf("Team");
  sheetsB.setTab("Players", rows.map((r, i) => (i === 0 ? r : r.map((c, j) => (j === col && (c === "FLA" || c === "Florida Mutineers") ? (i % 2 ? "MIA" : "Miami Mutineers") : c)))));
  assert.ok(readFileSync(join(b.dir, "state.json"), "utf8").includes('"MIA"') && renamedFiles > 0, "B really holds the old code now");

  for (const [d, h] of [["2026-12-07", "09:00"], ["2026-12-07", "20:00"], ["2026-12-08", "06:05"], ["2026-12-08", "23:00"]] as const) {
    const ra = await runA(d, h), rb = await runB(d, h);
    assert.equal(rb.ok, true, rb.warnings.join());
    assert.equal(rb.revealed, ra.revealed);
    const liveA = decodeLive(readFileSync(join(a.site, "live.dat"), "utf8")), liveB = decodeLive(readFileSync(join(b.site, "live.dat"), "utf8"));
    assert.equal(json(liveB), json(liveA), "live page " + d + " " + h);
    assert.ok(!json(liveB).includes("MIA") && !json(liveB).includes("Miami"), "live page names the new code");
  }
  const strip = (t: string) => t.replace(/"updated":"[^"]*"/, "");
  assert.equal(readFileSync(join(b.dir, "state.json"), "utf8"), readFileSync(join(a.dir, "state.json"), "utf8"));
  const annA = JSON.parse(readFileSync(join(a.dir, "announce.json"), "utf8")), annB = JSON.parse(readFileSync(join(b.dir, "announce.json"), "utf8"));
  assert.deepStrictEqual(Object.keys(annB.posted).sort(), Object.keys(annA.posted).sort());
  assert.equal(json(annB.pending), json(annA.pending));
  for (const day of readdirSync(join(a.dir, "plays"))) {
    assert.deepStrictEqual(readdirSync(join(b.dir, "plays", day)).sort(), readdirSync(join(a.dir, "plays", day)).sort());
    for (const f of readdirSync(join(a.dir, "plays", day))) assert.equal(readFileSync(join(b.dir, "plays", day, f), "utf8"), readFileSync(join(a.dir, "plays", day, f), "utf8"), f);
  }
  assert.equal(strip(readFileSync(join(b.site, "grid.json"), "utf8")), strip(readFileSync(join(a.site, "grid.json"), "utf8")));
  assert.ok(!readFileSync(join(b.dir, "state.json"), "utf8").includes('"MIA"'));
  a.cleanup(); b.cleanup();
});

test("job: the end-of-day standings post is made at 4:20 PM from the games over by then, against the table the day began with", async () => {
  const t = tmp();
  const sheets = makeSheets(sampleTeams("ds"), "2026-12-07");
  const run = (d: string, h: string) => runJob({ sheets, dataDir: t.dir, siteDataDir: t.site, now: at(d, h) });
  const ann = () => JSON.parse(readFileSync(join(t.dir, "announce.json"), "utf8")) as { pendingDays?: { id: string; seasonDay: number; endMs: number; teams: { id: string; rankBefore?: number; rankAfter: number; w: number; l: number; dayW: number; dayL: number; eloBefore: number; eloAfter: number }[] }[]; dayStart?: { date: string }; posted: Record<string, string> };
  await run("2026-12-07", "06:05");
  assert.equal(ann().dayStart?.date, "2026-12-07", "the table at the start of the day is kept");
  await run("2026-12-07", "12:00");
  assert.equal(ann().pendingDays, undefined, "nothing before 4:20");
  await run("2026-12-07", "18:00"); // first run after 4:20 (any later game would be left out)
  let days = ann().pendingDays!;
  assert.equal(days.length, 1);
  const d1 = days[0]!;
  assert.equal(d1.id, "day|2026-12-07");
  assert.equal(d1.endMs, at("2026-12-07", "16:20").getTime());
  assert.equal(d1.teams.length, 20);
  assert.ok(d1.teams.every((x) => x.rankBefore === undefined), "no movement on the season's first day");
  assert.deepStrictEqual(d1.teams.map((x) => x.rankAfter), Array.from({ length: 20 }, (_, i) => i + 1));
  const games = d1.teams.reduce((n, x) => n + x.dayW + x.dayL, 0) / 2;
  assert.ok(games >= 40 && games <= 50, `${games} games by 4:20`);
  assert.ok(d1.teams.every((x) => x.dayW + x.dayL <= 5));
  assert.ok(d1.teams.every((x) => x.w === x.dayW && x.l === x.dayL));
  assert.ok(d1.teams.some((x) => x.eloAfter !== 1500) && d1.teams.every((x) => x.eloBefore === 1500));
  assert.equal(ann().dayStart, undefined, "cleared once the day's post is made");
  await run("2026-12-07", "20:00");
  assert.equal(ann().pendingDays!.length, 1, "made once");

  // Day 2 is missed entirely; the next morning's run makes its post too, with movement against the end of day 1.
  await run("2026-12-09", "06:05");
  days = ann().pendingDays!;
  assert.equal(days.length, 2);
  const d2 = days[1]!;
  assert.equal(d2.seasonDay, 2);
  assert.ok(d2.teams.every((x) => typeof x.rankBefore === "number"));
  for (const x of d2.teams) {
    assert.equal(x.w + x.l, d1.teams.find((y) => y.id === x.id)!.w + d1.teams.find((y) => y.id === x.id)!.l + x.dayW + x.dayL, x.id);
    assert.equal(x.eloBefore, d1.teams.find((y) => y.id === x.id)!.eloAfter, "Elo carries on from the last day " + x.id);
  }
  t.cleanup();
});

test("job: a day whose games all end before 4:20 still gets its standings post on the first run after 4:20", async () => {
  const t = tmp();
  const sheets = makeSheets(sampleTeams("dl"), "2026-12-07");
  const run = (d: string, h: string) => runJob({ sheets, dataDir: t.dir, siteDataDir: t.site, now: at(d, h) });
  const ann = () => JSON.parse(readFileSync(join(t.dir, "announce.json"), "utf8")) as { pendingDays?: { id: string; teams: { dayW: number; dayL: number }[] }[]; posted: Record<string, string> };
  await run("2026-12-07", "06:05");
  await run("2026-12-07", "16:15"); // every game is over; the day is finished before its standings time
  assert.equal(ann().pendingDays, undefined, "nothing before 4:20");
  await run("2026-12-07", "16:25");
  const days = ann().pendingDays!;
  assert.equal(days.length, 1);
  assert.equal(days[0]!.id, "day|2026-12-07");
  assert.equal(days[0]!.teams.reduce((n, x) => n + x.dayW + x.dayL, 0) / 2, 50, "the whole day");
  await run("2026-12-07", "16:30");
  assert.equal(ann().pendingDays!.length, 1, "made once");
  t.cleanup();
});

test("job: a mistake in the sheet stops the run, says where, and the next good run catches up", async () => {
  const t = tmp();
  const sheets = makeSheets(sampleTeams("j3"), "2026-12-07");
  const run = (date: string, hhmm: string) => runJob({ sheets, dataDir: t.dir, siteDataDir: t.site, now: at(date, hhmm) });
  await run("2026-12-07", "06:05");
  const before = readFileSync(join(t.dir, "state.json"), "utf8");
  setCell(sheets, "Players", 5, "moxie", "101");
  const bad = await run("2026-12-07", "09:00");
  assert.equal(bad.ok, false);
  assert.match(bad.warnings.join(), /moxie must be a number from 0 to 100/);
  assert.equal(readFileSync(join(t.dir, "state.json"), "utf8"), before, "nothing changed");
  assert.match(settingsValue(sheets, "Warning"), /moxie/);
  setCell(sheets, "Players", 5, "moxie", "55");
  const good = await run("2026-12-07", "09:30");
  assert.equal(good.ok, true);
  assert.ok(good.revealed > 0, "the games that ended while the sheet was wrong are revealed now");
  assert.equal(good.simulated.length, 0);
  t.cleanup();
});

test("job: a run that dies after saving the day, or before committing, loses nothing and repeats nothing", async () => {
  const sheetsA = makeSheets(sampleTeams("j4"), "2026-12-07");
  const sheetsB = makeSheets(sampleTeams("j4"), "2026-12-07");
  const a = tmp(), b = tmp();
  // Both leagues must use the same seed.
  await new PrivateStore(sheetsA).ensure(); await new PrivateStore(sheetsA).saveSeed("fixed-seed");
  await new PrivateStore(sheetsB).ensure(); await new PrivateStore(sheetsB).saveSeed("fixed-seed");
  const runA = (d: string, h: string) => runJob({ sheets: sheetsA, dataDir: a.dir, now: at(d, h) });
  const runB = (d: string, h: string) => runJob({ sheets: sheetsB, dataDir: b.dir, now: at(d, h) });

  // A: every run succeeds.
  await runA("2026-12-07", "06:05"); await runA("2026-12-07", "09:00"); await runA("2026-12-07", "23:00");
  await runA("2026-12-08", "06:05"); await runA("2026-12-08", "23:00");

  // B: the first run's commit is lost (the public state is gone, the sheet still holds the day), and so is another one later.
  await runB("2026-12-07", "06:05");
  rmSync(join(b.dir, "state.json"));
  const redo = await runB("2026-12-07", "09:00");
  assert.equal(redo.simulated.length, 0, "the saved day is used, not simulated again");
  assert.ok(readState(b.dir).league.book.games.length > 0);
  const mid = readFileSync(join(b.dir, "state.json"), "utf8");
  await runB("2026-12-07", "14:00");
  writeFileSync(join(b.dir, "state.json"), mid);
  await runB("2026-12-07", "23:00");
  await runB("2026-12-08", "06:05"); await runB("2026-12-08", "23:00");

  assert.equal(json(readState(b.dir).league.book), json(readState(a.dir).league.book));
  assert.equal(json(readState(b.dir).league.ledger), json(readState(a.dir).league.ledger));
  a.cleanup(); b.cleanup();
});

test("job: a season whose start date has passed unplayed is not started late, and a changed set of teams is refused", async () => {
  const t = tmp();
  const sheets = makeSheets(sampleTeams("j5"), "2026-12-07");
  const late = await runJob({ sheets, dataDir: t.dir, now: at("2026-12-09", "10:00") });
  assert.deepStrictEqual(late.simulated, []);
  assert.match(late.warnings.join(), /was due to start on 2026-12-07/);
  // Dropping a team from the sheet once the league exists is refused.
  const rows = sheets.rows("Players");
  const teamCol = rows[0]!.indexOf("Team");
  sheets.setTab("Players", rows.filter((r, i) => i === 0 || r[teamCol] !== "PHI"));
  const refused = await runJob({ sheets, dataDir: t.dir, now: at("2026-12-07", "07:00") });
  assert.equal(refused.ok, false);
  assert.match(refused.warnings.join(), /set of teams/);
  t.cleanup();
});

test("job: while ballparks are off the Ballparks tab is never read; on, its parks reach the roster page and park factors", async () => {
  const t = tmp();
  const sheets = makeSheets(sampleTeams("j7"), "2026-12-07");
  sheets.setTab("Ballparks", [["Team", "Ballpark", "LF", "LCF", "CF", "RCF", "RF", "Wall height"], ["PHI", "Short Porch", "300", "340", "370", "340", "300", "8"]]);
  await runJob({ sheets, dataDir: t.dir, now: at("2026-12-07", "06:05") });
  assert.ok(!sheets.calls.some((c) => c.includes("Ballparks")));
  (CONFIG.ballparks as { enabled: boolean }).enabled = true;
  try {
    const t2 = tmp();
    await runJob({ sheets, dataDir: t2.dir, now: at("2026-12-07", "06:05"), siteDataDir: t2.dir });
    assert.ok(sheets.calls.some((c) => c === "get Ballparks"));
    const roster = JSON.parse(readFileSync(join(t2.dir, "roster.json"), "utf8")) as { teams: { id: string; park?: { name: string; lf: number } }[] };
    assert.deepEqual(roster.teams.find((x) => x.id === "PHI")!.park?.name, "Short Porch");
    assert.equal(roster.teams.find((x) => x.id !== "PHI")!.park, undefined);
    const index = JSON.parse(readFileSync(join(t2.dir, "index.json"), "utf8")) as { parkFactors: Record<string, number> };
    assert.ok(index.parkFactors["PHI"]! > 1);
    t2.cleanup();
  } finally { (CONFIG.ballparks as { enabled: boolean }).enabled = false; }
  t.cleanup();
});

test("job: a Google outage fails the run without touching the public data", async () => {
  const t = tmp();
  const sheets = makeSheets(sampleTeams("j6"), "2026-12-07");
  sheets.failWith = new Error("Google Sheets answered 503");
  const rep = await runJob({ sheets, dataDir: t.dir, now: at("2026-12-07", "06:05") });
  assert.equal(rep.ok, false);
  assert.match(rep.warnings.join(), /503/);
  assert.equal(existsSync(join(t.dir, "state.json")), false);
  t.cleanup();
});

test("sheet id: accepts the id or the whole address, refuses anything else", () => {
  const id = "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcde";
  assert.equal(sheetIdFrom(`  ${id}\n`), id);
  assert.equal(sheetIdFrom(`https://docs.google.com/spreadsheets/d/${id}/edit#gid=0`), id);
  assert.throws(() => sheetIdFrom("a b"), /does not look like a sheet ID/);
  assert.throws(() => sheetIdFrom("short"), /does not look like a sheet ID/);
});

await queue;
console.log(`\n${passed} job tests passed`);
