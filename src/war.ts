// WAR (wins above replacement), worked out the way Baseball-Reference does it, from the public stats book only: results of
// games, never ratings. Method: https://www.baseball-reference.com/about/war_explained.shtml (read 2026-12-24).
//
// Fielders:  WAR = wins from (batting + baserunning + double plays + fielding + position) runs against an average player,
//            plus the wins an average player is worth over a replacement in the same playing time.
// Pitchers:  WAR = wins from runs allowed against an average pitcher, after taking out the help from the fielders behind
//            him, plus the same replacement step. Pitchers' batting is compared with other pitchers', so as a group it is zero.
//
// Everything is against the league average of the same season. Regular season only, as in MLB; a career is the sum of its seasons.
//
// Where this league can't follow Baseball-Reference:
//   - Baserunning is steals only. Extra bases taken on hits and outs are not in the stats book.
//   - Fielding is out rate on balls hit to the player (from 2026-12-09, when it was first recorded), not hit location and speed.
//   - No park, opponent, league-strength, reliever or leverage adjustments: every park plays the same and there are no relievers.
//   - Double plays are compared per ball in play, as the book doesn't hold how often a hitter came up with a double play on.

import type { BatLine, Book, PitLine } from "./stats.js";

export const WAR = {
  /**
   * Runs each result is worth, measured on this league's first 286 games (the change in runs a half inning was expected to
   * bring, plus what scored). Batting runs are then set against the league average, so an average hitter comes out at zero.
   */
  runs: { bb: 0.45, single: 0.5, double: 0.75, triple: 0.89, hr: 1.35, k: -0.27, out: -0.25, sb: 0.15, cs: -0.5 },
  /** What a double play costs beyond an ordinary out. */
  doublePlay: -0.69,
  /** Runs between a hit and an out on a ball hit to a fielder. */
  playMade: 0.87,
  /** Baseball-Reference's position runs per 1,350 innings (150 games). */
  position: { C: 9, SS: 7, "2B": 3, CF: 2.5, "3B": 2, RF: -7, LF: -7, "1B": -9.5 } as Record<string, number>,
  positionGames: 150,
  /** A replacement-level team's winning percentage, and the fielders' share of the wins above it (pitchers get the rest). */
  replacementPct: 0.294,
  fielderShare: 0.59,
  /** PythagenPat's exponent. */
  pat: 0.285,
} as const;

/** One player's season. The parts are runs against an average player (`replacement` is runs over a replacement); the WARs are wins. */
export interface WarLine {
  g: number;
  batting: number; baserunning: number; doublePlays: number; fielding: number; position: number;
  /** Pitchers: runs allowed below average, with their fielders' help taken out. */
  pitching: number;
  /** WAR from everything but pitching, WAR from pitching, and the two together. */
  batWar: number; pitWar: number; war: number;
  /** Wins above average: the same without the step down to a replacement player. */
  waa: number;
}
export const blankWar = (): WarLine => ({ g: 0, batting: 0, baserunning: 0, doublePlays: 0, fielding: 0, position: 0, pitching: 0, batWar: 0, pitWar: 0, war: 0, waa: 0 });

/** What WAR needs to know of a player: his team, and his fielding position ("P" for pitchers, undefined if not known). */
export interface WarPlayer { team: string; pos?: string }

const R = WAR.runs;
const ballsInPlay = (l: BatLine): number => l.ab - l.k - l.hr;
function hitRuns(l: BatLine): number {
  const single = l.h - l.d2 - l.d3 - l.hr;
  return R.bb * l.bb + R.single * single + R.double * l.d2 + R.triple * l.d3 + R.hr * l.hr + R.k * l.k + R.out * (l.ab - l.h - l.k);
}
const stealRuns = (l: BatLine): number => R.sb * l.sb + R.cs * l.cs;
const timesOnFirst = (l: BatLine): number => l.bb + l.h - l.d2 - l.d3 - l.hr;
const per = (a: number, b: number): number => (b > 0 ? a / b : 0);
const sum = <T>(xs: T[], f: (x: T) => number): number => xs.reduce((a, x) => a + f(x), 0);

/** Wins above average for a player who adds `off` runs scored and saves `def` runs allowed over `g` games on an average team. */
export function winsAboveAverage(g: number, off: number, def: number, lgRunsPerGame: number): number {
  if (g <= 0 || lgRunsPerGame <= 0) return 0;
  const rs = Math.max(0.05, lgRunsPerGame + off / g), ra = Math.max(0.05, lgRunsPerGame - def / g);
  const x = (rs + ra) ** WAR.pat;
  return g * (rs ** x / (rs ** x + ra ** x) - 0.5);
}

