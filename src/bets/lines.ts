// What a finished game's public play-by-play (data/plays) says each player did, for settling bets. Same counting rules as the
// stats book (stats.ts), so a bet settles on the numbers the site shows. Anyone can check a settled bet against the public files.

import type { LiveGame } from "../live.js";
import { addInto, blankBat, blankPit, type BatLine, type PitLine } from "../stats.js";

export interface GameFacts {
  /** The game's key: date/startSec-away-home (gameKey in elo.ts). */
  key: string;
  away: string; home: string;
  awayRuns: number; homeRuns: number;
  /** By player id. Players who did not appear are absent. */
  bat: Record<string, BatLine>;
  pit: Record<string, PitLine>;
}

const HIT_BASES: Record<string, number> = { "1B": 1, "2B": 2, "3B": 3, HR: 4 };
const NOT_PA = new Set(["SB", "CS", "EVENT"]);

export const totalBases = (l: BatLine): number => l.h + l.d2 + 2 * l.d3 + 3 * l.hr;

/** `ids`: the players' ids in the order of `game.P` (game.I, or idsOf in elo.ts for games saved before ids were added). */
export function factsOf(key: string, game: LiveGame, ids: (string | undefined)[] = game.I ?? []): GameFacts {
  const bat: Record<string, BatLine> = {}, pit: Record<string, PitLine> = {};
  const b = (i: number): BatLine => { const id = ids[i] ?? `?${i}`; return (bat[id] ??= { ...blankBat(), g: 1 }); };
  const p = (i: number): PitLine => { const id = ids[i] ?? `?${i}`; return (pit[id] ??= { ...blankPit(), g: 1 }); };
  for (const e of game.e) {
    if (e.r === "EVENT") continue;
    const q = p(e.p);
    q.outs += e.oa - e.o;
    if (NOT_PA.has(e.r)) {
      if (e.ru !== undefined && e.ru >= 0) { if (e.r === "SB") b(e.ru).sb++; else b(e.ru).cs++; }
      continue;
    }
    const l = b(e.h);
    l.pa++; q.bf++;
    if (e.r === "BB") { l.bb++; q.bb++; } else l.ab++;
    if (e.r === "K") { l.k++; q.k++; }
    if (e.r in HIT_BASES) { l.h++; q.h++; }
    if (e.r === "2B") l.d2++;
    if (e.r === "3B") l.d3++;
    if (e.r === "HR") { l.hr++; q.hr++; }
    if (e.r === "DP") l.gdp++; else l.rbi += e.sc;
    q.r += e.sc;
  }
  const last = game.e[game.e.length - 1];
  return { key, away: game.away.id, home: game.home.id, awayRuns: last?.sa ?? 0, homeRuns: last?.sh ?? 0, bat, pit };
}

/** Adds a game to running totals (used to rebuild a player's numbers as they stood on a past day). */
export function addFacts(f: GameFacts, bat: Record<string, BatLine>, pit: Record<string, PitLine>): void {
  for (const [id, l] of Object.entries(f.bat)) addInto((bat[id] ??= blankBat()), l);
  for (const [id, l] of Object.entries(f.pit)) addInto((pit[id] ??= blankPit()), l);
}
