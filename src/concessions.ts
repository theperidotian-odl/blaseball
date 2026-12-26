// Concessions: players eat ballpark food during games, and it changes them once digested (Peridot, 2026-12-26).
//
//   - In every regular-season and playoff game one player on the field, picked at random, eats one item from the menu, picked
//     at random by its Chance. The play feed and Discord say so ("🌭 Ryann Gaines eats a Hot Dog.").
//   - Nothing happens during that game. From the player's NEXT game on (which can be later the same match day) the food is
//     "digesting": its effect is on for that item's number of games, then wears off. Every effect is temporary.
//   - A player can digest up to 3 items at once. Every item already digesting raises the chance that eating gives a Tummy Ache
//     (CONFIG.concessions.tummyChance; a 4th item always does). A Tummy Ache empties the stomach (the items being digested are
//     gone) and the Tummy Ache itself is digested like food, with its own bad effect.
//   - Eating the same item again restarts its count instead of doubling it.
//   - The All-Star game and the Toilet Bowl have no concessions and do not count as a game for digesting.
//
// The menu lives on the Command Center's "Concessions" tab (Peridot edits names, emoji, effects and how long they last there).
// Without that tab, DEFAULT_MENU (placeholders) is used. Effects never show as numbers on the public site: attributes are private.
//
// What each player is digesting is kept in the public state (League.meals): it holds only items eaten in revealed games.

import { CONFIG } from "./config.js";
import { makeRng } from "./rng.js";
import { STAT_NAMES, type PlayEvent, type Player, type StatName, type Team } from "./types.js";

/** What a food does while it is digesting. */
export interface FoodEffect {
  /** Points on the sheet's 0-100 scale, per attribute. Plus always helps the player (it lowers Patheticism and Tragicness). */
  points: Partial<Record<StatName, number>>;
  /** Added to the player's boon/bane multiplier (0.2 = like two boons; -0.25 is worse than two banes). */
  multiplier: number;
}

export interface MenuItem {
  name: string;
  emoji: string;
  /** Games the effect lasts, counted from the player's next game. */
  games: number;
  /** How often it is picked, against the other items' Chance (2 = twice as often as 1). 0 = never served. */
  chance: number;
  effect: FoodEffect;
  /** Shown on the player page while digesting (flavor only, no numbers). */
  flavor: string;
  /** How the feed says it: "a Hot Dog", "some Peanuts". Optional "Eats" column; without it see servingOf. */
  eats?: string;
}

export interface Menu { items: MenuItem[]; tummyAche: MenuItem }

/** One item a player is digesting. Kept in the public state. */
export interface Meal {
  /** Player id. */
  p: string;
  /** Item name (looked up on the menu as it is now, so editing an item changes it for players already digesting it). */
  item: string;
  /** Games left. */
  left: number;
  /** The game it was eaten in. */
  g: string;
}

/** What was eaten in one game. Kept with the game record. */
/** What was eaten in one game. Kept with the game record. `left`: games it will last (from the menu when it was eaten). */
export interface Eaten { p: string; item: string; emoji: string; left: number; tummy?: 1; /** "a Hot Dog" */ as?: string }

export const TUMMY_ACHE = "Tummy Ache";
export const CONCESSIONS_TAB = "Concessions";
export const MENU_COLUMNS = ["Item", "Emoji", "Games", "Chance", "Effects", "Flavor", "Eats"] as const;

/** Group names usable in an Effects cell, for several attributes at once. */
export const GROUPS: Record<string, readonly StatName[]> = {
  batting: ["buoyancy", "divinity", "martyrdom", "moxie", "musclitude", "patheticism", "thwackability", "tragicness"],
  pitching: ["coldness", "overpowerment", "ruthlessness", "shakespearianism", "suppression", "unthwackability"],
  baserunning: ["baseThirst", "continuation", "groundFriction", "indulgence", "laserlikeness"],
  defense: ["anticapitalism", "chasiness", "omniscience", "tenaciousness", "watchfulness"],
  vibes: ["pressurization", "cinnamon"],
  everything: STAT_NAMES,
};