/** Every player's WAR for one regular season. `current` is where players are now, used when the book doesn't say where they played. */
export function seasonWar(book: Book, season: number, current: Map<string, WarPlayer>): Map<string, WarLine> {
  const players = {
    get(id: string): WarPlayer | undefined {
      const spot = book.spot?.[`${season}|${id}`];
      return spot ? { team: spot[0], pos: spot[1] } : current.get(id);
    },
  };
  const prefix = `${season}|Regular|`;
  const lines = <T>(rec: Record<string, T> | undefined): [string, T][] =>
    Object.entries(rec ?? {}).filter(([k]) => k.startsWith(prefix)).map(([k, l]) => [k.slice(prefix.length), l]);
  const bat = lines<BatLine>(book.bat), pit = lines<PitLine>(book.pit);
  const fld = lines(book.fld).filter(([id]) => !id.startsWith("team:"));
  const games = book.games.filter((g) => g.season === season && g.phase === "Regular").length;
  const out = new Map<string, WarLine>();
  if (games === 0) return out;

  const isPitcher = new Set(pit.map(([id]) => id));
  const hitters = bat.filter(([id]) => !isPitcher.has(id)), pitchersBat = bat.filter(([id]) => isPitcher.has(id));
  const runsPerOut = per(sum(pit, ([, l]) => l.r), sum(pit, ([, l]) => l.outs));
  const runsPerGame = per(sum(pit, ([, l]) => l.r), 2 * games);

  // Batting, steals and double plays, each group (fielders, pitchers) against its own average.
  for (const group of [hitters, pitchersBat]) {
    const hit = per(sum(group, ([, l]) => hitRuns(l)), sum(group, ([, l]) => l.pa));
    const steal = per(sum(group, ([, l]) => stealRuns(l)), sum(group, ([, l]) => timesOnFirst(l)));
    const dp = per(sum(group, ([, l]) => l.gdp), sum(group, ([, l]) => ballsInPlay(l)));
    for (const [id, l] of group) {
      out.set(id, {
        ...blankWar(), g: l.g,
        batting: hitRuns(l) - hit * l.pa,
        baserunning: stealRuns(l) - steal * timesOnFirst(l),
        doublePlays: WAR.doublePlay * (l.gdp - dp * ballsInPlay(l)),
      });
    }
  }

  // Fielding: plays made against the league's out rate on the same number of chances. A pitcher's own plays are already in
  // the runs he allows, so (as Baseball-Reference does) he gets no separate fielding runs.
  const fielders = fld.filter(([id]) => !isPitcher.has(id));
  const outRate = per(sum(fielders, ([, l]) => l.pm), sum(fielders, ([, l]) => l.ch));
  const teamFielding = new Map<string, number>();
  for (const [id, l] of fielders) {
    const w = out.get(id);
    if (!w) continue;
    w.fielding = WAR.playMade * (l.pm - outRate * l.ch);
    const t = players.get(id)?.team;
    if (t !== undefined) teamFielding.set(t, (teamFielding.get(t) ?? 0) + w.fielding);
  }

  // Position, evened out so the league adds up to zero.
  const posRuns = (id: string): number => WAR.position[players.get(id)?.pos ?? ""] ?? 0;
  const posAverage = per(sum(hitters, ([id, l]) => (posRuns(id) * l.g) / WAR.positionGames), sum(hitters, ([, l]) => l.g));
  for (const [id, l] of hitters) out.get(id)!.position = (posRuns(id) * l.g) / WAR.positionGames - posAverage * l.g;

  // Pitching: runs allowed against the average for the same outs, less his share (by balls in play) of his fielders' runs.
  const pitBip = (l: PitLine): number => l.bf - l.bb - l.k - l.hr;
  const teamBip = new Map<string, number>();
  for (const [id, l] of pit) { const t = players.get(id)?.team; if (t !== undefined) teamBip.set(t, (teamBip.get(t) ?? 0) + pitBip(l)); }
  for (const [id, l] of pit) {
    const w = out.get(id)!, t = players.get(id)?.team ?? "";
    w.pitching = runsPerOut * l.outs - l.r - (teamFielding.get(t) ?? 0) * per(pitBip(l), teamBip.get(t) ?? 0);
  }

  // Runs to wins against an average player, then the step down to replacement: the league's wins above a .294 team are
  // shared out by playing time (plate appearances for fielders, outs for pitchers), which is Baseball-Reference's last step.
  const target = 2 * games * (0.5 - WAR.replacementPct);
  for (const [id, l] of bat) { const w = out.get(id)!; w.batWar = winsAboveAverage(l.g, w.batting + w.baserunning + w.doublePlays + w.position, w.fielding, runsPerGame); }
  for (const [id, l] of pit) { const w = out.get(id)!; w.pitWar = winsAboveAverage(l.g, 0, w.pitching, runsPerGame); }
  for (const w of out.values()) w.waa = w.batWar + w.pitWar;
  const batGap = per(target * WAR.fielderShare - sum(hitters, ([id]) => out.get(id)!.batWar), sum(hitters, ([, l]) => l.pa));
  for (const [id, l] of hitters) out.get(id)!.batWar += batGap * l.pa;
  const pitGap = per(target * (1 - WAR.fielderShare) - sum(pit, ([id]) => out.get(id)!.pitWar), sum(pit, ([, l]) => l.outs));
  for (const [id, l] of pit) out.get(id)!.pitWar += pitGap * l.outs;
  for (const w of out.values()) w.war = w.batWar + w.pitWar;
  return out;
}

/** Every player's WAR by scope ("Season 1", ..., and "Career", the sum of the seasons), keyed "scope|playerId". */
export function warByScope(book: Book, players: Map<string, WarPlayer>): Map<string, WarLine> {
  const out = new Map<string, WarLine>();
  for (const season of new Set(book.games.map((g) => g.season))) {
    for (const [id, line] of seasonWar(book, season, players)) {
      out.set(`Season ${season}|${id}`, line);
      const c = out.get(`Career|${id}`) ?? blankWar();
      for (const k of Object.keys(line) as (keyof WarLine)[]) c[k] += line[k];
      out.set(`Career|${id}`, c);
    }
  }
  return out;
}
