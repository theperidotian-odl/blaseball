// The oddsmaker: how likely each result is, worked out ONLY from public numbers (the stats page, the batting orders and
// the probable starters). It never sees the attributes, the boons and banes, the league's seed or a simulated day, so odds
// can't give any of those away.
//
// Every batter and pitcher gets rates (strikeout, walk, each kind of hit) from his public totals, pulled toward the league
// average when he has few plate appearances. The matchup is then played many times over with a small stand-in game, and every
// bet type is read off the same set of plays, so the moneyline, the totals and the player bets always agree with each other.

import { makeRng } from "../rng.js";
import type { BatLine, PitLine } from "../stats.js";

/** K, BB, 1B, 2B, 3B, HR. Everything else is an out on a ball in play. */
type Rates = [number, number, number, number, number, number];

export const MODEL = {
  /** Plate appearances of league-average results mixed into each player's own (chosen by src/bets/backtest.ts). */
  batterPrior: 90,
  pitcherPrior: 60,
  /** Home runs are rare, so a player's own count says little for a long time: they get this many times the weight above. */
  hrPriorTimes: 4,
  /**
   * How much a side's bats run hot or cold from one game to the next, beyond luck (spread of the factor on its hits and
   * walks). Real games swing more than players' averages explain, because of each player's hidden good and bad days.
   */
  form: 0.25,
  sims: 10_000,
  // What runners do on a ball in play, as seen in the league's play-by-play.
  secondScoresOnSingle: 0.58, firstToThirdOnSingle: 0.31, firstScoresOnDouble: 0.65,
  outWithRunnerOnFirst: { doublePlay: 0.14, fieldersChoice: 0.1 },
  firstAdvancesOnOut: 0.29, secondAdvancesOnOut: 0.22, thirdScoresOnOut: 0.24,
};

const catsOfBat = (l: BatLine): Rates => [l.k, l.bb, l.h - l.d2 - l.d3 - l.hr, l.d2, l.d3, l.hr];
const sum = (a: number[]): number => a.reduce((x, y) => x + y, 0);

export interface RateBook {
  league: Rates;
  batter(id: string, isPitcher: boolean): Rates;
  /** How a pitcher's opponents do against him. */
  pitcher(id: string): Rates;
}

/** `bat` and `pit` by player id (all seasons added up); `pitchers`: ids of everyone who pitches (they bat far worse, so they have their own average). */
export function rateBook(bat: Record<string, BatLine>, pit: Record<string, PitLine>, pitchers: Set<string>, prior = MODEL): RateBook {
  // A stand-in league average, so the first day of the first season has odds too.
  const start = (): { n: number; c: Rates } => ({ n: 100, c: [19.6, 11.5, 11.7, 3, 1.8, 3.3] });
  const all = start(), arms = start(), hitters = start();
  for (const [id, l] of Object.entries(bat)) {
    const c = catsOfBat(l);
    for (const g of [all, pitchers.has(id) ? arms : hitters]) { g.n += l.pa; c.forEach((v, i) => { g.c[i]! += v; }); }
  }
  const mean = (g: { n: number; c: Rates }): Rates => g.c.map((v) => v / g.n) as Rates;
  const league = mean(all), armRates = mean(arms), hitterRates = mean(hitters);
  const pull = (c: number[], n: number, to: Rates, w: number): Rates => to.map((r, i) => { const k = i === 5 ? w * prior.hrPriorTimes : w; return (c[i]! + r * k) / (n + k); }) as Rates;
  // The public pitching line has hits and home runs but not doubles and triples: split the other hits as the league does.
  const nonHr = league[2] + league[3] + league[4];
  return {
    league,
    batter: (id, isPitcher) => { const l = bat[id], to = isPitcher ? armRates : hitterRates; return l ? pull(catsOfBat(l), l.pa, to, prior.batterPrior) : to; },
    pitcher: (id) => {
      const l = pit[id];
      if (!l) return league;
      const h = l.h - l.hr;
      return pull([l.k, l.bb, (h * league[2]) / nonHr, (h * league[3]) / nonHr, (h * league[4]) / nonHr, l.hr], l.bf, league, prior.pitcherPrior);
    },
  };
}

/** Batter against pitcher: both rates relative to the league's. */
export function matchup(b: Rates, p: Rates, league: Rates): Rates {
  const m = b.map((v, i) => (v * p[i]!) / league[i]!);
  const out = ((1 - sum(b)) * (1 - sum(p))) / (1 - sum(league));
  const t = sum(m) + out;
  return m.map((v) => v / t) as Rates;
}

/** The same rates on a day when hits and walks come `f` times as often. */
function onForm(r: Rates, f: number): Rates {
  const m = r.map((v, i) => (i === 0 ? v : v * f)), t = sum(m) + 1 - sum(r);
  return m.map((v) => v / t) as Rates;
}
/** Nine equally likely days, from cold to hot (normal quantiles). */
const DAYS = [-1.593, -0.967, -0.589, -0.282, 0, 0.282, 0.589, 0.967, 1.593];

export interface SideInput { id: string; lineup: string[]; starter: string }

/** How often each count came up: hist[n] = share of games with exactly n. */
export type Hist = number[];
export interface GameForecast {
  /** One entry per simulated game. */
  away: Int16Array; home: Int16Array;
  /** Batters: hits, home runs, total bases. Pitchers: strikeouts. */
  hits: Record<string, Hist>; hr: Record<string, Hist>; tb: Record<string, Hist>; so: Record<string, Hist>;
}

const share = (h: Uint32Array, n: number): Hist => { let end = h.length; while (end > 1 && !h[end - 1]) end--; return Array.from(h.subarray(0, end), (v) => v / n); };

