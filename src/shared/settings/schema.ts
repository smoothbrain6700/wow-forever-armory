export type SettingType = "boolean" | "number" | "string" | "enum" | "color";
export type SettingScope = "user" | "character" | "site";
export type SettingSection = "basic" | "advanced" | "admin";

export interface SettingDef {
  key: string;
  type: SettingType;
  default: string | number | boolean;
  label: string;
  section: SettingSection;
  scope: SettingScope;
  options?: { value: string; label: string }[];
  min?: number;
  max?: number;
  adminOnly?: boolean;
}

export const SETTINGS_SCHEMA_VERSION = 1;

export const SETTINGS_SCHEMA: SettingDef[] = [
  { key: "themeAccent", type: "color", default: "#c8a24a", label: "Theme accent", section: "basic", scope: "user" },
  { key: "compactMode", type: "boolean", default: false, label: "Compact mode", section: "basic", scope: "user" },
  { key: "tooltipTrigger", type: "enum", default: "hover", label: "Tooltip trigger", section: "basic", scope: "user", options: [{ value: "hover", label: "Hover" }, { value: "click", label: "Click" }] },
  { key: "showStatDeltas", type: "boolean", default: true, label: "Show stat deltas", section: "basic", scope: "user" },
  { key: "showScoreDeltas", type: "boolean", default: true, label: "Show score deltas", section: "basic", scope: "user" },
  { key: "showObtained", type: "boolean", default: false, label: "Show obtained items", section: "basic", scope: "user" },
  { key: "showHidden", type: "boolean", default: false, label: "Show hidden items", section: "basic", scope: "user" },
  { key: "defaultCharacterId", type: "string", default: "", label: "Default character", section: "basic", scope: "user" },
  { key: "includeSetBonuses", type: "boolean", default: true, label: "Include set bonuses in comparisons", section: "advanced", scope: "user" },
  { key: "includeEnchants", type: "boolean", default: false, label: "Include enchant loss in deltas", section: "advanced", scope: "user" },
  { key: "showSellPrice", type: "boolean", default: true, label: "Show sell price", section: "advanced", scope: "user" },
  { key: "iconSize", type: "number", default: 44, label: "Icon size", section: "advanced", scope: "user", min: 44, max: 72 },
  { key: "dataSourceMode", type: "enum", default: "auto", label: "Data source mode", section: "advanced", scope: "user", options: [
    { value: "auto", label: "Automatic" },
    { value: "blizzard", label: "Blizzard API" },
    { value: "armory", label: "Armory page" },
    { value: "snapshot", label: "Saved snapshot" },
  ] },
  { key: "tooltipProvider", type: "enum", default: "local", label: "Tooltip provider", section: "advanced", scope: "user", options: [{ value: "local", label: "Local" }, { value: "wowhead", label: "Wowhead" }] },
  { key: "autoRefreshOnOpen", type: "boolean", default: true, label: "Refresh stale characters when opened", section: "advanced", scope: "user" },
  { key: "comparisonPreference", type: "enum", default: "auto", label: "Comparison preference", section: "advanced", scope: "character", options: [{ value: "auto", label: "Automatic" }, { value: "score", label: "Highest score" }] },
  { key: "allowAdminViewFriendSpaces", type: "boolean", default: false, label: "Allow admin to view friend spaces", section: "admin", scope: "site", adminOnly: true },
  { key: "itemCacheTtlDays", type: "number", default: 7, label: "Shared item cache TTL (days)", section: "admin", scope: "site", adminOnly: true, min: 1, max: 30 },
  { key: "snapshotRetention", type: "number", default: 20, label: "Snapshot retention", section: "admin", scope: "site", adminOnly: true, min: 2, max: 50 },
  { key: "redeemPerIp", type: "number", default: 10, label: "Sign-in attempts per IP", section: "admin", scope: "site", adminOnly: true, min: 3, max: 30 },
  { key: "redeemGlobal", type: "number", default: 100, label: "Global failed sign-in attempts", section: "admin", scope: "site", adminOnly: true, min: 20, max: 500 },
  { key: "redeemWindowMinutes", type: "number", default: 15, label: "Sign-in limit window (minutes)", section: "admin", scope: "site", adminOnly: true, min: 5, max: 60 },
];

export function settingsForScope(scope: SettingScope, role: "admin" | "member"): SettingDef[] {
  return SETTINGS_SCHEMA.filter((entry) => entry.scope === scope && (!entry.adminOnly || role === "admin"));
}
