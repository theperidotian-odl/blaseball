// The betting book: who has what, and every ticket. No files, clock or network in here, so the same rules can run wherever
// bets end up being taken (the daily job, or a small web service).
//
// All money is a whole number of hundredths (100 = one coin). Three lists, each only ever added to: money given out, tickets, and results. Balances are never stored, they are added up
// from the lists, so a balance can always be explained line by line and a repeated run can't pay anyone twice.

import { CONFIG } from "../config.js";
import { isFuture, parseSelection, type Outcome, type Selection } from "./markets.js";

/** Money put into (or taken out of) an account that is not a bet: an allowance, a prize, a correction. `ref` makes it unique. */
export interface Grant { ref: string; account: string; amount: number; at: number; note?: string }
/** One bet, or a parlay (every leg has to win). The odds are the ones the bettor saw. */
export interface Ticket { id: string; account: string; stake: number; legs: Selection[]; at: number }
export interface TicketResult { ticket: string; outcome: Outcome; /** Paid back in all, stake included. */ paid: number; at: number; legs: Outcome[] }
export interface Book { grants: Grant[]; tickets: Ticket[]; results: TicketResult[] }

export const emptyBook = (): Book => ({ grants: [], tickets: [], results: [] });

/** What can be bet on right now: odds by selection id, and when each event closes. */
export interface OpenBoard { odds: Map<string, number>; lockAt: Map<string, number> }

export interface Limits { minStake: number; maxStake: number; maxPayout: number; maxLegs: number }
export class BetRefused extends Error {
  constructor(readonly code: "account" | "stake" | "funds" | "legs" | "closed" | "odds" | "payout", message: string) { super(message); }
}

/** 1234 -> "12.34", 500 -> "5". */
export const money = (n: number): string => (n % 100 === 0 ? String(n / 100) : (n / 100).toFixed(2));

export function balance(b: Book, account: string): number {
  const mine = new Set(b.tickets.filter((t) => t.account === account).map((t) => t.id));
  return b.grants.reduce((n, g) => n + (g.account === account ? g.amount : 0), 0)
    - b.tickets.reduce((n, t) => n + (t.account === account ? t.stake : 0), 0)
    + b.results.reduce((n, r) => n + (mine.has(r.ticket) ? r.paid : 0), 0);
}

/** Gives money once: a second grant with the same ref changes nothing. */
export function grant(b: Book, g: Grant): boolean {
  if (!Number.isInteger(g.amount)) throw new Error("Amounts are whole numbers");
  if (b.grants.some((x) => x.ref === g.ref)) return false;
  b.grants.push(g);
  return true;
}

/** What a winning ticket pays back, stake included. Void legs count as odds of 1. Rounded down to a hundredth. */
export function payout(stake: number, legs: Selection[], outcomes: Outcome[] = legs.map(() => "won"), limits: Limits = CONFIG.betting): number {
  if (outcomes.includes("lost")) return 0;
  if (outcomes.every((o) => o === "void")) return stake;
  // in hundredths, so 1.10 x 3 is exact
  let n = BigInt(stake), d = 1n;
  legs.forEach((l, i) => { if (outcomes[i] === "won") { n *= BigInt(Math.round(l.odds * 100)); d *= 100n; } });
  const pays = Number(n / d);
  return limits.maxPayout > 0 ? Math.max(stake, Math.min(pays, limits.maxPayout)) : pays;
}

/**
 * Takes a bet, or throws BetRefused with the reason. `now` must be the taker's own clock, never the bettor's.
 * Sending the same ticket id again returns the ticket already taken (a double click bets once).
 */
