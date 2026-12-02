// Loads the real player CSV and deals players onto the example teams at random (seeded, so it is repeatable).
// Columns: Name; the 26 Blaseball attributes (see STAT_NAMES), entered as whole numbers 0..100; then one boon and one
// bane for each of six categories: Direction (north..north-west), Day (Monday..Sunday), Date (0..9, the last digit
// of the day of the month), Zodiac (Aries..Pisces), Time (dawn, morning, noon, afternoon,
// night) and Location (home, away). Headers look like "Direction-boon" / "Direction-bane". A blank cell
// means no pick in that category. Each boon that matches the game adds 0.1 to the multiplier, each bane takes 0.1 off.

import { CONFIG } from "../config.js";
import { readFileSync } from "node:fs";
import { makeRng, type Rng } from "../rng.js";
import { EXAMPLE_TEAMS } from "./sample.js";
import { FIELD_POSITIONS, ORIENTATION_KEYS, STAT_NAMES, type FactorName, type Picks, type Player, type Team } from "../types.js";
import { FACTOR_KEYS } from "../types.js";

const DAY_NAMES: Record<string, string> = { monday: "mon", tuesday: "tue", wednesday: "wed", thursday: "thu", friday: "fri", saturday: "sat", sunday: "sun" };
const DIR_NAMES: Record<string, string> = { north: "N", "north-east": "NE", east: "E", "south-east": "SE", south: "S", "south-west": "SW", west: "W", "north-west": "NW" };

/** CSV category prefix (lowercase) -> the factor it is matched against. */
const CATEGORIES: Record<string, FactorName> = {
  direction: "parkOrientation", day: "dayOfWeek", date: "dateDigit", zodiac: "zodiac", time: "timeOfDay", location: "location",
};

/** Turn a CSV cell into the internal key for that category, or throw with a message naming the player. */
function pickKey(factor: FactorName, raw: string, who: string, column: string): string {
  const v = raw.trim().toLowerCase();
  const key = factor === "parkOrientation" ? DIR_NAMES[v] : factor === "dayOfWeek" ? DAY_NAMES[v] : v;
  if (key === undefined || !FACTOR_KEYS[factor].includes(key)) {
    throw new Error(`${who}: "${raw}" is not a valid value for ${column}`);
  }
  return key;
}

export function splitLine(line: string): string[] {
  const out: string[] = [];
  let cur = "", q = false;
  for (const ch of line) {
    if (ch === '"') q = !q;
    else if (ch === "," && !q) { out.push(cur); cur = ""; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

export function parsePlayers(csvPath: string): Player[] {
  const lines = readFileSync(csvPath, "utf8").split(/\r?\n/).filter((l) => l.trim());
  const header = splitLine(lines[0]!).map((h) => h.trim().toLowerCase());
  const col = (name: string) => header.indexOf(name);
  const nameCol = col("name");
  if (nameCol < 0) throw new Error('CSV needs a "Name" column');
  const statCol = (s: string) => col(s.toLowerCase());
  const missing = STAT_NAMES.filter((s) => statCol(s) < 0);
  if (missing.length) throw new Error(`CSV is missing attribute column(s): ${missing.join(", ")}`);

  const seen = new Set<string>();
  return lines.slice(1).map((line, n) => {
    const cells = splitLine(line);
    const name = cells[nameCol]!.trim();
    if (seen.has(name)) throw new Error(`duplicate player name "${name}" (row ${n + 2})`);
    seen.add(name);
    const boons: Picks = {};
    const banes: Picks = {};
    header.forEach((h, i) => {
      const m = /^(direction|day|date|zodiac|time|location)-(boon|bane)$/.exec(h);
      if (!m) return;
      const raw = cells[i];
      if (raw === undefined || raw.trim() === "") return;
      const factor = CATEGORIES[m[1]!]!;
      (m[2] === "boon" ? boons : banes)[factor] = pickKey(factor, raw, name, h);
    });
    return {
      id: `p${String(n + 1).padStart(3, "0")}`,
      name,
      stats: Object.fromEntries(
        STAT_NAMES.map((s) => {
          const raw = Number(cells[statCol(s)]);
          if (!Number.isFinite(raw) || raw < 0 || raw > CONFIG.statScale)
            throw new Error(`${name}: ${s} must be a number from 0 to ${CONFIG.statScale} (got "${cells[statCol(s)]}")`);
          return [s, raw / CONFIG.statScale];
        }),
      ) as Player["stats"],
      boons,
      banes,
    };
  });
}

function shuffle<T>(a: T[], rng: Rng): T[] {
  const r = [...a];
  for (let i = r.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [r[i], r[j]] = [r[j]!, r[i]!];
  }
  return r;
}

export interface Deal { teams: Team[]; unassigned: Player[]; roles: Map<string, string> }

/** Deals the players evenly across the example teams, then picks 8 lineup / 5 rotation / 5 bullpen at random; the rest are bench. */
export function dealPlayers(players: Player[], seed = "deal", nTeams = EXAMPLE_TEAMS.length): Deal {
  const rng = makeRng(`${seed}-deal`);
  const per = Math.floor(players.length / nTeams);
  if (per < 18) throw new Error(`need at least ${18 * nTeams} players for ${nTeams} teams, got ${players.length}`);
  const deck = shuffle(players, rng);
  const roles = new Map<string, string>();
  const teams = EXAMPLE_TEAMS.slice(0, nTeams).map((t, i) => {
    const roster = deck.slice(i * per, (i + 1) * per);
    const lineup = roster.slice(0, 8), rotation = roster.slice(8, 13), bullpen = roster.slice(13, 18);
    const spots = shuffle([...FIELD_POSITIONS], rng);
    const positions = Object.fromEntries(lineup.map((p, k) => [p.id, spots[k]!]));
    lineup.forEach((p) => roles.set(p.id, positions[p.id]!));
    rotation.forEach((p) => roles.set(p.id, "starter"));
    bullpen.forEach((p) => roles.set(p.id, "reliever"));
    roster.slice(18).forEach((p) => roles.set(p.id, "bench"));
    return {
      id: t.id, name: t.name, conference: t.group.conference, division: t.group.division,
      park: { name: `${t.name} Park`, orientation: ORIENTATION_KEYS[i % ORIENTATION_KEYS.length]! },
      players: roster, positions, lineup: lineup.map((p) => p.id), rotation: rotation.map((p) => p.id), bullpen: bullpen.map((p) => p.id),
    } satisfies Team;
  });
  const unassigned = deck.slice(per * nTeams);
  unassigned.forEach((p) => roles.set(p.id, "free agent"));
  return { teams, unassigned, roles };
}