/** Placeholder menu, for Peridot to rename and rework on the Concessions tab. */
export const DEFAULT_MENU_ROWS: string[][] = [
  ["Item", "Emoji", "Games", "Chance", "Effects", "Flavor", "Eats"],
  ["Hot Dog", "🌭", "4", "3", "batting +15", "Sits heavy. Swings heavier."],
  ["Peanuts", "🥜", "3", "3", "divinity +40, moxie +20", "Yummy. Probably."],
  ["Popcorn", "🍿", "4", "3", "watchfulness +25, omniscience +20", "Watching every kernel. And every ball.", "some Popcorn"],
  ["Pretzel", "🥨", "4", "2", "baserunning +20", "Twisty legs."],
  ["Double Burger", "🍔", "5", "2", "musclitude +30, thwackability +20, groundFriction -20", "Strong. Slow."],
  ["Chili Fries", "🍟", "3", "2", "moxie +25, patheticism +25", "Feeling saucy."],
  ["Snow Cone", "🧊", "3", "2", "unthwackability +30, suppression +20", "Ice in the veins."],
  ["Nachos Supreme", "🌶️", "4", "2", "ruthlessness +25, overpowerment +20", "Spicy fastball.", "some Nachos Supreme"],
  ["Wings", "🍗", "4", "2", "chasiness +25, tenaciousness +20", "Flies around the outfield."],
  ["Big Soda", "🥤", "3", "2", "baseThirst +30, indulgence +20, cinnamon -15", "Wired."],
  ["Soft Serve", "🍦", "3", "1", "everything x1.15", "Pure bliss."],
  ["Mystery Meat", "🦪", "3", "1", "everything -15", "Nobody knows what it was.", "some Mystery Meat"],
  [TUMMY_ACHE, "🤢", "2", "0", "everything x0.75", "Not feeling great."],
];

const STAT_BY_LOWER = new Map(STAT_NAMES.map((s) => [s.toLowerCase(), s]));

/** Reads an Effects cell like "musclitude +30, groundFriction -20, everything x1.15". Returns the problems too. */
export function parseEffects(text: string): { effect: FoodEffect; problems: string[] } {
  const effect: FoodEffect = { points: {}, multiplier: 0 };
  const problems: string[] = [];
  for (const raw of text.split(/[,;\n]/)) {
    const part = raw.trim();
    if (!part) continue;
    const m = /^([A-Za-z ]+?)\s*(x\s*[0-9.]+|[+-−]\s*[0-9.]+)$/i.exec(part);
    if (!m) { problems.push(`"${part}" should look like "musclitude +20" or "everything x1.2"`); continue; }
    const name = m[1]!.trim().toLowerCase().replace(/\s+/g, "");
    const val = m[2]!.replace(/\s+/g, "").replace("−", "-");
    const stats = GROUPS[name] ?? (STAT_BY_LOWER.has(name) ? [STAT_BY_LOWER.get(name)!] : undefined);
    if (!stats) { problems.push(`"${m[1]!.trim()}" is not an attribute or a group (${Object.keys(GROUPS).join(", ")})`); continue; }
    const n = Number(val.replace(/^x/i, ""));
    if (!Number.isFinite(n)) { problems.push(`"${part}" has no number`); continue; }
    if (/^x/i.test(val)) {
      if (name !== "everything") { problems.push(`"${part}": a multiplier (x) works on everything only`); continue; }
      effect.multiplier += n - 1;
    } else {
      for (const s of stats) effect.points[s] = (effect.points[s] ?? 0) + n;
    }
  }
  return { effect, problems };
}

