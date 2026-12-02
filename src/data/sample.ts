// Example league data. Team names are yours; the players are neutral placeholders with random attributes.
// None of the players have any boons or banes yet, so those do nothing until you add them.
// The conference and division labels below are a TEST SETUP (neutral names) - swap in your own.

import { makeRng } from "../rng.js";
import { ORIENTATION_KEYS, type Park, type Player, type Team } from "../types.js";

export interface Group {
  conference: string;
  division: string;
}

export const EXAMPLE_TEAMS: { id: string; name: string; group: Group }[] = [
  { id: "PHI", name: "Philadelphia Fusion", group: { conference: "A", division: "A1" } },
  { id: "NYE", name: "New York Excelsior", group: { conference: "A", division: "A1" } },
  { id: "MIA", name: "Miami Mutineers", group: { conference: "A", division: "A2" } },
  { id: "MIN", name: "Minnesota Rokkr", group: { conference: "B", division: "B2" } },
  { id: "ATL", name: "Atlanta Reign", group: { conference: "A", division: "A2" } },
  { id: "CHI", name: "Chicago Huntsmen", group: { conference: "A", division: "A2" } },
  { id: "LAV", name: "Los Angeles Valiant", group: { conference: "B", division: "B1" } },
  { id: "LAG", name: "Los Angeles Gladiators", group: { conference: "B", division: "B1" } },
  { id: "DAL", name: "Dallas Fuel", group: { conference: "B", division: "B2" } },
  { id: "TOR", name: "Toronto Ultra", group: { conference: "A", division: "A1" } },
  { id: "SEA", name: "Seattle Surge", group: { conference: "B", division: "B1" } },
  { id: "HOU", name: "Houston Outlaws", group: { conference: "B", division: "B2" } },
  { id: "BOS", name: "Boston Uprising", group: { conference: "A", division: "A1" } },
  { id: "LVE", name: "Las Vegas Eternal", group: { conference: "B", division: "B1" } },
  { id: "WAS", name: "Washington Justice", group: { conference: "A", division: "A1" } },
  { id: "SFS", name: "San Francisco Shock", group: { conference: "B", division: "B1" } },
  { id: "SLC", name: "Salt Lake City Supernova", group: { conference: "B", division: "B2" } },
  { id: "CLE", name: "Cleveland Centurions", group: { conference: "A", division: "A2" } },
  { id: "DEN", name: "Denver Titans", group: { conference: "B", division: "B2" } },
  { id: "SCV", name: "Space Coast Voyagers", group: { conference: "A", division: "A2" } },
];

export function makeSampleTeam(
  id: string,
  name: string,
  park: Park,
  seed: string,
  group: Group = { conference: "A", division: "A1" },
): Team {
  const rng = makeRng(seed);
  // Placeholder attributes only, random within a range per group. Replace with your own players.
  const roll = (lo: number, hi: number) => Math.round((lo + rng() * (hi - lo)) * 100) / 100;

  const mk = (key: string, kind: "pos" | "pitcher"): Player => {
    const [bat, pit] = kind === "pos" ? ([[0.3, 0.8], [0.1, 0.4]] as const) : ([[0.2, 0.5], [0.4, 0.9]] as const);
    const g = (range: readonly [number, number]) => roll(range[0], range[1]);
    return {
      id: `${id}-${key}`,
      name: `${id} ${key}`,
      stats: {
        buoyancy: g(bat), divinity: g(bat), martyrdom: g(bat), moxie: g(bat), musclitude: g(bat), patheticism: roll(0.2, 0.7), thwackability: g(bat), tragicness: roll(0.1, 0.6),
        coldness: g(pit), overpowerment: g(pit), ruthlessness: g(pit), shakespearianism: g(pit), suppression: g(pit), unthwackability: g(pit),
        baseThirst: roll(0.3, 0.8), continuation: roll(0.3, 0.8), groundFriction: roll(0.3, 0.8), indulgence: roll(0.3, 0.8), laserlikeness: roll(0.3, 0.8),
        anticapitalism: roll(0.3, 0.8), chasiness: roll(0.3, 0.8), omniscience: roll(0.3, 0.8), tenaciousness: roll(0.3, 0.8), watchfulness: roll(0.3, 0.8),
        pressurization: roll(0, 1), cinnamon: roll(0, 1),
      },
      boons: {},
      banes: {},
    };
  };

  const position = Array.from({ length: 8 }, (_, i) => mk(`P${i + 1}`, "pos"));
  const starters = Array.from({ length: 5 }, (_, i) => mk(`SP${i + 1}`, "pitcher"));
  const relievers = Array.from({ length: 5 }, (_, i) => mk(`RP${i + 1}`, "pitcher"));

  return {
    id,
    name,
    conference: group.conference,
    division: group.division,
    park,
    players: [...position, ...starters, ...relievers],
    lineup: position.map((p) => p.id),
    rotation: starters.map((p) => p.id),
    bullpen: relievers.map((p) => p.id),
  };
}

/**
 * The first n example teams (there are 20). Beyond 12, generic "Team n" entries are added, alternating
 * conferences. Parks cycle through the eight directions.
 */
export function makeSampleLeague(n: number, seed = "sample"): Team[] {
  return Array.from({ length: n }, (_, i) => {
    const conf = i % 2 === 0 ? "A" : "B";
    const t =
      EXAMPLE_TEAMS[i] ??
      { id: `T${i + 1}`, name: `Team ${i + 1}`, group: { conference: conf, division: `${conf}${(Math.floor(i / 2) % 2) + 1}` } };
    return makeSampleTeam(
      t.id,
      t.name,
      { name: `${t.name} Park`, orientation: ORIENTATION_KEYS[i % ORIENTATION_KEYS.length]! },
      `${seed}-${t.id}`,
      t.group,
    );
  });
}

const SAMPLE = makeSampleLeague(2);
export const SAMPLE_AWAY = SAMPLE[0]!;
export const SAMPLE_HOME = SAMPLE[1]!;
