// The league: plays seasons on the schedule in schedule.ts, ranks teams with standings.ts and runs the bracket in playoffs.ts.
//
// A match day is played in two steps. simulateDay() plays every game of the day at once and returns them as a DayBuffer,
// without touching the league. reveal() then applies the games to the league (ledger, stats book, standings) in the order
// they finish, as many as are due by the given time, and moves the calendar on once the last game of the day is in.
// Playing a whole season in one call (playSeason1 / playLaterSeason) is just those two steps in a loop, so the two ways
// always agree.
//
// Each game carries a clock: it starts at its slot's hour (regular season) or when the previous game of its series ended
// plus a buffer (playoffs), and lasts ticks x tick-seconds. The first-pitch hour feeds the time-of-day boons and banes, and
// the date feeds the zodiac and day-of-week ones. A game's result depends only on the seed, its key and the attributes
// of the day it was simulated.
//
// The league keeps a ledger with one stored result per home-vs-away matchup (A at B is separate from B at A). Standings
// are the total of the stored results, so they carry from season to season: a new game replaces the stored result of
// its matchup. The head-to-head tiebreaker is the more recent of a pair's two stored matchups. Playoff games are not stored.

import { clockAt, nextMatchDay, weekdayIndex } from "./calendar.js";
import { instantOf } from "./clock.js";
import { CONFIG } from "./config.js";
import { simulateGame, validateTeam } from "./engine.js";
import { afterGame, eatenNote, eatOne, fedTeam, withEatingEvent, type Eaten, type Meal, type Menu } from "./concessions.js";
import { makeRng } from "./rng.js";
import { playBracket, type Bracket, type TimedGame } from "./playoffs.js";
import {
  checkLeagueSize, laterDayPlan, peakConcurrent, season1DaySizes, season1Plan, slotStartSec, teamOverlaps,
  type DayPlan,
  type Fixture } from "./schedule.js";
import { eliminatedTeams } from "./elimination.js";
import { buildStandings, type StandingRow } from "./standings.js";
import { awardRace, computeAwards } from "./awards.js";
import { draftEvents, EVENTS, eventTeam, type EventDraft } from "./events.js";
import { addGame, emptyBook, recordSeason, type Book } from "./stats.js";
import type { GameResult, Team } from "./types.js";

export type { StandingRow } from "./standings.js";

// ---- Records ----------------------------------------------------------------

export interface GameRecord extends TimedGame {
  season: number;
  /** Match day number since the league began (the playoffs are one match day). Drives vibes. */
  day: number;
  /** Calendar date (Eastern) the game started on. */
  date: string;
  /** First-pitch hour (Eastern). */
  hour: number;
  /** "exhibition": the All-Star game and the Toilet Bowl (events.ts), which count for nothing. */
  phase: "regular" | "playoff" | "exhibition";
  /** Regular season: 0-based slot within the day. */
  slot?: number;
  /** Playoffs: round name and game number in the series. */
  round?: string;
  gameNo?: number;
  ticks: number;
  /** Unique name of the game (seeds it). Orders games that end at the same moment. */
  key: string;
  homeStarterId: string;
  awayStarterId: string;
  /** The batting orders the game was played with (the rosters may be edited before the game is revealed). */
  homeLineup: string[];
  awayLineup: string[];
  result: GameResult;
  /** Concessions: who ate what in this game (concessions.ts). */
  eaten?: Eaten;
}

/** The stored result of one home-vs-away matchup. A new game between the same home and away team replaces it. */
export interface LedgerEntry {
  homeId: string;
  awayId: string;
  homeScore: number;
  awayScore: number;
  season: number;
  day: number;
  /** Counts regular-season games in the order they were played (bigger = more recent). */
  seq: number;
}

export interface Matchday {
  day: number;
  date: string;
  /** Hourly slots used (first pitches at firstSlotHour onward). */
  slots: number;
  games: GameRecord[];
  /** Most games running at the same moment (5 normally, more when games run past the hour). */
  peakConcurrent: number;
  /** Times a team had a game start while another of its games was still running. */
  teamOverlaps: number;
  /** When the last game ended, seconds after midnight Eastern. */
  lastEndSec: number;
}

export interface PlayoffReport extends Bracket<GameRecord> {
  date: string;
  /** Calendar date the final ended on (later than `date` only if play ran past midnight). */
  endDate: string;
}

export interface EndRoll {
  /** After this match day of the season. */
  afterDay: number;
  chance: number;
  ended: boolean;
}

export interface SeasonReport {
  season: number;
  startDate: string;
  matchdays: Matchday[];
  /** Regular-season standings, every seed tiebreaker applied. */
  standings: StandingRow[];
  /** Season 2+: the roll after each match day from the minimum onward. */
  endRolls: EndRoll[];
  /** Season 2+: set by the roll that ends the season: the last regular match day (the playoffs come on the match day after it). */
  lastDay?: number;
  playoffs: PlayoffReport;
}

/** Everything a jersey chooser might want to know about one team's upcoming game. */
export interface JerseyContext {
  team: Team;
  opponent: Team;
  isHome: boolean;
  season: number;
  day: number;
  date: string;
  hour: number;
  phase: "regular" | "playoff";
}

