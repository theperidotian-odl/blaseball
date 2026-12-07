import type { GameFactors, GameSchedule, Park, TimePeriod, Zodiac } from "./types.js";
import { DAY_KEYS, TIME_KEYS } from "./types.js";

export function parseDate(date: string): { y: number; m: number; d: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) throw new Error(`Bad date "${date}", expected YYYY-MM-DD`);
  return { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) };
}

/** Add whole days to a YYYY-MM-DD date. */
export function addDays(date: string, days: number): string {
  const { y, m, d } = parseDate(date);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

const ZODIAC_STARTS: [Zodiac, number][] = [
  ["aquarius", 20], ["pisces", 19], ["aries", 21], ["taurus", 20], ["gemini", 21], ["cancer", 21],
  ["leo", 23], ["virgo", 23], ["libra", 23], ["scorpio", 23], ["sagittarius", 22], ["capricorn", 22],
]; // the sign that starts on that day of each month (Jan..Dec)

/** Western zodiac sign of a calendar date (the usual tropical date ranges; the date is Eastern local). */
export function zodiacAt(date: string): Zodiac {
  const { m, d } = parseDate(date);
  const [sign, start] = ZODIAC_STARTS[m - 1]!;
  return d >= start ? sign : ZODIAC_STARTS[(m + 10) % 12]![0];
}

/**
 * The time-of-day block for a first-pitch hour (0-23, Eastern): dawn 5-7, morning 8-10, midday 11-13 (11am-1pm),
 * afternoon 14-16 (2-4pm), night 17 and later. Hours 0-4 are also "night" (games can't start before 5am anyway).
 */
export function timePeriodAt(hourLocal: number): TimePeriod {
  if (hourLocal >= 17 || hourLocal < 5) return "night";
  return TIME_KEYS[Math.floor((hourLocal - 5) / 3)]!;
}

/** Turn a schedule + park into the concrete values that boons and banes are matched against (location comes from the side a team is on). */
export function deriveFactors(schedule: GameSchedule, park: Park): GameFactors {
  const { y, m, d } = parseDate(schedule.date);
  if (!Number.isInteger(schedule.hour) || schedule.hour < 0 || schedule.hour > 23) {
    throw new Error(`Bad hour ${schedule.hour}, expected an integer 0-23 (Eastern)`);
  }
  const jsDay = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday; date is already Eastern local
  const dayOfWeek = DAY_KEYS[(jsDay + 6) % 7]!; // shift so 0 = Monday
  return {
    timeOfDay: timePeriodAt(schedule.hour),
    dayOfWeek,
    dateDigit: String(d % 10),
    zodiac: zodiacAt(schedule.date),
    parkOrientation: park.orientation,
  };
}
