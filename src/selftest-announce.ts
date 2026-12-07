// Tests for the Discord announcements (src/announce.ts). Run by `npm test`.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  FIELDS, LIMITS, addPending, emojiLineScore, fieldsOf, announce, chunkEmbeds, gameLink, loadAnnounce, loadTemplate, payloadOf, recorder, renderGame,
  saveAnnounce, templateProblems, renderDay, addPendingDays, type DayAnnouncement, webhookSender, type Announcement, type Embed, type Send, type Template,
} from "./announce.js";
import { instantOf } from "./clock.js";
import { makeSampleLeague } from "./data/sample.js";
import { League, type DayBuffer } from "./league.js";

let passed = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  await fn();
  passed++;
  console.log(`ok  ${name}`);
}

const TEMPLATE = loadTemplate(join(import.meta.dirname, "..", "data", "discord-template.json"));
const WEBHOOK = "https://discord.com/api/webhooks/123456789/SECRET-token-abc";
const dir = mkdtempSync(join(tmpdir(), "announce-"));
let n = 0;
const newFile = (): string => join(dir, `announce${n++}.json`);

/** A league with one match day revealed in full, and the announcements recorded as the games went in. */
function oneDay(): { league: League; buf: DayBuffer; items: Announcement[] } {
  const teams = makeSampleLeague(10, "ann");
  const league = new League(teams, { seed: "ann", startDate: "2026-12-07" });
  const buf = league.simulateDay();
  const items: Announcement[] = [];
  league.reveal(buf, Infinity, recorder(teams, buf, items));
  return { league, buf, items };
}
const okSend = (log: string[] = []): Send => async (b) => { log.push(b); return { status: 204, text: "" }; };
const noSleep = async (): Promise<void> => {};
const base = (file: string, now: number, extra: object = {}) => ({ file, template: TEMPLATE, now, sleep: noSleep, ...extra });

const day = oneDay();
const LATE = Math.max(...day.items.map((a) => a.endMs)) + 1000;

await test("the placeholder template is valid and unknown fields are refused", () => {
  assert.deepStrictEqual(templateProblems(TEMPLATE), []);
  assert.ok(templateProblems({ ...TEMPLATE, regular: { ...TEMPLATE.regular, lines: ["{nope}"] } }).length > 0);
  assert.ok(FIELDS.includes("awayRankChange"));
});

await test("a game is announced exactly once across repeated runs", async () => {
  const file = newFile();
  saveAnnounce(file, addPending(loadAnnounce(file), day.items));
  const sent: string[] = [];
  const r1 = await announce(base(file, LATE, { send: okSend(sent) }));
  assert.equal(r1.posted.length, day.items.length);
  const r2 = await announce(base(file, LATE, { send: okSend(sent) }));
  assert.equal(r2.posted.length, 0);
  assert.equal(sent.length, r1.payloads.length, "nothing more was sent");
  assert.equal(r1.payloads.length, day.items.length, "every game is its own message");
  assert.ok((r1.payloads as { embeds: unknown[] }[]).every((p) => p.embeds.length === 1));
  // the same games recorded again (a retried run) do not come back
  saveAnnounce(file, addPending(loadAnnounce(file), day.items));
  assert.equal(loadAnnounce(file).pending.length, 0);
  const r3 = await announce(base(file, LATE, { send: okSend(sent) }));
  assert.equal(r3.posted.length, 0);
});

await test("games go out in end-time order, and a game that has not ended is in no payload", async () => {
  const file = newFile();
  saveAnnounce(file, addPending(loadAnnounce(file), day.items));
  const sorted = [...day.items].sort((a, b) => a.endMs - b.endMs);
  const mid = sorted[Math.floor(sorted.length / 2)]!.endMs;
  const sent: string[] = [];
  const r = await announce(base(file, mid, { send: okSend(sent) }));
  const expected = sorted.filter((a) => a.endMs <= mid).map((a) => a.id);
  assert.deepStrictEqual(r.posted, expected);
  const text = sent.join("");
  for (const a of sorted.filter((x) => x.endMs > mid)) assert.ok(!text.includes(gameLink(TEMPLATE.siteUrl, a)), "a later game is not in the payload");
  assert.equal(loadAnnounce(file).pending.length, sorted.length - expected.length);
  // a dry run in the middle shows nothing of the later games either
  const dry = await announce(base(file, mid, { dryRun: true }));
  assert.equal(dry.payloads.length, 0);
});

