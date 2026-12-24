// The live view's data: one match day's games, play by play, with the time each play happens, so the page can show a game as
// it "happens". The page shows a play only when its time has come.
//
// THIS DATA IS PUBLISHED AHEAD OF TIME. It is put on the website (never in the repository's committed files) before the plays
// are shown, so anyone who reads the page's files can read a game early. It is scrambled with a simple shift cipher, which
// stops casual reading only. It is not secret. Player attributes, picks and batting orders are not in it, only names.

import { EVENTS } from "./events.js";
import { instantOf } from "./clock.js";
import type { DayBuffer } from "./league.js";
import type { Team } from "./types.js";

/** How far the letters of the base64 text are shifted. The page (site/live.js) has the same number. */
export const LIVE_SHIFT = 19;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export interface LiveEvent {
  /** Tick the play happens on (the game clock: one tick every `d` milliseconds from the start). */
  t: number;
  /** Inning, 0 for the top half and 1 for the bottom. */
  i: number; b: 0 | 1;
  o: number; oa: number;
  r: string;
  /** Pitcher, batter and (steals) runner: indexes into the game's `P` names. */
  p: number; h: number; ru?: number;
  /** Who was on each base before the play (index into P, or -1). */
  bs: [number, number, number];
  sc: number; sa: number; sh: number;
  pc?: string; pt?: number[]; n?: string;
  /** Balls in play (from 2026-12-21's files): the fielder the ball went to (index into P). */
  f?: number;
  /** Who scored on the play (indexes into P), in order. */
  sr?: number[];
  /** Who was on each base after the play (index into P, or -1), runners left on at the third out included; absent when not known. */
  ba?: [number, number, number];
}

export interface LiveGame {
  k: string;
  home: { id: string; n: string }; away: { id: string; n: string };
  /** First pitch (milliseconds since 1970) and the length of a tick in milliseconds. */
  s: number; d: number; T: number;
  P: string[];
  /** Id of each player in `P` (for the players' Elo; absent in games saved before 2026-12-07's ratings). */
  I?: string[];
  /** Jersey number of each player in `P` (-1 when the player has none). */
  N: number[];
  /** Fielding position of each player in `P` ("C", "1B" ... "RF", "P" for pitchers, "" unknown). From 2026-12-21's files. */
  Q?: string[];
  e: LiveEvent[];
  /** Runs per half inning, for the box score. */
  ls: { a: number[]; h: number[] };
  w: "away" | "home" | "tie";
  /** The All-Star game or the Toilet Bowl: its name (an exhibition, not in any standings). */
  x?: string;
}

export interface LiveDay { v: 1; date: string; season: number; kind: "regular" | "playoff"; games: LiveGame[] }

