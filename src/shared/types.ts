export const CANONICAL_SLOTS = [
  "head", "neck", "shoulder", "back", "chest", "shirt", "tabard", "wrist",
  "hands", "waist", "legs", "feet", "finger1", "finger2", "trinket1", "trinket2",
  "mainHand", "offHand", "ranged",
] as const;

export type SlotId = (typeof CANONICAL_SLOTS)[number];

export type StatMap = Record<string, number>;

export interface ItemSource {
  type: string;
  name: string;
  dropChance?: number | null;
  url?: string | null;
  npcId?: number | null;
  questId?: number | null;
  objectId?: number | null;
  zoneId?: number | null;
  zoneName?: string | null;
  wing?: string | null;
  bossOrder?: number | null;
}

export interface ItemEffect {
  kind: "equip" | "use" | "chance" | "other";
  text: string;
}

export interface WeaponInfo {
  minDamage: number;
  maxDamage: number;
  school: string;
  speed: number;
  dps: number;
}

export interface ItemDef {
  id: number;
  game: "forever";
  locale: "enUS";
  name: string;
  quality: number;
  icon: string;
  itemLevel: number | null;
  requiredLevel: number | null;
  binding: string | null;
  unique: string | null;
  inventoryType: string | null;
  allowedSlots: SlotId[];
  itemClass: string | null;
  subclass: string | null;
  allowedClasses: string[];
  allowedFactions: string[];
  armor: number | null;
  stats: StatMap;
  weapon: WeaponInfo | null;
  effects: ItemEffect[];
  setId: number | null;
  durabilityMax: number | null;
  sellPriceCopper: number | null;
  description: string | null;
  displayId?: number | null;
  sources: ItemSource[];
  extraLines: string[];
  randomEnchantment: boolean;
  provenance: { provider: string; url: string; fetchedAt: string };
  warnings?: string[];
}

export interface ItemVariant {
  suffixName: string | null;
  rand: number | null;
  bonusIds: number[];
  resolvedItemKey: string | null;
  manualAddedStats: StatMap | null;
}

export interface Enchantment {
  id: number | null;
  text: string;
  stats: StatMap | null;
}

export interface EquippedItem {
  itemId: number;
  displayName: string;
  variant: ItemVariant | null;
  enchantments: Enchantment[];
  durability: { current: number; max: number } | null;
  instanceOverrides: {
    effects?: ItemEffect[];
    stats?: StatMap;
    note?: string;
  } | null;
  incompatible?: boolean;
}

export type GearMap = Record<SlotId, EquippedItem | null>;

export interface TalentSplit {
  specId: string;
  name: string;
  points: number;
}

export interface NormalizedCharacter {
  firstName: string;
  surname: string;
  displayName: string;
  slug: string;
  region: string;
  ruleset: string | null;
  rulesetName: string | null;
  level: number;
  gender: string;
  genderId?: number | null;
  race: string;
  raceId?: number | null;
  faction: string;
  classId: string;
  className: string;
  guild: string | null;
  talents: TalentSplit[];
  specId: string;
  media: { avatarUrl: string | null; renderUrl: string | null; renderBounds?: { x: number; y: number; width: number; height: number } | null };
  gear: GearMap;
  source: string;
  sourceUpdatedAt: string | null;
  capturedAt: string;
}

export interface CharacterSummary {
  id: string;
  displayName: string;
  region: string;
  ruleset: string | null;
  level: number;
  classId: string;
  specId: string;
  avatarUrl: string | null;
  updatedAt: string;
}

export interface CharacterDetail extends CharacterSummary {
  revision: number;
  character: NormalizedCharacter;
  gear: GearMap;
  snapshot: { id: string; source: string; capturedAt: string; sourceUpdatedAt: string | null };
}

export interface UpgradeTier {
  id: string;
  label: string;
  order: number;
}

export interface UpgradeEntry {
  id: string;
  itemId: number;
  variant: ItemVariant | null;
  tierId: string;
  rank: number;
  dungeonId: string | null;
  dungeonName: string | null;
  source: { type: string; name: string; url: string | null };
  slot: string;
  note: string;
  obtained: boolean;
  hidden: boolean;
  compareSlot: string | null;
  pairedItemId: number | null;
}

export interface UpgradeList {
  id: string;
  revision: number;
  tiers: UpgradeTier[];
  entries: UpgradeEntry[];
}

export interface StatProfile {
  id: string;
  classId: string;
  specId: string;
  name: string;
  startingDefault: boolean;
  relevantSchool: string | null;
  weights: StatMap;
}

export interface SetBonus {
  requiredCount: number;
  text: string;
  stats: StatMap;
}

export interface ItemSet {
  id: number;
  name: string;
  items: { id: number; name: string }[];
  bonuses: SetBonus[];
}

export interface Principal {
  userId: string;
  spaceId: string;
  role: "admin" | "member";
  displayName: string;
  sessionId: string;
  keyId: string;
}

export interface ApiErrorBody {
  error: { code: string; message: string; details: unknown[] };
}

export type RefreshMode = "auto" | "blizzard" | "armory" | "snapshot";
