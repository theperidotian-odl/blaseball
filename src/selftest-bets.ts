// Tests for betting (src/bets): counting, prices, taking bets, settling, and that nothing leaks before bets close.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { balance, BetRefused, emptyBook, grant, leaderboard, payout, place, publicBook, settle, type Book, type OpenBoard } from "./bets/book.js";
import { BETS_FILE, buildBoard, lockMs, openBoard, resultsFrom, type Board } from "./bets/board.js";
import { seasonOdds } from "./bets/futures.js";
import { factsOf, totalBases, type GameFacts } from "./bets/lines.js";
import { american, parseSelection, price, settleFuture, settleGame, type Outcome } from "./bets/markets.js";
import { chance, forecastGame, over, rateBook } from "./bets/model.js";
import { BetStore } from "./bets/store.js";
import { instantOf } from "./clock.js";
import { CONFIG } from "./config.js";
import { makeSampleLeague } from "./data/sample.js";
import { runJob } from "./job.js";
import { League } from "./league.js";
import { buildLiveDay, decodeLive, type LiveGame } from "./live.js";
import type { PublicData } from "./publicdata.js";
import { MemorySheets } from "./sheet/memory.js";
import { playersSheetTable } from "./sheet/template.js";
import { blankBat, blankPit, type SeasonSummary } from "./stats.js";
import { FIELD_POSITIONS, type Team } from "./types.js";

let n = 0;
const test = async (name: string, f: () => void | Promise<void>): Promise<void> => { await f(); n++; console.log(`ok  ${name}`); };
const refused = (code: string, f: () => unknown): void => assert.throws(f, (e) => e instanceof BetRefused && e.code === code, `should be refused: ${code}`);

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
const LIMITS = { minStake: 100, maxStake: 0, maxPayout: 0, maxLegs: 6 };
const KEY = "2026-12-28/21600-AAA-BBB", KEY2 = "2026-12-28/25200-CCC-DDD";
const board = (): OpenBoard => ({ odds: new Map([[`${KEY}|ml||AAA`, 1.9], [`${KEY}|tot|8.5|over`, 1.85], [`${KEY2}|ml||CCC`, 2.5], ["f:2|champion||AAA", 12]]), lockAt: new Map([[KEY, 1000], [KEY2, 2000], ["f:2", 1000]]) });
const rich = (): Book => { const b = emptyBook(); grant(b, { ref: "start|a", account: "a", amount: 10_000, at: 0 }); return b; };

await test("the counts bets settle on match the stats book, for every player of a match day", () => {
  const league = new League(sampleTeams("facts"), { seed: "facts", startDate: "2026-12-07" });
  const buf = league.simulateDay();
  const bat: Record<string, any> = {}, pit: Record<string, any> = {};
  buildLiveDay(buf, league.teams).games.forEach((g, i) => {
    const rec = buf.games[i]!, f = factsOf(rec.key, JSON.parse(JSON.stringify(g)) as LiveGame);
    assert.deepEqual([f.awayRuns, f.homeRuns], [rec.awayScore, rec.homeScore]);
    for (const [into, from] of [[bat, f.bat], [pit, f.pit]] as const) for (const [id, l] of Object.entries(from)) { const t = (into[id] ??= {}); for (const [k, v] of Object.entries(l)) t[k] = (t[k] ?? 0) + v; }
  });
  league.reveal(buf);
  let checked = 0;
  for (const [k, l] of Object.entries(league.book.bat)) {
    const mine = bat[k.split("|")[2]!];
    if (!mine) { assert.equal(l.pa, 0); continue; }
    for (const c of ["pa", "ab", "h", "d2", "d3", "hr", "bb", "k", "rbi", "sb", "cs", "gdp"] as const) { assert.equal(mine[c], l[c], `${k} ${c}`); checked++; }
  }
  for (const [k, l] of Object.entries(league.book.pit)) for (const c of ["outs", "bf", "h", "r", "bb", "k", "hr"] as const) { assert.equal(pit[k.split("|")[2]!][c], l[c], `${k} ${c}`); checked++; }
  assert.ok(checked > 2000);
});

