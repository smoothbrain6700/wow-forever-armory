import { SETTINGS_SCHEMA } from "../shared/settings/schema";
import { isCharacterId } from "../shared/armory-url";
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isNumberRecord(value: unknown): value is Record<string, number> {
  if (!isRecord(value)) return false;
  return Object.values(value).every((entry) => typeof entry === "number" && Number.isFinite(entry));
}

export function parseSettings(value: unknown): Record<string, string | number | boolean> | null {
  if (!isRecord(value)) return null;
  const parsed: Record<string, string | number | boolean> = {};
  for (const [key, entry] of Object.entries(value)) {
    const def = SETTINGS_SCHEMA.find((item) => item.key === key && item.scope === "user");
    if (!def) return null;
    if (def.type === "boolean" && typeof entry !== "boolean") return null;
    if (def.type === "number" && (typeof entry !== "number" || !Number.isFinite(entry))) return null;
    if ((def.type === "string" || def.type === "color" || def.type === "enum") && typeof entry !== "string") return null;
    if (def.type === "enum" && def.options && !def.options.some((option) => option.value === entry)) return null;
    parsed[key] = entry as string | number | boolean;
  }
  return parsed;
}

function parseUpgradeList(value: unknown): UpgradeList | null {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.revision !== "number") return null;
  if (!Array.isArray(value.tiers) || !Array.isArray(value.entries)) return null;
  for (const tier of value.tiers) {
    if (!isRecord(tier) || typeof tier.id !== "string" || typeof tier.label !== "string" || typeof tier.order !== "number") return null;
  }
  for (const entry of value.entries) {
    if (!isRecord(entry) || typeof entry.id !== "string" || typeof entry.itemId !== "number" || typeof entry.tierId !== "string" || typeof entry.rank !== "number") return null;
  }
  return value as unknown as UpgradeList;
}

function parseGear(value: unknown): GearMap | null {
  if (!isRecord(value)) return null;
  for (const piece of Object.values(value)) {
    if (piece == null) continue;
    if (!isRecord(piece) || typeof piece.itemId !== "number" || typeof piece.displayName !== "string") return null;
  }
  return value as GearMap;
}

export function parseCharacterLocal(value: unknown): CharacterLocal | null {
  if (!isRecord(value)) return null;
  if (value.displayName != null && typeof value.displayName !== "string") return null;
  if (value.statProfileId != null && typeof value.statProfileId !== "string") return null;
  if (value.comparisonPreference != null && typeof value.comparisonPreference !== "string") return null;
  if (value.weightOverrides != null && !isNumberRecord(value.weightOverrides)) return null;
  let upgrades: UpgradeList | undefined;
  if (value.upgrades != null) {
    const parsed = parseUpgradeList(value.upgrades);
    if (!parsed) return null;
    upgrades = parsed;
  }
  let gear: GearMap | undefined;
  if (value.gear != null) {
    const parsed = parseGear(value.gear);
    if (!parsed) return null;
    gear = parsed;
  }
  return {
    displayName: typeof value.displayName === "string" ? value.displayName.slice(0, 24) : undefined,
    statProfileId: typeof value.statProfileId === "string" ? value.statProfileId : null,
    weightOverrides: isNumberRecord(value.weightOverrides) ? value.weightOverrides : {},
    comparisonPreference: typeof value.comparisonPreference === "string" ? value.comparisonPreference : "auto",
    upgrades,
    gear,
  };
}

export function parseLocalExport(value: unknown): LocalExport | null {
  if (!isRecord(value) || value.version !== 1) return null;
  const settings = parseSettings(value.settings);
  if (!settings || !isRecord(value.characters)) return null;
  const characters: Record<string, CharacterLocal> = {};
  for (const [id, local] of Object.entries(value.characters)) {
    if (!isCharacterId(id)) return null;
    const parsed = parseCharacterLocal(local);
    if (!parsed) return null;
    characters[id] = parsed;
  }
  if (value.lastCharacterId != null && (typeof value.lastCharacterId !== "string" || (value.lastCharacterId !== "" && !isCharacterId(value.lastCharacterId)))) return null;
  return {
    version: 1,
    settings,
    characters,
    lastCharacterId: typeof value.lastCharacterId === "string" ? value.lastCharacterId : undefined,
  };
}
