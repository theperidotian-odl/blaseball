// The end-of-season awards, modelled on MLB's: Most Valuable Player, Cy Young, Rookie of the Year, a Silver Slugger at each fielding
// position and a Gold Glove at each position (the pitcher too). The league has no AL/NL, so every award is league-wide.
//
// Everything is worked out by a fixed formula from the regular-season stats, once, at the moment the Final's last game is revealed
// (see League.finishDay). The playoffs do not count, as with MLB's ballots. The result is stored in the public state, so it
// only ever holds what is public: names, teams, positions and stat lines. The one exception to "stats only" is the Gold Glove: the
// sim keeps no fielding record (no errors, putouts or assists), so it goes to the best defender by defensive ratings. Those ratings
// are private and are never published: only the winner's name is, and no runners-up are named for it.

import { batRates, blankBat, blankPit, type BatLine, type Book, type PitLine } from "./stats.js";
import { FIELD_POSITIONS, type Player, type Team } from "./types.js";

export interface AwardPerson {
  id: string;
  name: string;
  number?: number;
  teamId: string;
  team: string;
  /** C, 1B, 2B, 3B, SS, LF, CF, RF or P. */
  pos: string;
  /** The stat line behind the vote (empty for the Gold Glove). */
  line: string;
}

export interface Award {
  /** "mvp", "cy", "roy", "ss-<position>" or "gg-<position>". */
  key: string;
  label: string;
  pos?: string;
  winner?: AwardPerson;
  /** The next best, first the runner-up (MVP, Cy Young and Rookie of the Year only). */
  finalists?: AwardPerson[];
}

export interface SeasonAwards { season: number; awards: Award[] }

/** The rules, in words, for the awards page. */
export const AWARD_RULES = {
  qualify: "A hitter needs 3.1 plate appearances per team game, a pitcher one inning per team game (a fielder needs to have played half his team's games for the Gold Glove).",
  mvp: "Runs above an average player (a hitter's runs created over the league rate, or a pitcher's runs saved against the league rate), plus 3 for a player on a playoff team.",
  cy: "A pitcher's runs saved against the league rate, plus 0.3 for each win over his losses.",
  roy: "The same value as the MVP without the playoff bonus, among rookies: players with no games in an earlier season. There is no Rookie of the Year in season 1.",
  ss: "The best OPS at each fielding position, then home runs, then RBI.",
  gg: "The sim keeps no fielding record, so the Gold Glove goes to the best defender by his defensive ratings. The ratings are never shown.",
} as const;

const POSITIONS = [...FIELD_POSITIONS, "P"] as const;
const POSITION_ORDER = ["C", "1B", "2B", "SS", "3B", "LF", "CF", "RF", "P"];
export const positionOrder = (p: string): number => POSITION_ORDER.indexOf(p);

const DEFENSE = ["anticapitalism", "chasiness", "omniscience", "tenaciousness", "watchfulness"] as const;
const PLAYOFF_BONUS = 3;
const WIN_LOSS_WEIGHT = 0.3;
const PA_PER_GAME = 3.1;

export interface AwardsInput {
  season: number;
  book: Book;
  teams: Team[];
  /** The final regular-season table. */
  standings: { teamId: string; w: number; l: number; t: number }[];
  /** The playoff teams. */
  seeds: string[];
}

const three = (x: number | null): string => (x === null ? "---" : x.toFixed(3).replace(/^0(?=\.)/, ""));
const ipText = (outs: number): string => `${Math.floor(outs / 3)}.${outs % 3}`;

function battingLine(l: BatLine): string {
  const r = batRates(l);
  return `${three(r.avg)}/${three(r.obp)}/${three(r.slg)}, ${l.hr} HR, ${l.rbi} RBI`;
}
function pitchingLine(l: PitLine): string {
  const era = l.outs > 0 ? ((9 * l.r) / (l.outs / 3)).toFixed(2) : "---";
  return `${l.w}-${l.l}, ${era} ERA, ${l.k} K in ${ipText(l.outs)} IP`;
}

interface Cand { player: Player; team: Team; pos: string; bat?: BatLine; pit?: PitLine; games: number }