/** Where a season stands between match days (public: it only holds dates, counts and the standings). */
export interface SeasonRun {
  season: number;
  startDate: string;
  phase: "regular" | "playoffs";
  /** Regular-season match days finished (every game revealed). */
  daysDone: number;
  /** Date of the next match day to simulate: a regular day, or the playoff day once the regular season is over. */
  nextDate: string;
  /** Season 2+: the roll after each match day from the minimum onward. */
  endRolls: EndRoll[];
  /** Season 2+: set by the roll that ends the season: the last regular match day (the playoffs come on the match day after it). */
  lastDay?: number;
  /** Set when the regular season ends: the standings the playoffs are seeded from. */
  standings?: StandingRow[];
  /** The All-Star and Toilet Bowl drafts, once made (when the last regular day is simulated). */
  events?: EventDraft[];
}

/** A match day that has been simulated and is being revealed game by game. */
export interface UpcomingGame {
  home: string; away: string; sec: number;
  /** The All-Star game or the Toilet Bowl: its name. `tbd` until the draft (home and away are then only placeholders); the
   *  score once it has ended (these games are not in the stats, so the schedule carries their result). */
  ev?: string; tbd?: 1; as?: number; hs?: number;
  /** Probable starters (player ids), from the rotation, for games not yet started. */
  asp?: string; hsp?: string;
}
/** A match day still to come: its date and (regular days) its games, or only the date for the playoffs. */
export interface UpcomingDay { season: number; kind: "regular" | "playoff"; seasonDay: number; date: string; games: UpcomingGame[] }

export interface OpenDay {
  season: number;
  day: number;
  date: string;
  kind: "regular" | "playoff";
  total: number;
  /** Games applied so far (the day's games are applied in the order they finish). */
  revealed: number;
}

/** Every game of one match day, played in advance. Keep it private until the games are revealed. */
export interface DayBuffer {
  version: 1;
  season: number;
  /** Match day number since the league began (the playoffs are one match day). */
  day: number;
  date: string;
  kind: "regular" | "playoff";
  /** Regular season: 1-based match day of the season. Playoffs: 0. */
  seasonDay: number;
  /** Hourly slots used (regular days). */
  slots: number;
  /** In the order the games finish (end time, then start time, then key). */
  games: GameRecord[];
  /** Playoff day: the bracket (its series hold the same game records as `games`). */
  bracket?: Bracket<GameRecord>;
  /** The season's last regular day: the All-Star and Toilet Bowl drafts (their games are in `games`, phase "exhibition"). */
  events?: EventDraft[];
}

/** What the league will play next. */
export interface NextDay {
  season: number;
  kind: "regular" | "playoff";
  date: string;
  /** Regular season: 1-based match day of the season. Playoffs: 0. */
  seasonDay: number;
}

/** What is saved between runs (see League.toState). */
export interface LeagueState {
  version: 1;
  seed: string;
  startDate?: string;
  season: number;
  day: number;
  gameSeq: number;
  lastPlayedDate: string;
  nextSeasonStart?: string;
  run?: SeasonRun;
  open?: OpenDay;
  teams: Team[];
  ledger: LedgerEntry[];
  book: Book;
  /** Concessions being digested (only from revealed games). */
  meals?: Meal[];
}

/** The part of the league that is safe to publish: no seed, no players, no attributes (see League.toPublicState). */
export type PublicLeagueState = Omit<LeagueState, "seed" | "teams">;

export interface LeagueOptions {
  seed: string;
  /** First match day of season 1, "YYYY-MM-DD", a Monday. Optional: without it, season 1 starts on the date given to setNextSeasonStart like any later season. */
  startDate?: string;
  /**
   * Called for each team before each game; return the name of one of `team.jerseys` to wear it,
   * or undefined for no jersey. The choosing rule lives here, outside the engine.
   */
  jerseyFor?: (ctx: JerseyContext) => string | undefined;
  /** The concessions menu. Given = concessions are on (see concessions.ts). */
  menu?: Menu;
}

interface PlayRequest {
  homeId: string;
  awayId: string;
  season: number;
  /** Match day number. */
  day: number;
  phase: "regular" | "playoff" | "exhibition";
  /** Date the day's clock is measured from. */
  date: string;
  startSec: number;
  /** Unique name for this game; seeds the game and the starter picks. */
  key: string;
  slot?: number;
  round?: string;
  gameNo?: number;
}

/** Games in the order they finish. */
const byFinish = (a: GameRecord, b: GameRecord): number => a.endSec - b.endSec || a.startSec - b.startSec || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

/** The summary of a regular-season match day, worked out from its games. */
export function matchdayOf(buf: DayBuffer): Matchday {
  const games = buf.games.filter((g) => g.phase === "regular").sort((a, b) => a.startSec - b.startSec || (a.key < b.key ? -1 : 1));
  const spans = games.map((g) => ({ teamIds: [g.homeId, g.awayId] as [string, string], startSec: g.startSec, endSec: g.endSec }));
  return {
    day: buf.day, date: buf.date, slots: buf.slots, games,
    peakConcurrent: peakConcurrent(spans), teamOverlaps: teamOverlaps(spans),
    lastEndSec: Math.max(...games.map((g) => g.endSec)),
  };
}

// ---- League -----------------------------------------------------------------

export class League {
  readonly teams: Team[];
  /** One stored result per home>away matchup, carried across seasons. The standings are the total of these. */
  readonly ledger = new Map<string, LedgerEntry>();
  /** Regular-season games revealed so far (orders the ledger entries). */
  private gameSeq = 0;
  /** Games revealed since this League object was made, in the order they were revealed. */
  readonly games: GameRecord[] = [];
  /** Running totals for the stats sheets (every regular-season and playoff game feeds it). */
  book: Book = emptyBook();
  /** Match days finished so far. */
  day = 0;
  /** Seasons started so far. */
  season = 0;
  /** The season in progress, if any (absent before season 1 and between seasons). */
  run: SeasonRun | undefined;
  /** The match day being revealed, if any. */
  open: OpenDay | undefined;

