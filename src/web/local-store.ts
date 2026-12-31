import { SETTINGS_SCHEMA } from "../shared/settings/schema";
import type { GearMap, UpgradeList } from "../shared/types";

export interface CharacterLocal {
  displayName?: string;
  statProfileId: string | null;
  weightOverrides: Record<string, number>;
  comparisonPreference: string;
  upgrades?: UpgradeList;
  gear?: GearMap;
}

export interface LocalExport {
  version: 1;
  settings: Record<string, string | number | boolean>;
  characters: Record<string, CharacterLocal>;
  lastCharacterId?: string;
}

const SETTINGS_KEY = "wfa:settings";
const LAST_KEY = "wfa-character";

function characterKey(id: string): string {
  return `wfa:character:${id}`;
}

export function defaultSettings(): Record<string, string | number | boolean> {
  const settings: Record<string, string | number | boolean> = {};
  for (const entry of SETTINGS_SCHEMA) {
    if (entry.scope === "user") settings[entry.key] = entry.default;
  }
  return settings;
}

export function emptyCharacterLocal(): CharacterLocal {
  return { statProfileId: null, weightOverrides: {}, comparisonPreference: "auto" };
}

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function loadSettings(): Record<string, string | number | boolean> {
  return { ...defaultSettings(), ...(readJson<Record<string, string | number | boolean>>(SETTINGS_KEY) ?? {}) };
}

export function saveSettings(settings: Record<string, string | number | boolean>): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

export function loadCharacterLocal(id: string): CharacterLocal {
  const stored = readJson<CharacterLocal>(characterKey(id));
  return { ...emptyCharacterLocal(), ...(stored ?? {}), weightOverrides: stored?.weightOverrides ?? {} };
}

export function saveCharacterLocal(id: string, value: CharacterLocal): void {
  localStorage.setItem(characterKey(id), JSON.stringify(value));
}

export function loadLastCharacterId(): string {
  return localStorage.getItem(LAST_KEY) || "";
}

export function saveLastCharacterId(id: string): void {
  localStorage.setItem(LAST_KEY, id);
}

export function exportLocalData(characterIds: string[]): LocalExport {
  const characters: Record<string, CharacterLocal> = {};
  for (const id of characterIds) characters[id] = loadCharacterLocal(id);
  return {
    version: 1,
    settings: loadSettings(),
    characters,
    lastCharacterId: loadLastCharacterId() || undefined,
  };
}

export function importLocalData(value: unknown): LocalExport {
  if (!value || typeof value !== "object") throw new Error("Import file is not valid JSON data.");
  const data = value as Partial<LocalExport>;
  if (data.version !== 1 || !data.settings || !data.characters || typeof data.characters !== "object") {
    throw new Error("Import file is missing armory settings.");
  }
  saveSettings({ ...defaultSettings(), ...data.settings });
  for (const [id, local] of Object.entries(data.characters)) {
    if (!local || typeof local !== "object") continue;
    saveCharacterLocal(id, { ...emptyCharacterLocal(), ...local, weightOverrides: local.weightOverrides ?? {} });
  }
  if (data.lastCharacterId) saveLastCharacterId(data.lastCharacterId);
  return {
    version: 1,
    settings: loadSettings(),
    characters: data.characters,
    lastCharacterId: data.lastCharacterId,
  };
}

export function resetLocalData(characterIds: string[]): void {
  localStorage.removeItem(SETTINGS_KEY);
  localStorage.removeItem(LAST_KEY);
  for (const id of characterIds) localStorage.removeItem(characterKey(id));
}
