// Tests for the end-of-season awards (src/awards.ts), their table and their Discord ceremony post. Run by `npm test`.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addPendingAwards, announce, loadAnnounce, loadTemplate, renderAwards, LIMITS, type Send } from "./announce.js";
import { AWARD_RULES, awardRace, computeAwards } from "./awards.js";
import { makeSampleLeague } from "./data/sample.js";
import { buildTables } from "./export.js";
import { League, matchdayOf } from "./league.js";
import { tableSource } from "./publicdata.js";
import { buildDirectory } from "./publicdata.js";
import { blankPit, type Book } from "./stats.js";
import type { FieldPosition, Team } from "./types.js";

let passed = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  await fn();
  passed++;
  console.log(`ok  ${name}`);
}

const POS: FieldPosition[] = ["C", "1B", "2B", "SS", "3B", "RF", "LF", "CF"];
function season1(seed: string): { league: League; teams: Team[] } {
  const teams = makeSampleLeague(20, seed);
  for (const t of teams) {
    t.positions = Object.fromEntries(t.lineup.map((id, i) => [id, POS[i]!]));
    t.players.forEach((p, i) => { p.number = i + 1; });
  }
  const league = new League(teams, { seed, startDate: "2026-12-07" });
  league.playSeason1();
  return { league, teams };
}

const { league, teams } = season1("awards");
const awards = league.book.seasons[0]!.awards!;
const TEMPLATE = loadTemplate(join(import.meta.dirname, "..", "data", "discord-template.json"));
const dir = mkdtempSync(join(tmpdir(), "awards-"));
let n = 0;
const newFile = (): string => join(dir, `a${n++}.json`);
const noSleep = async (): Promise<void> => {};

await test("a season's awards are stored when the Final ends: MVP and Cy Young (no Rookie of the Year in season 1), nine Silver Sluggers (pitchers too), nine Gold Gloves", () => {
  assert.equal(awards.season, 1);
  const keys = awards.awards.map((a) => a.key);
  assert.deepStrictEqual(keys.slice(0, 2), ["mvp", "cy"]);
  assert.ok(!keys.includes("roy"), "no Rookie of the Year in season 1");
  assert.equal(keys.filter((k) => k.startsWith("ss-")).length, 9);
  assert.equal(keys.filter((k) => k.startsWith("gg-")).length, 9);
  for (const a of awards.awards) assert.ok(a.winner, `${a.key} has a winner`);
  assert.equal(awards.awards.find((a) => a.key === "cy")!.winner!.pos, "P");
  for (const a of awards.awards.filter((x) => x.key.startsWith("ss-"))) assert.equal(a.winner!.pos, a.pos);
  assert.ok(Object.keys(AWARD_RULES).length >= 6);
});

await test("winners are qualified, finalists follow the winner, and the same league gives the same awards", () => {
  const games = (id: string): number => { const s = league.book.seasons[0]!.standings.find((r) => r.teamId === id)!; return s.w + s.l + s.t; };
  for (const a of awards.awards.filter((x) => x.key === "mvp" || x.key.startsWith("ss-"))) {
    const w = a.winner!;
    if (w.pos !== "P") assert.ok(league.book.bat[`1|Regular|${w.id}`]!.pa >= 3.1 * games(w.teamId), `${w.name} qualifies`);
  }
  for (const a of awards.awards) assert.equal(a.finalists!.length, 5, `${a.key}: the winner and the next five`);
  assert.ok(awards.awards.find((a) => a.key === "mvp")!.winner!.pos !== "P", "the MVP counts hitting only");
  const again = season1("awards").league.book.seasons[0]!.awards!;
  assert.deepStrictEqual(again, awards);
});

await test("the Gold Glove goes by plays made in games (share of chances turned into outs), and the public state shows no ratings", () => {
  for (const a of awards.awards.filter((x) => x.key.startsWith("gg-"))) {
    assert.match(a.winner!.line, /plays made, \d+ of \d+ chances/);
    const rate = (p: { values?: string[] }) => Number(p.values![0]);
    const list = [a.winner!, ...a.finalists!];
    for (let i = 1; i < list.length; i++) assert.ok(rate(list[i - 1]!) >= rate(list[i]!), `${a.key} in order`);
    const f = league.book.fld![`1|Regular|${a.winner!.id}`]!;
    assert.equal(a.winner!.values![1], String(f.ch));
    assert.equal(a.winner!.values![2], String(f.pm));
  }
  const dump = JSON.stringify(league.toPublicState());
  for (const k of ["anticapitalism", "chasiness", "omniscience", "tenaciousness", "watchfulness", "buoyancy"]) assert.ok(!dump.includes(k), k);
});