await test("the standings change is as of that game, not the end of the day", () => {
  const { items } = day;
  const sorted = [...items].sort((a, b) => a.endMs - b.endMs);
  const played = new Map<string, { w: number; l: number }>();
  for (const a of sorted) {
    const s = a.standings!;
    for (const [side, t] of [["away", a.away], ["home", a.home]] as const) {
      const rec = played.get(t.id) ?? { w: 0, l: 0 };
      const [bw, bl] = s[side].recordBefore.split("-").map(Number) as [number, number];
      assert.deepStrictEqual([bw, bl], [rec.w, rec.l], `${t.id} before ${a.id}`);
      const won = side === "away" ? a.away.score > a.home.score : a.home.score > a.away.score;
      if (won) rec.w++; else rec.l++;
      played.set(t.id, rec);
      assert.equal(s[side].recordAfter, `${rec.w}-${rec.l}`, `${t.id} after ${a.id}`);
    }
  }
  // the first game of the day shows 0-0 before, with the day's later games ignored
  assert.equal(sorted[0]!.standings!.away.recordBefore, "0-0");
  assert.ok([...played.values()].every((r) => r.w + r.l === 5), "each team played 5 that day, yet the early posts do not show it");
  assert.ok(sorted.every((a) => a.standings!.home.rankBefore >= 1 && a.standings!.home.rankAfter >= 1));
});

await test("a failed post stays unposted; a successful one is recorded", async () => {
  const file = newFile();
  saveAnnounce(file, addPending(loadAnnounce(file), day.items));
  const logs: string[] = [];
  const bad: Send = async () => ({ status: 500, text: "boom" });
  const r = await announce(base(file, LATE, { send: bad, log: (l: string) => logs.push(l) }));
  assert.equal(r.posted.length, 0);
  assert.equal(r.failed.length, day.items.length);
  assert.equal(loadAnnounce(file).pending.length, day.items.length);
  assert.deepStrictEqual(Object.keys(loadAnnounce(file).posted), []);
  const r2 = await announce(base(file, LATE, { send: okSend() }));
  assert.equal(r2.posted.length, day.items.length);
  assert.equal(Object.keys(loadAnnounce(file).posted).length, day.items.length);
  assert.ok(logs.every((l) => !l.includes("boom")));
});

await test("a 429 waits for what Discord says, then retries", async () => {
  const file = newFile();
  saveAnnounce(file, addPending(loadAnnounce(file), day.items.slice(0, 3)));
  let calls = 0;
  const waits: number[] = [];
  const send: Send = async () => (++calls === 1 ? { status: 429, text: JSON.stringify({ retry_after: 1.5 }) } : { status: 204, text: "" });
  const r = await announce(base(file, LATE, { send, sleep: async (ms: number) => { waits.push(ms); }, pauseMs: 0 }));
  assert.equal(r.posted.length, 3);
  assert.equal(calls, 4, "one message per game, plus the one retry");
  assert.ok(waits.includes(1500));
  // endless 429s stop after the cap and leave the games unposted
  const file2 = newFile();
  saveAnnounce(file2, addPending(loadAnnounce(file2), day.items.slice(0, 2)));
  let c2 = 0;
  const r2 = await announce(base(file2, LATE, { send: async () => { c2++; return { status: 429, text: "{}" }; }, maxRetries: 2 }));
  assert.equal(c2, 6, "each game's message tries three times");
  assert.equal(r2.failed.length, 2);
  assert.equal(loadAnnounce(file2).pending.length, 2);
});

await test("a refused webhook (deleted or wrong) stops the run after one try and leaves everything unposted", async () => {
  const file = newFile();
  saveAnnounce(file, addPending(loadAnnounce(file), [...day.items, ...day.items.map((a) => ({ ...a, id: `${a.id}-b` }))]));
  let calls = 0;
  const r = await announce(base(file, LATE, { send: async () => { calls++; return { status: 404, text: "" }; } }));
  assert.equal(calls, 1);
  assert.equal(r.posted.length, 0);
  assert.equal(loadAnnounce(file).pending.length, day.items.length * 2);
});