  private byId = new Map<string, Team>();
  private readonly seed: string;
  private readonly startDate: string | undefined;
  /** Last calendar day anything was played (the previous season's playoffs). A new season must start after it. */
  private lastPlayedDate = "";
  /** The commissioner's start date for the next season (a Monday). Set from the command center; cleared once that season starts. */
  nextSeasonStart: string | undefined;
  private readonly jerseyFor?: (ctx: JerseyContext) => string | undefined;
  /** Concessions: the menu (absent = off) and what every player is digesting, from revealed games only. */
  readonly menu: Menu | undefined;
  meals: Meal[] = [];

  constructor(teams: Team[], opts: LeagueOptions) {
    checkLeagueSize(teams.length);
    if (teams.length < CONFIG.playoffs.teams) throw new Error(`The playoffs need at least ${CONFIG.playoffs.teams} teams (found ${teams.length})`);
    for (const t of teams) {
      validateTeam(t);
      if (this.byId.has(t.id)) throw new Error(`Duplicate team id "${t.id}"`);
      this.byId.set(t.id, t);
    }
    if (opts.startDate !== undefined && weekdayIndex(opts.startDate) !== 0) throw new Error(`Season 1 must start on a Monday (${opts.startDate} is not)`);
    this.teams = teams;
    this.seed = opts.seed;
    this.startDate = opts.startDate;
    if (opts.jerseyFor) this.jerseyFor = opts.jerseyFor;
    this.menu = opts.menu;
  }

  private get ids(): string[] {
    return this.teams.map((t) => t.id);
  }

  /** Winner of the more recent of the two stored matchups between a and b (A at B, B at A), or undefined. Used by the tiebreakers. */
  lastMeetingWinner = (a: string, b: string): string | undefined => {
    const x = this.ledger.get(`${a}>${b}`);
    const y = this.ledger.get(`${b}>${a}`);
    const last = x && y ? (x.seq > y.seq ? x : y) : (x ?? y);
    if (!last || last.homeScore === last.awayScore) return undefined;
    return last.homeScore > last.awayScore ? last.homeId : last.awayId;
  };

  // ---- Simulating a game (changes nothing in the league) ----

  /**
   * Games each team has started since the rotation began (CONFIG.rotationStart), from the games revealed so far, not counting
   * games on or after `beforeDate`. The next start goes to rotation spot (count % rotation size).
   */
  rotationCounts(beforeDate = "9999-12-31"): Map<string, number> {
    const n = new Map<string, number>();
    for (const g of this.book.games) {
      if (g.date < CONFIG.rotationStart || g.date >= beforeDate) continue;
      for (const t of [g.away, g.home]) n.set(t, (n.get(t) ?? 0) + 1);
    }
    return n;
  }

  /** The next starter in turn (see rotationCounts), moving the team's count on. */
  private static nextInTurn(team: Team, counts: Map<string, number>): string {
    const k = counts.get(team.id) ?? 0;
    counts.set(team.id, k + 1);
    return team.rotation[k % team.rotation.length]!;
  }

  /**
   * The starter for a game: in turn from the rotation once the rotation has begun (`turns` holds the counts for the day being
   * played); before that, and for the All-Star game and the Toilet Bowl, a random pick from the rotation.
   */
  private pickStarter(team: Team, key: string, date: string, turns?: Map<string, number>): string {
    if (turns && date >= CONFIG.rotationStart) return League.nextInTurn(team, turns);
    const rng = makeRng(`${this.seed}|sp|${key}|${team.id}`);
    return team.rotation[Math.floor(rng() * team.rotation.length)]!;
  }

  /**
   * The schedule's probable starters: fills in `asp`/`hsp` (player ids) for every game on a day not yet started from the rotation
   * date on, going on from the games revealed before the first of those days, in start order. Days already started are left as
   * they are. Only regular games are covered (the playoff pairings are not known ahead).
   */
  private withProbables(days: UpcomingDay[]): UpcomingDay[] {
    const lastGame = this.book.games.reduce((m, g) => (g.date > m ? g.date : m), "");
    const from = this.open ? this.open.date : (days.find((d) => d.kind === "regular" && d.date > lastGame)?.date ?? "9999-12-31");
    const first = from > CONFIG.rotationStart ? from : CONFIG.rotationStart;
    // the day in progress (if any) is walked like the others: its games were simulated in this same order
    const counts = this.rotationCounts(first);
    return days.map((d) => {
      if (d.kind !== "regular" || d.date < first) return d;
      const games = d.games.map((g) => {
        if (g.ev) return g;
        const away = this.byId.get(g.away), home = this.byId.get(g.home);
        if (!away || !home) return g;
        // same order as simulateDay: home team's starter first, then the away team's
        const hsp = League.nextInTurn(home, counts);
        const asp = League.nextInTurn(away, counts);
        return { ...g, asp, hsp };
      });
      return { ...d, games };
    });
  }

