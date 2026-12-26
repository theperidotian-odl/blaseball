import { CONFIG } from "./config.js";
import { parkEffects } from "./ballpark.js";
import type { Team } from "./types.js";
// What the public repository and the website hold: results only. No seed, no attributes, no boons or banes, no batting orders.
//
// data/state.json carries the league from run to run (the ledger, the stats book, where the season stands) plus a directory
// of the teams and of the players who have played (names and teams). The website's tables are built from it on every run
// and are not committed.

import type { Table, TableSource } from "./export.js";
import type { League, PublicLeagueState } from "./league.js";
import type { Book } from "./stats.js";

export interface Directory {
  teams: { id: string; name: string }[];
  /** Players who appear in the stats, with the team they played for last. */
  players: Record<string, { name: string; team: string; number?: number }>;
}

export interface PublicData {
  version: 1;
  league: PublicLeagueState;
  directory: Directory;
}

/** Ids of every player the stats book mentions. */
export function knownPlayerIds(book: Book): Set<string> {
  const ids = new Set<string>();
  for (const k of [...Object.keys(book.bat), ...Object.keys(book.pit)]) ids.add(k.split("|")[2]!);
  for (const k of Object.keys(book.bvp)) { const [, b, p] = k.split("|") as [string, string, string]; ids.add(b); ids.add(p); }
  for (const g of book.games) { ids.add(g.awaySP); ids.add(g.homeSP); }
  return ids;
}

/** The teams as they are now, and the players who have played (renamed or moved players are updated; players who left the rosters stay as last seen). */
export function buildDirectory(league: League, prev?: Directory): Directory {
  const players: Directory["players"] = { ...(prev?.players ?? {}) };
  const known = knownPlayerIds(league.book);
  for (const t of league.teams) {
    for (const p of t.players) if (known.has(p.id)) players[p.id] = { name: p.name, team: t.id, ...(p.number !== undefined ? { number: p.number } : {}) };
  }
  return {
    teams: league.teams.map((t) => ({ id: t.id, name: t.name })),
    players,
  };
}

/** The tables read names from here, so they never need the real rosters. */
export function tableSource(league: League, dir: Directory): TableSource {
  const positions = new Map(league.teams.map((t) => [t.id, t.positions]));
  return {
    book: league.book,
    teams: dir.teams.map((t) => ({
      id: t.id, name: t.name, ...(positions.get(t.id) ? { positions: positions.get(t.id)! } : {}),
      players: Object.entries(dir.players).filter(([, p]) => p.team === t.id).map(([id, p]) => ({ id, name: p.name, ...(p.number !== undefined ? { number: p.number } : {}) })),
    })),
    standings: () => league.standings(),
  };
}

// ---- Website data -----------------------------------------------------------------

/** Columns the page works out itself from the counts next to them (see site/app.js). The published tables leave them empty. */
export const RATE_COLUMNS = new Set(["AVG", "OBP", "SLG", "OPS", "OPS+", "ERA", "ERA+", "WHIP", "K/9", "BB/9", "H/9", "K/BB", "Opp AVG", "PCT", "RS/G", "RA/G"]);

export const slug = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export interface SiteIndex {
  updated: string;
  seasons: number;
  lastPlayed: string;
  tables: { name: string; file: string; rows: number }[];
  /** Park factors by team id for OPS+ and ERA+ (CONFIG.parkFactors); absent or 1 = neutral. */
  parkFactors?: Record<string, number>;
}

/**
 * Park factors for OPS+ and ERA+: CONFIG.parkFactors, plus each park with outfield dimensions (only while CONFIG.ballparks is on).
 * A team plays half its games at home, so its factor is halfway between 1 and its park's run factor.
 */
export function parkFactorsOf(teams: Team[]): Record<string, number> {
  const out: Record<string, number> = { ...CONFIG.parkFactors };
  for (const t of teams) {
    if (!t.park.dims || out[t.id] !== undefined) continue;
    out[t.id] = Math.round(((1 + parkEffects(t.park.dims).runs) / 2) * 1000) / 1000;
  }
  return out;
}

/** The files of the site's data folder: index.json and one JSON file per table. Rates are left for the page to compute. */
export function siteDataFiles(tables: Table[], league: League, updated: Date): { path: string; content: string }[] {
  const files = tables.map((t) => {
    const rateAt = t.header.map((h) => RATE_COLUMNS.has(h));
    const rows = t.rows.map((r) => r.map((v, i) => (rateAt[i] ? null : v)));
    return { path: `${slug(t.name)}.json`, content: JSON.stringify({ name: t.name, header: t.header, rows }) };
  });
  const index: SiteIndex = {
    updated: updated.toISOString(), seasons: league.season, lastPlayed: league.lastPlayed, parkFactors: parkFactorsOf(league.teams),
    // The current standings have their own page (standings.html); the stats page does not list them as a tab. The data file is still written.
    tables: tables.filter((t) => t.name !== "Standings" && t.name !== "Awards").map((t) => ({ name: t.name, file: `${slug(t.name)}.json`, rows: t.rows.length })),
  };
  return [{ path: "index.json", content: JSON.stringify(index) }, ...files];
}

// ---- The standings page's grid -------------------------------------------------------------------------------------------

/** The standings page's grid: every stored home-vs-away result (the league's ledger, which is public) and the teams in table order. */
export interface GridData {
  v: 1;
  /** Team ids, best first (the current standings order). */
  teams: string[];
  /**
   * One entry per home-vs-away matchup that has been played: [home id, away id, home score, away score, season, match day,
   * date, first-pitch seconds after midnight]. The last two find the game's page (game.html); they are absent if the game log lacks it.
   */
  results: [string, string, number, number, number, number, string?, number?][];
}

export function buildGrid(league: League): GridData {
  // The game behind each stored result: the latest regular-season game of that matchup in the game log.
  const when = new Map<string, { date: string; startSec: number; season: number; day: number }>();
  for (const g of league.book.games) if (g.phase === "Regular") when.set(`${g.home}>${g.away}`, { date: g.date, startSec: g.startSec, season: g.season, day: g.day });
  return {
    v: 1,
    teams: league.standings().map((r) => r.teamId),
    results: [...league.ledger.values()].map((e): GridData["results"][number] => {
      const w = when.get(`${e.homeId}>${e.awayId}`);
      const row: GridData["results"][number] = [e.homeId, e.awayId, e.homeScore, e.awayScore, e.season, e.day + 1];
      if (w && w.season === e.season && w.day === e.day) row.push(w.date, w.startSec);
      return row;
    }),
  };
}