await test("--baseline marks games posted and sends nothing", async () => {
  const file = newFile();
  saveAnnounce(file, addPending(loadAnnounce(file), day.items));
  let sent = 0;
  const r = await announce(base(file, LATE, { baseline: true, send: async () => { sent++; return { status: 204, text: "" }; } }));
  assert.equal(sent, 0);
  assert.equal(r.baselined, day.items.length);
  const f = loadAnnounce(file);
  assert.equal(f.pending.length, 0);
  assert.equal(Object.keys(f.posted).length, day.items.length);
  assert.equal((await announce(base(file, LATE, { send: okSend() }))).posted.length, 0);
});

await test("--dry-run sends nothing and leaves the ledger alone", async () => {
  const file = newFile();
  saveAnnounce(file, addPending(loadAnnounce(file), day.items));
  const before = readFileSync(file, "utf8");
  let sent = 0;
  const r = await announce(base(file, LATE, { dryRun: true, send: async () => { sent++; return { status: 204, text: "" }; } }));
  assert.equal(sent, 0);
  assert.ok(r.payloads.length > 0);
  assert.equal(readFileSync(file, "utf8"), before);
  const b = await announce(base(file, LATE, { baseline: true, dryRun: true }));
  assert.equal(readFileSync(file, "utf8"), before, "a dry baseline writes nothing either");
  assert.ok(b.baselined > 0);
});

await test("the webhook address never shows up in logs, errors or payload dumps", async () => {
  const file = newFile();
  saveAnnounce(file, addPending(loadAnnounce(file), day.items.slice(0, 4)));
  const logs: string[] = [];
  const failingFetch = (async (url: string | URL | Request) => { throw new Error(`connect failed to ${String(url)}`); }) as unknown as typeof fetch;
  const rep = await announce(base(file, LATE, { send: webhookSender(WEBHOOK, failingFetch), log: (l: string) => logs.push(l) }));
  assert.equal(rep.failed.length, 4);
  const everything = JSON.stringify([logs, rep, readFileSync(file, "utf8")]);
  assert.ok(!everything.includes("SECRET-token") && !everything.includes("discord.com/api/webhooks"));
  // a server answering with an error that echoes the address is not logged either
  const echoFetch = (async (url: string | URL | Request) => new Response(`bad ${String(url)}`, { status: 400 })) as unknown as typeof fetch;
  const logs2: string[] = [];
  await announce(base(file, LATE, { send: webhookSender(WEBHOOK, echoFetch), log: (l: string) => logs2.push(l) }));
  assert.ok(!JSON.stringify(logs2).includes("SECRET-token"));
  // and the ledger and the template hold no address
  assert.ok(!readFileSync(join(import.meta.dirname, "..", "data", "discord-template.json"), "utf8").includes("webhooks"));
});

await test("payloads stay within Discord's limits and mentions are off", () => {
  const many: Announcement[] = [];
  for (let i = 0; i < 25; i++) many.push({ ...day.items[i % day.items.length]!, id: `x${i}`, endMs: i });
  const chunks = chunkEmbeds(many.map((a) => renderGame(a, TEMPLATE)));
  assert.equal(chunks.flat().length, 25);
  for (const c of chunks) {
    assert.ok(c.length <= LIMITS.embeds);
    assert.ok(c.reduce((s, e) => s + e.title.length + e.description.length, 0) <= LIMITS.perMessage);
    const p = payloadOf(c);
    assert.deepStrictEqual(p.allowed_mentions, { parse: [] });
    for (const e of p.embeds) { assert.ok(e.title.length <= LIMITS.title); assert.ok(e.description.length <= LIMITS.description); }
  }
  // long text is cut to fit, and big embeds are split over several messages
  const long: Template = { ...TEMPLATE, regular: { title: "t".repeat(1000), lines: ["d".repeat(9000)] } };
  const e = renderGame(day.items[0]!, long);
  assert.ok(e.title.length <= LIMITS.title && e.description.length <= LIMITS.description);
  const big: Embed[] = Array.from({ length: 6 }, () => ({ title: "x", description: "y".repeat(2500), url: "https://example.org" }));
  const parts = chunkEmbeds(big);
  assert.ok(parts.length > 1 && parts.every((c) => c.reduce((s, x) => s + x.title.length + x.description.length, 0) <= LIMITS.perMessage));
});

