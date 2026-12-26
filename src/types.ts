// ---- Core types -----------------------------------------------------------

import type { ModRegistry } from "./mods.js";

/**
 * Blaseball's player attributes (the Beta-era sim). Every player has all of them, roughly on a 0-1 scale.
 * Batting, pitching, baserunning and defense groups, plus the two that drive "vibes".
 */
export const STAT_NAMES = [
  // batting
  "buoyancy", "divinity", "martyrdom", "moxie", "musclitude", "patheticism", "thwackability", "tragicness",
  // pitching
  "coldness", "overpowerment", "ruthlessness", "shakespearianism", "suppression", "unthwackability",
  // baserunning
  "baseThirst", "continuation", "groundFriction", "indulgence", "laserlikeness",
  // defense
  "anticapitalism", "chasiness", "omniscience", "tenaciousness", "watchfulness",
  // vibes
  "pressurization", "cinnamon",
] as const;
export type StatName = (typeof STAT_NAMES)[number];
export type Stats = Record<StatName, number>;

/** The six categories a player can have a boon or a bane in. */
export const FACTOR_NAMES = [
  "timeOfDay",
  "dayOfWeek",
  "dateDigit",
  "zodiac",
  "parkOrientation",
  "location",
] as const;
export type FactorName = (typeof FACTOR_NAMES)[number];

/** Allowed keys for each factor's sensitivity table. */
/** Five blocks of first-pitch hour (Eastern): dawn 5-7, morning 8-10, midday 11-13, afternoon 14-16, night 17 and later (also 0-4).
 *  "midday" was called "noon" until 2026-12-07; the old word is still accepted (OLD_VALUES). */
export const TIME_KEYS = ["dawn", "morning", "midday", "afternoon", "night"] as const;
/** Old words for a value, still accepted wherever a value is read in (the sheet, CSV files). */
export const OLD_VALUES: Record<string, string> = { noon: "midday" };
export type TimePeriod = (typeof TIME_KEYS)[number];
export const DAY_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export const DIGIT_KEYS = Array.from({ length: 10 }, (_, i) => String(i)); // "0".."9"
/** Western zodiac sign of the game's calendar date (Eastern). */
export const ZODIAC_KEYS = [
  "aries", "taurus", "gemini", "cancer", "leo", "virgo", "libra", "scorpio", "sagittarius", "capricorn", "aquarius", "pisces",
] as const;
export type Zodiac = (typeof ZODIAC_KEYS)[number];
/** Whether the player's team is the home or the away team in this game. */
export const LOCATION_KEYS = ["home", "away"] as const;
export type Location = (typeof LOCATION_KEYS)[number];
/** Direction home plate faces. */
export const ORIENTATION_KEYS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] as const;
export type Orientation = (typeof ORIENTATION_KEYS)[number];
export const DIRECTION_NAMES: Record<Orientation, string> = {
  N: "North",
  NE: "North-East",
  E: "East",
  SE: "South-East",
  S: "South",
  SW: "South-West",
  W: "West",
  NW: "North-West",
};

export const FACTOR_KEYS: Record<FactorName, readonly string[]> = {
  timeOfDay: TIME_KEYS,
  dayOfWeek: DAY_KEYS,
  dateDigit: DIGIT_KEYS,
  zodiac: ZODIAC_KEYS,
  parkOrientation: ORIENTATION_KEYS,
  location: LOCATION_KEYS,
};

/**
 * A player's boon or bane in each category: the one value (see FACTOR_KEYS) that helps (boon) or hurts (bane) them.
 * Each boon that matches today's game adds 0.1 to the player's multiplier, each matching bane takes 0.1 off
 * (CONFIG.boonStep). The multiplier is applied to all of the player's attributes. A category left out has no effect.
 */
export type Picks = Partial<Record<FactorName, string>>;

/**
 * What a jersey does: per-stat points added (or subtracted) , e.g. { batting: 2 } is +2 to batting.
 * A stat left out is unchanged. Added after the boon/bane multiplier, so
 * effective stat = base x multiplier + jersey points (then clamped to the stat range).
 */
export type JerseyAdjustment = Partial<Record<StatName, number>>;

/** A player's walk-up song: what to show, and optionally the YouTube video to hear it from. */
export interface WalkUpSong {
  title: string;
  /** YouTube video id, and the second of the video to start from (0 when left out). */
  yt?: string;
  start?: number;
}

export interface Player {
  id: string;
  name: string;
  /** Jersey number (0 to 99). A label only: it never affects a game. */
  number?: number;
  /** Walk-up song. A label only: it never affects a game. */
  song?: WalkUpSong;
  stats: Stats;
  boons: Picks;
  banes: Picks;
  /** What the player is digesting from concessions (concessions.ts): points on the 0-1 scale (plus helps) and a multiplier change. Set per game, never on the sheet. */
  digesting?: { points: Partial<Record<StatName, number>>; multiplier: number };
  /** Names of mods this player has (defined in GameSetup.modDefs; see mods.ts). */
  mods?: string[];
}

/** Blaseball ballpark attributes (0-1, 0.5 = neutral). `hype` is on a -1..1 style scale where 0 = neutral. */
export const PARK_STAT_NAMES = [
  "grandiosity", "fortification", "viscosity", "ominousness", "forwardness", "obtuseness", "elongation", "inconvenience",
] as const;
export type ParkStatName = (typeof PARK_STAT_NAMES)[number];
export type ParkStats = Record<ParkStatName, number> & { hype: number };