export function forecastGame(away: SideInput, home: SideInput, book: RateBook, seed: string, sims = MODEL.sims, form = MODEL.form): GameForecast {
  const rng = makeRng(seed), M = MODEL, D = M.outWithRunnerOnFirst;
  const sides = [away, home] as const;
  // cumulative odds for each of the nine batters of each side against the other side's starter
  const cum = sides.map((s, i) => {
    const p = book.pitcher(sides[1 - i]!.starter);
    const nine = [...s.lineup, s.starter].map((id, k) => matchup(book.batter(id, k === 8), p, book.league));
    return DAYS.map((z) => nine.map((r) => { let a = 0; return onForm(r, Math.exp(form * z)).map((v) => (a += v)); }));
  });
  const CAP = 40;
  const hist = (): Uint32Array[][] => sides.map(() => Array.from({ length: 9 }, () => new Uint32Array(CAP)));
  const H = hist(), R = hist(), T = hist(), K = [new Uint32Array(100), new Uint32Array(100)];
  const outA = new Int16Array(sims), outH = new Int16Array(sims);
  const h = [new Int32Array(9), new Int32Array(9)], hr = [new Int32Array(9), new Int32Array(9)], tb = [new Int32Array(9), new Int32Array(9)];

  for (let n = 0; n < sims; n++) {
    const today = [cum[0]![Math.floor(rng() * DAYS.length)]!, cum[1]![Math.floor(rng() * DAYS.length)]!];
    const score = [0, 0], at = [0, 0], so = [0, 0];
    for (const a of [...h, ...hr, ...tb]) a.fill(0);
    let over = false;
    for (let inning = 1; !over && inning <= 40; inning++) {
      for (let s = 0; s < 2 && !over; s++) {
        if (s === 1 && inning >= 9 && score[1]! > score[0]!) { over = true; break; }
        let outs = 0, b1 = 0, b2 = 0, b3 = 0;
        while (outs < 3) {
          const i = at[s]!, c = today[s]![i]!, x = rng();
          at[s] = i === 8 ? 0 : i + 1;
          let runs = 0;
          if (x < c[0]!) { outs++; so[s]!++; }
          else if (x < c[1]!) { if (b1) { if (b2) { if (b3) runs++; b3 = 1; } b2 = 1; } b1 = 1; }
          else if (x < c[5]!) {
            const bases = x < c[2]! ? 1 : x < c[3]! ? 2 : x < c[4]! ? 3 : 4;
            h[s]![i]!++; tb[s]![i]! += bases;
            if (bases === 4) { hr[s]![i]!++; runs = 1 + b1 + b2 + b3; b1 = b2 = b3 = 0; }
            else if (bases === 3) { runs = b1 + b2 + b3; b1 = b2 = 0; b3 = 1; }
            else if (bases === 2) { runs = b2 + b3; b3 = 0; if (b1) { if (rng() < M.firstScoresOnDouble) runs++; else b3 = 1; } b1 = 0; b2 = 1; }
            else {
              runs = b3; b3 = 0;
              if (b2) { if (rng() < M.secondScoresOnSingle) runs++; else b3 = 1; b2 = 0; }
              if (b1) { if (!b3 && rng() < M.firstToThirdOnSingle) b3 = 1; else b2 = 1; }
              b1 = 1;
            }
          } else {
            outs++;
            if (outs < 3) {
              const y = b1 ? rng() : 1;
              if (y < D.doublePlay) { outs++; b1 = 0; if (outs < 3 && b2 && !b3) { b3 = rng() < 0.2 ? 1 : 0; if (b3) b2 = 0; } }
              else if (y < D.doublePlay + D.fieldersChoice) { /* the lead man is out, the batter takes his place */ }
              else {
                if (b3 && rng() < M.thirdScoresOnOut) { runs++; b3 = 0; }
                if (b2 && !b3 && rng() < M.secondAdvancesOnOut) { b3 = 1; b2 = 0; }
                if (b1 && !b2 && rng() < M.firstAdvancesOnOut) { b2 = 1; b1 = 0; }
              }
            }
          }
          if (runs) { score[s]! += runs; if (s === 1 && inning >= 9 && score[1]! > score[0]!) { over = true; break; } }
        }
      }
      if (inning >= 9 && score[0] !== score[1]) over = true;
    }
    outA[n] = score[0]!; outH[n] = score[1]!;
    for (let s = 0; s < 2; s++) {
      K[1 - s]![Math.min(99, so[s]!)]!++; // side s struck out against the other side's starter
      for (let i = 0; i < 9; i++) { H[s]![i]![Math.min(CAP - 1, h[s]![i]!)]!++; R[s]![i]![Math.min(CAP - 1, hr[s]![i]!)]!++; T[s]![i]![Math.min(CAP - 1, tb[s]![i]!)]!++; }
    }
  }
  const f: GameForecast = { away: outA, home: outH, hits: {}, hr: {}, tb: {}, so: {} };
  sides.forEach((side, s) => {
    f.so[side.starter] = share(K[s]!, sims);
    side.lineup.forEach((id, i) => { f.hits[id] = share(H[s]![i]!, sims); f.hr[id] = share(R[s]![i]!, sims); f.tb[id] = share(T[s]![i]!, sims); });
  });
  return f;
}

/** Share of the simulated games where `test` holds. */
export function chance(f: GameForecast, test: (away: number, home: number) => boolean): number {
  let n = 0;
  for (let i = 0; i < f.away.length; i++) if (test(f.away[i]!, f.home[i]!)) n++;
  return n / f.away.length;
}
/** Chance of more than `line` (a half number). */
export const over = (h: Hist, line: number): number => sum(h.slice(Math.ceil(line)));