export function computeAwards(input: AwardsInput): SeasonAwards {
  const { season, book, teams } = input;
  const games = new Map(input.standings.map((s) => [s.teamId, s.w + s.l + s.t]));
  const playoff = new Set(input.seeds);
  const bat = (id: string): BatLine | undefined => book.bat[`${season}|Regular|${id}`];
  const pit = (id: string): PitLine | undefined => book.pit[`${season}|Regular|${id}`];

  // The league's rates (every regular-season line of the season).
  const all = blankBat(), allP = blankPit();
  let tb = 0;
  for (const [k, l] of Object.entries(book.bat)) if (k.startsWith(`${season}|Regular|`)) { all.pa += l.pa; all.ab += l.ab; all.h += l.h; all.bb += l.bb; tb += batRates(l).tb; }
  for (const [k, l] of Object.entries(book.pit)) if (k.startsWith(`${season}|Regular|`)) { allP.outs += l.outs; allP.r += l.r; }
  const rcPerPa = all.pa > 0 ? ((all.h + all.bb) * tb) / Math.max(1, all.ab + all.bb) / all.pa : 0;
  const runsPerOut = allP.outs > 0 ? allP.r / allP.outs : 0;
  const hitValue = (l: BatLine): number => {
    const rc = ((l.h + l.bb) * batRates(l).tb) / Math.max(1, l.ab + l.bb);
    return rc - rcPerPa * l.pa;
  };
  const pitValue = (l: PitLine): number => runsPerOut * l.outs - l.r;

  // Players who had games in an earlier season are not rookies.
  const veteran = new Set<string>();
  for (const k of [...Object.keys(book.bat), ...Object.keys(book.pit)]) { const [s, , id] = k.split("|"); if (Number(s) < season) veteran.add(id!); }

  const cands: Cand[] = [];
  for (const team of teams) {
    const g = games.get(team.id) ?? 0;
    for (const p of team.players) {
      const pos = team.rotation.includes(p.id) ? "P" : team.positions?.[p.id];
      if (!pos) continue;
      cands.push({ player: p, team, pos, ...(pos === "P" ? { pit: pit(p.id) } : { bat: bat(p.id) }), games: g });
    }
  }
  const qualified = (c: Cand): boolean => c.pos === "P" ? (c.pit?.outs ?? 0) >= 3 * c.games && c.games > 0 : (c.bat?.pa ?? 0) >= PA_PER_GAME * c.games && c.games > 0;
  const q = cands.filter(qualified);

  const person = (c: Cand, line = true): AwardPerson => ({
    id: c.player.id, name: c.player.name, ...(c.player.number !== undefined ? { number: c.player.number } : {}),
    teamId: c.team.id, team: c.team.name, pos: c.pos,
    line: !line ? "" : c.pos === "P" ? pitchingLine(c.pit!) : battingLine(c.bat!),
  });
  const value = (c: Cand): number => (c.pos === "P" ? pitValue(c.pit!) : hitValue(c.bat!));
  const rank = (list: Cand[], score: (c: Cand) => number, ...ties: ((c: Cand) => number)[]): Cand[] =>
    [...list].sort((a, b) => score(b) - score(a) || ties.reduce((d, t) => d || t(b) - t(a), 0) || (a.player.id < b.player.id ? -1 : 1));
  const top3 = (list: Cand[], score: (c: Cand) => number): Pick<Award, "winner" | "finalists"> => {
    const r = rank(list, score);
    return r.length ? { winner: person(r[0]!), finalists: r.slice(1, 3).map((c) => person(c)) } : {};
  };

  const awards: Award[] = [];
  awards.push({ key: "mvp", label: "Most Valuable Player", ...top3(q, (c) => value(c) + (playoff.has(c.team.id) ? PLAYOFF_BONUS : 0)) });
  awards.push({ key: "cy", label: "Cy Young Award", ...top3(q.filter((c) => c.pos === "P"), (c) => pitValue(c.pit!) + WIN_LOSS_WEIGHT * (c.pit!.w - c.pit!.l)) });
  // No Rookie of the Year in season 1: everyone is new, so there is nobody to single out. From season 2 on, only players with no earlier games.
  if (season > 1) awards.push({ key: "roy", label: "Rookie of the Year", ...top3(q.filter((c) => !veteran.has(c.player.id)), value) });

  for (const pos of FIELD_POSITIONS) {
    const r = rank(q.filter((c) => c.pos === pos), (c) => batRates(c.bat!).ops ?? 0, (c) => c.bat!.hr, (c) => c.bat!.rbi);
    awards.push({ key: `ss-${pos}`, label: "Silver Slugger", pos, ...(r.length ? { winner: person(r[0]!) } : {}) });
  }
  for (const pos of POSITIONS) {
    const pool = cands.filter((c) => c.pos === pos && (pos === "P" ? qualified(c) : (c.bat?.g ?? 0) * 2 >= c.games && c.games > 0));
    const defence = (c: Cand): number => DEFENSE.reduce((s, k) => s + c.player.stats[k], 0) / DEFENSE.length;
    const r = rank(pool, defence);
    awards.push({ key: `gg-${pos}`, label: "Gold Glove", pos, ...(r.length ? { winner: person(r[0]!, false) } : {}) });
  }
  awards.sort((a, b) => order(a) - order(b));
  return { season, awards };
}

const KIND_ORDER = ["mvp", "cy", "roy", "ss", "gg"];
function order(a: Award): number {
  const kind = KIND_ORDER.indexOf(a.key.split("-")[0]!);
  return kind * 100 + (a.pos ? positionOrder(a.pos) : 0);
}
