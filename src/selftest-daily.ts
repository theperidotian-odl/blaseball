// Tests for playing the league one match day at a time (simulate a day, then reveal its games as they finish).

import { EVENTS } from "./events.js";
import assert from "node:assert/strict";
import { mondayAfter, nextMatchDay } from "./calendar.js";
import { instantOf } from "./clock.js";
import { packDayBuffer, unpackDayBuffer, chunkText } from "./daybuffer.js";
import { makeSampleLeague } from "./data/sample.js";
import { buildLiveDay, decodeLive, encodeLive, shiftText } from "./live.js";
import { FIELD_POSITIONS } from "./types.js";
import { readFileSync } from "node:fs";
import { EXAMPLE_TEAMS } from "./data/sample.js";
import { checkSeason1, coverageProblems, report } from "./schedulecheck.js";
import { season1Plan } from "./schedule.js";
import { makeRng } from "./rng.js";
import { buildRosterPage, publicStars, starsFor, unlockOf } from "./rosterpage.js";
import { eliminatedTeams, type RaceTeam } from "./elimination.js";
import { emptyBook } from "./stats.js";
import { simulateGame } from "./engine.js";
import { buildDirectory, buildGrid, siteDataFiles, tableSource } from "./publicdata.js";
import { buildTables } from "./export.js";
import { playersSheetTable, uniqueJerseyNumbers } from "./sheet/template.js";
import { teamsFromPlayersTable, youTubeOf } from "./sheet/roster.js";
import { League, season1PlayoffDate, type DayBuffer, type PublicLeagueState } from "./league.js";

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`ok  ${name}`);
}

const SEED = "daily";
const START = "2026-12-07";
const fresh = (seed = SEED, teams = 10) => new League(makeSampleLeague(teams, seed), { seed, startDate: START });
const json = (x: unknown) => JSON.stringify(x);

/** Plays one match day, revealing it in three steps (nothing finished yet, part of the day, all of it). Returns the buffer. */
function playDayInPieces(l: League): DayBuffer {
  const buf = l.simulateDay();
  const ends = buf.games.map((g) => instantOf(buf.date, g.endSec));
  const first = Math.min(...ends), last = Math.max(...ends);
  l.reveal(buf, first - 1);
  l.reveal(buf, Math.floor((first + last) / 2));
  l.reveal(buf, last);
  return buf;
}

function playSeasonInPieces(l: League, until: "playoffs" | "end"): void {
  for (;;) {
    const next = l.nextDay();
    if (!next || (until === "playoffs" && next.kind === "playoff")) return;
    playDayInPieces(l);
    if (until === "end" && !l.run) return;
  }
}

test("one match day at a time gives the same season as playing it in one go (season 1 and a later season)", () => {
  const whole = fresh();
  const s1 = whole.playSeason1();
  const s2 = whole.playLaterSeason(mondayAfter(s1.playoffs.endDate));

  const days = fresh();
  playSeasonInPieces(days, "end");
  assert.equal(days.season, 1);
  days.nextSeasonStart = mondayAfter(days.lastPlayed);
  playSeasonInPieces(days, "end");
  assert.equal(days.season, 2);

  assert.equal(json(days.toPublicState()), json(whole.toPublicState()));
  assert.deepStrictEqual(days.standings(), whole.standings());
  assert.equal(days.day, whole.day);
  assert.ok(s2.matchdays.length >= 4);
});

test("reveal by end time: a game counts once it has ended, in the order games end, and not before", () => {
  const l = fresh("reveal");
  const buf = l.simulateDay();
  assert.equal(l.season, 0, "simulating a day changes nothing");
  assert.equal(l.book.games.length, 0);
  const ends = buf.games.map((g) => instantOf(buf.date, g.endSec));
  assert.deepStrictEqual(ends, [...ends].sort((a, b) => a - b), "the buffer is in finishing order");

  assert.equal(l.reveal(buf, ends[0]! - 1).length, 0, "nothing has ended yet");
  assert.equal(l.season, 1, "the day is open once it has been looked at");
  assert.equal(l.open?.revealed, 0);
  assert.equal(l.ledger.size, 0);

  const firstTwo = l.reveal(buf, ends[1]!); // the second game ends exactly now
  assert.ok(firstTwo.length >= 2 && firstTwo.every((g) => instantOf(buf.date, g.endSec) <= ends[1]!));
  assert.equal(l.book.games.length, firstTwo.length);
  assert.equal(l.ledger.size, firstTwo.length);
  const seqs = [...l.ledger.values()].map((e) => e.seq).sort((a, b) => a - b);
  assert.deepStrictEqual(seqs, seqs.map((_, i) => i), "ledger order is the order the games ended");

  assert.equal(l.reveal(buf, ends[1]!).length, 0, "asking again at the same time adds nothing");
  assert.throws(() => l.simulateDay(), /must be revealed in full/);
  assert.equal(l.nextDay(), undefined, "no next day while one is still being revealed");

  const rest = l.reveal(buf, Infinity);
  assert.equal(firstTwo.length + rest.length, buf.games.length);
  assert.equal(l.open, undefined);
  assert.equal(l.day, 1);
  assert.equal(l.reveal(buf).length, 0, "a finished day cannot be revealed twice");
  assert.equal(l.book.games.length, buf.games.length);
  assert.equal(l.nextDay()?.date, nextMatchDay(START));
});

