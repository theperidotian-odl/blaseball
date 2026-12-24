// The end-of-season awards, modelled on MLB's: Most Valuable Player, Bly Bloung, Rookie of the Year, a Silver Slugger at each fielding
// position and a Gold Glove at each position (the pitcher too). The league has no AL/NL, so every award is league-wide.
//
// Everything is worked out by a fixed formula from the regular-season stats, once, at the moment the Final's last game is revealed
// (see League.finishDay). The playoffs do not count, as with MLB's ballots. The result is stored in the public state, so it
// only ever holds what is public: names, teams, positions and stat lines.
//
// The same ranking runs on every job run as the "race" (awardRace): the top 10 qualified players for every award so far, published
// to the awards page. At the end of the season each award keeps its winner and the next five.
//
// Decided by the commissioner 2026-12-08: the MVP counts hitting only (MLB-style, no playoff bonus, as MLB has none); the Gold
// Glove goes by fielding in games: the share of balls hit to a fielder that he turned into outs (recorded from 2026-12-09).

import { batRates, blankBat, blankPit, type BatLine, type Book, type FldLine, type PitLine } from "./stats.js";
import { FIELD_POSITIONS, type Player, type Team } from "./types.js";

export interface AwardPerson {
  id: string;
  name: string;
  number?: number;
  teamId: string;
  team: string;
  /** C, 1B, 2B, 3B, SS, LF, CF, RF or P. */
  pos: string;
  /** The stat line behind the vote. */
  line: string;
  /** The numbers shown in the award's columns (see Award.columns), as text. Absent in awards given before 2026-12-08. */
  values?: string[];
}

export interface Award {
  /** "mvp", "cy", "roy", "ss-<position>" or "gg-<position>". */
  key: string;
  label: string;
  pos?: string;
  winner?: AwardPerson;
  /** The next best, first the runner-up: five of them at the season's end (two before 2026-12-08, major awards only). */
  finalists?: AwardPerson[];
  /** Column names for AwardPerson.values. */
  columns?: string[];
  /** The race: the top 10 qualified players so far, best first (only in awardRace's result). */
  race?: AwardPerson[];
}

export interface SeasonAwards { season: number; awards: Award[]; events?: EventPools }

/** The players picked for the All-Star game (the best two at each position) and the Toilet Bowl (the worst two), 18 each. */
export interface EventPools { allStar: AwardPerson[]; toiletBowl: AwardPerson[] }
/** Players per position in each event's pool (one for each of its two teams). */
export const EVENT_PER_POSITION = 2;

/** The rules, in words, for the awards page. */
export const AWARD_RULES = {
  qualify: "To qualify, a hitter needs 3.1 plate appearances per team game and a pitcher one inning per team game.",
  mvp: "Hitting only: runs above an average hitter (runs created over the league rate). No bonus for a playoff team.",
  cy: "A pitcher's runs saved against the league rate, plus 0.3 for each win over his losses.",
  roy: "Runs above an average player (a hitter's runs created over the league rate, or a pitcher's runs saved against it), among rookies: players with no games in an earlier season. There is no Rookie of the Year in season 1.",
  ss: "The best hitter at each fielding position, pitchers included: highest OPS, then home runs, then RBI. Pitchers need one plate appearance per five team games.",
  gg: "Out rate: the share of balls hit to a fielder (chances) that he turned into outs (plays made), then the most plays made. Counted from Wed, Dec 9, 2026; a fielder needs half his team's games and one chance per team game (a pitcher: the pitching qualifier and one chance per five team games).",
} as const;

const POSITIONS = [...FIELD_POSITIONS, "P"] as const;
const POSITION_ORDER = ["C", "1B", "2B", "SS", "3B", "LF", "CF", "RF", "P"];
export const positionOrder = (p: string): number => POSITION_ORDER.indexOf(p);

const WIN_LOSS_WEIGHT = 0.3;
const RACE_SIZE = 10;
const FINALISTS = 5;
const PA_PER_GAME = 3.1;
/** A pitcher's Silver Slugger bar: one plate appearance per this many team games (Peridot, 2026-12-09). */
const PITCHER_PA_EVERY = 5;

export interface AwardsInput {
  season: number;
  book: Book;
  teams: Team[];
  /** The regular-season table (final, or as it stands for the race). */
  standings: { teamId: string; w: number; l: number; t: number }[];
  /** The playoff teams (not used in any vote; kept for callers). */
  seeds?: string[];
}

const three = (x: number | null): string => (x === null ? "---" : x.toFixed(3).replace(/^0(?=\.)/, ""));
const ipText = (outs: number): string => `${Math.floor(outs / 3)}.${outs % 3}`;