/** The menu from the Concessions tab (header row first). Bad rows are skipped and listed in `problems`; games never stop for them. */
export function menuFromTable(table: string[][]): { menu: Menu; problems: string[] } {
  const problems: string[] = [];
  const rows = table.filter((r) => r.some((c) => (c ?? "").trim() !== ""));
  const head = (rows[0] ?? []).map((h) => h.trim().toLowerCase());
  const col = (n: string): number => head.indexOf(n.toLowerCase());
  const missing = MENU_COLUMNS.filter((c) => col(c) < 0 && c !== "Flavor" && c !== "Eats");
  const fallback = defaultMenu();
  if (missing.length) return { menu: fallback, problems: [`The Concessions tab is missing column(s) ${missing.join(", ")}; the placeholder menu is used`] };
  const items: MenuItem[] = [];
  let tummyAche: MenuItem | undefined;
  rows.slice(1).forEach((r, i) => {
    const cell = (n: string): string => (col(n) < 0 ? "" : (r[col(n)] ?? "").trim());
    const where = `Concessions row ${i + 2} (${cell("Item") || "no name"})`;
    const name = cell("Item");
    if (!name) { problems.push(`${where}: no Item name`); return; }
    const games = Number(cell("Games")), chance = Number(cell("Chance") || "1");
    if (!Number.isInteger(games) || games < 1) { problems.push(`${where}: Games must be a whole number from 1 up`); return; }
    if (!Number.isFinite(chance) || chance < 0) { problems.push(`${where}: Chance must be 0 or more`); return; }
    const { effect, problems: bad } = parseEffects(cell("Effects"));
    if (bad.length) { problems.push(...bad.map((b) => `${where}: ${b}`)); return; }
    const item: MenuItem = { name, emoji: cell("Emoji") || "🍽️", games, chance, effect, flavor: cell("Flavor"), ...(cell("Eats") ? { eats: cell("Eats") } : {}) };
    if (name.toLowerCase() === TUMMY_ACHE.toLowerCase()) tummyAche = { ...item, name: TUMMY_ACHE };
    else if (items.some((x) => x.name.toLowerCase() === name.toLowerCase())) problems.push(`${where}: ${name} is listed twice`);
    else items.push(item);
  });
  if (!tummyAche) { problems.push(`The Concessions tab has no "${TUMMY_ACHE}" row; the placeholder one is used`); tummyAche = fallback.tummyAche; }
  if (!items.some((x) => x.chance > 0)) { problems.push("The Concessions tab has no item with a Chance above 0; the placeholder menu is used"); return { menu: fallback, problems }; }
  return { menu: { items, tummyAche }, problems };
}

export const defaultMenu = (): Menu => {
  const rows = DEFAULT_MENU_ROWS;
  const items: MenuItem[] = [];
  let tummyAche: MenuItem | undefined;
  for (const r of rows.slice(1)) {
    const item: MenuItem = { name: r[0]!, emoji: r[1]!, games: Number(r[2]), chance: Number(r[3]), effect: parseEffects(r[4]!).effect, flavor: r[5]!, ...(r[6] ? { eats: r[6] } : {}) };
    if (item.name === TUMMY_ACHE) tummyAche = item; else items.push(item);
  }
  return { items, tummyAche: tummyAche! };
};

/** "a Hot Dog", "an Ice Pop", "some Peanuts" (a name ending in a single s), unless the item's Eats cell says otherwise. */
export const servingOf = (item: MenuItem): string =>
  item.eats ?? (/[^s]s$/i.test(item.name) ? `some ${item.name}` : `${/^[aeiou]/i.test(item.name) ? "an" : "a"} ${item.name}`);

export const itemOf = (menu: Menu, name: string): MenuItem | undefined =>
  name === TUMMY_ACHE ? menu.tummyAche : menu.items.find((x) => x.name === name);

/** Everything a player's digesting items add up to: points (0-1 scale) and the multiplier change. */
export interface Digesting { points: Partial<Record<StatName, number>>; multiplier: number }

export function digestingOf(meals: readonly Meal[], playerId: string, menu: Menu): Digesting | undefined {
  const mine = meals.filter((m) => m.p === playerId && m.left > 0);
  if (!mine.length) return undefined;
  const out: Digesting = { points: {}, multiplier: 0 };
  for (const m of mine) {
    const it = itemOf(menu, m.item);
    if (!it) continue;
    out.multiplier += it.effect.multiplier;
    for (const [s, n] of Object.entries(it.effect.points)) out.points[s as StatName] = (out.points[s as StatName] ?? 0) + n / CONFIG.statScale;
  }
  return out;
}

/** The teams with every player's digesting items attached (the engine applies them; see modifiers.ts). */
export function fedTeam(team: Team, meals: readonly Meal[], menu: Menu): Team {
  if (!meals.length) return team;
  let changed = false;
  const players = team.players.map((p): Player => {
    const d = digestingOf(meals, p.id, menu);
    if (!d) return p;
    changed = true;
    return { ...p, digesting: d };
  });
  return changed ? { ...team, players } : team;
}