  private simulateOne(req: PlayRequest, extra?: Map<string, Team>, turns?: Map<string, number>, stomach?: { meals: Meal[] }): GameRecord {
    const menu = req.phase !== "exhibition" && stomach ? this.menu : undefined;
    const team = (id: string): Team => { const t = extra?.get(id) ?? this.byId.get(id)!; return menu ? fedTeam(t, stomach!.meals, menu) : t; };
    const home = team(req.homeId);
    const away = team(req.awayId);
    const { date, hour } = clockAt(req.date, req.startSec);
    const homeStarterId = this.pickStarter(home, req.key, req.date, turns);
    const awayStarterId = this.pickStarter(away, req.key, req.date, turns);

    const pick = (team: Team, opponent: Team, isHome: boolean) => req.phase === "exhibition" ? undefined :
      this.jerseyFor?.({ team, opponent, isHome, season: req.season, day: req.day, date, hour, phase: req.phase });
    const homeJersey = pick(home, away, true);
    const awayJersey = pick(away, home, false);

    const result = simulateGame(away, home, { date, hour, day: req.day }, `${this.seed}|${req.key}`, {
      homeStarterId,
      awayStarterId,
      ...(homeJersey !== undefined ? { homeJersey } : {}),
      ...(awayJersey !== undefined ? { awayJersey } : {}),
    });

    // Concessions: someone eats during the game (it changes nothing in this game); it digests from their next game.
    let eaten: Eaten | undefined;
    if (menu) {
      const playing = [...away.lineup, awayStarterId, ...home.lineup, homeStarterId];
      eaten = eatOne(this.seed, req.key, playing, stomach!.meals, menu);
      if (eaten) {
        const who = [...away.players, ...home.players].find((p) => p.id === eaten!.p)?.name ?? eaten.p;
        result.events = withEatingEvent(result.events, eatenNote(eaten, who, menu), this.seed, req.key);
      }
      stomach!.meals = afterGame(stomach!.meals, new Set(playing), eaten, req.key);
    }

    const tickSec = req.phase === "regular" ? CONFIG.schedule.regularTickSeconds : CONFIG.schedule.playoffTickSeconds;
    return {
      season: req.season,
      day: req.day,
      date,
      hour,
      phase: req.phase,
      ...(req.slot !== undefined ? { slot: req.slot } : {}),
      ...(req.round !== undefined ? { round: req.round } : {}),
      ...(req.gameNo !== undefined ? { gameNo: req.gameNo } : {}),
      key: req.key,
      homeId: req.homeId,
      awayId: req.awayId,
      homeScore: result.score.home,
      awayScore: result.score.away,
      startSec: req.startSec,
      endSec: req.startSec + result.ticks * tickSec,
      ticks: result.ticks,
      homeStarterId,
      awayStarterId,
      homeLineup: [...home.lineup],
      awayLineup: [...away.lineup],
      result,
      ...(eaten ? { eaten } : {}),
    };
  }

  /** Puts a finished game into the league: stats book, game list and (regular season) the ledger. */
  private applyGame(rec: GameRecord): void {
    if (rec.phase === "exhibition") {
      // the All-Star game and the Toilet Bowl count for nothing; only their score is kept, for the schedule
      const d = this.run?.events?.find((e) => e.label === rec.round);
      if (d) d.score = { away: rec.awayScore, home: rec.homeScore };
      return;
    }
    this.games.push(rec);
    if (this.menu) {
      const played = new Set([...rec.awayLineup, rec.awayStarterId, ...rec.homeLineup, rec.homeStarterId]);
      this.meals = afterGame(this.meals, played, rec.eaten, rec.key);
    }
    addGame(this.book, rec as GameRecord & { phase: "regular" | "playoff" }, this.byId);
    if (rec.phase === "regular") {
      // The stored result of this home-vs-away matchup is replaced.
      this.ledger.set(`${rec.homeId}>${rec.awayId}`, {
        homeId: rec.homeId,
        awayId: rec.awayId,
        homeScore: rec.homeScore,
        awayScore: rec.awayScore,
        season: rec.season,
        day: rec.day,
        seq: this.gameSeq++,
      });
    }
  }

  // ---- Standings ----

  /** Standings: the total of every stored matchup result, so season 1's table carries into later seasons. */
  standings(tiebreakSeq = this.gameSeq): StandingRow[] {
    const rng = makeRng(`${this.seed}|season${this.season}|tiebreak|${tiebreakSeq}`);
    return buildStandings(this.ids, [...this.ledger.values()], this.lastMeetingWinner, rng);
  }

  /** The table as it stood before match day `day` (league day number): only stored results from earlier days. A stand-in for
   *  the table kept at the start of a day, when that was not kept. */
  standingsBeforeDay(day: number): StandingRow[] {
    const rng = makeRng(`${this.seed}|season${this.season}|tiebreak|${this.gameSeq}`);
    return buildStandings(this.ids, [...this.ledger.values()].filter((e) => e.day < day), this.lastMeetingWinner, rng);
  }

  /**
   * The regular-season games still to play, or undefined when the season's length is not known yet (a later season before the
   * roll that ends it). The games of an open match day that have not been revealed are still to play.
   */
  private gamesLeft(): Fixture[] | undefined {
    const run = this.run;
    if (!run) return undefined;
    if (run.phase === "playoffs") return [];
    // Season 1 plays every matchup once, so a matchup without a stored result is still to come.
    if (run.season === 1) return this.ids.flatMap((homeId) => this.ids.filter((id) => id !== homeId && !this.ledger.has(`${homeId}>${id}`)).map((awayId) => ({ homeId, awayId })));
    if (run.lastDay === undefined) return undefined;
    const out: Fixture[] = [];
    for (let d = run.daysDone + 1; d <= run.lastDay; d++) {
      const plan = laterDayPlan(this.ids, makeRng(`${this.seed}|season${run.season}|day${d}`));
      out.push(...plan.slots.flat());
    }
    const open = this.open;
    if (!open) return out;
    for (const g of this.book.games) {
      if (g.season !== open.season || g.day !== open.day || g.phase !== "Regular") continue;
      const i = out.findIndex((f) => f.homeId === g.home && f.awayId === g.away);
      if (i >= 0) out.splice(i, 1);
    }
    return out;
  }

