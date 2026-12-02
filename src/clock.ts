// The sim's clock is Eastern time with daylight saving: "6am" games start at 6am on a wall clock in New York all year.
//
// Everything in the league is measured as a calendar date ("YYYY-MM-DD", Eastern) plus seconds after that date's local
// midnight. Daylight saving changes happen early on a Sunday, and match days are Monday to Thursday (a bracket that runs
// past midnight reaches Friday at the latest), so no match day ever has 23 or 25 hours and the arithmetic stays simple.
// This file converts between that clock and real instants (UTC milliseconds), which the daily job needs to know
// which games have finished "by now".

import { parseDate } from "./factors.js";

export const SIM_TIME_ZONE = "America/New_York";

const formatter = new Intl.DateTimeFormat("en-US", {
  timeZone: SIM_TIME_ZONE, hourCycle: "h23",
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
});

interface Wall { date: string; sec: number; asUtc: number }

/** What the wall clock in New York shows at the instant `utcMs`. */
function wallClock(utcMs: number): Wall {
  const p: Record<string, number> = {};
  for (const part of formatter.formatToParts(new Date(Math.floor(utcMs / 1000) * 1000))) {
    if (part.type !== "literal") p[part.type] = Number(part.value);
  }
  const sec = p.hour! * 3600 + p.minute! * 60 + p.second!;
  const date = `${String(p.year).padStart(4, "0")}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
  return { date, sec, asUtc: Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!) };
}

/** Minutes the New York wall clock is ahead of UTC at that instant (-300 in winter, -240 in summer). */
export function easternOffsetMinutes(utcMs: number): number {
  return Math.round((wallClock(utcMs).asUtc - Math.floor(utcMs / 1000) * 1000) / 60000);
}

/** The instant (UTC ms) when `date` begins on the New York wall clock. */
export function localMidnightUtc(date: string): number {
  const { y, m, d } = parseDate(date);
  const utcMidnight = Date.UTC(y, m - 1, d);
  const guess = utcMidnight - easternOffsetMinutes(utcMidnight + 12 * 3600_000) * 60_000;
  return utcMidnight - easternOffsetMinutes(guess) * 60_000; // refined once, in case the offset changed since the guess
}

/** The instant (UTC ms) of `sec` seconds after local midnight of `date` (sec may pass 86400). */
export function instantOf(date: string, sec: number): number {
  return localMidnightUtc(date) + sec * 1000;
}

/** The calendar date and seconds after local midnight that the sim clock shows at the instant `utcMs`. */
export function simNow(utcMs: number): { date: string; sec: number } {
  const w = wallClock(utcMs);
  return { date: w.date, sec: w.sec };
}
