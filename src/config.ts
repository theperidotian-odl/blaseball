// Tunable numbers live here so they are easy to find and change.
// Attributes are Blaseball-style, roughly 0-1; 0.5 is the middle.

export const CONFIG = {
  // Game times are Eastern time with daylight saving (see clock.ts): "6am" is 6am on a New York wall clock all year.

  /** Each boon that matches today's game adds this to the player's multiplier; each matching bane subtracts it (so x1.1 / x0.9 for one). */
  boonStep: 0.1,
  /**
   * Park factors for OPS+ and ERA+ on the League stats page, by team id (1 = neutral; 1.05 = a park that adds 5% to
   * scoring). Parks don't change play yet, so every team is neutral; set a value here once a park does. Missing = 1.
   */
  parkFactors: {} as Record<string, number>,
  /**
   * Ballpark outfield size and shape (src/ballpark.ts), read from the Command Center's Ballparks tab. OFF until Peridot turns it on:
   * while off, the tab is never read and every park plays as it always has. The numbers below are the model's strengths and limits.
   */
  ballparks: {
    enabled: false,
    /** Home runs: change per foot of wall distance shorter/longer than typical, and per foot of wall height above 8 ft. */
    hrPerFoot: 0.02,
    hrPerWallFoot: 0.025,
    /** Doubles: change per foot of deeper gaps (average of LCF and RCF), and per foot of average wall height above 8 ft. */
    doublePerGapFoot: 0.004,
    doublePerWallFoot: 0.012,
    /** Triples: change per foot of extra depth, weighted toward the gaps and center. */
    triplePerFoot: 0.02,
    /** No park goes past these multipliers, whatever its walls. */
    hrLimits: [0.7, 1.3] as [number, number],
    doubleLimits: [0.8, 1.25] as [number, number],
    tripleLimits: [0.6, 1.6] as [number, number],
    /** Run factor from the three multipliers, fitted to 8,000 simulated games per park (2026-12-26). OPS+ and ERA+ use half of it, since a team plays half its games at home. */
    runsPerHr: 0.28,
    runsPerDouble: 0.06,
    runsPerTriple: 0.07,
    /** What the sheet accepts. */
    minFeet: 250,
    maxFeet: 500,
    maxWall: 60,
  },
  /**
   * From this date on (YYYY-MM-DD, Eastern), each team's starters go in turn through its rotation (Rotation spot 1 to 5 on the
   * sheet), one per regular or playoff game in the order the games start, beginning with spot 1. Before it, starters were a random
   * pick. The All-Star game and the Toilet Bowl are not counted.
   */
  rotationStart: "2026-12-21",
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

  /** The team rosters page shows star ratings and batting orders once every game of this match day of season 1 has been shown (4 = the first Thursday). */
  rosterUnlockMatchDays: 4,
  /** Walk-up songs: off means they are read from the Players tab but never published to the website's data. */
  walkUpSongs: false,
  /** Seconds after midnight (Eastern) of a regular-season match day when the end-of-day standings go to Discord: 4:20 PM. Games still going then are left out. */
  dayStandingsSec: 16 * 3600 + 20 * 60,

  // League and schedule
  /** Hour (Eastern) a game starts when no schedule is given (single games, traces). The league sets its own hours. */
  defaultGameHour: 19,
  schedule: {
    /** Match days run Monday to Thursday. */
    matchDays: ["mon", "tue", "wed", "thu"],
    /** Games per team on a full match day, and games in each hourly slot (2 x 10 slots = 20 games a day since 2026-12-09). */
    gamesPerTeamPerDay: 2,
    gamesPerSlot: 2,
    /** Dates with no games even though they fall on a match weekday (YYYY-MM-DD). */
    skipDates: [] as string[],
    /**
     * Season 1 started with 5 games per team a day, 5 at a time. Its first `legacyDays` match days keep that shape (they were
     * already played); the rest of its games are dealt out with the sizes above. The playoffs are on `playoffDate`.
     */
    season1: { legacyDays: 2, legacyGamesPerTeamPerDay: 5, legacyGamesPerSlot: 5, playoffDate: "2027-01-01" as string | undefined },
    /** First pitch of the first slot (Eastern); slot n starts n hours later. */
    firstSlotHour: 6,
    slotMinutes: 60,
    /** Seconds per game tick. */
    regularTickSeconds: 8,
    playoffTickSeconds: 8,
    /** Season 2+: at least this many games per team before the season can end. */
    minGamesLaterSeason: 16,
    /** Season 2+: chance the season ends after each match day once the minimum is met, +step for each failed roll. */
    endChanceStart: 0.1,
    endChanceStep: 0.01,
    /** Season 2+: the playoffs start this many match days after a roll that ends the season (2 = one last regular day in between). */
    playoffMatchDaysAfterRoll: 2,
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