await test("from season 2, rookies are only players with no earlier games; season 1 has none", () => {
  const team = teams[0]!;
  const [vet, rookie] = [team.rotation[0]!, team.rotation[1]!];
  const book: Book = JSON.parse(JSON.stringify(league.book));
  for (const k of Object.keys(book.pit)) if (k.endsWith(`|${rookie}`)) delete book.pit[k];
  for (const k of Object.keys(book.bat)) if (k.endsWith(`|${rookie}`)) delete book.bat[k];
  const good = (r: number) => ({ ...blankPit(), g: 8, outs: 3 * 38 * 4, bf: 400, r, w: 8, l: 0 });
  book.pit[`2|Regular|${vet}`] = good(2);
  book.pit[`2|Regular|${rookie}`] = good(10);
  const standings = league.book.seasons[0]!.standings.map((r) => ({ teamId: r.teamId, w: r.w, l: r.l, t: r.t }));
  const roy = computeAwards({ season: 2, book, teams, standings, seeds: [] }).awards.find((a) => a.key === "roy")!;
  assert.equal(roy.winner!.id, rookie);
  assert.equal(computeAwards({ season: 1, book: league.book, teams, standings, seeds: [] }).awards.find((a) => a.key === "roy"), undefined);
});

await test("the Awards table lists the winner, runner-up and finalist", () => {
  const tables = buildTables(tableSource(league, buildDirectory(league)));
  const t = tables.find((x) => x.name === "Awards")!;
  const mvp = t.rows.filter((r) => r[1] === "Most Valuable Player").map((r) => r[3]);
  assert.deepStrictEqual(mvp, ["Winner", "Runner-up", "Finalist", "Finalist", "Finalist", "Finalist"]);
  assert.equal(t.rows.filter((r) => r[1] === "Gold Glove").length, 9 * 6);
});

