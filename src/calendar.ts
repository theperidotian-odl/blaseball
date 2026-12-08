// Calendar helpers for the league: which dates are match days, and clock times as seconds from midnight (Eastern).

import { addDays, parseDate } from "./factors.js";
import { CONFIG } from "./config.js";
import { DAY_KEYS } from "./types.js";

/** 0 = Monday ... 6 = Sunday. */
export function weekdayIndex(date: string): number {
  const { y, m, d } = parseDate(date);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

export function isMatchDay(date: string): boolean {
  const key = DAY_KEYS[weekdayIndex(date)]!;
  return (CONFIG.schedule.matchDays as readonly string[]).includes(key) && !(CONFIG.schedule.skipDates as readonly string[]).includes(date);
}

/** The first match day strictly after `date`. */
export function nextMatchDay(date: string): string {
  let d = addDays(date, 1);
  while (!isMatchDay(d)) d = addDays(d, 1);
  return d;
}

/** The first Monday strictly after `date`. */
export function nextMonday(date: string): string {
  let d = addDays(date, 1);
  while (weekdayIndex(d) !== 0) d = addDays(d, 1);
  return d;
}

/** A clock reading past midnight rolls onto the next date: seconds since 00:00 of `date` -> the date and hour it falls in. */
export function clockAt(date: string, sec: number): { date: string; hour: number } {
  const dayShift = Math.floor(sec / 86400);
  return { date: addDays(date, dayShift), hour: Math.floor((sec - dayShift * 86400) / 3600) };
}

/** "H:MM:SS" (24-hour) for seconds since midnight; past 24h it keeps counting (e.g. 25:10:00 = 1:10 the next morning). */
export function fmtClock(sec: number): string {
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return `${h}:${String(m).padStart(2, "0")}:${String(ss).padStart(2, "0")}`;
}

/** The Monday on or after `date` + `extraWeeks` full weeks, taken from the day after `date` (a season's start after the previous one's last day). */
export function mondayAfter(date: string, extraWeeks = 0): string {
  return addDays(nextMonday(date), 7 * extraWeeks);
}