test("edits apply from the next match day; a day's games are fixed once it has been simulated", () => {
  const control = fresh("edits");
  const edited = fresh("edits");
  const day1 = control.simulateDay();
  const day1e = edited.simulateDay();
  assert.equal(json(day1), json(day1e), "same seed, same players: same day");

  // The commissioner edits attributes and the batting order after the day was simulated but before it ends.
  for (const t of edited.teams) {
    for (const p of t.players) { p.stats.thwackability = 1; p.stats.musclitude = 1; p.stats.unthwackability = 0; }
    t.lineup = [...t.lineup].reverse();
  }
  control.reveal(day1);
  edited.reveal(day1e);
  assert.equal(json(edited.book), json(control.book), "the games already played ignore the edits, and credit the lineups they were played with");
  assert.equal(json([...edited.ledger]), json([...control.ledger]));

  const day2 = control.simulateDay();
  const day2e = edited.simulateDay();
  assert.notEqual(json(day2.games.map((g) => [g.homeScore, g.awayScore])), json(day2e.games.map((g) => [g.homeScore, g.awayScore])), "the next day uses the edited players");
  assert.ok(day2e.games.reduce((a, g) => a + g.homeScore + g.awayScore, 0) > day2.games.reduce((a, g) => a + g.homeScore + g.awayScore, 0), "better hitters score more");
});

test("eliminated teams: exactly the teams no set of results can put in the playoffs (checked against every set of results)", () => {
  const rng = makeRng("elimination");
  let out = 0, onlyByRivalGames = 0;
  for (let n = 0; n < 400; n++) {
    const teams: RaceTeam[] = Array.from({ length: 6 }, (_, i) => ({ id: `T${i}`, w: Math.floor(rng() * 6), diff: i }));
    const left = Array.from({ length: Math.floor(rng() * 9) }, () => {
      const h = Math.floor(rng() * 6), a = (h + 1 + Math.floor(rng() * 5)) % 6;
      return { homeId: `T${h}`, awayId: `T${a}` };
    });
    const spots = 2 + Math.floor(rng() * 2);
    const plays = (id: string) => left.some((f) => f.homeId === id || f.awayId === id);
    const alive = new Set<string>();
    for (let mask = 0; mask < 1 << left.length; mask++) {
      const w = new Map(teams.map((t) => [t.id, t.w]));
      left.forEach((f, i) => { const id = mask >> i & 1 ? f.homeId : f.awayId; w.set(id, w.get(id)! + 1); });
      for (const me of teams) {
        const over = teams.filter((t) => t !== me && (w.get(t.id)! > w.get(me.id)! || (w.get(t.id) === w.get(me.id) && !plays(me.id) && !plays(t.id) && t.diff > me.diff)));
        if (over.length < spots) alive.add(me.id);
      }
    }
    const got = eliminatedTeams(teams, left, spots);
    assert.deepStrictEqual(got, teams.filter((t) => !alive.has(t.id)).map((t) => t.id), json({ teams, left, spots }));
    out += got.length;
    // Out although fewer than `spots` rivals already have more wins than it can reach: only their games against each other settle it.
    for (const id of got) {
      const best = teams.find((t) => t.id === id)!.w + left.filter((f) => f.homeId === id || f.awayId === id).length;
      if (teams.filter((t) => t.w > best).length < spots && plays(id)) onlyByRivalGames++;
    }
  }
  assert.ok(out > 100 && onlyByRivalGames > 5, `${out} ${onlyByRivalGames}`);
});

test("eliminated teams: never taken back, never in the playoffs, and everyone below the cut at the end (season 1 and a later season)", () => {
  const l = fresh("out", 20);
  for (const season of [1, 2]) {
    if (season === 2) l.nextSeasonStart = mondayAfter(l.lastPlayed);
    let before: string[] = [], early = 0;
    for (;;) {
      const next = l.nextDay()!;
      if (next.kind === "playoff") break;
      const buf = l.simulateDay();
      l.reveal(buf, Math.min(...buf.games.map((g) => instantOf(buf.date, g.endSec))) - 1);
      if (next.seasonDay === 1) { before = []; assert.deepStrictEqual(l.eliminated(), [], "a new season starts with everyone in"); }
      for (const g of [...buf.games]) {
        l.reveal(buf, instantOf(buf.date, g.endSec));
        const now = l.eliminated();
        assert.ok(before.every((id) => now.includes(id)), "once out, always out");
        if (l.run!.phase === "regular") early = now.length;
        if (season === 2 && l.run!.phase === "regular" && l.run!.lastDay === undefined) assert.deepStrictEqual(now, [], "no last day yet, so nobody is out");
        before = now;
      }
    }
    assert.ok(early > 0, "some teams are out before the last game");
    assert.deepStrictEqual(before, l.run!.standings!.slice(8).map((r) => r.teamId));
    l.reveal(l.simulateDay());
    assert.deepStrictEqual(l.eliminated(), before, "still marked once the playoffs are over");
  }
});

