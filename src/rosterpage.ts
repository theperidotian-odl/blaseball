// The team rosters page's data (data/roster.json on the website, never committed). Players and positions are always there.
// Names, positions, jersey numbers, the batting order and career lines are always there. Star ratings are added only once
// every game of season 1's fourth match day (the first Thursday) has been shown; until then they are not in the file at all
// (not merely hidden), and the file says when the page expects them, for the countdown. Pitchers' order is their rotation
// spot: from CONFIG.rotationStart each team's starters go 1 to 5 in turn.
//
// Only three ratings per player go public (Peridot, 2026-12-12): fielders get batting, baserunning and defense; pitchers get
// batting, baserunning and pitching. The other one is left out of the file, not merely hidden on the page.
//
// STARS ARE OUR OWN, NOT BLASEBALL'S: each of the four ratings is a plain average of the attributes it covers (patheticism
// and tragicness count inverted), scaled to 5 stars and rounded to the nearest half star. Replace `starsFor` with
// Blaseball's published weights when you have them.

import { instantOf } from "./clock.js";
import type { Table } from "./export.js";
import type { UpcomingDay } from "./league.js";
import type { Book } from "./stats.js";
import { CONFIG } from "./config.js";
import type { Player, Team, WalkUpSong } from "./types.js";

export interface RosterPlayer {
  name: string;
  /** Jersey number, if the player has one (shown on the page even before the star ratings unlock). */
  num?: number;
  /** "C", "1B" ... for fielders, "P" for the five pitchers. */
  pos: string;
  /** Batting order (1 to 8) for fielders; rotation spot (1 to 5) for pitchers. */
  order?: number;
  /** Only once unlocked: three star ratings. Fielders: batting, baserunning, defense. Pitchers: batting, baserunning, pitching.
   *  The fourth rating (pitching for a fielder, defense for a pitcher) is never published (Peridot, 2026-12-12). */
  stars?: [number, number, number];
  /** Walk-up song, if the player has one. Only while CONFIG.walkUpSongs is on. */
  song?: WalkUpSong;
  /** A short career line, once the player has one. */
  line?: string;
}
/** A team's home ballpark, only for a park with outfield dimensions (so only while CONFIG.ballparks is on). Feet. */
export interface RosterPark { name: string; lf: number; lcf: number; cf: number; rcf: number; rf: number; wall: [number, number, number] }
export interface RosterTeam { id: string; name: string; players: RosterPlayer[]; park?: RosterPark }
export interface RosterPage {
  v: 1;
  unlocked: boolean;
  /** The match day (YYYY-MM-DD, Eastern) whose last game unlocks the page. */
  unlocksOn?: string;
  /** When the page expects them (ISO time): the first hourly run after that day's last slot has had its full hour. */
  unlocksAt?: string;
  teams: RosterTeam[];
}

type Rated = Record<string, number>;
const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;
const toStars = (v: number): number => Math.round(Math.min(1, Math.max(0, v)) * 5 * 2) / 2;

/** Batting, pitching, baserunning and defense stars (0 to 5 in half steps) from attributes scaled 0 to 1. */
export function starsFor(s: Rated): [number, number, number, number] {
  const g = (k: string): number => s[k] ?? 0;
  return [
    toStars(mean([g("buoyancy"), g("divinity"), g("martyrdom"), g("moxie"), g("musclitude"), g("thwackability"), 1 - g("patheticism"), 1 - g("tragicness")])),
    toStars(mean([g("coldness"), g("overpowerment"), g("ruthlessness"), g("shakespearianism"), g("suppression"), g("unthwackability")])),
    toStars(mean([g("baseThirst"), g("continuation"), g("groundFriction"), g("indulgence"), g("laserlikeness")])),
    toStars(mean([g("anticapitalism"), g("chasiness"), g("omniscience"), g("tenaciousness"), g("watchfulness")])),
  ];
}

/** The three ratings the public page shows: batting, baserunning, then defense for a fielder or pitching for a pitcher. */
export function publicStars(all: [number, number, number, number], pitcher: boolean): [number, number, number] {
  const [bat, pitch, run, def] = all;
  return [bat, run, pitcher ? pitch : def];
}

/** Minutes past the hour the hourly job runs (the cron in .github/workflows/sim.yml). */
const JOB_MINUTE = 7;