await test("the ceremony is queued once, posts after the games exactly once, and fits Discord's limits", async () => {
  const file = newFile();
  const f0 = loadAnnounce(file);
  const f1 = addPendingAwards(f0, league.book.seasons, 5000);
  assert.equal(f1.pendingAwards!.length, 1);
  assert.equal(addPendingAwards(f1, league.book.seasons, 9000).pendingAwards!.length, 1, "not queued twice");
  const e = renderAwards(f1.pendingAwards![0]!, TEMPLATE);
  assert.ok(e.title.includes("Season 1") && e.title.length <= LIMITS.title && e.description.length <= LIMITS.description);
  assert.ok(e.description.includes("Most Valuable Player") && /#\d+ /.test(e.description) && e.description.includes("Gold Glove P"));
  assert.ok(!/anticapitalism|chasiness|rating/i.test(e.description));
  const { saveAnnounce } = await import("./announce.js");
  saveAnnounce(file, f1);
  const sent: string[] = [];
  const send: Send = async (b) => { sent.push(b); return { status: 204, text: "" }; };
  const r1 = await announce({ file, template: TEMPLATE, now: 6000, send, sleep: noSleep });
  assert.deepStrictEqual(r1.posted, ["awards|s1"]);
  assert.equal(sent.length, 1);
  assert.ok(!sent[0]!.includes("allowed_mentions\":{\"parse\":[\"") && sent[0]!.includes('"parse":[]'));
  const r2 = await announce({ file, template: TEMPLATE, now: 7000, send, sleep: noSleep });
  assert.equal(r2.posted.length, 0);
  assert.equal(sent.length, 1);
  assert.equal(addPendingAwards(loadAnnounce(file), league.book.seasons, 9000).pendingAwards, undefined, "a posted ceremony is never queued again");
});

await test("a refused webhook leaves the ceremony waiting, and a baseline run marks it posted without sending", async () => {
  const { saveAnnounce } = await import("./announce.js");
  const file = newFile();
  saveAnnounce(file, addPendingAwards(loadAnnounce(file), league.book.seasons, 1));
  const refuse: Send = async () => ({ status: 404, text: "" });
  const r = await announce({ file, template: TEMPLATE, now: 10, send: refuse, sleep: noSleep });
  assert.deepStrictEqual(r.failed, ["awards|s1"]);
  assert.equal(loadAnnounce(file).pendingAwards!.length, 1);
  const sent: string[] = [];
  await announce({ file, template: TEMPLATE, now: 20, baseline: true, send: async (b) => { sent.push(b); return { status: 204, text: "" }; }, sleep: noSleep });
  assert.equal(sent.length, 0);
  assert.equal(loadAnnounce(file).pendingAwards, undefined);
  assert.ok(loadAnnounce(file).posted["awards|s1"]);
});

await test("the race: every award's top 10 so far, qualified only, best first; nothing about ratings", () => {
  const standings = league.book.seasons[0]!.standings.map((r) => ({ teamId: r.teamId, w: r.w, l: r.l, t: r.t }));
  const race = awardRace({ season: 1, book: league.book, teams, standings });
  for (const a of race.awards) {
    assert.ok(a.race!.length <= 10 && a.race!.length > 0, a.key);
    assert.equal(a.race![0]!.id, awards.awards.find((x) => x.key === a.key)!.winner!.id, `${a.key}: the race leader is the winner`);
    for (const p of a.race!) assert.equal(p.values!.length, a.columns!.length);
  }
  assert.ok(race.awards.find((a) => a.key === "mvp")!.race!.every((p) => p.pos !== "P"));
  assert.ok(!/anticapitalism|chasiness|omniscience|tenaciousness|watchfulness/.test(JSON.stringify(race)));
});

await test("All-Star and Toilet Bowl: 18-player pools (two per position, nobody in both), a snake draft into full teams, played after the last regular day's games and counted nowhere", () => {
  const ts = makeSampleLeague(20, "events");
  for (const t of ts) { t.positions = Object.fromEntries(t.lineup.map((id, i) => [id, POS[i]!])); t.players.forEach((p, i) => { p.number = i + 1; }); }
  const l = new League(ts, { seed: "events", startDate: "2026-12-07" });
  const days = l.schedule().filter((d) => d.kind === "regular").length;
  for (let d = 1; d < days; d++) l.reveal(l.simulateDay());
  const last = l.schedule().find((d) => d.kind === "regular" && d.seasonDay === days)!;
  assert.deepStrictEqual(last.games.filter((g) => g.ev).map((g) => [g.ev, g.tbd]), [["Toilet Bowl", 1], ["All-Star Game", 1]], "placeholders before the draft");
  const before = awardRace({ season: 1, book: l.book, teams: ts, standings: l.standings() }).events!;
  assert.equal(before.allStar.length, 18); assert.equal(before.toiletBowl.length, 18);
  const both = new Set(before.allStar.map((p) => p.id));
  assert.ok(before.toiletBowl.every((p) => !both.has(p.id)), "nobody is in both pools");
  const statsBefore = JSON.stringify(l.book.bat).length;
  const buf = l.simulateDay();
  assert.equal(buf.events!.length, 2);
  for (const ev of buf.events!) {
    const pool = ev.key === "allStar" ? before.allStar : before.toiletBowl;
    for (const side of ev.sides) {
      assert.equal(side.picks.length, 9, `${side.id} has 9 players`);
      assert.equal(new Set(side.picks.map((p) => p.pos)).size, 9, `${side.id} has one per position`);
      for (const p of side.picks) assert.ok(pool.some((x) => x.id === p.id), "picked from the pool");
    }
    assert.equal(ev.homeId, ev.sides[1].id, "the team that picked second is at home");
    const vals = ev.sides[0].picks.concat(ev.sides[1].picks);
    assert.equal(vals.length, 18);
  }
  const ex = buf.games.filter((g) => g.phase === "exhibition");
  assert.deepStrictEqual(ex.map((g) => [g.round, g.startSec]).sort(), [["All-Star Game", 61200], ["Toilet Bowl", 57600]]);
  assert.equal(buf.games.length, 22);
  l.setEvents(buf.events!);
  l.reveal(buf);
  assert.equal(l.run!.phase, "playoffs", "the regular season is over");
  for (const g of ex) assert.ok(!l.book.games.some((x) => x.home === g.homeId || x.away === g.homeId), "not in the game log");
  assert.ok(!Object.keys(l.book.bat).some((k) => k.includes("Exhibition")));
  assert.ok(JSON.stringify(l.book.bat).length >= statsBefore);
  assert.ok(!l.standings().some((r) => ["AUR", "GLD", "PEE", "POO"].includes(r.teamId)));
  const sched = l.schedule().find((d) => d.kind === "regular" && d.seasonDay === days)!.games.filter((g) => g.ev);
  assert.ok(sched.every((g) => !g.tbd && typeof g.as === "number" && typeof g.hs === "number"), "the schedule carries the drafted teams and the scores");
  assert.equal(matchdayOf(buf).games.length, 20, "the match day summary counts regular games only");
});

console.log(`\n${passed} awards tests passed`);