await test("prices: the house's cut, limits, American odds", () => {
  assert.equal(price(0.5, 0), 2);
  assert.equal(price(0.5, 0.05), 1.9);
  assert.equal(price(0.999), undefined);
  assert.equal(price(0.001), undefined);
  assert.equal(american(2.5), "+150");
  assert.equal(american(1.5), "-200");
});

await test("every kind of bet settles by its rule", () => {
  const g: GameFacts = { key: KEY, away: "AAA", home: "BBB", awayRuns: 5, homeRuns: 3, bat: { p1: { ...blankBat(), pa: 4, ab: 4, h: 2, d2: 1, hr: 1 }, p2: { ...blankBat(), g: 1 } }, pit: { p9: { ...blankPit(), k: 7 } } };
  const is = (rest: string, want: Outcome): void => assert.equal(settleGame(`${KEY}|${rest}`, g), want, rest);
  is("ml||AAA", "won"); is("ml||BBB", "lost");
  is("rl|-1.5|AAA", "won"); is("rl|1.5|BBB", "lost"); is("rl|2.5|BBB", "won");
  is("tot|7.5|over", "won"); is("tot|8.5|over", "lost"); is("tot|8.5|under", "won");
  is("tt:BBB|3.5|under", "won"); is("tt:AAA|3.5|over", "won");
  is("hits:p1|1.5|over", "won"); is("hr:p1|0.5|under", "lost"); is("tb:p1|5.5|over", "won"); is("so:p9|7.5|over", "lost");
  assert.equal(totalBases(g.bat.p1!), 6);
  is("hits:p2|0.5|under", "void"); is("hits:nobody|0.5|over", "void"); is("so:nobody|5.5|over", "void");
  assert.throws(() => settleGame(`${KEY2}|ml||AAA`, g));
  const s = { season: 2, champion: "AAA", seeds: ["AAA", "BBB"] } as unknown as SeasonSummary;
  assert.deepEqual(["champion||AAA", "champion||BBB", "playoffs||BBB", "playoffs||CCC"].map((x) => settleFuture(`f:2|${x}`, s)), ["won", "lost", "won", "lost"]);
});

await test("taking bets: funds, stakes, closing time, moved odds, one bet per game in a parlay", () => {
  const b = rich(), o = board(), ml = { id: `${KEY}|ml||AAA`, odds: 1.9 }, other = { id: `${KEY2}|ml||CCC`, odds: 2.5 };
  const t = (id: string, stake: number, legs = [ml], account = "a") => ({ id, account, stake, legs, at: 0 });
  assert.equal(place(b, t("1", 4000), o, 999, LIMITS).at, 999, "stamped with the bet taker's clock");
  assert.equal(balance(b, "a"), 6000);
  place(b, t("1", 4000), o, 999, LIMITS);
  assert.equal(balance(b, "a"), 6000, "a double click bets once");
  refused("account", () => place(b, t("1", 100, [ml], "z"), o, 1, LIMITS));
  refused("account", () => place(b, t("2", 100, [ml], "z"), o, 1, LIMITS));
  refused("funds", () => place(b, t("2", 6001), o, 1, LIMITS));
  for (const bad of [0, -500, 99, 150.5, NaN, Infinity]) refused("stake", () => place(b, t("2", bad), o, 1, LIMITS));
  refused("stake", () => place(b, t("2", 500), o, 1, { ...LIMITS, maxStake: 400 }));
  refused("closed", () => place(b, t("2", 100), o, 1000, LIMITS));
  refused("closed", () => place(b, t("2", 100, [{ id: `${KEY}|ml||ZZZ`, odds: 5 }]), o, 1, LIMITS));
  refused("odds", () => place(b, t("2", 100, [{ ...ml, odds: 19 }]), o, 1, LIMITS));
  refused("legs", () => place(b, t("2", 100, []), o, 1, LIMITS));
  refused("legs", () => place(b, t("2", 100, [ml, { id: `${KEY}|tot|8.5|over`, odds: 1.85 }]), o, 1, LIMITS));
  refused("legs", () => place(b, t("2", 100, [other, { id: "f:2|champion||AAA", odds: 12 }]), o, 1, LIMITS));
  refused("closed", () => place(b, t("2", 100, [ml, other]), o, 1500, LIMITS));
  assert.equal(b.tickets.length, 1, "a refused bet leaves nothing behind");
});

