// Example league data. Team names are yours; the players are neutral placeholders with random attributes.
// None of the players have any boons or banes yet, so those do nothing until you add them.

import { makeRng } from "../rng.js";
import { ORIENTATION_KEYS, type Park, type Player, type Team } from "../types.js";

/**
 * `id` is the team's key in the saved league data and never changes mid-season. `code` is the tricode shown to people when it
 * differs from the id. `aliases` are former names the Command Center's Team column still accepts.
 */
export const EXAMPLE_TEAMS: { id: string; name: string; code?: string; aliases?: string[] }[] = [
  { id: "PHI", name: "Philadelphia Fusion" },
  { id: "NYXL", name: "New York Excelsior" },
  { id: "FLA", name: "Florida Mutineers", aliases: ["MIA", "Miami Mutineers"] },
  { id: "MIN", name: "Minnesota Rokkr" },
  { id: "ATL", name: "Atlanta Reign" },
  { id: "CHI", name: "Chicago Huntsmen" },
  { id: "LAV", name: "Los Angeles Valiant" },
  { id: "LAG", name: "Los Angeles Gladiators" },
  { id: "DAL", name: "Dallas Fuel" },
  { id: "TOR", name: "Toronto Ultra" },
  { id: "SEA", name: "Seattle Surge" },
  { id: "HOU", name: "Houston Outlaws" },
  { id: "BOS", name: "Boston Uprising" },
  { id: "LV", name: "Las Vegas Eternal" },
  { id: "WAS", name: "Washington Justice" },
  { id: "SFS", name: "San Francisco Shock" },
  { id: "SLC", name: "Salt Lake City Supernova" },
  { id: "CLE", name: "Cleveland Centurions" },
  { id: "DEN", name: "Denver Titans" },
  { id: "SC", name: "Space Coast Voyagers" },
];

export function makeSampleTeam(
  id: string,
  name: string,
  park: Park,
  seed: string,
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
    park,
    players: [...position, ...starters, ...relievers],
    lineup: position.map((p) => p.id),
    rotation: starters.map((p) => p.id),
    bullpen: relievers.map((p) => p.id),
  };
}

/**
 * The first n example teams (there are 20). Beyond 20, generic "Team n" entries are added. Parks cycle through the eight directions.
 */
export function makeSampleLeague(n: number, seed = "sample"): Team[] {
  return Array.from({ length: n }, (_, i) => {
    const t = EXAMPLE_TEAMS[i] ?? { id: `T${i + 1}`, name: `Team ${i + 1}` };
    return makeSampleTeam(
      t.id,
      t.name,
      { name: `${t.name} Park`, orientation: ORIENTATION_KEYS[i % ORIENTATION_KEYS.length]! },
      `${seed}-${t.id}`,
    );
  });
}

const SAMPLE = makeSampleLeague(2);
export const SAMPLE_AWAY = SAMPLE[0]!;
export const SAMPLE_HOME = SAMPLE[1]!;