function battingLine(l: BatLine): string {
  const r = batRates(l);
  return `${three(r.avg)}/${three(r.obp)}/${three(r.slg)}, ${l.hr} HR, ${l.rbi} RBI`;
}
const eraOf = (l: PitLine): string => (l.outs > 0 ? ((9 * l.r) / (l.outs / 3)).toFixed(2) : "---");
function pitchingLine(l: PitLine): string {
  return `${l.w}-${l.l}, ${eraOf(l)} ERA, ${l.k} K in ${ipText(l.outs)} IP`;
}
const pct = (l: FldLine): number => (l.ch > 0 ? l.pm / l.ch : 0);
function fieldingLine(l: FldLine): string {
  return `${three(pct(l))} plays made, ${l.pm} of ${l.ch} chances`;
}

interface Cand { player: Player; team: Team; pos: string; bat?: BatLine; pit?: PitLine; fld?: FldLine; games: number; fldGames: number }

/** Every award ranked: each award's top 10 qualified players so far (the race), best first. */
export function awardRace(input: AwardsInput): SeasonAwards {
  const { season, book, teams } = input;
  // Team games this season (the standings carry stored results over from earlier seasons, so they are only a fallback).
  const games = new Map(input.standings.map((s) => {
    const t = book.teamSplit[`${season}|Regular|${s.teamId}|All|All`];
    return [s.teamId, t ? t.w + t.l + t.t : s.w + s.l + s.t];
  }));
  const bat = (id: string): BatLine | undefined => book.bat[`${season}|Regular|${id}`];
  const pit = (id: string): PitLine | undefined => book.pit[`${season}|Regular|${id}`];
  const fld = (id: string): FldLine | undefined => book.fld?.[`${season}|Regular|${id}`];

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
    const fg = book.fld?.[`${season}|Regular|team:${team.id}`]?.g ?? 0;
    for (const p of team.players) {
      const pos = team.rotation.includes(p.id) ? "P" : team.positions?.[p.id];
      if (!pos) continue;
      const f = fld(p.id);
      cands.push({ player: p, team, pos, ...(pos === "P" ? { pit: pit(p.id), bat: bat(p.id) } : { bat: bat(p.id) }), ...(f ? { fld: f } : {}), games: g, fldGames: fg });
    }
  }
  const hitter = (c: Cand): boolean => c.pos !== "P" && (c.bat?.pa ?? 0) >= PA_PER_GAME * c.games && c.games > 0;
  const pitcher = (c: Cand): boolean => c.pos === "P" && (c.pit?.outs ?? 0) >= 3 * c.games && c.games > 0;
  // Fielders need half their team's games (with fielding recorded) and a chance per team game; pitchers start one game in
  // five, so they need the pitching qualifier and a chance per five team games instead.
  const fielder = (c: Cand): boolean => c.fldGames > 0 && !!c.fld && (c.pos === "P"
    ? pitcher(c) && c.fld.ch * 5 >= c.fldGames
    : c.fld.g * 2 >= c.fldGames && c.fld.ch >= c.fldGames);
  const q = cands.filter((c) => hitter(c) || pitcher(c));

  const one = (x: number): string => (x >= 0 ? "+" : "") + x.toFixed(1);
  const hitCols = ["Value", "PA", "AVG", "OBP", "SLG", "HR", "RBI", "R", "SB"];
  const hitVals = (c: Cand): string[] => {
    const l = c.bat!, r = batRates(l);
    return [one(hitValue(l)), String(l.pa), three(r.avg), three(r.obp), three(r.slg), String(l.hr), String(l.rbi), String(l.r), String(l.sb)];
  };
  const cyCols = ["Value", "W", "L", "ERA", "IP", "K", "BB"];
  const cyVals = (c: Cand): string[] => { const l = c.pit!; return [one(pitValue(l) + WIN_LOSS_WEIGHT * (l.w - l.l)), String(l.w), String(l.l), eraOf(l), ipText(l.outs), String(l.k), String(l.bb)]; };
  const ssCols = ["OPS", "AVG", "OBP", "SLG", "HR", "RBI", "PA"];
  const ssVals = (c: Cand): string[] => { const l = c.bat!, r = batRates(l); return [three(r.ops), three(r.avg), three(r.obp), three(r.slg), String(l.hr), String(l.rbi), String(l.pa)]; };
  const ggCols = ["Out rate", "Chances", "Plays made", "G"];
  const ggVals = (c: Cand): string[] => { const l = c.fld!; return [three(pct(l)), String(l.ch), String(l.pm), String(l.g)]; };

  const person = (c: Cand, line: string, values: string[]): AwardPerson => ({
    id: c.player.id, name: c.player.name, ...(c.player.number !== undefined ? { number: c.player.number } : {}),
    teamId: c.team.id, team: c.team.name, pos: c.pos, line, values,
  });
  const rank = (list: Cand[], score: (c: Cand) => number, ...ties: ((c: Cand) => number)[]): Cand[] =>
    [...list].sort((a, b) => score(b) - score(a) || ties.reduce((d, t) => d || t(b) - t(a), 0) || (a.player.id < b.player.id ? -1 : 1));
  const race = (list: Cand[], toPerson: (c: Cand) => AwardPerson): AwardPerson[] => list.slice(0, RACE_SIZE).map(toPerson);
  const asHitter = (c: Cand): AwardPerson => person(c, battingLine(c.bat!), hitVals(c));
  const anyValue = (c: Cand): number => (c.pos === "P" ? pitValue(c.pit!) : hitValue(c.bat!));

  const awards: Award[] = [];
  awards.push({ key: "mvp", label: "Most Valuable Player", columns: hitCols, race: race(rank(q.filter(hitter), (c) => hitValue(c.bat!)), asHitter) });
  awards.push({ key: "cy", label: "Bly Bloung Award", columns: cyCols,
    race: race(rank(q.filter(pitcher), (c) => pitValue(c.pit!) + WIN_LOSS_WEIGHT * (c.pit!.w - c.pit!.l)), (c) => person(c, pitchingLine(c.pit!), cyVals(c))) });
  // No Rookie of the Year in season 1: everyone is new, so there is nobody to single out. From season 2 on, only players with no earlier games.
  if (season > 1) {
    awards.push({ key: "roy", label: "Rookie of the Year", columns: ["Value", "Line"],
      race: race(rank(q.filter((c) => !veteran.has(c.player.id)), anyValue), (c) => {
        const line = c.pos === "P" ? pitchingLine(c.pit!) : battingLine(c.bat!);
        return person(c, line, [one(anyValue(c)), line]);
      }) });
  }
  // Pitchers bat in this sim, so they get a Silver Slugger too; they bat far less often, so their bar is a plate appearance per five team games.
  const pitcherBat = (c: Cand): boolean => c.pos === "P" && c.games > 0 && (c.bat?.pa ?? 0) * PITCHER_PA_EVERY >= c.games;
  for (const pos of POSITIONS) {
    const r = rank(cands.filter((c) => c.pos === pos && (pos === "P" ? pitcherBat(c) : hitter(c))), (c) => batRates(c.bat!).ops ?? 0, (c) => c.bat!.hr, (c) => c.bat!.rbi);
    awards.push({ key: `ss-${pos}`, label: "Silver Slugger", pos, columns: ssCols, race: race(r, (c) => person(c, battingLine(c.bat!), ssVals(c))) });
  }
  for (const pos of POSITIONS) {
    const r = rank(cands.filter((c) => c.pos === pos && fielder(c)), (c) => pct(c.fld!), (c) => c.fld!.pm);
    awards.push({ key: `gg-${pos}`, label: "Gold Glove", pos, columns: ggCols, race: race(r, (c) => person(c, fieldingLine(c.fld!), ggVals(c))) });
  }
  awards.sort((a, b) => order(a) - order(b));

  // The All-Star and Toilet Bowl pools: at each position the best (or worst) qualified players by the award values (hitters by
  // the MVP value, pitchers by the Bly Bloung value). Nobody is in both pools.
  const evValue = (c: Cand): number => (c.pos === "P" ? pitValue(c.pit!) + WIN_LOSS_WEIGHT * (c.pit!.w - c.pit!.l) : hitValue(c.bat!));
  const evPerson = (c: Cand): AwardPerson => {
    const line = c.pos === "P" ? pitchingLine(c.pit!) : battingLine(c.bat!);
    return person(c, line, [one(evValue(c)), line]);
  };
  const allStar: Cand[] = [], toiletBowl: Cand[] = [];
  for (const pos of POSITIONS) {
    const list = rank(q.filter((c) => c.pos === pos && (pos === "P" ? pitcher(c) : hitter(c))), evValue);
    const best = list.slice(0, EVENT_PER_POSITION);
    allStar.push(...best);
    toiletBowl.push(...list.filter((c) => !best.includes(c)).slice(-EVENT_PER_POSITION).reverse());
  }
  return { season, awards, events: { allStar: allStar.map(evPerson), toiletBowl: toiletBowl.map(evPerson) } };
}

/** The season's awards: each award's winner and the next five, from the final regular-season stats. */
export function computeAwards(input: AwardsInput): SeasonAwards {
  const race = awardRace(input);
  return {
    season: race.season,
    awards: race.awards.map(({ race: r, ...a }) => ({ ...a, ...(r && r.length ? { winner: r[0]!, finalists: r.slice(1, 1 + FINALISTS) } : {}) })),
  };
}

const KIND_ORDER = ["mvp", "cy", "roy", "ss", "gg"];
function order(a: Award): number {
  const kind = KIND_ORDER.indexOf(a.key.split("-")[0]!);
  return kind * 100 + (a.pos ? positionOrder(a.pos) : 0);
}