await test("settling: wins, losses, void legs, parlays; running it twice pays once", () => {
  const b = rich(), o = board(), ml = { id: `${KEY}|ml||AAA`, odds: 1.9 }, other = { id: `${KEY2}|ml||CCC`, odds: 2.5 };
  place(b, { id: "single", account: "a", stake: 1000, legs: [ml], at: 0 }, o, 1, LIMITS);
  place(b, { id: "parlay", account: "a", stake: 1000, legs: [ml, other], at: 0 }, o, 1, LIMITS);
  const known: Record<string, Outcome> = { [ml.id]: "won" };
  settle(b, (id) => known[id], 5, LIMITS);
  assert.deepEqual(b.results.map((r) => [r.ticket, r.paid]), [["single", 1900]], "the parlay waits for its second game");
  assert.equal(balance(b, "a"), 10_000 - 2000 + 1900);
  known[other.id] = "won";
  assert.equal(settle(b, (id) => known[id], 6, LIMITS)[0]!.paid, 4750);
  assert.equal(settle(b, (id) => known[id], 7, LIMITS).length, 0);
  assert.equal(balance(b, "a"), 10_000 - 2000 + 1900 + 4750);
  assert.deepEqual(leaderboard(b)[0], { account: "a", balance: 14_650, open: 0, staked: 2000, returned: 6650, won: 2, lost: 0 });
  assert.equal(payout(1000, [ml, other], ["void", "won"], LIMITS), 2500);
  assert.equal(payout(1000, [ml, other], ["void", "void"], LIMITS), 1000);
  assert.equal(payout(1000, [ml, other], ["lost", "won"], LIMITS), 0);
  assert.equal(payout(1000, [ml, other], ["won", "won"], { ...LIMITS, maxPayout: 3000 }), 3000);
  assert.equal(payout(300, [{ id: "x", odds: 1.1 }], ["won"], LIMITS), 330, "no rounding slips");
  const c = rich();
  place(c, { id: "p", account: "a", stake: 1000, legs: [ml, other], at: 0 }, o, 1, LIMITS);
  assert.equal(settle(c, (id) => (id === ml.id ? "lost" : undefined), 5, LIMITS)[0]!.outcome, "lost", "one lost leg settles a parlay at once");
});

await test("everyone sees that a bet was placed, not what it was on or how much", () => {
  const b = rich();
  place(b, { id: "secret", account: "a", stake: 777, legs: [{ id: `${KEY}|ml||AAA`, odds: 1.9 }], at: 0 }, board(), 5, LIMITS);
  const p = publicBook(b);
  assert.deepEqual(p.placed, [{ account: "a", at: 5 }]);
  assert.equal(p.leaders[0]!.balance, 10_000, "the balance doesn't drop until the bet is settled, which would show the stake");
  assert.ok(!/AAA|secret|open|777|9223/.test(JSON.stringify(p)));
});

await test("money is given once per reference", () => {
  const b = rich();
  assert.equal(grant(b, { ref: "start|a", account: "a", amount: 10_000, at: 9 }), false);
  assert.equal(balance(b, "a"), 10_000);
});