export function place(b: Book, t: Ticket, board: OpenBoard, now: number, limits: Limits = CONFIG.betting): Ticket {
  const had = b.tickets.find((x) => x.id === t.id);
  if (had) {
    if (had.account !== t.account) throw new BetRefused("account", "That ticket belongs to someone else.");
    return had;
  }
  if (!b.grants.some((g) => g.account === t.account)) throw new BetRefused("account", "There is no such account.");
  if (!Number.isSafeInteger(t.stake) || t.stake < Math.max(1, limits.minStake)) throw new BetRefused("stake", `The smallest bet is ${money(Math.max(1, limits.minStake))}.`);
  if (limits.maxStake > 0 && t.stake > limits.maxStake) throw new BetRefused("stake", `The biggest bet is ${money(limits.maxStake)}.`);
  if (t.legs.length < 1 || t.legs.length > limits.maxLegs) throw new BetRefused("legs", `A ticket has 1 to ${limits.maxLegs} bets.`);
  const events = t.legs.map((l) => parseSelection(l.id).event);
  // Bets on one game hang together (a team that wins big also goes over), so multiplying their odds would pay too much.
  if (new Set(events).size !== events.length) throw new BetRefused("legs", "A parlay can only have one bet per game.");
  if (events.length > 1 && events.some(isFuture)) throw new BetRefused("legs", "Season-long bets can't be part of a parlay.");
  const legs = t.legs.map((l, i) => {
    const odds = board.odds.get(l.id), lock = board.lockAt.get(events[i]!);
    if (odds === undefined || lock === undefined || now >= lock) throw new BetRefused("closed", "Betting has closed on one of these.");
    if (odds !== l.odds) throw new BetRefused("odds", `The odds have moved from ${l.odds.toFixed(2)} to ${odds.toFixed(2)}.`);
    return { id: l.id, odds };
  });
  if (t.stake > balance(b, t.account)) throw new BetRefused("funds", "That is more than the balance.");
  const taken: Ticket = { id: t.id, account: t.account, stake: t.stake, legs, at: now };
  b.tickets.push(taken);
  return taken;
}

/**
 * Settles every open ticket whose result is known. `resultOf` says how one selection came out, or undefined when it isn't
 * decided yet. A parlay is lost as soon as one leg is; otherwise it waits for all of them. Safe to run any number of times.
 */
export function settle(b: Book, resultOf: (selectionId: string) => Outcome | undefined, now: number, limits: Limits = CONFIG.betting): TicketResult[] {
  const done = new Set(b.results.map((r) => r.ticket)), out: TicketResult[] = [];
  for (const t of b.tickets) {
    if (done.has(t.id)) continue;
    const legs = t.legs.map((l) => resultOf(l.id));
    if (!legs.includes("lost") && legs.includes(undefined)) continue;
    const known = legs.map((o) => o ?? "void"); // only reached with a lost leg, which decides the ticket
    const outcome: Outcome = known.includes("lost") ? "lost" : known.every((o) => o === "void") ? "void" : "won";
    out.push({ ticket: t.id, outcome, paid: payout(t.stake, t.legs, known, limits), at: now, legs: known });
  }
  b.results.push(...out);
  return out;
}

export interface Standing { account: string; balance: number; /** Staked on tickets not settled yet. */ open: number; staked: number; returned: number; won: number; lost: number }
/** Everyone, richest first (open stakes count as still theirs). */
export function leaderboard(b: Book): Standing[] {
  const res = new Map(b.results.map((r) => [r.ticket, r]));
  return [...new Set(b.grants.map((g) => g.account))].map((account): Standing => {
    const s: Standing = { account, balance: balance(b, account), open: 0, staked: 0, returned: 0, won: 0, lost: 0 };
    for (const t of b.tickets) {
      if (t.account !== account) continue;
      const r = res.get(t.id);
      if (!r) { s.open += t.stake; continue; }
      s.staked += t.stake; s.returned += r.paid;
      if (r.outcome === "won") s.won++; else if (r.outcome === "lost") s.lost++;
    }
    return s;
  }).sort((x, y) => y.balance + y.open - x.balance - x.open || (x.account < y.account ? -1 : 1));
}

/** What everyone may see: who placed a bet and when (never what on, or how much), newest first, and the leaderboard. */
export interface PublicBook { placed: { account: string; at: number }[]; leaders: Omit<Standing, "open">[] }
export function publicBook(b: Book, latest = 50): PublicBook {
  return {
    placed: b.tickets.map(({ account, at }) => ({ account, at })).sort((x, y) => y.at - x.at).slice(0, latest),
    leaders: leaderboard(b).map(({ open, ...s }) => ({ ...s, balance: s.balance + open })), // open stakes added back: a balance that drops would give the stake away
  };
}