  /**
   * Teams that can no longer make the playoffs, whatever happens in the games left (see elimination.ts). Once the regular
   * season is over, everyone below the cut, until the next season starts. None while a later season has no known last day.
   */
  eliminated(): string[] {
    const final = this.run ? this.run.standings : this.book.seasons.at(-1)?.standings;
    if (final) return final.slice(CONFIG.playoffs.teams).map((r) => r.teamId);
    const left = this.gamesLeft();
    if (!left) return [];
    // A rematch replaces the matchup's stored result, so that old result no longer counts for anyone.
    const replaced = new Set(left.map((f) => `${f.homeId}>${f.awayId}`));
    const w = new Map(this.ids.map((id) => [id, { id, w: 0, diff: 0 }]));
    for (const [key, e] of this.ledger) {
      if (replaced.has(key)) continue;
      const h = w.get(e.homeId)!, a = w.get(e.awayId)!, d = e.homeScore - e.awayScore;
      h.diff += d; a.diff -= d;
      if (d > 0) h.w++; else if (d < 0) a.w++;
    }
    // Two games of one matchup on the last day store only the later result, so only one of them counts.
    const seen = new Set<string>();
    return eliminatedTeams([...w.values()], left.filter((f) => { const k = `${f.homeId}>${f.awayId}`; return !seen.has(k) && !!seen.add(k); }));
  }

  // ---- The calendar: simulate a day, then reveal it ----

  /** The day that follows the last one finished, or throws if its start date is not allowed. */
  private upcoming(): NextDay {
    const run = this.run;
    if (!run) {
      const start = this.nextSeasonStart ?? (this.season === 0 ? this.startDate : undefined);
      if (!start) throw new Error("Later seasons need a start date (a Monday, set by the commissioner)");
      if (weekdayIndex(start) !== 0) throw new Error(`A season must start on a Monday (${start} is not)`);
      if (start <= this.lastPlayedDate) throw new Error(`Season ${this.season + 1} must start after ${this.lastPlayedDate}, when the last playoffs ended`);
      return { season: this.season + 1, kind: "regular", date: start, seasonDay: 1 };
    }
    return run.phase === "regular"
      ? { season: run.season, kind: "regular", date: run.nextDate, seasonDay: run.daysDone + 1 }
      : { season: run.season, kind: "playoff", date: run.nextDate, seasonDay: 0 };
  }

  /**
   * The next match day to simulate, or undefined when there is none: a day is still being revealed, or no season is
   * running and no start date is set. Throws if a start date is set but not allowed (not a Monday, or not after the last playoffs).
   */
  nextDay(): NextDay | undefined {
    if (this.open) return undefined;
    if (!this.run && !this.nextSeasonStart && !(this.season === 0 && this.startDate)) return undefined;
    return this.upcoming();
  }

  /**
   * The matches still to come that are already decided, without playing anything: all the rest of season 1 (the pairings and
   * start times are fixed by the seed), or the next match day of a later season. Playoff matchups depend on the standings, so a
   * playoff day shows its date only. Results are never part of this.
   */
  schedulePreview(): UpcomingDay[] {
    return this.withProbables(this.schedulePreviewRaw());
  }

  private schedulePreviewRaw(): UpcomingDay[] {
    let cursor: NextDay | undefined;
    if (this.open) {
      if (this.open.kind !== "regular") return [];
      const done = (this.run?.daysDone ?? 0) + 1; // the open day is match day `done` of the season
      cursor = { season: this.open.season, kind: "regular", date: nextMatchDay(this.open.date), seasonDay: done + 1 };
    } else {
      try { cursor = this.nextDay(); } catch { return []; }
    }
    if (!cursor) return [];
    const fixtures = (plan: DayPlan): UpcomingGame[] =>
      plan.slots.flatMap((slot, i) => slot.map((f) => ({ home: f.homeId, away: f.awayId, sec: slotStartSec(i) })));
    if (cursor.kind === "playoff") {
      return [{ season: cursor.season, kind: "playoff", seasonDay: 0, date: cursor.date, games: [] }];
    }
    if (cursor.season !== 1) {
      const plan = laterDayPlan(this.ids, makeRng(`${this.seed}|season${cursor.season}|day${cursor.seasonDay}`));
      const games = fixtures(plan);
      if (this.isLastRegularDay(cursor)) games.push(...this.eventFixtures(cursor.season));
      return [{ season: cursor.season, kind: "regular", seasonDay: cursor.seasonDay, date: cursor.date, games }];
    }
    const plans = season1Plan(this.ids, makeRng(`${this.seed}|season1`));
    if (cursor.seasonDay > plans.length) return [{ season: 1, kind: "playoff", seasonDay: 0, date: season1PlayoffDate(this.open?.date ?? cursor.date), games: [] }];
    const out: UpcomingDay[] = [];
    let date = cursor.date;
    for (let d = cursor.seasonDay; d <= plans.length; d++) {
      out.push({ season: 1, kind: "regular", seasonDay: d, date, games: fixtures(plans[d - 1]!) });
      if (d < plans.length) date = nextMatchDay(date);
    }
    out.push({ season: 1, kind: "playoff", seasonDay: 0, date: season1PlayoffDate(date), games: [] });
    return out;
  }

