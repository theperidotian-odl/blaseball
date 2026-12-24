// Turns a league's stats book into the tables of the public stats workbook. Each table is a header row plus rows;
// the rows are plain values (numbers, text, or null for blank) so any spreadsheet can sort and filter them.

import type { StandingRow } from "./standings.js";
import {
  batRates, blankBat, blankPit, blankTeam, addInto, pitRates, CATEGORIES, valueLabel,
  type BatLine, type PitLine, type TeamLine, type Book,
} from "./stats.js";
import { warByScope, type WarPlayer } from "./war.js";
import { fmtClock } from "./calendar.js";

/** What the tables are built from: the stats book, the teams (with the names of their players) and the current standings. A League fits. */
export interface TableSource {
  book: Book;
  teams: { id: string; name: string; players: { id: string; name: string; number?: number }[]; positions?: Record<string, string> }[];
  standings(): StandingRow[];
}

export type Cell = string | number | null;
export interface Table { name: string; header: string[]; rows: Cell[][] }

const r3 = (x: number | null): number | null => (x === null ? null : Math.round(x * 1000) / 1000);
const r2 = (x: number | null): number | null => (x === null ? null : Math.round(x * 100) / 100);
const pct = (w: number, l: number): number | null => (w + l > 0 ? r3(w / (w + l)) : null);

type Phase = "Regular" | "Playoffs";
const PHASES: Phase[] = ["Regular", "Playoffs"];

/** "Career" plus every season, as the scope column's values. */
export function scopes(book: Book): string[] {
  const seasons = [...new Set(book.seasons.map((s) => s.season))].sort((a, b) => a - b);
  return ["Career", ...seasons.map((s) => `Season ${s}`)];
}

/** Sums rows of a keyed record into scope buckets: key parts are [season, phase, ...rest]. */
function group<T extends object>(rec: Record<string, T>, make: () => T): Map<string, T> {
  const out = new Map<string, T>();
  for (const [key, line] of Object.entries(rec)) {
    const [season, phase, ...rest] = key.split("|") as [string, string, ...string[]];
    for (const scope of ["Career", `Season ${season}`]) {
      const k = [scope, phase, ...rest].join("|");
      let t = out.get(k);
      if (!t) out.set(k, (t = make()));
      addInto(t, line);
    }
  }
  return out;
}

const phaseOrder = (p: string): number => (p === "Regular" ? 0 : 1);
const scopeOrder = (s: string): number => (s === "Career" ? 0 : Number(s.split(" ")[1]));
const byScopeThen = <T>(f: (x: T) => [string, string, ...(string | number)[]]) => (a: T, b: T): number => {
  const x = f(a), y = f(b);
  return scopeOrder(x[0]) - scopeOrder(y[0]) || phaseOrder(String(x[1])) - phaseOrder(String(y[1])) || String(x[2]).localeCompare(String(y[2]));
};

const BAT_COLS = ["G", "PA", "AB", "R", "H", "2B", "3B", "HR", "RBI", "BB", "K", "SB", "CS", "AVG", "OBP", "SLG", "OPS"];
function batCells(l: BatLine): Cell[] {
  const r = batRates(l);
  return [l.g, l.pa, l.ab, l.r, l.h, l.d2, l.d3, l.hr, l.rbi, l.bb, l.k, l.sb, l.cs, r3(r.avg), r3(r.obp), r3(r.slg), r3(r.ops)];
}
const PIT_COLS = ["G", "W", "L", "IP", "BF", "H", "R", "ER", "HR", "BB", "K", "ERA", "WHIP", "K/9", "BB/9", "H/9", "K/BB", "Opp AVG"];
const ipText = (outs: number): number => Math.floor(outs / 3) + (outs % 3) / 10; // 6.2 = six and two thirds
function pitCells(l: PitLine): Cell[] {
  const r = pitRates(l);
  return [l.g, l.w, l.l, ipText(l.outs), l.bf, l.h, l.r, l.r, l.hr, l.bb, l.k, r2(r.era), r2(r.whip), r2(r.k9), r2(r.bb9), r2(r.h9), r2(r.kbb), r3(r.oppAvg)];
}

/** OPS+ and ERA+ (Batting and Pitching tables only): an empty column after OPS / ERA. The page works them out from the league's totals in the same table. */
const plusCols = (cols: string[], after: string, name: string): string[] => { const i = cols.indexOf(after) + 1; return [...cols.slice(0, i), name, ...cols.slice(i)]; };
const plusCells = (cols: string[], after: string, cells: Cell[]): Cell[] => { const i = cols.indexOf(after) + 1; return [...cells.slice(0, i), null, ...cells.slice(i)]; };

