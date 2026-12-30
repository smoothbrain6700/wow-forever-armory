import qualities from "../../../data/config/qualities.json" with { type: "json" };
import statsConfig from "../../../data/config/stats.json" with { type: "json" };
import { resolvePieceItem, pieceStats } from "./stats";
import { resolveSetBonuses } from "./sets";
import { ITEM_SUBCLASSES } from "../tooltip-parser";
import type { Comparison } from "./compare";
import type { EquippedItem, GearMap, ItemDef, ItemSet, StatMap } from "../types";

export interface TooltipLine {
  text: string;
  tone: "name" | "quality" | "normal" | "effect" | "set" | "set-inactive" | "warning" | "muted" | "delta-pos" | "delta-neg";
}

export interface TooltipModel {
  title: string;
  quality: number;
  color: string;
  lines: TooltipLine[];
}

function qualityColor(quality: number): string {
  return qualities.qualities.find((entry) => entry.id === quality)?.textColor ?? "#ffffff";
}

function statLines(stats: StatMap): string[] {
  const lines: string[] = [];
  for (const entry of statsConfig.stats) {
    const value = stats[entry.id];
    if (!value || entry.id === "armor") continue;
    const amount = entry.unit === "percent" ? `${value}%` : String(value);
    lines.push(`+${amount} ${entry.label}`);
  }
  return lines;
}

export function statLabel(key: string): string {
  return statsConfig.stats.find((entry) => entry.id === key)?.label ?? key;
}

function armorType(item: ItemDef): string | null {
  if (item.subclass) return item.subclass;
  return item.extraLines.find((line) => ITEM_SUBCLASSES.has(line)) ?? null;
}