  /**
   * What the schedule page shows: the whole of season 1 (days already played included, pairings and start times only) while
   * season 1 is the season on the calendar; otherwise the same as schedulePreview(). Never any results.
   */
  schedule(): UpcomingDay[] {
    return this.withProbables(this.scheduleRaw());
  }

  private scheduleRaw(): UpcomingDay[] {
    const start = this.run?.season === 1 ? this.run.startDate : this.season === 0 ? this.startDate : undefined;
    if (!start) return this.schedulePreviewRaw();
    const plans = season1Plan(this.ids, makeRng(`${this.seed}|season1`));
    const out: UpcomingDay[] = [];
    let date = start;
    plans.forEach((plan, i) => {
      const games: UpcomingGame[] = plan.slots.flatMap((slot, k) => slot.map((f) => ({ home: f.homeId, away: f.awayId, sec: slotStartSec(k) })));
      if (i === plans.length - 1) games.push(...this.eventFixtures(1));
      out.push({ season: 1, kind: "regular", seasonDay: i + 1, date, games });
      date = nextMatchDay(date);
    });
    // the playoffs come on the set date (or the match day after the last regular day)
    let last = start;
    for (let i = 1; i < plans.length; i++) last = nextMatchDay(last);
    out.push({ season: 1, kind: "playoff", seasonDay: 0, date: season1PlayoffDate(last), games: [] });
    return out;
  }

  /**
   * Plays every game of the next match day with the players as they are now, and returns them. The league is not changed:
   * nothing counts until reveal() is called with the result.
   */
  simulateDay(): DayBuffer {
    if (this.open) throw new Error("The match day in progress must be revealed in full before the next one is simulated");
    const up = this.upcoming();
    const day = this.day;
    const base = { version: 1 as const, season: up.season, day, date: up.date, kind: up.kind, seasonDay: up.seasonDay };
    const turns = this.rotationCounts(up.date); // starters in turn (from CONFIG.rotationStart on)
    // Concessions: the day's games are played in the order they start, so food eaten in a team's first game is digesting by its next.
    const stomach = this.menu ? { meals: [...this.meals] } : undefined;

    if (up.kind === "regular") {
      const plan: DayPlan = up.season === 1
        ? season1Plan(this.ids, makeRng(`${this.seed}|season1`))[up.seasonDay - 1]!
        : laterDayPlan(this.ids, makeRng(`${this.seed}|season${up.season}|day${up.seasonDay}`));
      const games: GameRecord[] = [];
      plan.slots.forEach((slot, i) => {
        for (const f of slot) {
          games.push(this.simulateOne({
            homeId: f.homeId, awayId: f.awayId, season: up.season, day, phase: "regular", date: up.date,
            startSec: slotStartSec(i), key: `s${up.season}|d${day}|slot${i}|${f.homeId}>${f.awayId}`, slot: i,
          }, undefined, turns, stomach));
        }
      });
      // The season's last regular day: the All-Star game and the Toilet Bowl follow, drafted from the stats before today.
      let events: EventDraft[] | undefined;
      if (this.isLastRegularDay(up)) {
        const pools = awardRace({ season: up.season, book: this.book, teams: this.teams, standings: this.standings() }).events;
        events = pools ? draftEvents(pools, makeRng(`${this.seed}|season${up.season}|events`)) : [];
        for (const ev of events) {
          const extra = new Map<string, Team>();
          for (const side of ev.sides) { const t = eventTeam(side, this.teams, makeRng(`${this.seed}|season${up.season}|events|order|${side.id}`)); if (t) extra.set(t.id, t); }
          if (extra.size !== 2) continue;
          games.push(this.simulateOne({
            homeId: ev.homeId, awayId: ev.awayId, season: up.season, day, phase: "exhibition", date: up.date,
            startSec: ev.startSec, key: `s${up.season}|d${day}|${ev.key}`, round: ev.label,
          }, extra));
        }
      }
      return { ...base, slots: plan.slots.length, games: games.sort(byFinish), ...(events ? { events } : {}) };
    }

    const seeds = this.run!.standings!.slice(0, CONFIG.playoffs.teams).map((r) => r.teamId);
    const bracket = playBracket<GameRecord>(seeds, (req) =>
      this.simulateOne({
        homeId: req.homeId, awayId: req.awayId, season: up.season, day, phase: "playoff", date: up.date, startSec: req.startSec,
        key: `s${up.season}|po|${req.round}|${req.series}|${req.gameNo}`, round: req.round, gameNo: req.gameNo,
      }, undefined, turns, stomach),
    );
    const games = bracket.rounds.flatMap((r) => r.series.flatMap((s) => s.games)).sort(byFinish);
    return { ...base, slots: 0, games, bracket };
  }