await test("the model: better hitters and pitchers win more, and the odds of one game agree with each other", () => {
  const bat: Record<string, any> = {}, pit: Record<string, any> = {};
  const side = (id: string, h: number, k: number) => {
    const lineup = Array.from({ length: 8 }, (_, i) => `${id}${i}`);
    for (const p of lineup) bat[p] = { ...blankBat(), pa: 400, ab: 360, bb: 40, h, d2: 15, hr: 12, k: 80 };
    pit[`${id}P`] = { ...blankPit(), bf: 700, h: 140, bb: 70, k, hr: 20, outs: 490 };
    return { id, lineup, starter: `${id}P` };
  };
  const good = side("G", 120, 200), bad = side("B", 70, 90);
  const book = rateBook(bat, pit, new Set(["GP", "BP"])), f = forecastGame(bad, good, book, "x"), again = forecastGame(bad, good, book, "x");
  assert.ok(chance(f, (a, h) => h > a) > 0.62);
  assert.deepEqual(f.home, again.home, "the same inputs give the same odds");
  assert.ok(over(f.hits.G0!, 0.5) > over(f.hits.B0!, 0.5) && over(f.so.GP!, 7.5) > over(f.so.BP!, 7.5));
  assert.equal(chance(f, (a, h) => a === h), 0, "no ties");
});

await test("season-long odds add up: one champion, eight playoff teams", () => {
  const teams = sampleTeams("fut"), rates = rateBook({}, {}, new Set(teams.flatMap((t) => t.rotation)));
  const o = seasonOdds({ teams, rates, ledger: [], season: 2, seed: "s", sims: 60 });
  const total = (r: Record<string, number>): number => Object.values(r).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(total(o.champion) - 1) < 1e-9 && Math.abs(total(o.playoffs) - 8) < 1e-9);
});

