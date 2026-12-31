import { SETTINGS_SCHEMA } from "../shared/settings/schema";
import { parseCharacterLocal, parseLocalExport, parseSettings, type CharacterLocal, type LocalExport } from "./local-schema";

export type { CharacterLocal, LocalExport };

export interface SaveResult {
  ok: boolean;
  message?: string;
}

const SETTINGS_KEY = "wfa:settings";
const LAST_KEY = "wfa-character";
const memory = new Map<string, string>();

let memoryOnly = false;
let unavailable = false;
let resetNotice = false;
let lastSaveError: string | null = null;

function characterKey(id: string): string {
  return `wfa:character:${id}`;
}

function isSecurityError(error: unknown): boolean {
  return error instanceof DOMException ? error.name === "SecurityError" : error instanceof Error && /security|denied|unsafe/i.test(error.message);
}

function isQuotaError(error: unknown): boolean {
  return error instanceof DOMException ? error.name === "QuotaExceededError" || error.name === "NS_ERROR_DOM_QUOTA_REACHED" : error instanceof Error && /quota/i.test(error.name + error.message);
}

function browserStorage(): Storage | null {
  if (memoryOnly) return null;
  try {
    const storage = globalThis.localStorage;
    storage.getItem(SETTINGS_KEY);
    return storage;
  } catch (error) {
    if (isSecurityError(error) || error instanceof Error) {
      memoryOnly = true;
      unavailable = true;
    }
    return null;
  }
}

function readRaw(key: string): string | null {
  const storage = browserStorage();
  if (!storage) return memory.get(key) ?? null;
  try {
    return storage.getItem(key);
  } catch (error) {
    if (isSecurityError(error)) {
      memoryOnly = true;
      unavailable = true;
      return memory.get(key) ?? null;
    }
    return null;
  }
}

function writeRaw(key: string, value: string): SaveResult {
  const storage = browserStorage();
  if (!storage) {
    memory.set(key, value);
    return { ok: true };
  }
  try {
    storage.setItem(key, value);
    memory.set(key, value);
    lastSaveError = null;
    return { ok: true };
  } catch (error) {
    if (isQuotaError(error)) {
      lastSaveError = "Browser storage is full. This change was not saved.";
      return { ok: false, message: lastSaveError };
    }
    if (isSecurityError(error)) {
      memoryOnly = true;
      unavailable = true;
      memory.set(key, value);
      return { ok: true };
    }
    lastSaveError = "This change could not be saved.";
    return { ok: false, message: lastSaveError };
  }
}

function removeRaw(key: string): void {
  memory.delete(key);
  const storage = browserStorage();
  if (!storage) return;
  try {
    storage.removeItem(key);
  } catch {
    memoryOnly = true;
    unavailable = true;
  }
}

function readJson(key: string): unknown {
  const raw = readRaw(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    resetNotice = true;
    removeRaw(key);
    return null;
  }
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

export function storageBanner(): string | null {
  if (unavailable) return "Settings won't be saved in this browser.";
  if (resetNotice) return "Saved settings were reset because the stored data was invalid.";
  return null;
}

export function clearStorageBanner(): void {
  lastSaveError = null;
}

export function loadSettings(): Record<string, string | number | boolean> {
  const stored = readJson(SETTINGS_KEY);
  if (stored == null) return defaultSettings();
  const parsed = parseSettings(stored);
  if (!parsed) {
    resetNotice = true;
    removeRaw(SETTINGS_KEY);
    return defaultSettings();
  }
  return { ...defaultSettings(), ...parsed };
}

export function saveSettings(settings: Record<string, string | number | boolean>): SaveResult {
  const parsed = parseSettings(settings);
  if (!parsed) return { ok: false, message: "Settings could not be saved." };
  return writeRaw(SETTINGS_KEY, JSON.stringify({ ...defaultSettings(), ...parsed }));
}

export function loadCharacterLocal(id: string): CharacterLocal {
  const stored = readJson(characterKey(id));
  if (stored == null) return emptyCharacterLocal();
  const parsed = parseCharacterLocal(stored);
  if (!parsed) {
    resetNotice = true;
    removeRaw(characterKey(id));
    return emptyCharacterLocal();
  }
  return parsed;
}

export function saveCharacterLocal(id: string, value: CharacterLocal): SaveResult {
  const parsed = parseCharacterLocal(value);
  if (!parsed) return { ok: false, message: "Character settings could not be saved." };
  return writeRaw(characterKey(id), JSON.stringify(parsed));
}

export function loadLastCharacterId(): string {
  return readRaw(LAST_KEY) || "";
}

export function saveLastCharacterId(id: string): SaveResult {
  return writeRaw(LAST_KEY, id);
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
  const parsed = parseLocalExport(value);
  if (!parsed) throw new Error("Import file is not valid armory data.");
  const settingsResult = saveSettings({ ...defaultSettings(), ...parsed.settings });
  if (!settingsResult.ok) throw new Error(settingsResult.message || "Import could not be saved.");
  for (const [id, local] of Object.entries(parsed.characters)) {
    const saved = saveCharacterLocal(id, local);
    if (!saved.ok) throw new Error(saved.message || "Import could not be saved.");
  }
  if (parsed.lastCharacterId) saveLastCharacterId(parsed.lastCharacterId);
  return {
    version: 1,
    settings: loadSettings(),
    characters: parsed.characters,
    lastCharacterId: parsed.lastCharacterId,
  };
}

export function resetLocalData(characterIds: string[]): void {
  removeRaw(SETTINGS_KEY);
  removeRaw(LAST_KEY);
  for (const id of characterIds) removeRaw(characterKey(id));
  resetNotice = false;
  lastSaveError = null;
}

export function resetStorageForTests(): void {
  memory.clear();
  memoryOnly = false;
  unavailable = false;
  resetNotice = false;
  lastSaveError = null;
}