test("a game depends only on the seed, its key and the attributes when the day was simulated", () => {
  const a = fresh("pure"), b = fresh("pure");
  const x = a.simulateDay();
  playDayInPieces(b); // b revealed a day, a did not
  const again = a.simulateDay(); // simulating again, with the same attributes, changes nothing
  assert.equal(json(x), json(again));
  assert.equal(a.season, 0);
  const y = b.simulateDay();
  assert.notEqual(y.games[0]!.key, x.games[0]!.key, "another day, other games");
});

test("end-of-season roll runs one day at a time, after the last game of the day, and sets the playoff day", () => {
  const whole = fresh("rolls");
  const s1 = whole.playSeason1();
  const start = mondayAfter(s1.playoffs.endDate);
  const s2 = whole.playLaterSeason(start);

  const l = fresh("rolls");
  playSeasonInPieces(l, "end");
  l.nextSeasonStart = start;
  let sawRoll = 0;
  for (;;) {
    const next = l.nextDay()!;
    if (next.kind === "playoff") break;
    const buf = l.simulateDay();
    const rolls = l.run?.endRolls.length ?? 0;
    const ends = buf.games.map((g) => instantOf(buf.date, g.endSec));
    l.reveal(buf, Math.max(...ends) - 1); // all but the last game
    assert.equal(l.run!.endRolls.length, rolls, "no roll before the last game of the day");
    assert.equal(l.run!.phase, "regular");
    l.reveal(buf, Math.max(...ends));
    if (l.run!.endRolls.length > rolls) sawRoll++;
  }
  assert.ok(sawRoll >= 1);
  assert.deepStrictEqual(l.run!.endRolls, s2.endRolls);
  assert.equal(l.run!.phase, "playoffs");
  assert.equal(l.run!.nextDate, s2.playoffs.date);
  assert.equal(l.run!.nextDate, nextMatchDay(s2.matchdays.at(-1)!.date), "the playoffs are on the next match day");
  assert.deepStrictEqual(l.run!.standings, s2.standings);
  assert.equal(l.nextDay()!.kind, "playoff");

  const po = l.simulateDay();
  assert.equal(po.games.length, s2.playoffs.rounds.flatMap((r) => r.series.flatMap((s) => s.games)).length);
  l.reveal(po);
  assert.equal(l.run, undefined);
  assert.equal(l.lastPlayed, s2.playoffs.endDate);
  assert.equal(l.book.seasons.at(-1)!.champion, s2.playoffs.champion);
});

test("season 1: the playoffs come on the set date, Fri Jan 1 2027", () => {
  const l = fresh("s1po"); // 10 teams: 18 rounds = 2 days of 5, then 4 days of 2
  playSeasonInPieces(l, "playoffs");
  const next = l.nextDay()!;
  assert.equal(next.kind, "playoff");
  assert.equal(next.date, "2027-01-01");
  assert.equal(l.run!.daysDone, 6);
  const big = fresh("s1po20", 20); // 20 teams: 38 rounds = 2 days of 5, then 14 days of 2, ending Thu Dec 31
  playSeasonInPieces(big, "playoffs");
  assert.equal(big.nextDay()!.date, "2027-01-01");
  assert.equal(big.run!.daysDone, 16);
  assert.equal(season1PlayoffDate("2027-01-05"), "2027-01-06"); // a set date already passed falls back to the next match day
});

test("recovery: a missed run, a repeated run and a restart in the middle of a day give the same league", () => {
  const straight = fresh("recover");
  straight.playSeason1();

  const l = fresh("recover");
  let state: PublicLeagueState | undefined;
  let saved: string | undefined; // the private copy of the day
  let step = 0;
  for (;;) {
    // Every "run" starts from what the previous one saved (the public state, the private day and the teams from the sheet).
    const cur = state ? League.fromPublicState(JSON.parse(JSON.stringify(state)) as PublicLeagueState, l.teams, "recover") : fresh("recover");
    let buf = saved ? unpackDayBuffer(saved) : undefined;
    if (!buf || buf.day !== cur.day || (cur.run === undefined && buf.date !== START)) {
      if (!cur.nextDay()) break;
      buf = cur.simulateDay();
      saved = packDayBuffer(buf);
    }
    const ends = buf.games.map((g) => instantOf(buf!.date, g.endSec));
    const horizon = Math.min(...ends) + (Math.max(...ends) - Math.min(...ends)) * (step % 3 === 2 ? 2 : 0.4); // some runs reveal part of a day
    cur.reveal(buf, horizon);
    if (step % 4 === 1) cur.reveal(buf, horizon); // a repeated run changes nothing
    if (step % 5 !== 3) state = cur.toPublicState(); // a lost run: it saved nothing, the next one repeats its work
    step++;
    if (cur.season === 1 && !cur.run && !cur.open && state && state.day === straight.day) break;
    assert.ok(step < 500, "does not loop forever");
  }
  const final = League.fromPublicState(state!, l.teams, "recover");
  assert.equal(json(final.toPublicState()), json(straight.toPublicState()));
});