export function buildTooltip(
  item: ItemDef,
  equipped: EquippedItem | null,
  gear: GearMap,
  items: Record<string, ItemDef>,
  sets: ItemSet[],
  options: { showSellPrice: boolean; characterLevel: number; comparison?: Comparison | null },
): TooltipModel {
  const resolved = equipped ? resolvePieceItem(equipped, items) ?? item : item;
  const lines: TooltipLine[] = [];
  if (resolved.itemLevel) lines.push({ text: `Item Level ${resolved.itemLevel}`, tone: "quality" });
  if (resolved.binding) lines.push({ text: resolved.binding, tone: "normal" });
  if (resolved.unique) lines.push({ text: resolved.unique, tone: "normal" });
  const typeName = armorType(resolved);
  lines.push({ text: [slotLabel(resolved), typeName].filter(Boolean).join(" "), tone: "normal" });
  if (resolved.weapon) {
    lines.push({ text: `${resolved.weapon.minDamage} - ${resolved.weapon.maxDamage} ${resolved.weapon.school === "Physical" ? "" : resolved.weapon.school + " "}Damage`.replace("  ", " "), tone: "normal" });
    lines.push({ text: `Speed ${resolved.weapon.speed.toFixed(2)}`, tone: "normal" });
    lines.push({ text: `(${resolved.weapon.dps.toFixed(2)} damage per second)`, tone: "normal" });
  }
  if (resolved.armor) lines.push({ text: `${resolved.armor} Armor`, tone: "normal" });
  const stats = equipped ? pieceStats(equipped, resolved) : resolved.stats;
  for (const line of statLines(stats)) lines.push({ text: line, tone: "normal" });
  for (const key of ["fireResist", "frostResist", "natureResist", "shadowResist", "arcaneResist"]) {
    if (stats[key]) lines.push({ text: `+${stats[key]} ${key.replace("Resist", "")} Resistance`, tone: "normal" });
  }
  if (resolved.randomEnchantment && !equipped?.variant?.resolvedItemKey && !equipped?.variant?.manualAddedStats) {
    lines.push({ text: "<Random enchantment>", tone: "muted" });
    if (equipped) lines.push({ text: "Suffix stats unknown", tone: "warning" });
  }
  if (equipped?.variant?.suffixName && !equipped.variant.resolvedItemKey) {
    lines.push({ text: equipped.variant.suffixName, tone: "normal" });
  }
  for (const enchant of equipped?.enchantments ?? []) {
    lines.push({ text: enchant.text, tone: "effect" });
  }
  const effects = equipped?.instanceOverrides?.effects ?? resolved.effects;
  for (const effect of effects) lines.push({ text: effect.text, tone: "effect" });
  if (resolved.setId) {
    const equippedIds = Object.values(gear).filter(Boolean).map((entry) => entry!.itemId);
    const resolvedSets = resolveSetBonuses(equippedIds, sets);
    const set = resolvedSets.find((entry) => entry.id === resolved.setId) ?? null;
    const def = sets.find((entry) => entry.id === resolved.setId);
    if (def) {
      const count = set?.equippedCount ?? 0;
      lines.push({ text: `${def.name} (${count}/${def.items.length})`, tone: "set" });
      for (const piece of def.items) {
        const on = equippedIds.includes(piece.id);
        lines.push({ text: piece.name, tone: on ? "set" : "muted" });
      }
      for (const bonus of def.bonuses) {
        const active = count >= bonus.requiredCount;
        lines.push({ text: `(${bonus.requiredCount}) Set: ${bonus.text}`, tone: active ? "effect" : "set-inactive" });
      }
    }
  }
  if (resolved.allowedClasses.length) lines.push({ text: `Classes: ${resolved.allowedClasses.join(", ")}`, tone: "normal" });
  if (equipped?.durability) lines.push({ text: `Durability ${equipped.durability.current} / ${equipped.durability.max}`, tone: "normal" });
  else if (resolved.durabilityMax) lines.push({ text: `Durability ${resolved.durabilityMax} / ${resolved.durabilityMax}`, tone: "normal" });
  if (typeName && !lines.some((line) => line.text.includes(typeName))) {
    lines.push({ text: typeName, tone: "normal" });
  }
  if (resolved.requiredLevel) {
    lines.push({ text: `Requires Level ${resolved.requiredLevel}`, tone: resolved.requiredLevel > options.characterLevel ? "warning" : "normal" });
  }
  if (resolved.description) lines.push({ text: `"${resolved.description}"`, tone: "quality" });
  for (const extra of resolved.extraLines) {
    if (extra !== "<Random enchantment>" && extra !== typeName) lines.push({ text: extra, tone: "muted" });
  }
  if (options.showSellPrice && resolved.sellPriceCopper != null) {
    lines.push({ text: formatMoney(resolved.sellPriceCopper), tone: "muted" });
  }
  if (options.comparison) {
    lines.push({ text: "Comparison", tone: "quality" });
    for (const [key, value] of Object.entries(options.comparison.deltas)) {
      const sign = value > 0 ? "+" : "−";
      lines.push({ text: `${sign}${Math.abs(value)} ${statLabel(key)}`, tone: value > 0 ? "delta-pos" : "delta-neg" });
    }
    const score = options.comparison.scoreDelta;
    lines.push({ text: `Score ${score > 0 ? "+" : score < 0 ? "−" : ""}${Math.abs(score)}`, tone: score > 0 ? "delta-pos" : score < 0 ? "delta-neg" : "muted" });
  }
  return {
    title: equipped?.displayName || resolved.name,
    quality: resolved.quality,
    color: qualityColor(resolved.quality),
    lines,
  };
}

function slotLabel(item: ItemDef): string {
  const map: Record<string, string> = {
    HEAD: "Head", NECK: "Neck", SHOULDER: "Shoulder", CLOAK: "Back", CHEST: "Chest", ROBE: "Chest",
    BODY: "Shirt", TABARD: "Tabard", WRIST: "Wrist", HAND: "Hands", WAIST: "Waist", LEGS: "Legs", FEET: "Feet",
    FINGER: "Finger", TRINKET: "Trinket", WEAPON: "One-Hand", TWOHWEAPON: "Two-Hand", WEAPONMAINHAND: "Main Hand",
    WEAPONOFFHAND: "Off Hand", HOLDABLE: "Held In Off-hand", SHIELD: "Off Hand", RANGED: "Ranged", RANGEDRIGHT: "Ranged",
  };
  return map[item.inventoryType ?? ""] ?? item.inventoryType ?? "";
}

function formatMoney(copper: number): string {
  const gold = Math.floor(copper / 10000);
  const silver = Math.floor((copper % 10000) / 100);
  const rest = copper % 100;
  return `Sell Price: ${gold}g ${silver}s ${rest}c`;
}