await test("regular games show the emoji line score, playoff games also the series, and the link points at the game page", () => {
  const e = renderGame(day.items[0]!, TEMPLATE);
  const it = day.items[0]!;
  assert.equal(e.description.split("\n").filter((l) => l.startsWith("⚾")).length, it.pitching!.length);
  assert.ok(e.description.split("\n").filter((l) => l.startsWith("🏏")).length <= 4 && e.description.split("\n").filter((l) => l.startsWith("🥊")).length === it.fielders!.length);
  assert.ok(e.description.startsWith("🏟|1️⃣2️⃣3️⃣4️⃣5️⃣6️⃣7️⃣8️⃣9️⃣") && !e.description.includes("Series") && !e.description.includes("rank"));
  assert.ok(e.url.startsWith("https://theperidotian-odl.github.io/blaseball/game.html#d=2026-12-07"));
  // a whole season, to reach the playoffs
  const teams = makeSampleLeague(10, "po");
  const league = new League(teams, { seed: "po", startDate: "2026-12-07" });
  const items: Announcement[] = [];
  for (let i = 0; i < 20 && league.nextDay(); i++) {
    const buf = league.simulateDay();
    league.reveal(buf, Infinity, recorder(teams, buf, items));
  }
  const po = items.filter((a) => a.phase === "playoff");
  assert.ok(po.length > 0, "playoff games were recorded");
  assert.ok(po.every((a) => a.standings === undefined && a.series !== undefined));
  for (const a of po) {
    const s = a.series!;
    assert.ok(s.awayWins + s.homeWins <= s.bestOf && Math.max(s.awayWins, s.homeWins) <= Math.ceil(s.bestOf / 2));
    assert.equal(s.over, Math.max(s.awayWins, s.homeWins) === Math.ceil(s.bestOf / 2));
  }
  const text = renderGame(po[0]!, TEMPLATE);
  assert.ok(text.description.includes("Series:") && text.description.includes("game 1"));
});

await test("the emoji line score: blanks, 💤 for an unplayed half, 🔟 then 1️⃣ for extra innings, keycap totals, ✅ and ❌", () => {
  const base = day.items[0]!;
  const a: Announcement = { ...base, away: { ...base.away, id: "TOR", score: 2 }, home: { ...base.home, id: "SFS", score: 1 },
    lineScore: { away: [0, 0, 0, 0, 2, 0, 0, 0, 0], home: [0, 0, 0, 0, 0, 0, 1, 0, 0] } };
  assert.equal(emojiLineScore(a, { TOR: "🍁", SFS: "🌉" }),
    "🏟|1️⃣2️⃣3️⃣4️⃣5️⃣6️⃣7️⃣8️⃣9️⃣|➕➕🇼\n🍁|⬜⬜⬜⬜2️⃣⬜⬜⬜⬜|0️⃣2️⃣✅\n🌉|⬜⬜⬜⬜⬜⬜1️⃣⬜⬜|0️⃣1️⃣❌");
  const home = { ...a, away: { ...a.away, score: 1 }, home: { ...a.home, score: 12 }, lineScore: { away: [1, 0, 0, 0, 0, 0, 0, 0, 0], home: [10, 2, 0, 0, 0, 0, 0, 0] } };
  assert.equal(emojiLineScore(home, { TOR: "🍁", SFS: "🌉" }).split("\n")[2], "🌉|🔟2️⃣⬜⬜⬜⬜⬜⬜💤|1️⃣2️⃣✅");
  const extra = { ...a, lineScore: { away: [0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1], home: [0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0] } };
  assert.equal(emojiLineScore(extra).split("\n")[0], "🏟|1️⃣2️⃣3️⃣4️⃣5️⃣6️⃣7️⃣8️⃣9️⃣🔟1️⃣|➕➕🇼");
  const old = { ...a }; delete old.lineScore;
  assert.equal(emojiLineScore(old, { TOR: "🍁", SFS: "🌉" }), "🍁|0️⃣2️⃣✅\n🌉|0️⃣1️⃣❌", "games recorded before line scores were kept show totals");
});

