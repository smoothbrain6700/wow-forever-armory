import statsConfig from "../../../data/config/stats.json" with { type: "json" };
import type { EquippedItem, GearMap, ItemDef, ItemSet, SlotId, StatMap } from "../types";
import { CANONICAL_SLOTS } from "../types";
import { resolveSetBonuses } from "./sets";

export interface ResolvedPiece {
  slot: SlotId;
  equipped: EquippedItem;
  item: ItemDef;
}

export interface TotalsOptions {
  includeEnchants?: boolean;
  includeSets?: boolean;
}

export interface Totals {
  stats: StatMap;
  enchantStats: StatMap;
  setStats: StatMap;
  effectiveShadowDamage: number;
  activeSets: ReturnType<typeof resolveSetBonuses>;
}

function addInto(target: StatMap, source: StatMap | null | undefined, sign = 1) {
  if (!source) return;
  for (const [key, value] of Object.entries(source)) {
    if (!value) continue;
    target[key] = (target[key] ?? 0) + sign * value;
  }
}

export function itemKey(itemId: number, bonusIds?: number[] | null, rand?: number | null): string {
  if (bonusIds && bonusIds.length) return `${itemId}-b${bonusIds.join("-")}`;
  if (rand) return `${itemId}-r${rand}`;
  return String(itemId);
}

export function resolvePieceItem(equipped: EquippedItem, items: Record<string, ItemDef>): ItemDef | null {
  const variantKey = equipped.variant?.resolvedItemKey;
  if (variantKey && items[variantKey]) return items[variantKey]!;
  return items[String(equipped.itemId)] ?? items[itemKey(equipped.itemId, equipped.variant?.bonusIds, equipped.variant?.rand)] ?? null;
}

export function pieceStats(equipped: EquippedItem, item: ItemDef): StatMap {
  const stats: StatMap = {};
  if (equipped.variant?.resolvedItemKey) {
    addInto(stats, item.stats);
  } else {
    addInto(stats, item.stats);
    addInto(stats, equipped.variant?.manualAddedStats);
  }
  addInto(stats, equipped.instanceOverrides?.stats);
  if (item.armor) addInto(stats, { armor: item.armor });
  return stats;
}

export function computeTotals(
  gear: GearMap,
  items: Record<string, ItemDef>,
  sets: ItemSet[],
  options: TotalsOptions = {},
): Totals {
  const includeEnchants = options.includeEnchants ?? false;
  const includeSets = options.includeSets ?? true;
  const stats: StatMap = {};
  const enchantStats: StatMap = {};
  const equippedIds: number[] = [];

  for (const slot of CANONICAL_SLOTS) {
    const equipped = gear[slot];
    if (!equipped) continue;
    equippedIds.push(equipped.itemId);
    const item = resolvePieceItem(equipped, items);
    if (!item) continue;
    addInto(stats, pieceStats(equipped, item));
    for (const enchant of equipped.enchantments ?? []) {
      addInto(enchantStats, enchant.stats);
    }
  }

  const activeSets = resolveSetBonuses(equippedIds, sets);
  const setStats: StatMap = {};
  if (includeSets) {
    for (const set of activeSets) {
      for (const bonus of set.bonuses) {
        if (bonus.active) addInto(setStats, bonus.stats);
      }
    }
    addInto(stats, setStats);
  }
  if (includeEnchants) addInto(stats, enchantStats);

  const effectiveShadowDamage = (stats.spellDamage ?? 0) + (stats.shadowDamage ?? 0);
  return { stats, enchantStats, setStats, effectiveShadowDamage, activeSets };
}

export function score(stats: StatMap, weights: StatMap): number {
  let total = 0;
  for (const [key, value] of Object.entries(stats)) {
    total += value * (weights[key] ?? 0);
  }
  return Math.round(total * 1000) / 1000;
}

export function convertRating(stat: "hit" | "crit", rating: number, level: number): { value: number; converted: boolean } {
  const row = statsConfig.ratingConversions.find((entry) => entry.stat === stat && entry.level === level);
  if (!row) return { value: rating, converted: false };
  return { value: rating / row.ratingPerPercent, converted: true };
}

export function deltaStats(candidate: StatMap, current: StatMap): StatMap {
  const keys = new Set([...Object.keys(candidate), ...Object.keys(current)]);
  const delta: StatMap = {};
  for (const key of keys) {
    const value = (candidate[key] ?? 0) - (current[key] ?? 0);
    if (value) delta[key] = Math.round(value * 1000) / 1000;
  }
  return delta;
}
