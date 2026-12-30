import profilesFile from "../../../data/stat-profiles.json" with { type: "json" };
import classesFile from "../../../data/classes.json" with { type: "json" };
import type { StatMap, StatProfile } from "../types";

const profiles = profilesFile.profiles as unknown as StatProfile[];

export function listProfiles(): StatProfile[] {
  return profiles;
}

export function listClasses() {
  return classesFile.classes;
}

export function resolveProfile(classId: string, specId: string, overrides?: StatMap | null, profileId?: string | null): StatProfile {
  const chosen = (profileId && profiles.find((profile) => profile.id === profileId))
    || profiles.find((profile) => profile.classId === classId && profile.specId === specId)
    || profiles.find((profile) => profile.id === "generic")!;
  if (!overrides || Object.keys(overrides).length === 0) return chosen;
  return { ...chosen, weights: { ...chosen.weights, ...overrides } };
}

export function classById(classId: string) {
  return classesFile.classes.find((entry) => entry.id === classId) ?? null;
}

export function defaultSpecFromTalents(classId: string, talents: { specId: string; points: number }[]): string {
  const klass = classById(classId);
  const fallback = klass?.defaultSpec ?? "generic";
  if (!talents.length) return fallback;
  const max = Math.max(...talents.map((talent) => talent.points));
  const leaders = talents.filter((talent) => talent.points === max);
  if (leaders.length === 1) return leaders[0]!.specId;
  return leaders.some((talent) => talent.specId === fallback) ? fallback : leaders[0]!.specId;
}
