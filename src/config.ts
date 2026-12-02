// Tunable numbers live here so they are easy to find and change.
// Attributes are Blaseball-style, roughly 0-1; 0.5 is the middle.

export const CONFIG = {
  // Game times are Eastern time with daylight saving (see clock.ts): "6am" is 6am on a New York wall clock all year.

  /** Each boon that matches today's game adds this to the player's multiplier; each matching bane subtracts it (so x1.1 / x0.9 for one). */
  boonStep: 0.1,
  /** Time-of-day boons and banes count this many times over: night picks count triple, dawn picks one and a half times. Blocks not listed count once. */
  timeWeight: { night: 3, dawn: 1.5 } as Record<string, number>,

  /** Attributes are entered (CSV, dumps) on 0..statScale; the engine works internally on 0..1 (value / statScale). */
  statScale: 100,

  /** Effective attributes are clamped to this range, internal units (after the factor multiplier and jersey points). 1 = 100. */
  statMin: 0,
  statMax: 1,

  regulationInnings: 9,
  /** Safety guard only (real baseball has no ties). If reached, the game is recorded as a tie. */
  maxInnings: 60,
  /** Count rules. */
  ballsForWalk: 4,
  strikesForOut: 3,
  outsPerHalf: 3,
  /** Safety guard on one plate appearance (endless fouls). */
  maxPitchesPerPA: 60,

  /**
   * Blaseball's threshold formulas (SIBR resim, seasons 14-17 values) live in thresholds.ts. These are the
   * tunable constants from them. Season 18+ changed several; these are the earlier, better-documented set.
   */
  strike: { constant: 0.2, ruthlessness: 0.285, forwardness: 0.2, musclitude: 0.1, cap: 0.86 },
  contactOnStrike: { constant: 0.78, batting: 0.17, cap: 0.925 },
  contactOnBall: { constant: 0.4, patheticism: 0.35, cap: 1 },
  out: { constant: 0.311 },
  double: { constant: 0.16 },
  triple: { constant: 0.045 },

  /**
   * PLACEHOLDERS. Blaseball's rolls for these were never solved (only the roll order is known), so these are
   * flat numbers, not Blaseball's. Replace them with your own rules.
   */
  placeholders: {
    /** Per pitch, per runner with the next base open: chance of attempting a steal. */
    stealAttempt: 0.01,
    /** Chance an attempted steal succeeds. */
    stealSuccess: 0.7,
    /** Fly out: each runner (last base first) with the next base open advances / tags up with this chance. */
    flyOutAdvance: 0.4,
    /** Ground ball, runner on first, fewer than 2 outs: chance of a double play. */
    doublePlay: 0.3,
    /** Otherwise, chance the lead force runner is retired instead (fielder's choice). */
    fieldersChoice: 0.3,
    /** Ground out: runners who are not forced advance with this chance. */
    groundOutAdvance: 0.3,
    /** On a single or double: each runner (last base first) with the next base open takes an extra base with this chance. */
    hitExtraAdvance: 0.4,
  },

  // League and schedule
  /** Hour (Eastern) a game starts when no schedule is given (single games, traces). The league sets its own hours. */
  defaultGameHour: 19,
  schedule: {
    /** Match days run Monday to Thursday. */
    matchDays: ["mon", "tue", "wed", "thu"],
    /** Games per team on a full match day, and games in each hourly slot. */
    gamesPerTeamPerDay: 5,
    gamesPerSlot: 5,
    /** First pitch of the first slot (Eastern); slot n starts n hours later. */
    firstSlotHour: 6,
    slotMinutes: 60,
    /** Seconds per game tick. */
    regularTickSeconds: 8,
    playoffTickSeconds: 8,
    /** Season 2+: at least this many games per team before the season can end. */
    minGamesLaterSeason: 20,
    /** Season 2+: chance the season ends after each match day once the minimum is met, +step for each failed roll. */
    endChanceStart: 0.1,
    endChanceStep: 0.01,
  },
  playoffs: {
    teams: 8,
    startHour: 8,
    /** Minutes between games of one series. */
    gameBufferMinutes: 10,
    /** Minutes after both feeder series finish before the next series starts. */
    seriesBufferMinutes: 60,
    /** Series length by round: quarterfinals, semifinals, final. */
    bestOf: [3, 5, 7],
    roundNames: ["Quarterfinals", "Semifinals", "Final"],
  },
} as const;

/**
 * Who hosts each game of a series, by series length (true = the higher seed hosts).
 * Matches MLB: Bo3 higher seed hosts all; Bo5 hosts games 1, 2, 5; Bo7 hosts games 1, 2, 6, 7.
 */
export const HOME_PATTERNS: Record<number, readonly boolean[]> = {
  1: [true],
  3: [true, true, true],
  5: [true, true, false, false, true],
  7: [true, true, false, false, false, true, true],
};
