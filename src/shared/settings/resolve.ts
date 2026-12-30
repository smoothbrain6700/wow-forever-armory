import { SETTINGS_SCHEMA, type SettingDef } from "./schema";

export type SettingsMap = Record<string, string | number | boolean>;

export function defaultSettings(scope?: SettingDef["scope"]): SettingsMap {
  const out: SettingsMap = {};
  for (const entry of SETTINGS_SCHEMA) {
    if (scope && entry.scope !== scope) continue;
    out[entry.key] = entry.default;
  }
  return out;
}

export function validateSetting(entry: SettingDef, value: unknown): string | number | boolean {
  if (entry.type === "boolean") {
    if (typeof value !== "boolean") throw new Error(`${entry.label} must be true or false`);
    return value;
  }
  if (entry.type === "number") {
    const num = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(num)) throw new Error(`${entry.label} must be a number`);
    if (entry.min !== undefined && num < entry.min) throw new Error(`${entry.label} must be at least ${entry.min}`);
    if (entry.max !== undefined && num > entry.max) throw new Error(`${entry.label} must be at most ${entry.max}`);
    return num;
  }
  if (typeof value !== "string") throw new Error(`${entry.label} must be text`);
  if (entry.type === "enum" && entry.options && !entry.options.some((option) => option.value === value)) {
    throw new Error(`${entry.label} has an unsupported value`);
  }
  if (entry.type === "color" && !/^#[0-9a-fA-F]{6}$/.test(value)) {
    throw new Error(`${entry.label} must be a hex color`);
  }
  if (value.length > 200) throw new Error(`${entry.label} is too long`);
  return value;
}

export function resolveSettings(defaults: SettingsMap, stored: unknown): SettingsMap {
  const base = { ...defaults };
  if (!stored || typeof stored !== "object") return base;
  const record = stored as Record<string, unknown>;
  for (const entry of SETTINGS_SCHEMA) {
    if (!(entry.key in record)) continue;
    try {
      base[entry.key] = validateSetting(entry, record[entry.key]);
    } catch {
      base[entry.key] = defaults[entry.key] ?? entry.default;
    }
  }
  return base;
}

export function applySettingsPatch(current: SettingsMap, patch: unknown, allowed: SettingDef[]): SettingsMap {
  if (!patch || typeof patch !== "object") throw new Error("Settings patch must be an object");
  const next = { ...current };
  for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
    const entry = allowed.find((item) => item.key === key);
    if (!entry) throw new Error(`Unknown setting: ${key}`);
    next[key] = validateSetting(entry, value);
  }
  return next;
}