export interface Unlock { unlocked: boolean; date?: string; at?: string }

/**
 * When the ratings come out: once every game of season 1's match day number CONFIG.rosterUnlockMatchDays has been shown.
 * The schedule (season 1 in full) gives that day's date and game count. Once season 1's schedule is no longer on the
 * calendar, the page is unlocked if any later game has been shown.
 */
export function unlockOf(book: Book, schedule: UpcomingDay[]): Unlock {
  const n = CONFIG.rosterUnlockMatchDays;
  const s1 = book.games.filter((g) => g.season === 1 && g.phase === "Regular");
  const later = book.games.some((g) => g.season > 1 || (g.season === 1 && g.phase !== "Regular"));
  const day = schedule.find((d) => d.season === 1 && d.kind === "regular" && d.seasonDay === n);
  if (!day) return { unlocked: later || new Set(s1.map((g) => g.date)).size > n };
  const lastStart = Math.max(...day.games.map((g) => g.sec));
  const slot = CONFIG.schedule.slotMinutes * 60;
  // the hour the last slot's games are sure to be over, then the job's minute past it
  const ready = Math.ceil((lastStart + slot) / 3600) * 3600 + JOB_MINUTE * 60;
  const shown = s1.filter((g) => g.date === day.date).length;
  const unlocked = later || s1.some((g) => g.date > day.date) || (day.games.length > 0 && shown >= day.games.length);
  return { unlocked, date: day.date, at: new Date(instantOf(day.date, ready)).toISOString() };
}

function lineOf(tables: Table[], name: string, team: string, pitcher: boolean): string {
  const t = tables.find((x) => x.name === (pitcher ? "Pitching" : "Batting"));
  if (!t) return "";
  const at = (h: string) => t.header.indexOf(h);
  const row = t.rows.find((r) => r[at("Scope")] === "Career" && r[at("Phase")] === "Regular" && r[at("Player")] === name && r[at("Team")] === team);
  if (!row) return "";
  const v = (h: string): string => String(row[at(h)] ?? "");
  const f = (h: string, d: number): string => { const x = row[at(h)]; return typeof x === "number" ? x.toFixed(d) : ""; };
  return pitcher ? `${v("W")}-${v("L")}, ${f("ERA", 2)} ERA, ${v("K")} K` : `${f("AVG", 3).replace(/^0/, "")} AVG, ${v("HR")} HR, ${v("RBI")} RBI, ${v("SB")} SB`;
}

export function buildRosterPage(teams: Team[], book: Book, tables: Table[], schedule: UpcomingDay[], songs: boolean = CONFIG.walkUpSongs): RosterPage {
  const { unlocked, date: unlocksOn, at: unlocksAt } = unlockOf(book, schedule);
  const out: RosterTeam[] = teams.map((t) => {
    const byId = new Map<string, Player>(t.players.map((p) => [p.id, p]));
    const fielders = t.lineup.map((id, i) => ({ p: byId.get(id)!, pos: t.positions?.[id] ?? "", order: i + 1 }));
    const pitchers = t.rotation.map((id, i) => ({ p: byId.get(id)!, pos: "P", order: i + 1 })); // rotation spot
    const players: RosterPlayer[] = [...fielders, ...pitchers].map(({ p, pos, order }) => {
      const line = lineOf(tables, p.name, t.name, pos === "P");
      return {
        name: p.name, ...(p.number !== undefined ? { num: p.number } : {}), pos,
        ...(order !== undefined ? { order } : {}),
        ...(unlocked ? { stars: publicStars(starsFor(p.stats), pos === "P") } : {}),
        ...(songs && p.song ? { song: p.song } : {}),
        ...(line ? { line } : {}),
      };
    });
    const d = t.park.dims;
    return { id: t.id, name: t.name, players, ...(d ? { park: { name: t.park.name, lf: d.lf, lcf: d.lcf, cf: d.cf, rcf: d.rcf, rf: d.rf, wall: d.wall } } : {}) };
  });
  return { v: 1, unlocked, ...(unlocksOn !== undefined ? { unlocksOn } : {}), ...(!unlocked && unlocksAt !== undefined ? { unlocksAt } : {}), teams: out };
}