test("a saved day survives packing and cutting into cells", () => {
  const l = fresh("pack");
  playSeasonInPieces(l, "playoffs");
  const po = l.simulateDay();
  const text = packDayBuffer(po);
  const cells = chunkText(text, 5000);
  assert.ok(cells.length >= 2 && cells.every((c) => c.length <= 5000));
  const back = unpackDayBuffer(cells.join(""));
  assert.equal(json(back), json(po));
  assert.equal(back.bracket!.rounds[2]!.series[0]!.games[0], back.games.find((g) => g.key === back.bracket!.rounds[2]!.series[0]!.games[0]!.key), "bracket games are the day's games");
  l.reveal(back);
  assert.equal(l.book.seasons.length, 1);
});

test("the public state holds no players and no seed", () => {
  const l = fresh("priv");
  playDayInPieces(l);
  const text = json(l.toPublicState());
  assert.ok(!text.includes("thwackability") && !text.includes("boons"));
  assert.ok(!text.includes('"seed"') && !text.includes('"teams"'));
  assert.ok(!text.includes("priv"));
});

test("live view data: plays are timed, pitch counts agree with the plays, and no attributes are in it", () => {
  const l = fresh("live");
  const buf = l.simulateDay();
  const live = buildLiveDay(buf, l.teams);
  assert.equal(live.games.length, buf.games.length);
  for (const [gi, g] of live.games.entries()) {
    const rec = buf.games[gi]!;
    assert.equal(g.T, rec.ticks);
    assert.ok(g.e.length > 0 && g.e.every((e, i) => i === 0 || e.t >= g.e[i - 1]!.t), "plays are in time order");
    assert.ok(g.e.every((e) => e.t >= 1 && e.t <= g.T), "every play is inside the game");
    assert.equal(g.s + g.T * g.d, instantOf(buf.date, rec.endSec), "the last tick is the end time");
    for (const e of g.e) {
      if (e.pc === undefined) continue;
      assert.equal(e.pt!.length, e.pc.length);
      assert.equal(e.pt![e.pt!.length - 1], e.t, "the last pitch is the play");
      const balls = [...e.pc].filter((c) => c === "B").length;
      const strikes = [...e.pc].filter((c) => c === "C" || c === "S").length;
      if (e.r === "BB") assert.equal(balls, 4);
      if (e.r === "K") assert.ok(strikes >= 3 || e.pc.endsWith("S") || e.pc.endsWith("C"));
    }
    assert.equal(g.e[g.e.length - 1]!.sa, rec.result.score.away);
    assert.equal(g.e[g.e.length - 1]!.sh, rec.result.score.home);
  }
  const text = encodeLive(live);
  assert.ok(!text.includes("{") && !text.includes("Atlanta") && !text.includes("thwackability"), "not readable as it stands");
  assert.equal(json(decodeLive(text)), json(live));
  assert.equal(shiftText(shiftText("Hello+/09", 7), -7), "Hello+/09");
  const plain = json(live);
  assert.ok(!plain.includes("thwackability") && !plain.includes("boons") && !plain.includes("banes") && !plain.includes('"seed"'));
  // the same day simulated again gives the same plays (the new fields change no roll)
  assert.equal(json(fresh("live").simulateDay()), json(buf));
});