export function buildTables(league: TableSource): Table[] {
  const book = league.book;
  const teamName = new Map(league.teams.map((t) => [t.id, t.name]));
  const tn = (id: string) => teamName.get(id) ?? id;
  const player = new Map(league.teams.flatMap((t) => t.players.map((p) => [p.id, { name: p.name, team: t.name, number: p.number ?? null }] as const)));
  const pn = (id: string) => player.get(id)?.name ?? id;
  const jn = (id: string): number | null => player.get(id)?.number ?? null;
  const pt = (id: string) => player.get(id)?.team ?? "";
  const tables: Table[] = [];

  // ---- WAR: regular season only, so playoff rows stay blank ----
  const war = warByScope(book, new Map(league.teams.flatMap((t) => t.players.map((p): [string, WarPlayer] => [p.id, { team: t.id, ...(t.positions?.[p.id] ? { pos: t.positions[p.id]! } : {}) }]))));
  const warOf = (k: string[], part: "batWar" | "pitWar"): number | null => (k[1] === "Regular" ? r2(war.get(`${k[0]}|${k[2]}`)?.[part] ?? null) : null);

  // ---- Batting and pitching, whole season and career ----
  const bat = group(book.bat, blankBat);
  tables.push({
    name: "Batting",
    header: ["Scope", "Phase", "Player", "#", "Team", "WAR", ...plusCols(BAT_COLS, "OPS", "OPS+")],
    rows: [...bat].map(([k, l]) => ({ k: k.split("|") as [string, string, string], l })).filter((x) => x.l.pa > 0)
      .sort(byScopeThen((x) => x.k)).map(({ k, l }) => [k[0], k[1], pn(k[2]), jn(k[2]), pt(k[2]), warOf(k, "batWar"), ...plusCells(BAT_COLS, "OPS", batCells(l))]),
  });
  const pit = group(book.pit, blankPit);
  tables.push({
    name: "Pitching",
    header: ["Scope", "Phase", "Player", "#", "Team", "WAR", ...plusCols(PIT_COLS, "ERA", "ERA+")],
    rows: [...pit].map(([k, l]) => ({ k: k.split("|") as [string, string, string], l })).filter((x) => x.l.bf > 0)
      .sort(byScopeThen((x) => x.k)).map(({ k, l }) => [k[0], k[1], pn(k[2]), jn(k[2]), pt(k[2]), warOf(k, "pitWar"), ...plusCells(PIT_COLS, "ERA", pitCells(l))]),
  });

  // ---- WAR and the runs behind it, best first ----
  const lastSpot = new Map(Object.entries(book.spot ?? {}).sort(([a], [b]) => parseInt(a) - parseInt(b)).map(([k, [, pos]]) => [k.split("|")[1]!, pos]));
  const nowPos = new Map(league.teams.flatMap((t) => Object.entries(t.positions ?? {})));
  const threw = new Set(Object.keys(book.pit).map((k) => k.split("|")[2]!));
  const posOf = (scope: string, id: string): string | null =>
    threw.has(id) ? "P" : book.spot?.[`${scope.replace("Season ", "")}|${id}`]?.[1] ?? nowPos.get(id) ?? lastSpot.get(id) ?? null;
  tables.push({
    name: "WAR",
    header: ["Scope", "Player", "WAR", "#", "Team", "Pos", "G", "WAA", "Bat runs", "Steal runs", "DP runs", "Field runs", "Pos runs", "Pitch runs"],
    rows: [...war].map(([k, l]) => ({ k: k.split("|") as [string, string], l }))
      .sort((a, b) => scopeOrder(a.k[0]) - scopeOrder(b.k[0]) || b.l.war - a.l.war || pn(a.k[1]).localeCompare(pn(b.k[1])))
      .map(({ k: [scope, id], l }) => [scope, pn(id), r2(l.war), jn(id), pt(id), posOf(scope, id), l.g, r2(l.waa), ...(threw.has(id)
        ? [r2(l.batting), r2(l.baserunning), r2(l.doublePlays), null, null, r2(l.pitching)]
        : [r2(l.batting), r2(l.baserunning), r2(l.doublePlays), r2(l.fielding), r2(l.position), null])]),
  });

  // ---- Splits by game condition ----
  const batSplit = group(book.batSplit, blankBat);
  tables.push({
    name: "Batting Splits",
    header: ["Scope", "Phase", "Category", "Value", "Player", "#", "Team", ...BAT_COLS],
    rows: [...batSplit].map(([k, l]) => ({ k: k.split("|") as [string, string, string, string, string], l })).filter((x) => x.l.pa > 0)
      .sort((a, b) => scopeOrder(a.k[0]) - scopeOrder(b.k[0]) || phaseOrder(a.k[1]) - phaseOrder(b.k[1]) || catIdx(a.k[3]) - catIdx(b.k[3]) || a.k[4].localeCompare(b.k[4]) || pn(a.k[2]).localeCompare(pn(b.k[2])))
      .map(({ k, l }) => [k[0], k[1], k[3], k[4], pn(k[2]), jn(k[2]), pt(k[2]), ...batCells(l)]),
  });
  const pitSplit = group(book.pitSplit, blankPit);
  tables.push({
    name: "Pitching Splits",
    header: ["Scope", "Phase", "Category", "Value", "Player", "#", "Team", ...PIT_COLS],
    rows: [...pitSplit].map(([k, l]) => ({ k: k.split("|") as [string, string, string, string, string], l })).filter((x) => x.l.bf > 0)
      .sort((a, b) => scopeOrder(a.k[0]) - scopeOrder(b.k[0]) || phaseOrder(a.k[1]) - phaseOrder(b.k[1]) || catIdx(a.k[3]) - catIdx(b.k[3]) || a.k[4].localeCompare(b.k[4]) || pn(a.k[2]).localeCompare(pn(b.k[2])))
      .map(({ k, l }) => [k[0], k[1], k[3], k[4], pn(k[2]), jn(k[2]), pt(k[2]), ...pitCells(l)]),
  });

  // ---- Team records ----
  const teamSplit = group(book.teamSplit, blankTeam);
  const whole = (scope: string, phase: string, id: string): TeamLine => teamSplit.get(`${scope}|${phase}|${id}|All|All`) ?? blankTeam();
  const place = (scope: string, phase: string, id: string, loc: "Home" | "Away"): TeamLine => teamSplit.get(`${scope}|${phase}|${id}|Location|${loc}`) ?? blankTeam();
  const form = (scope: string, phase: string, id: string): { streak: string; last10: string } => {
    const gs = book.games.filter((g) => g.phase === phase && (g.home === id || g.away === id) && (scope === "Career" || `Season ${g.season}` === scope));
    gs.sort((a, b) => a.season - b.season || a.day - b.day || a.startSec - b.startSec);
    const res = gs.map((g) => {
      const mine = g.home === id ? g.homeScore : g.awayScore, theirs = g.home === id ? g.awayScore : g.homeScore;
      return mine > theirs ? "W" : mine < theirs ? "L" : "T";
    });
    if (res.length === 0) return { streak: "", last10: "" };
    const last = res[res.length - 1]!;
    let n = 0;
    for (let i = res.length - 1; i >= 0 && res[i] === last; i--) n++;
    const l10 = res.slice(-10);
    return { streak: `${last}${n}`, last10: `${l10.filter((x) => x === "W").length}-${l10.filter((x) => x === "L").length}` };
  };
  const teamRows: Cell[][] = [];
  for (const scope of scopes(book)) for (const phase of PHASES) {
    for (const t of league.teams) {
      const w = whole(scope, phase, t.id);
      if (w.w + w.l + w.t === 0) continue;
      const h = place(scope, phase, t.id, "Home"), a = place(scope, phase, t.id, "Away");
      const f = form(scope, phase, t.id);
      teamRows.push([scope, phase, t.name, w.w, w.l, pct(w.w, w.l), w.rs, w.ra, w.rs - w.ra, `${h.w}-${h.l}`, `${a.w}-${a.l}`, f.streak, f.last10, r2((w.rs) / (w.w + w.l + w.t)), r2(w.ra / (w.w + w.l + w.t))]);
    }
  }
  tables.push({ name: "Team Records", header: ["Scope", "Phase", "Team", "W", "L", "PCT", "RS", "RA", "Diff", "Home", "Away", "Streak", "Last 10", "RS/G", "RA/G"], rows: teamRows });

  const teamSplitRows: Cell[][] = [];
  for (const [k, l] of teamSplit) {
    const [scope, phase, id, cat, val] = k.split("|") as [string, string, string, string, string];
    if (cat === "All") continue;
    teamSplitRows.push([scope, phase, cat, val, tn(id), l.w, l.l, pct(l.w, l.l), l.rs, l.ra, l.rs - l.ra]);
  }
  teamSplitRows.sort((a, b) => scopeOrder(String(a[0])) - scopeOrder(String(b[0])) || phaseOrder(String(a[1])) - phaseOrder(String(b[1])) || catIdx(String(a[2])) - catIdx(String(b[2])) || String(a[3]).localeCompare(String(b[3])) || String(a[4]).localeCompare(String(b[4])));
  tables.push({ name: "Team Splits", header: ["Scope", "Phase", "Category", "Value", "Team", "W", "L", "PCT", "RS", "RA", "Diff"], rows: teamSplitRows });

  // ---- All-time team head-to-head (one row per team per opponent, so either team can be filtered on) ----
  const h2h: Cell[][] = [];
  for (const [k, l] of Object.entries(book.teamH2H)) {
    const [phase, a, b] = k.split("|") as [string, string, string];
    h2h.push([phase, tn(a), tn(b), l.w, l.l, pct(l.w, l.l), l.rs, l.ra, l.rs - l.ra]);
    h2h.push([phase, tn(b), tn(a), l.l, l.w, pct(l.l, l.w), l.ra, l.rs, l.ra - l.rs]);
  }
  h2h.sort((x, y) => phaseOrder(String(x[0])) - phaseOrder(String(y[0])) || String(x[1]).localeCompare(String(y[1])) || String(x[2]).localeCompare(String(y[2])));
  tables.push({ name: "Head to Head", header: ["Phase", "Team", "Opponent", "W", "L", "PCT", "RS", "RA", "Diff"], rows: h2h });

  // ---- All-time batter vs pitcher ----
  const bvp: Cell[][] = [];
  for (const [k, l] of Object.entries(book.bvp)) {
    const [phase, b, p] = k.split("|") as [string, string, string];
    bvp.push([phase, pn(b), pt(b), pn(p), pt(p), ...batCells(l).slice(1)]);
  }
  bvp.sort((x, y) => phaseOrder(String(x[0])) - phaseOrder(String(y[0])) || String(x[1]).localeCompare(String(y[1])) || String(x[3]).localeCompare(String(y[3])));
  tables.push({ name: "Batter vs Pitcher", header: ["Phase", "Batter", "Batter's team", "Pitcher", "Pitcher's team", ...BAT_COLS.slice(1)], rows: bvp });

  // ---- Game log ----
  const log = [...book.games].sort((a, b) => a.season - b.season || a.day - b.day || a.startSec - b.startSec);
  tables.push({
    name: "Game Log",
    header: ["Season", "Day", "Date", "Start", "Phase", "Round", "Away", "Away score", "Home", "Home score", "Away starter", "Home starter", "Innings", "Away starter #", "Home starter #"],
    rows: log.map((g) => [g.season, g.day + 1, g.date, fmtClock(g.startSec), g.phase, g.round || null, tn(g.away), g.awayScore, tn(g.home), g.homeScore, pn(g.awaySP), pn(g.homeSP), g.innings, jn(g.awaySP), jn(g.homeSP)]),
  });

  // ---- Seasons: final tables and playoff series ----
  const seasonRows: Cell[][] = [];
  const seriesRows: Cell[][] = [];
  for (const s of [...book.seasons].sort((a, b) => a.season - b.season)) {
    for (const r of s.standings) seasonRows.push([s.season, r.seed, tn(r.teamId), r.w, r.l, pct(r.w, r.l), r.rs, r.ra, r.diff, r.seed <= s.seeds.length ? "Yes" : "", r.tiebreak ?? null]);
    for (const x of s.series) seriesRows.push([s.season, x.round, tn(x.high), tn(x.low), `${x.highWins}-${x.lowWins}`, tn(x.winner), x.winner === s.champion && x.round === "Final" ? "Champion" : null]);
  }
  tables.push({ name: "Standings History", header: ["Season", "Rank", "Team", "W", "L", "PCT", "RS", "RA", "Diff", "Made playoffs", "Tiebreak"], rows: seasonRows });
  tables.push({ name: "Playoff History", header: ["Season", "Round", "Higher seed", "Lower seed", "Series (high-low)", "Winner", "Result"], rows: seriesRows });

  // ---- Awards: one row per winner and finalist, newest season first ----
  const awardRows: Cell[][] = [];
  for (const sm of [...book.seasons].sort((a, b) => b.season - a.season)) {
    for (const a of sm.awards?.awards ?? []) {
      const row = (w: NonNullable<typeof a.winner>, place: string): Cell[] => [sm.season, a.label, a.pos ?? null, place, w.name, w.number ?? null, w.team, w.pos, w.line || null];
      if (a.winner) awardRows.push(row(a.winner, "Winner"));
      (a.finalists ?? []).forEach((f, i) => awardRows.push(row(f, i === 0 ? "Runner-up" : "Finalist")));
    }
  }
  tables.push({ name: "Awards", header: ["Season", "Award", "Position", "Place", "Player", "#", "Team", "Plays", "Line"], rows: awardRows });

  // ---- Current standings (the carried-over table) ----
  const current = league.standings();
  tables.unshift({
    name: "Standings",
    header: ["Rank", "Team", "W", "L", "PCT", "RS", "RA", "Diff", "Tiebreak"],
    rows: current.map((r) => [r.seed, tn(r.teamId), r.w, r.l, pct(r.w, r.l), r.rs, r.ra, r.diff, r.tiebreak ?? null]),
  });
  return tables;
}

const catIdx = (c: string): number => CATEGORIES.indexOf(c as (typeof CATEGORIES)[number]);
void valueLabel;