await test("an announcement holds only public facts (no attributes) and the template file is loadable from disk", () => {
  const dump = JSON.stringify(day.items);
  for (const k of ["buoyancy", "patheticism", "tragicness", "boons", "banes", "stats", "attributes"]) assert.ok(!dump.includes(`"${k}"`), k);
  const f = join(dir, "t.json");
  writeFileSync(f, JSON.stringify(TEMPLATE));
  assert.deepStrictEqual(loadTemplate(f), TEMPLATE);
  assert.ok(instantOf(day.buf.date, 0) > 0);
});

await test("jersey numbers show as #13 Name in hitter and starter lines, and are left out when a player has none", () => {
  const a: Announcement = JSON.parse(JSON.stringify(day.items.find((x) => x.hitters.length > 0)!));
  a.awayStarter.number = 7;
  a.hitters[0]!.number = 13;
  const text = renderGame(a, TEMPLATE).description;
  assert.ok(text.includes(`#13 ${a.hitters[0]!.name}`) && fieldsOf(a, TEMPLATE).awayStarterNumbered!.startsWith("#7 "));
  delete a.awayStarter.number;
  delete a.hitters[0]!.number;
  const plain = renderGame(a, TEMPLATE).description;
  assert.ok(!plain.includes("#13") && plain.includes(a.hitters[0]!.name) && !plain.includes("#undefined"));
});

await test("end-of-day standings: every team, movement, record, the day, Elo, the playoff line; posted after the games", async () => {
  const names = ["Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot", "Golf", "Hotel", "India", "Juliet"];
  const teams = names.map((n, i) => ({ id: n.slice(0, 3).toUpperCase(), name: n, rankBefore: [3, 1, 2, 4, 5, 6, 7, 10, 8, 9][i]!, rankAfter: i + 1, w: 10 - i, l: i, dayW: 3, dayL: 2, eloBefore: 1500, eloAfter: 1500 + 10 - 2 * i }));
  const d: DayAnnouncement = { id: "day|2026-12-08", endMs: 1000, season: 1, seasonDay: 2, date: "2026-12-08", cut: 8, teams };
  const e = renderDay(d, { ...TEMPLATE, emoji: { ALP: "🅰️" } });
  const lines = e.description.split("\n");
  assert.equal(e.title, "📊 Standings after Day 2 (Season 1)");
  assert.equal(lines[0], "⬆️2 **1.** 🅰️ Alpha **10-0** (3-2 today) · Elo 1510 (+10)");
  assert.equal(lines[1], "⬇️1 **2.** Bravo **9-1** (3-2 today) · Elo 1508 (+8)");
  assert.equal(lines[3], "➖ **4.** Delta **7-3** (3-2 today) · Elo 1504 (+4)");
  assert.equal(lines[8], "━━━━━ 🎟️ Playoff line ━━━━━");
  assert.ok(lines[5]!.includes("Elo 1500 (±0)") && lines[6]!.includes("(−2)"));
  assert.ok(e.description.includes("🎟️ Into the top 8: Hotel") && e.description.includes("🚪 Out of the top 8: India"));
  assert.ok(e.url.endsWith("/standings.html"));
  const first = renderDay({ ...d, teams: teams.map(({ rankBefore: _r, ...x }) => x) }, TEMPLATE);
  assert.ok(first.description.startsWith("**1.** Alpha") && !first.description.includes("top 8:"), "no movement on day 1");

  // Posted after the games that are due, once.
  const file = newFile();
  saveAnnounce(file, addPendingDays(addPending(loadAnnounce(file), day.items.slice(0, 2)), [d]));
  const sent: string[] = [];
  const now = Math.max(...day.items.slice(0, 2).map((a) => a.endMs), 1000);
  let r = await announce(base(file, now, { send: okSend(sent) }));
  assert.deepStrictEqual(r.posted, [...day.items.slice(0, 2).map((a) => a.id), "day|2026-12-08"]);
  assert.ok(sent[2]!.includes("Standings after Day 2"));
  r = await announce(base(file, now, { send: okSend(sent) }));
  assert.equal(r.posted.length, 0);
  assert.equal(loadAnnounce(file).pendingDays, undefined);
});

console.log(`\n${passed} announce tests passed`);