  /**
   * Applies the games of a simulated day that have finished by `nowMs` (UTC milliseconds), in the order they finish, and
   * returns them. Call it again with a later time to reveal more. Once every game is in, the calendar moves on (the
   * end-of-season roll, the playoff day, or the end of the season). Calling it again for a day already finished does
   * nothing, so a repeated run is harmless. Without a time, the whole day is revealed. `onGame` is called for each game as it
   * goes in, with the standings just before and just after that game (empty for playoff games).
   */
  reveal(buf: DayBuffer, nowMs = Infinity, onGame?: (g: GameRecord, before: StandingRow[], after: StandingRow[]) => void): GameRecord[] {
    if (buf.day < this.day) return [];
    if (!this.open) this.openDay(buf);
    const open = this.open!;
    if (open.season !== buf.season || open.day !== buf.day || open.total !== buf.games.length) {
      throw new Error("These results do not belong to the match day being revealed");
    }
    const out: GameRecord[] = [];
    while (open.revealed < buf.games.length && instantOf(buf.date, buf.games[open.revealed]!.endSec) <= nowMs) {
      const g = buf.games[open.revealed]!;
      // The table just before and just after this one game (regular season only: the playoffs do not move the standings).
      // (the same random tiebreak stream is used for both tables, so teams still tied do not trade places between them)
      const before = onGame && g.phase === "regular" ? this.standings(this.gameSeq + 1) : [];
      this.applyGame(g);
      if (onGame) onGame(g, before, g.phase === "regular" ? this.standings() : []);
      out.push(g);
      open.revealed++;
    }
    if (open.revealed === buf.games.length) this.finishDay(buf);
    return out;
  }

  private openDay(buf: DayBuffer): void {
    const up = this.upcoming();
    if (up.season !== buf.season || up.kind !== buf.kind || up.date !== buf.date || this.day !== buf.day) {
      throw new Error(`These results are for ${buf.date}, but the next match day is ${up.date}`);
    }
    if (!this.run) {
      this.season = up.season;
      this.nextSeasonStart = undefined;
      this.run = { season: up.season, startDate: up.date, phase: "regular", daysDone: 0, nextDate: up.date, endRolls: [] };
    }
    this.open = { season: buf.season, day: buf.day, date: buf.date, kind: buf.kind, total: buf.games.length, revealed: 0 };
  }

  /** Every game of the open day is in: move the calendar on. */
  private finishDay(buf: DayBuffer): void {
    const run = this.run!;
    this.open = undefined;
    this.day++;

    if (buf.kind === "playoff") {
      const bracket = buf.bracket!;
      this.lastPlayedDate = clockAt(buf.date, bracket.endSec).date;
      // The awards are worked out now, from the regular season, as the Final's last game goes in (they use the players' ratings for the Gold Glove, which is why this runs here and the ratings are never stored).
      const awards = computeAwards({ season: run.season, book: this.book, teams: this.teams, standings: run.standings!, seeds: bracket.seeds });
      recordSeason(this.book, { season: run.season, startDate: run.startDate, standings: run.standings!, awards, playoffs: { ...bracket, date: buf.date } });
      this.run = undefined;
      return;
    }

    run.daysDone++;
    const { gamesPerTeamPerDay: per, minGamesLaterSeason: min, endChanceStart, endChanceStep, playoffMatchDaysAfterRoll } = CONFIG.schedule;
    let over: boolean;
    if (run.season === 1) {
      over = run.daysDone >= season1DaySizes(this.teams.length).length;
    } else if (run.lastDay !== undefined) {
      over = run.daysDone >= run.lastDay;
    } else if (run.daysDone * per >= min) {
      const failures = run.endRolls.filter((r) => !r.ended).length;
      const chance = Math.min(1, endChanceStart + endChanceStep * failures);
      const ended = makeRng(`${this.seed}|season${run.season}|end|${run.daysDone}`)() < chance;
      run.endRolls.push({ afterDay: run.daysDone, chance, ended });
      // The playoffs start `playoffMatchDaysAfterRoll` match days after the roll: the days in between are the last regular days.
      if (ended) run.lastDay = run.daysDone + Math.max(0, playoffMatchDaysAfterRoll - 1);
      over = ended && run.daysDone >= run.lastDay!;
    } else {
      over = false;
    }
    if (over) {
      run.phase = "playoffs";
      run.standings = this.standings();
      run.nextDate = run.season === 1 ? season1PlayoffDate(buf.date) : nextMatchDay(buf.date);
    } else {
      run.nextDate = nextMatchDay(buf.date);
    }
  }

  // ---- Seasons (a whole season in one call) ----

  /** Season 1 the first time (it starts on the date the league was created with), then a later season every time after, which needs its start date. */
  playNextSeason(startDate?: string): SeasonReport {
    if (this.season === 0) return this.playSeason1();
    const start = startDate ?? this.nextSeasonStart;
    if (!start) throw new Error("Later seasons need a start date (a Monday, set by the commissioner)");
    return this.playLaterSeason(start);
  }

  /** The day the previous season's playoffs ended (empty before any season). A new season must start after it. */
  get lastPlayed(): string {
    return this.lastPlayedDate;
  }

  /** The start date season 1 would use if none was set later (the league's creation date). */
  get firstSeasonStart(): string | undefined {
    return this.startDate;
  }

  /**
   * Season 1: a double round robin (38 games for 20 teams) on match days Monday to Thursday: 5 games per team on the first
   * two days, then 2 per team. The playoffs are on CONFIG.schedule.season1.playoffDate (Fri 2027-01-01).
   */
  playSeason1(): SeasonReport {
    if (this.season !== 0) throw new Error("Season 1 has already been played");
    return this.playWholeSeason();
  }

  /**
   * Season 2 and beyond: random pairings every match day, ignoring earlier results. Once every team has the minimum
   * number of games, there is a chance after each match day that the season ends (rising with each failed roll).
   * A roll that ends the season leaves one last regular match day; the playoffs run on the match day after it. The commissioner picks the start date: a Monday after the last season's
   * playoffs, a week or more later if they like.
   */
  playLaterSeason(startDate: string): SeasonReport {
    if (this.season === 0) throw new Error("Play season 1 first");
    if (weekdayIndex(startDate) !== 0) throw new Error(`A season must start on a Monday (${startDate} is not)`);
    if (startDate <= this.lastPlayedDate) throw new Error(`Season ${this.season + 1} must start after ${this.lastPlayedDate}, when the last playoffs ended`);
    this.nextSeasonStart = startDate;
    return this.playWholeSeason();
  }