test("site/branding.json lists every team once, with an emoji and two #rrggbb colours or nothing at all", () => {
  const b = JSON.parse(readFileSync(new URL("../site/branding.json", import.meta.url), "utf8")) as { teams: { id: string; name: string; emoji: string; primary: string; secondary: string; event?: string }[] };
  assert.deepStrictEqual(b.teams.filter((t) => !t.event).map((t) => [t.id, t.name]), EXAMPLE_TEAMS.map((t) => [t.id, t.name]));
  // plus the All-Star and Toilet Bowl teams (events.ts), marked "event"
  assert.deepStrictEqual(new Set(b.teams.filter((t) => t.event).map((t) => `${t.id} ${t.name}`)), new Set(EVENTS.flatMap((e) => e.teams.map((t) => `${t.id} ${t.name}`))));
  for (const t of b.teams) {
    const filled = [t.emoji, t.primary, t.secondary].filter((x) => x !== "").length;
    assert.ok(filled === 0 || filled === 3, `${t.id}: give the emoji and both colours, or none`);
    if (filled) assert.ok(/^#[0-9a-fA-F]{6}$/.test(t.primary) && /^#[0-9a-fA-F]{6}$/.test(t.secondary), `${t.id}: colours look like #1a2b3c`);
  }
});

test("walk-up songs: optional, never stop the sheet, never change a game, and stay unpublished while switched off", () => {
  const league = makeSampleLeague(20, "song");
  for (const t of league) { // a team is 13 players with positions, as the sheet holds them
    t.rotation = t.rotation.slice(0, 5);
    t.players = t.players.filter((p) => t.lineup.includes(p.id) || t.rotation.includes(p.id));
    t.bullpen = [];
    t.positions = Object.fromEntries(t.lineup.map((id, i) => [id, FIELD_POSITIONS[i]!]));
  }
  const plain = playersSheetTable(league);
  const withSongs = plain.map((r, i) => [...r, ...(i === 0 ? ["Walk-up song", "Walk-up song link"]
    : i === 1 ? ["Song A - Artist", "https://youtu.be/dQw4w9WgXcQ?si=abc&t=43"]
    : i === 2 ? ["Song B - Artist", "javascript:alert(1)"]
    : i === 3 ? ["", "https://example.com/watch?v=dQw4w9WgXcQ"] : ["", ""])]);
  const teams = teamsFromPlayersTable(withSongs);
  const songs = new Map(teams.flatMap((t) => t.players.map((p) => [p.id, p.song] as const)));
  assert.deepStrictEqual(songs.get(plain[1]![0]!), { title: "Song A - Artist", yt: "dQw4w9WgXcQ", start: 43 });
  assert.deepStrictEqual(songs.get(plain[2]![0]!), { title: "Song B - Artist" }, "a link that is not YouTube is dropped, the song stays");
  assert.equal(songs.get(plain[3]![0]!), undefined, "no song and no YouTube link is no song");
  const id = "dQw4w9WgXcQ";
  for (const l of [`https://www.youtube.com/watch?v=${id}&list=x`, `youtube.com/watch?v=${id}`, `https://m.youtube.com/shorts/${id}`, `https://music.youtube.com/watch?v=${id}`, `https://www.youtube.com/live/${id}?t=0`])
    assert.deepStrictEqual(youTubeOf(l), { yt: id }, l);
  assert.deepStrictEqual(youTubeOf(`https://www.youtube.com/watch?v=${id}&t=1m30s`), { yt: id, start: 90 });
  for (const l of ["", "a song", "https://youtube.com.evil.com/watch?v=" + id, "https://youtu.be/short", `https://youtu.be/${id}"x`, "https://www.youtube.com/@channel"]) assert.equal(youTubeOf(l), undefined, l);
  const without = teamsFromPlayersTable(plain);
  const play = (ts: typeof teams) => json(simulateGame(ts[0]!, ts[1]!, { date: "2026-12-07", hour: 9 }, "song"));
  assert.equal(play(teams), play(without), "the game is the same with and without songs");
  const off = buildRosterPage(teams, emptyBook(), [], []);
  assert.equal(json(off), json(buildRosterPage(without, emptyBook(), [], [])), "switched off: the published file is unchanged");
  const on = buildRosterPage(teams, emptyBook(), [], [], true);
  assert.equal(on.teams.flatMap((t) => t.players).filter((p) => p.song).length, 2, "switched on: both songs are published");
});

test("rosters page: batting order from the start, star ratings only once season 1's fourth match day has been shown in full", () => {
  const l = fresh("rost");
  const sched = l.schedule();
  const day4 = sched.find((d) => d.season === 1 && d.kind === "regular" && d.seasonDay === 4)!;
  assert.equal(day4.date, "2026-12-10", "the first Thursday");
  const book = emptyBook();
  const locked0 = buildRosterPage(l.teams, book, [], sched);
  assert.equal(locked0.unlocked, false, "nothing shown yet");
  assert.equal(locked0.unlocksOn, "2026-12-10", "the countdown is there before the first game");
  // the last slot starts at 3pm Eastern, so the first run after its hour is 4:07pm Eastern (21:07 UTC in December)
  const lastStart = Math.max(...day4.games.map((g) => g.sec));
  assert.equal(locked0.unlocksAt, new Date(Date.UTC(2026, 11, 10, 5 + Math.ceil((lastStart + 3600) / 3600), 7)).toISOString());
  const game = (date: string, i: number) => ({ season: 1, day: 0, date, startSec: 21600 + i, phase: "Regular" as const, round: "", away: "T2", home: "T1", awayScore: 1, homeScore: 2, awaySP: "x", homeSP: "y", innings: 9, ticks: 100 });
  for (let i = 0; i < day4.games.length - 1; i++) book.games.push(game(day4.date, i));
  const before = buildRosterPage(l.teams, book, [], sched);
  const text = json(before);
  assert.equal(before.unlocked, false, "one game of the day still to show");
  assert.ok(!text.includes('"stars"'), "ratings are not in the file at all");
  assert.deepStrictEqual(before.teams[0]!.players.slice(0, 8).map((x) => x.order), [1, 2, 3, 4, 5, 6, 7, 8], "batting order shown from the start");
  assert.deepStrictEqual(before.teams[0]!.players.slice(8).map((x) => x.order), [1, 2, 3, 4, 5], "pitchers carry their rotation spot");
  assert.equal(before.teams[0]!.players.length, 13, "8 fielders and 5 pitchers");
  book.games.push(game(day4.date, 999));
  const after = buildRosterPage(l.teams, book, [], sched);
  assert.equal(after.unlocked, true);
  assert.equal(after.unlocksAt, undefined, "no countdown once unlocked");
  const p = after.teams[0]!.players;
  assert.deepStrictEqual(p.slice(0, 8).map((x) => x.order), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.ok(p.slice(8).every((x) => x.pos === "P"));
  assert.ok(p.every((x) => x.stars!.every((v) => v >= 0 && v <= 5 && v * 2 === Math.round(v * 2))), "half-star steps from 0 to 5");
  assert.ok(p.every((x) => x.stars!.length === 3), "only three ratings per player are published");
  const byName = new Map(l.teams[0]!.players.map((q) => [q.name, q]));
  for (const x of p) {
    const all = starsFor(byName.get(x.name)!.stats);
    assert.deepStrictEqual(x.stars, x.pos === "P" ? [all[0], all[2], all[1]] : [all[0], all[2], all[3]], "batting, baserunning, then pitching or defense");
  }
  assert.deepStrictEqual(publicStars([1, 2, 3, 4], false), [1, 3, 4]);
  assert.deepStrictEqual(publicStars([1, 2, 3, 4], true), [1, 3, 2]);
  assert.deepStrictEqual(starsFor(Object.fromEntries(["buoyancy","divinity","martyrdom","moxie","musclitude","thwackability"].map((k) => [k, 1])) as never)[0], toHalf(((6 + 2) / 8)));
  assert.equal(unlockOf(book, []).unlocked, false, "without the schedule, four days shown is not enough");
  book.games.push({ ...game("2026-12-14", 0), season: 2 });
  assert.equal(unlockOf(book, []).unlocked, true, "a later season stays unlocked");
});
function toHalf(v: number): number { return Math.round(v * 10) / 2; }

test("upcoming matches: season 1 in full and the next day of later seasons, exactly the games that will be played", () => {
  const l = fresh("upc");
  const all = l.schedulePreview();
  assert.equal(all.filter((d) => d.kind === "regular").length, 6, "10 teams: 6 match days (2 of 5 games, then 4 of 2)");
  assert.deepStrictEqual(all.map((d) => d.date), ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-14", "2026-12-15", "2027-01-01"]);
  assert.equal(all.at(-1)!.kind, "playoff");
  assert.ok(!json(all).includes("Score") && !json(all).includes("winner"), "no results in it");
  // what is published is what is played, day after day, also in the middle of a day
  for (let d = 0; d < 6; d++) {
    const plan = l.schedulePreview();
    assert.equal(plan.filter((x) => x.kind === "regular").length, 6 - d);
    const buf = l.simulateDay();
    const mine = plan[0]!;
    assert.equal(mine.date, buf.date);
    const key = (h: string, a: string, sec: number) => `${h}>${a}@${sec}`;
    assert.deepStrictEqual(mine.games.map((g) => key(g.home, g.away, g.sec)).sort(), buf.games.map((g) => key(g.homeId, g.awayId, g.startSec)).sort());
    const ends = buf.games.map((g) => instantOf(buf.date, g.endSec));
    l.reveal(buf, Math.min(...ends)); // the day is open now
    const mid = l.schedulePreview();
    assert.equal(mid.filter((x) => x.kind === "regular").length, 6 - d - 1, "the day being shown is not upcoming");
    l.reveal(buf);
  }
  assert.deepStrictEqual(l.schedulePreview().map((d) => d.kind), ["playoff"]);
  assert.equal(l.schedulePreview()[0]!.date, "2027-01-01");
  const full = l.schedule();
  assert.equal(full.filter((d) => d.kind === "regular").length, 6, "played days stay on the schedule page");
  assert.deepStrictEqual(full.map((d) => d.date), ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-14", "2026-12-15", "2027-01-01"]);
  l.nextSeasonStart = mondayAfter("2027-01-01");
  const po = l.simulateDay();
  l.reveal(po);
  const next = l.schedulePreview();
  assert.equal(next.length, 1, "a later season shows its next match day only");
  assert.equal(next[0]!.season, 2);
  assert.ok(next[0]!.games.length > 0);
});

test("schedule check: season 1 passes for 10 and 20 teams, and the report runs", () => {
  for (const n of [10, 20]) {
    const ids = EXAMPLE_TEAMS.slice(0, n).map((t) => t.id);
    const s1 = checkSeason1(ids, "t");
    assert.equal(s1.structureError, undefined);
    assert.ok(s1.teams.every((t) => t.home === n - 1 && t.away === n - 1), "each team is home once against every other team");
    const r = report(ids, "t", 5, 4);
    assert.ok(r.ok && r.text.includes("SEASON 1") && r.text.includes("LATER SEASONS"));
  }
});

test("season 1 is a full double round robin: every pair meets twice, once at each park, for several seeds and league sizes", () => {
  for (const n of [10, 20, 30]) {
    const ids = Array.from({ length: n }, (_, i) => `T${i}`);
    for (const seed of ["a", "b", "c", "league-seed", "x9"]) {
      const plans = season1Plan(ids, makeRng(`${seed}|season1`));
      assert.deepStrictEqual(coverageProblems(plans, ids), [], `${n} teams, seed ${seed}`);
      const games = plans.flatMap((d) => d.slots.flat());
      assert.equal(games.length, n * (n - 1));
      const pair = new Map<string, number>();
      for (const f of games) { const k = [f.homeId, f.awayId].sort().join("|"); pair.set(k, (pair.get(k) ?? 0) + 1); }
      assert.equal(pair.size, (n * (n - 1)) / 2);
      assert.ok([...pair.values()].every((c) => c === 2), "every pair meets exactly twice");
    }
  }
  // the check notices a hole
  const ids = Array.from({ length: 10 }, (_, i) => `T${i}`);
  const plans = season1Plan(ids, makeRng("a|season1"));
  plans[0]!.slots[0]![0] = { ...plans[0]!.slots[0]![1]! };
  assert.ok(coverageProblems(plans, ids).length > 0);
});

test("season 1's first day opens with every team playing exactly once in its first two slots, for several seeds and league sizes", () => {
  for (const n of [10, 20]) for (const seed of ["a", "b", "c", "d", "e"]) {
    const ids = EXAMPLE_TEAMS.slice(0, n).map((t) => t.id);
    const day1 = season1Plan(ids, makeRng(`${seed}|season1`))[0]!;
    const slots = n / 2 / 5; // slots of 5 games: a round is one slot for 10 teams, two for 20
    const opening = day1.slots.slice(0, slots).flat().flatMap((f) => [f.homeId, f.awayId]);
    assert.equal(opening.length, n);
    assert.equal(new Set(opening).size, n, "every team once");
    assert.equal(new Set(day1.slots[0]!.flatMap((f) => [f.homeId, f.awayId])).size, 10, "ten different teams in the first slot");
  }
  assert.ok(checkSeason1(EXAMPLE_TEAMS.slice(0, 20).map((t) => t.id), "league-seed").structureError === undefined);
});

test("jersey numbers: read from the Players tab, repeats moved up within a team, shown on the tables, rosters, live data and Discord", () => {
  // the rule for repeats
  const list = [
    { team: "A", name: "a1", number: 7 }, { team: "A", name: "a2", number: 7 }, { team: "A", name: "a3", number: 8 }, { team: "A", name: "a4", number: 7 },
    { team: "B", name: "b1", number: 7 }, { team: "", name: "fa1", number: 7 }, { team: "", name: "fa2", number: 7 }, { team: "A", name: "a5", number: 99 }, { team: "A", name: "a6", number: 99 },
  ];
  const u = uniqueJerseyNumbers(list);
  // a2 7->8 is taken by... a3 comes later, so a2 gets 8; a3 (8) then moves to 9; a4 (7) goes 8,9 -> 10
  assert.deepStrictEqual(u.numbers, [7, 8, 9, 10, 7, 7, 7, 99, 0]);
  assert.ok(u.changes.length === 4 && u.changes.every((c) => !c.startsWith("B ")), "other teams and free agents are left alone");

  // the sheet
  const teams = makeSampleLeague(20, "jn");
  for (const t of teams) { // a team is 13 players with positions, as the sheet holds them
    t.rotation = t.rotation.slice(0, 5);
    t.players = t.players.filter((p) => t.lineup.includes(p.id) || t.rotation.includes(p.id));
    t.bullpen = [];
    t.positions = Object.fromEntries(t.lineup.map((id, i) => [id, FIELD_POSITIONS[i]!]));
  }
  teams[0]!.players.forEach((p, i) => { p.number = i + 1; });
  const table = playersSheetTable(teams);
  assert.equal(table[0]!.at(-1), "Number");
  const back = teamsFromPlayersTable(table);
  assert.deepStrictEqual(back[0]!.players.map((p) => p.number), teams[0]!.players.map((p) => p.number));
  assert.equal(back[1]!.players[0]!.number, undefined, "a blank cell means no number");
  const bad = table.map((r) => [...r]);
  bad[1]![bad[0]!.length - 1] = "100";
  assert.throws(() => teamsFromPlayersTable(bad), /Number must be a whole number from 0 to 99/);
  // the Team column may hold full team names (any case) instead of codes
  const ti = table[0]!.indexOf("Team");
  const named = table.map((r, i) => i === 0 || r[ti] === "" ? [...r] : r.map((c, j) => j === ti ? (i % 2 ? EXAMPLE_TEAMS.find((t) => t.id === c)!.name : EXAMPLE_TEAMS.find((t) => t.id === c)!.name.toUpperCase()) : c));
  assert.deepStrictEqual(teamsFromPlayersTable(named).map((t) => [t.id, t.players.length]), back.map((t) => [t.id, t.players.length]));
  const typo = named.map((r) => [...r]);
  typo[1]![ti] = "Atlanta Reigns";
  assert.throws(() => teamsFromPlayersTable(typo), /"Atlanta Reigns" is not a team/);
  // an older sheet without the column still works
  const old = table.map((r) => r.slice(0, -1));
  assert.equal(teamsFromPlayersTable(old)[0]!.players[0]!.number, undefined);

  // the tables, the rosters page, the live data
  const l = new League(teams, { seed: "jn", startDate: START });
  const buf = l.simulateDay();
  l.reveal(buf);
  const dir = buildDirectory(l);
  const numbered = Object.values(dir.players).filter((p) => p.team === teams[0]!.id);
  assert.ok(numbered.length > 0 && numbered.every((p) => typeof p.number === "number"));
  const tables = buildTables(tableSource(l, dir));
  const batting = tables.find((t) => t.name === "Batting")!;
  assert.equal(batting.header[3], "#");
  assert.ok(batting.rows.some((r) => typeof r[3] === "number"));
  const log = tables.find((t) => t.name === "Game Log")!;
  assert.deepStrictEqual(log.header.slice(-2), ["Away starter #", "Home starter #"]);
  const page = buildRosterPage(teams, l.book, tables, l.schedule());
  assert.equal(page.teams[0]!.players[0]!.num, teams[0]!.players.find((p) => p.name === page.teams[0]!.players[0]!.name)!.number);
  const live = buildLiveDay(buf, teams);
  const g = live.games.find((x) => x.home.id === teams[0]!.id || x.away.id === teams[0]!.id)!;
  assert.equal(g.N.length, g.P.length);
  assert.ok(g.N.some((n) => n >= 0) && g.N.every((n) => n >= -1 && n <= 99));
  // nothing about attributes comes with the numbers
  assert.ok(!json(page).includes("buoyancy") && !json(dir).includes("stats"));
});

test("standings page: the grid holds every matchup's last result, and the stats tabs no longer list Standings", () => {
  const l = fresh("grid");
  assert.deepStrictEqual(buildGrid(l).results, [], "nothing played, nothing in the grid");
  for (let d = 0; d < 6; d++) l.reveal(l.simulateDay());
  const g = buildGrid(l);
  assert.equal(g.teams.length, 10);
  assert.deepStrictEqual(g.teams, l.standings().map((r) => r.teamId), "teams in table order");
  assert.equal(g.results.length, 90, "10 teams: 90 home-vs-away matchups, each played once in season 1");
  assert.equal(new Set(g.results.map((r) => `${r[0]}>${r[1]}`)).size, 90);
  for (const [h, a, hs, as, season, day] of g.results) { assert.notEqual(h, a); assert.ok(hs >= 0 && as >= 0 && season === 1 && day >= 1 && day <= 6); }
  // a later result replaces the stored one for that matchup (season 2, same home and away)
  const dir = buildDirectory(l);
  const files = siteDataFiles(buildTables(tableSource(l, dir)), l, new Date());
  const index = JSON.parse(files.find((f) => f.path === "index.json")!.content);
  assert.ok(!index.tables.some((t: { name: string }) => t.name === "Standings"), "no Standings tab on the stats page");
  assert.ok(files.some((f) => f.path === "standings.json"), "the data is still published for the standings and schedule pages");
  // only public things in it
  assert.ok(!json(g).includes("stats") && !json(g).includes("boons"));
});

test("rotation: from CONFIG.rotationStart each team's starters go 1 to 5 in turn, and the schedule's probable starters are the real ones", () => {
  const l = fresh("rota");
  const probable = new Map<string, string>(); // "date|home>away" -> "hsp|asp", as forecast before each day is simulated
  const before = new Map<string, number>();
  for (let d = 0; d < 30 && l.season <= 1; d++) {
    const next = l.nextDay();
    if (!next || next.kind !== "regular") break;
    for (const day of l.schedule()) for (const g of day.games) if (g.hsp && !probable.has(`${day.date}|${g.home}>${g.away}`)) probable.set(`${day.date}|${g.home}>${g.away}`, `${g.hsp}|${g.asp}`);
    const buf = l.simulateDay();
    const teamsById = new Map(l.teams.map((t) => [t.id, t]));
    for (const g of [...buf.games].filter((x) => x.phase === "regular").sort((a, b) => a.startSec - b.startSec)) {
      const p = probable.get(`${buf.date}|${g.homeId}>${g.awayId}`);
      if (buf.date < "2026-12-21") { assert.equal(p, undefined, "no probables before the rotation starts"); continue; }
      assert.equal(p, `${g.homeStarterId}|${g.awayStarterId}`, `probables right for ${buf.date} ${g.homeId}>${g.awayId}`);
      for (const [tid, sp] of [[g.homeId, g.homeStarterId], [g.awayId, g.awayStarterId]] as const) {
        const k = before.get(tid) ?? 0;
        assert.equal(sp, teamsById.get(tid)!.rotation[k % 5], `${tid} start ${k + 1} goes to spot ${(k % 5) + 1}`);
        before.set(tid, k + 1);
      }
    }
    // mid-day (a day in progress), the forecast for later days must not change
    const mid = instantOf(buf.date, Math.min(...buf.games.map((g) => g.endSec)) + 1);
    l.reveal(buf, mid);
    for (const day of l.schedule()) for (const g of day.games) {
      const k = `${day.date}|${g.home}>${g.away}`;
      if (g.hsp && probable.has(k)) assert.equal(`${g.hsp}|${g.asp}`, probable.get(k), `same forecast mid-day for ${k}`);
    }
    l.reveal(buf);
  }
  assert.ok([...before.values()].every((n) => n >= 5), "every team went through its whole rotation");
});

console.log(`\n${passed} daily tests passed`);