/** Who eats what in one game, decided from the league's seed and the game's key, or undefined for none. */
export function eatOne(seed: string, key: string, playing: string[], meals: readonly Meal[], menu: Menu): Eaten | undefined {
  const rng = makeRng(`${seed}|${key}|concession`);
  if (rng() >= CONFIG.concessions.perGame) return undefined;
  const served = menu.items.filter((x) => x.chance > 0);
  const total = served.reduce((a, x) => a + x.chance, 0);
  if (!playing.length || total <= 0) return undefined;
  const p = playing[Math.floor(rng() * playing.length)]!;
  let roll = rng() * total;
  const item = served.find((x) => (roll -= x.chance) < 0) ?? served[served.length - 1]!;
  const digesting = meals.filter((m) => m.p === p && m.left > 0 && m.item !== item.name).length;
  const chances = CONFIG.concessions.tummyChance;
  const tummy = digesting >= CONFIG.concessions.maxDigesting || rng() < (chances[digesting] ?? 1);
  return { p, item: item.name, emoji: item.emoji, left: tummy ? menu.tummyAche.games : item.games, as: servingOf(item), ...(tummy ? { tummy: 1 as const } : {}) };
}

/**
 * The stomachs after one game: each player who played counts one game off what they were digesting, then the player who ate
 * in this game starts digesting it (or gets a Tummy Ache). Returns a new list.
 */
export function afterGame(meals: readonly Meal[], played: ReadonlySet<string>, eaten: Eaten | undefined, gameKey: string): Meal[] {
  let out = meals.map((m) => (played.has(m.p) ? { ...m, left: m.left - 1 } : m)).filter((m) => m.left > 0);
  if (eaten) {
    if (eaten.tummy) {
      out = out.filter((m) => m.p !== eaten.p);
      out.push({ p: eaten.p, item: TUMMY_ACHE, left: eaten.left, g: gameKey });
    } else {
      out = out.filter((m) => !(m.p === eaten.p && m.item === eaten.item));
      out.push({ p: eaten.p, item: eaten.item, left: eaten.left, g: gameKey });
    }
  }
  return out;
}

/** The feed line. */
export function eatenNote(eaten: Eaten, name: string, menu: Menu): string {
  const what = `${eaten.emoji} ${name} eats ${eaten.as ?? eaten.item}.`;
  return eaten.tummy ? `${what} ${menu.tummyAche.emoji} ${TUMMY_ACHE}!` : what;
}

/**
 * The game's events with the eating put in as an EVENT line, between two plays picked at random (never before the first pitch
 * or after the last out). It changes nothing in the game.
 */
export function withEatingEvent(events: PlayEvent[], note: string, seed: string, key: string): PlayEvent[] {
  if (events.length < 2) return events;
  const rng = makeRng(`${seed}|${key}|concession|when`);
  const at = 1 + Math.floor(rng() * (events.length - 1)); // before events[at]
  const next = events[at]!;
  const ev: PlayEvent = {
    inning: next.inning, half: next.half, outsBefore: next.outsBefore, outsAfter: next.outsBefore, basesBefore: [...next.basesBefore],
    basesAfter: [...next.basesBefore], batterId: next.batterId, pitcherId: next.pitcherId, outcome: "EVENT", note,
    ...((events[at - 1]!.t ?? next.t) !== undefined ? { t: (events[at - 1]!.t ?? next.t)! } : {}),
    scored: [], scoreAfter: { ...(events[at - 1]!.scoreAfter) },
  };
  return [...events.slice(0, at), ev, ...events.slice(at)];
}

/** What the player page shows: each item a player is digesting, with games left. No numbers about attributes. */
export interface PublicDigest { i: string; e: string; left: number; f?: string }

export function publicDigest(meals: readonly Meal[], playerId: string, menu: Menu): PublicDigest[] {
  return meals.filter((m) => m.p === playerId && m.left > 0).map((m) => {
    const it = itemOf(menu, m.item);
    return { i: m.item, e: it?.emoji ?? "🍽️", left: m.left, ...(it?.flavor ? { f: it.flavor } : {}) };
  });
}
