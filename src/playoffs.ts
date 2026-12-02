// The playoff bracket: top 8, fixed bracket (no re-seeding), single elimination.
//   Quarterfinals (best of 3): 1v8, 4v5, 2v7, 3v6
//   Semifinals (best of 5):    winner of 1/8 v winner of 4/5,  winner of 2/7 v winner of 3/6
//   Final (best of 7):         the two semifinal winners
// The higher seed (lower number) hosts according to HOME_PATTERNS (MLB style: Bo3 all at the higher seed, Bo5 2-2-1, Bo7 2-3-2).
// Everything runs on one day. Games in a series are played one after another with a buffer between them, and a series
// starts once both series feeding into it are done plus a longer buffer. Playing a game is the caller's job (`play`).

import { CONFIG, HOME_PATTERNS } from "./config.js";

export interface TimedGame {
  homeId: string;
  awayId: string;
  homeScore: number;
  awayScore: number;
  /** Seconds after midnight Eastern of the playoff day (may pass 86400 if the day runs past midnight). */
  startSec: number;
  endSec: number;
}

export interface GameRequest {
  homeId: string;
  awayId: string;
  startSec: number;
  round: string;
  /** 0-based position of the series within its round. */
  series: number;
  /** 1-based game number within the series. */
  gameNo: number;
}

export interface Series<G extends TimedGame> {
  round: string;
  bestOf: number;
  highSeed: string;
  lowSeed: string;
  /** Playoff seed numbers (1 = best). */
  highSeedNo: number;
  lowSeedNo: number;
  games: G[];
  wins: { high: number; low: number };
  winner: string;
  startSec: number;
  endSec: number;
}

export interface Bracket<G extends TimedGame> {
  /** Team ids in seed order (index 0 = seed 1). */
  seeds: string[];
  rounds: { name: string; series: Series<G>[] }[];
  champion: string;
  startSec: number;
  endSec: number;
}

/** Seed pairs of the first round, in bracket order; the winners of pairs (0,1) and (2,3) meet next. */
export const FIRST_ROUND_PAIRS: readonly [number, number][] = [[1, 8], [4, 5], [2, 7], [3, 6]];

export function playBracket<G extends TimedGame>(seeds: string[], play: (req: GameRequest) => G): Bracket<G> {
  if (seeds.length !== CONFIG.playoffs.teams) throw new Error(`The bracket needs ${CONFIG.playoffs.teams} seeds, got ${seeds.length}`);
  const seedNo = new Map(seeds.map((id, i) => [id, i + 1]));
  const gap = CONFIG.playoffs.gameBufferMinutes * 60;
  const rounds: Bracket<G>["rounds"] = [];

  const playSeries = (roundIdx: number, index: number, a: string, b: string, startSec: number): Series<G> => {
    const bestOf = CONFIG.playoffs.bestOf[roundIdx]!;
    const pattern = HOME_PATTERNS[bestOf];
    if (!pattern) throw new Error(`No home-game pattern for a best-of-${bestOf} series`);
    const aHigh = seedNo.get(a)! < seedNo.get(b)!;
    const [hi, lo] = aHigh ? [a, b] : [b, a];
    const need = Math.floor(bestOf / 2) + 1;
    const round = CONFIG.playoffs.roundNames[roundIdx]!;
    const s: Series<G> = {
      round, bestOf, highSeed: hi, lowSeed: lo, highSeedNo: seedNo.get(hi)!, lowSeedNo: seedNo.get(lo)!,
      games: [], wins: { high: 0, low: 0 }, winner: "", startSec, endSec: startSec,
    };
    let t = startSec;
    for (let g = 1; s.wins.high < need && s.wins.low < need; g++) {
      const hiHome = pattern[g - 1]!;
      const rec = play({ homeId: hiHome ? hi : lo, awayId: hiHome ? lo : hi, startSec: t, round, series: index, gameNo: g });
      const homeWon = rec.homeScore >= rec.awayScore; // a tie (practically impossible) goes to the home team
      if (homeWon === hiHome) s.wins.high++; else s.wins.low++;
      s.games.push(rec);
      s.endSec = rec.endSec;
      t = rec.endSec + gap;
    }
    s.winner = s.wins.high > s.wins.low ? hi : lo;
    return s;
  };

  // Round 1: every series starts at the opening hour.
  const open = CONFIG.playoffs.startHour * 3600;
  let prev = FIRST_ROUND_PAIRS.map(([x, y], i) => playSeries(0, i, seeds[x - 1]!, seeds[y - 1]!, open));
  rounds.push({ name: CONFIG.playoffs.roundNames[0]!, series: prev });

  // Later rounds: winners of neighbouring series meet once both are finished.
  for (let r = 1; r < CONFIG.playoffs.bestOf.length; r++) {
    const next: Series<G>[] = [];
    for (let i = 0; i < prev.length; i += 2) {
      const a = prev[i]!;
      const b = prev[i + 1]!;
      const start = Math.max(a.endSec, b.endSec) + CONFIG.playoffs.seriesBufferMinutes * 60;
      next.push(playSeries(r, i / 2, a.winner, b.winner, start));
    }
    rounds.push({ name: CONFIG.playoffs.roundNames[r]!, series: next });
    prev = next;
  }
  const final = prev[0]!;
  return { seeds, rounds, champion: final.winner, startSec: open, endSec: final.endSec };
}