await test("a match day through the daily job: no unplayed game is published before its bets close, and bets are paid", async () => {
  const root = mkdtempSync(join(tmpdir(), "bets-")), dir = join(root, "data"), site = join(root, "site");
  try {
    const teams = sampleTeams("job"), sheets = new MemorySheets({ Players: playersSheetTable(teams), Settings: [["setting", "value"], ["next_season_start", "2026-12-21"], [], ["Last playoffs ended", ""], ["Seasons played", ""]] });
    const run = async (h: number, m = 0, date = "2026-12-21"): Promise<{ now: number; board: Board }> => {
      const now = instantOf(date, h * 3600 + m * 60), r = await runJob({ sheets, dataDir: dir, siteDataDir: site, now: new Date(now), betting: true });
      assert.ok(r.ok && !r.warnings.length, r.warnings.join("; "));
      return { now, board: JSON.parse(readFileSync(join(site, BETS_FILE), "utf8")) as Board };
    };
    const store = new BetStore(sheets);
    const first = await run(5, 5);
    assert.equal(first.board.games.length, 50, "season 1's first day has 50 games");
    assert.equal(first.board.futures, undefined, "season-long bets are closed while a day is open");
    assert.equal(decodeLive(readFileSync(join(site, "live.dat"), "utf8")).games.length, 0);
    await store.addGrants([{ ref: "start|a", account: "a", amount: 1_000_000, at: 0 }]);
    const book = await store.load(), open = openBoard(first.board);
    // One of everything on the first game, and both sides of a later game's moneyline.
    const g0 = first.board.games[0]!, late = first.board.games.at(-1)!;
    const picks = [...g0.markets.flatMap((m) => m.selections), ...late.markets[0]!.selections];
    picks.forEach((s, i) => place(book, { id: `t${i}`, account: "a", stake: 100, legs: [s], at: 0 }, open, first.now, LIMITS));
    await store.addTickets(book.tickets);

    for (const [h, m] of [[5, 29], [5, 30], [6, 50], [9, 0], [12, 30]] as const) {
      const { now, board } = await run(h, m);
      const live = decodeLive(readFileSync(join(site, "live.dat"), "utf8")).games;
      for (const g of live) assert.ok(g.s - lockMs() <= now, `${g.k} is out early at ${h}:${m}`);
      for (const g of board.games) assert.ok(g.lockAt > now && !live.some((l) => l.s === g.lockAt + lockMs() && l.home.id === g.home), `${g.key} is open to bets after its plays are out`);
      const ratings = Object.keys((JSON.parse(readFileSync(join(site, "elo.json"), "utf8")) as { live: object }).live);
      assert.equal(ratings.length, live.length);
      if (h === 5) assert.equal(live.length, m === 30 ? 5 : 0);
    }
    const mid = await store.load();
    assert.ok(mid.results.length >= g0.markets.length && mid.results.length < picks.length, "the early game is settled, the late one is not");
    await run(17, 0);
    const end = await store.load(), state = JSON.parse(readFileSync(join(dir, "state.json"), "utf8")) as PublicData;
    assert.equal(end.results.length, picks.length);
    // every two-sided market: exactly one side won
    for (const m of [...g0.markets, late.markets[0]!]) {
      const outs = m.selections.map((s) => end.results.find((r) => end.tickets.find((t) => t.id === r.ticket)!.legs[0]!.id === s.id)!.outcome);
      if (outs.length === 2) assert.deepEqual(outs.sort(), ["lost", "won"], m.market);
    }
    const [a, h, sec] = [late.away, late.home, Number(late.key.split("/")[1]!.split("-")[0])];
    const row = state.league.book.games.find((g) => g.away === a && g.home === h && g.startSec === sec)!;
    const winner = row.homeScore > row.awayScore ? h : a;
    const wonTicket = end.results.find((r) => end.tickets.find((t) => t.id === r.ticket)!.legs[0]!.id === `${late.key}|ml||${winner}`)!;
    assert.equal(wonTicket.outcome, "won");
    const before = balance(end, "a");
    const night = await run(20, 0);
    assert.equal(balance(await store.load(), "a"), before, "another run pays nobody twice");
    assert.ok(night.board.futures && night.board.date === "2026-12-22", "the next day's games and season-long bets are up in the evening");
    // a game that never took place gives the stake back
    const league = League.fromPublicState(state.league, teams, "x"), result = resultsFrom(league, dir, state.directory.players);
    assert.equal(result("2026-12-21/3600-PHI-ATL|ml||PHI"), "void");
    assert.equal(result("2026-12-22/21600-PHI-ATL|ml||PHI"), undefined);
    assert.equal(result("f:1|champion||PHI"), undefined);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

await test("the odds use public numbers only: hidden ratings, the seed and the simulated results change nothing", () => {
  const make = (seed: string, twist: boolean): Board => {
    const teams = sampleTeams("same"), league = new League(teams, { seed: "same", startDate: "2026-12-07" });
    league.reveal(league.simulateDay());
    if (twist) for (const t of teams) for (const p of t.players) for (const k of Object.keys(p.stats) as (keyof typeof p.stats)[]) p.stats[k] = 1 - p.stats[k]!;
    const buf = league.simulateDay();
    if (twist) for (const g of buf.games) { g.homeScore = 99; g.awayScore = 0; g.endSec += 500; }
    return buildBoard(league, buf, instantOf(buf.date, 5 * 3600));
  };
  assert.deepEqual(make("a", false), make("b", true));
});

await test("switched off (as it ships), nothing about betting is written", async () => {
  assert.equal(CONFIG.betting.enabled, false);
  const root = mkdtempSync(join(tmpdir(), "bets-")), site = join(root, "site");
  try {
    const sheets = new MemorySheets({ Players: playersSheetTable(sampleTeams("off")), Settings: [["setting", "value"], ["next_season_start", "2026-12-21"], [], ["Last playoffs ended", ""], ["Seasons played", ""]] });
    await runJob({ sheets, dataDir: join(root, "data"), siteDataDir: site, now: new Date(instantOf("2026-12-21", 5 * 3600 + 300)) });
    assert.ok(!existsSync(join(site, BETS_FILE)) && !(await sheets.tabs()).some((t) => t.startsWith("Bet")));
    assert.equal(decodeLive(readFileSync(join(site, "live.dat"), "utf8")).games.length, 50, "the live page's file is as before");
    assert.ok(!readdirSync(site).some((f) => f.includes("bet")));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

await test("bet ids that make no sense are refused", () => { for (const bad of ["", "x", "a|b", "a||c|d"]) assert.throws(() => parseSelection(bad)); });
console.log(`${n} betting tests passed`);