  /** Simulates and reveals match days until the season in progress (or the next one) is over. */
  private playWholeSeason(): SeasonReport {
    const matchdays: Matchday[] = [];
    let run: SeasonRun | undefined;
    for (;;) {
      const buf = this.simulateDay();
      this.reveal(buf);
      if (buf.kind === "regular") { matchdays.push(matchdayOf(buf)); run = this.run; continue; }
      const bracket = buf.bracket!;
      const playoffs: PlayoffReport = { ...bracket, date: buf.date, endDate: clockAt(buf.date, bracket.endSec).date };
      return { season: buf.season, startDate: run!.startDate, matchdays, standings: run!.standings!, endRolls: run!.endRolls, playoffs };
    }
  }

  /** Whether `up` is its season's last regular match day (season 1: by its schedule; later seasons: set by the end roll). */
  isLastRegularDay(up: NextDay): boolean {
    if (up.kind !== "regular") return false;
    if (up.season === 1) return up.seasonDay === season1DaySizes(this.teams.length).length;
    return this.run?.lastDay === up.seasonDay;
  }

  /** The All-Star game and the Toilet Bowl as schedule entries: from the drafts once made, else placeholders marked `tbd`. */
  private eventFixtures(season: number): UpcomingGame[] {
    const drafts = this.run?.season === season ? this.run.events : undefined;
    if (drafts) return drafts.map((d) => ({ home: d.homeId, away: d.awayId, sec: d.startSec, ev: d.label, ...(d.score ? { as: d.score.away, hs: d.score.home } : {}) }));
    return EVENTS.map((e) => ({ home: e.teams[1].id, away: e.teams[0].id, sec: e.startSec, ev: e.label, tbd: 1 as const }));
  }

  /** Keeps the All-Star and Toilet Bowl drafts in the public state (they hold no results). */
  setEvents(events: EventDraft[]): void {
    if (this.run && !this.run.events) this.run.events = structuredClone(events);
  }

  /**
   * The date of the season's last regular match day, when it is known: season 1's is fixed by its schedule; a later season's
   * once the end roll has ended the season. Undefined between seasons and before a later season's roll.
   */
  lastRegularDate(): string | undefined {
    const run = this.run;
    if (!run) return undefined;
    if (run.season === 1) return [...this.schedule()].reverse().find((d) => d.kind === "regular" && d.season === 1)?.date;
    if (run.lastDay === undefined) return undefined;
    if (run.phase === "regular" && run.daysDone < run.lastDay) {
      let date = run.nextDate;
      for (let d = run.daysDone + 1; d < run.lastDay; d++) date = nextMatchDay(date);
      return date;
    }
    return undefined;
  }

  // ---- Saving and loading ----

  /** Everything needed to carry on later: teams (with any edits), the ledger, the counters and the stats book. */
  toState(): LeagueState {
    return { ...this.toPublicState(), seed: this.seed, teams: this.teams };
  }

  /** The same without the seed, the players and their attributes, fit to be committed to a public repository. */
  toPublicState(): PublicLeagueState {
    return {
      version: 1, ...(this.startDate !== undefined ? { startDate: this.startDate } : {}),
      season: this.season, day: this.day, gameSeq: this.gameSeq, lastPlayedDate: this.lastPlayedDate,
      ...(this.nextSeasonStart ? { nextSeasonStart: this.nextSeasonStart } : {}),
      ...(this.run ? { run: this.run } : {}), ...(this.open ? { open: this.open } : {}),
      ledger: [...this.ledger.values()], book: this.book,
      ...(this.meals.length ? { meals: this.meals } : {}),
    };
  }

  static fromState(s: LeagueState, opts: { jerseyFor?: LeagueOptions["jerseyFor"]; menu?: Menu } = {}): League {
    return League.fromPublicState(s, s.teams, s.seed, opts);
  }

  /** Carries on from a public state with the teams as they are now (read from the command center) and the private seed. */
  static fromPublicState(s: PublicLeagueState, teams: Team[], seed: string, opts: { jerseyFor?: LeagueOptions["jerseyFor"]; menu?: Menu } = {}): League {
    if (s.version !== 1) throw new Error(`Unknown league file version ${String(s.version)}`);
    const league = new League(teams, { seed, ...(s.startDate !== undefined ? { startDate: s.startDate } : {}), ...(opts.jerseyFor ? { jerseyFor: opts.jerseyFor } : {}), ...(opts.menu ? { menu: opts.menu } : {}) });
    league.meals = s.meals ?? [];
    league.season = s.season;
    league.day = s.day;
    league.gameSeq = s.gameSeq;
    league.lastPlayedDate = s.lastPlayedDate;
    league.nextSeasonStart = s.nextSeasonStart;
    league.run = s.run;
    league.open = s.open;
    for (const e of s.ledger) league.ledger.set(`${e.homeId}>${e.awayId}`, e);
    league.book = s.book;
    return league;
  }
}

/** Season 1's playoff date: the set date in CONFIG (if it is after the last regular day), else the match day after that day. */
export function season1PlayoffDate(lastRegular: string): string {
  const set = CONFIG.schedule.season1.playoffDate;
  return set && set > lastRegular ? set : nextMatchDay(lastRegular);
}