export interface Park {
  name: string;
  orientation: Orientation;
  /** Optional ballpark attributes. Anything left out is neutral (0.5; hype 0). */
  stats?: Partial<ParkStats>;
  /** Names of mods this ballpark has (see mods.ts). */
  mods?: string[];
}

export const FIELD_POSITIONS = ["C", "1B", "2B", "3B", "SS", "LF", "CF", "RF"] as const;
export type FieldPosition = (typeof FIELD_POSITIONS)[number];

export interface Team {
  id: string;
  name: string;
  park: Park;
  /** Named jerseys this team can wear (each adds points to stats). Which one is worn is supplied per game (see GameSetup). */
  jerseys?: Record<string, JerseyAdjustment>;
  /** Names of mods the whole team has (see mods.ts). */
  mods?: string[];
  players: Player[];
  /** Fielding position of each lineup player (id -> C, 1B, ... RF). Informational for now; the fielding stat is not position-weighted. */
  positions?: Record<string, FieldPosition>;
  /** Batting order of the 8 position players (ids). The current pitcher bats 9th. */
  lineup: string[];
  /** Starting pitchers, in rotation order (ids). The starter pitches the whole game. */
  rotation: string[];
  /** Relief pitchers (ids). Not used for now: there are no pitching changes. */
  bullpen: string[];
}

/** When a game is played. Date and hour are Eastern time (daylight saving included). */
export interface GameSchedule {
  /** "YYYY-MM-DD", Eastern time. */
  date: string;
  /** Start hour 0-23, Eastern time. */
  hour: number;
  /** Day number, drives "vibes" (the day-based sine wave). Defaults to 0. */
  day?: number;
}

/** The concrete factor values for one game. */
export interface GameFactors {
  timeOfDay: string;
  dayOfWeek: string;
  dateDigit: string;
  zodiac: string;
  parkOrientation: string;
}

/** Who pitches. Filled in by the league (rotation); the engine defaults to the first starter. */
export interface GameSetup {
  awayStarterId?: string;
  homeStarterId?: string;
  /** Name of the jersey each team wears this game (a key of that team's `jerseys`). Omit for none. */
  awayJersey?: string;
  homeJersey?: string;
  /** Weather for this game: a name defined in `modDefs`. Omit for clear skies. See mods.ts. */
  weather?: string;
  /** Definitions of every mod and weather named by players, teams, the ballpark or `weather`. See mods.ts. */
  modDefs?: ModRegistry;
  /** Receives a line of text for every calculation (stats, thresholds, rolls). Never affects the game. See trace.ts. */
  trace?: (text: string) => void;
}

// ---- Results ---------------------------------------------------------------

export type PAOutcome = "K" | "BB" | "1B" | "2B" | "3B" | "HR" | "GO" | "FO" | "DP" | "FC";
/** Things that happen between pitches, not plate-appearance results. "EVENT" is a mod or weather event (see `note`). */
export type RunnerOutcome = "SB" | "CS" | "EVENT";

export interface PlayEvent {
  inning: number;
  half: "top" | "bottom";
  outsBefore: number;
  outsAfter: number;
  basesBefore: [string | null, string | null, string | null];
  /** Plate appearances (from 2026-12-21): who was on each base right after the play, runners left on at the third out included. */
  basesAfter?: [string | null, string | null, string | null];
  batterId: string;
  pitcherId: string;
  outcome: PAOutcome | RunnerOutcome;
  /** For steals: the runner involved. */
  runnerId?: string;
  /** For outs: the fielder who made the play (drawn at random from the nine, so it says nothing about skill). */
  fielderId?: string;
  /** Balls in play: the fielder the ball went to, whose defense decided hit or out (a fielding chance). Recorded from 2026-12-09. */
  chanceFielderId?: string;
  /** For "EVENT": what happened (written by the mod). */
  note?: string;
  /** The game tick this was recorded on (a tick is one pass of the pitch loop). For the live view. */
  t?: number;
  /** Plate appearances: what each pitch was, in order (B ball, C called strike, S swinging strike, F foul, X in play). For the live view. */
  pitches?: string;
  /** The tick of each pitch in `pitches`. */
  pt?: number[];
  /** Ids of players who scored on this play. */
  scored: string[];
  scoreAfter: { away: number; home: number };
}

export interface PitcherLine {
  id: string;
  battersFaced: number;
}

export interface GameResult {
  awayId: string;
  homeId: string;
  factors: GameFactors;
  /** Weather for the game, if any. */
  weather?: string;
  /** Jersey each team wore, if any. */
  jerseys: { away?: string; home?: string };
  events: PlayEvent[];
  score: { away: number; home: number };
  /** Runs per half-inning: lineScore.away[0] = top 1st. Bottom of the last inning may be absent. */
  lineScore: { away: number[]; home: number[] };
  hits: { away: number; home: number };
  /** Pitchers used by each team, in order of appearance. */
  pitching: { away: PitcherLine[]; home: PitcherLine[] };
  winner: "away" | "home" | "tie";
  innings: number;
  /** Game clock ticks (one per pitch-loop pass). Game length = ticks x the tick length in seconds. */
  ticks: number;
}