export function buildLiveDay(buf: DayBuffer, teams: Team[]): LiveDay {
  const names = new Map<string, string>();
  const nums = new Map<string, number>();
  const teamName = new Map<string, string>();
  const posOf = new Map<string, string>();
  for (const t of teams) {
    teamName.set(t.id, t.name);
    for (const id of t.rotation) posOf.set(id, "P");
    for (const id of t.bullpen) posOf.set(id, "P");
    for (const [id, pos] of Object.entries(t.positions ?? {})) posOf.set(id, pos);
    for (const p of t.players) { names.set(p.id, p.name); if (p.number !== undefined) nums.set(p.id, p.number); }
  }
  for (const ev of EVENTS) for (const t of ev.teams) teamName.set(t.id, t.name);
  const games: LiveGame[] = buf.games.map((g) => {
    const idx = new Map<string, number>();
    const P: string[] = [];
    const I: string[] = [];
    const N: number[] = [];
    const Q: string[] = [];
    const at = (id: string | undefined): number => {
      if (id === undefined) return -1;
      let i = idx.get(id);
      if (i === undefined) { i = P.length; idx.set(id, i); P.push(names.get(id) ?? id); I.push(id); N.push(nums.get(id) ?? -1); Q.push(posOf.get(id) ?? ""); }
      return i;
    };
    const evs = g.result.events;
    // Bases after a play: the next play's bases before, in the same half; empty once the half is over.
    const after = (k: number): [number, number, number] | undefined => {
      const ev = evs[k]!, nx = evs[k + 1];
      if (ev.basesAfter) return [at(ev.basesAfter[0] ?? undefined), at(ev.basesAfter[1] ?? undefined), at(ev.basesAfter[2] ?? undefined)];
      if (nx && nx.inning === ev.inning && nx.half === ev.half) return [at(nx.basesBefore[0] ?? undefined), at(nx.basesBefore[1] ?? undefined), at(nx.basesBefore[2] ?? undefined)];
      return undefined; // the half is over: who was left on is not known
    };
    const tickMs = ((g.endSec - g.startSec) / g.ticks) * 1000;
    const e: LiveEvent[] = evs.map((ev, k) => ({
      t: ev.t ?? 0, i: ev.inning, b: ev.half === "top" ? 0 : 1, o: ev.outsBefore, oa: ev.outsAfter, r: ev.outcome,
      p: at(ev.pitcherId), h: at(ev.batterId), ...(ev.runnerId !== undefined ? { ru: at(ev.runnerId) } : {}),
      bs: [at(ev.basesBefore[0] ?? undefined), at(ev.basesBefore[1] ?? undefined), at(ev.basesBefore[2] ?? undefined)],
      sc: ev.scored.length, sa: ev.scoreAfter.away, sh: ev.scoreAfter.home,
      ...(ev.pitches !== undefined ? { pc: ev.pitches, ...(ev.pt ? { pt: ev.pt } : {}) } : {}),
      ...(ev.note !== undefined ? { n: ev.note } : {}),
      ...(ev.chanceFielderId !== undefined && ev.outcome !== "HR" ? { f: at(ev.chanceFielderId) } : {}),
      ...(ev.scored.length ? { sr: ev.scored.map((id) => at(id)) } : {}),
      ...(((b) => (b ? { ba: b } : {}))(after(k))),
    }));
    return {
      k: g.key, ...(g.phase === "exhibition" && g.round ? { x: g.round } : {}),
      home: { id: g.homeId, n: teamName.get(g.homeId) ?? g.homeId }, away: { id: g.awayId, n: teamName.get(g.awayId) ?? g.awayId },
      s: instantOf(buf.date, g.startSec), d: tickMs, T: g.ticks, P, I, N, Q, e,
      ls: { a: g.result.lineScore.away, h: g.result.lineScore.home }, w: g.result.winner,
    };
  });
  return { v: 1, date: buf.date, season: buf.season, kind: buf.kind, games };
}

/**
 * While betting is on, a game's plays (and even that it is coming) stay off the website until its bets have closed, `lockMs`
 * before first pitch. Without this the whole match day could be read from about 5 AM (see the note at the top).
 */
export const gateLive = (day: LiveDay, nowMs: number, lockMs: number): LiveDay => ({ ...day, games: day.games.filter((g) => g.s - lockMs <= nowMs) });

/** Saved play-by-play of finished games, under the public data folder (committed) and copied to the website's data folder. */
export const PLAYS_DIR = "plays";
/** One game's file under PLAYS_DIR: <date>/<first-pitch seconds>-<away id>-<home id>.json (site/game.js builds the same path). */
export const playsPath = (date: string, startSec: number, awayId: string, homeId: string): string => `${date}/${startSec}-${awayId}-${homeId}.json`;

/** The shift cipher over the base64 text. */
export function shiftText(text: string, by: number): string {
  return [...text].map((ch) => {
    const i = ALPHABET.indexOf(ch);
    return i < 0 ? ch : ALPHABET[(i + by + 64) % 64]!;
  }).join("");
}

export const encodeLive = (day: LiveDay): string => shiftText(Buffer.from(JSON.stringify(day), "utf8").toString("base64"), LIVE_SHIFT);
export const decodeLive = (text: string): LiveDay => JSON.parse(Buffer.from(shiftText(text.trim(), -LIVE_SHIFT), "base64").toString("utf8")) as LiveDay;
