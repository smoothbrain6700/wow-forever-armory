import { slotsForInventoryType } from "./slots";
import type { ItemDef, ItemEffect, StatMap, WeaponInfo } from "./types";

const SLOT_WORDS: Record<string, string> = {
  Head: "HEAD", Neck: "NECK", Shoulder: "SHOULDER", Back: "CLOAK", Chest: "CHEST",
  Shirt: "BODY", Tabard: "TABARD", Wrist: "WRIST", Hands: "HAND", Waist: "WAIST",
  Legs: "LEGS", Feet: "FEET", Finger: "FINGER", Trinket: "TRINKET",
  "Main Hand": "WEAPONMAINHAND", "One-Hand": "WEAPON", "Off Hand": "WEAPONOFFHAND",
  "Held In Off-hand": "HOLDABLE", "Two-Hand": "TWOHWEAPON", Ranged: "RANGEDRIGHT",
};

export const ITEM_SUBCLASSES = new Set([
  "Cloth", "Leather", "Mail", "Plate", "Shield", "Miscellaneous", "Libram", "Idol", "Totem", "Sigil",
  "Wand", "Staff", "Dagger", "Sword", "Axe", "Mace", "Fist Weapon", "Polearm", "Bow", "Crossbow", "Gun", "Thrown",
  "One-Handed Axes", "Two-Handed Axes", "One-Handed Swords", "Two-Handed Swords", "One-Handed Maces", "Two-Handed Maces",
  "Daggers", "Fist Weapons", "Staves", "Polearms",
]);

function decode(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

function stripTags(html: string): string {
  return decode(
    html
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(div|tr|table|p|td|th)>/gi, "\n")
      .replace(/<(div|tr|table|p|td|th)\b[^>]*>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t]+/g, " ")
    .replace(/\n+/g, "\n")
    .trim();
}

function addStat(stats: StatMap, key: string, value: number) {
  stats[key] = (stats[key] ?? 0) + value;
}

export function parseEffectStats(text: string): StatMap {
  const stats: StatMap = {};
  const spell = text.match(/damage and healing done by magical spells and effects by up to (\d+)/i);
  if (spell) addStat(stats, "spellDamage", Number(spell[1]));
  const school = text.match(/damage done by (Shadow|Fire|Frost|Arcane|Nature|Holy) spells and effects by up to (\d+)/i);
  if (school) addStat(stats, `${school[1]!.toLowerCase()}Damage`, Number(school[2]));
  const heal = text.match(/healing done by spells and effects by up to (\d+)/i);
  if (heal && !spell) addStat(stats, "healing", Number(heal[1]));
  const hit = text.match(/chance to hit by ([\d.]+)%/i);
  if (hit) addStat(stats, "hit", Number(hit[1]));
  const crit = text.match(/chance to get a critical strike.*?by ([\d.]+)%/i) ?? text.match(/critical strike.*?by ([\d.]+)%/i);
  if (crit) addStat(stats, "crit", Number(crit[1]));
  const pen = text.match(/pierce (\d+) Magical Resistance/i) ?? text.match(/spell penetration.*?(\d+)/i);
  if (pen) addStat(stats, "spellPenetration", Number(pen[1]));
  const mp5 = text.match(/Restores?\s*\+?\s*(\d+) mana per 5 sec/i);
  if (mp5) addStat(stats, "manaPer5", Number(mp5[1]));
  const humanoid = text.match(/damage done to Humanoids by magical spells and effects by up to (\d+)/i);
  if (humanoid) addStat(stats, "damageVsHumanoid", Number(humanoid[1]));
  const undead = text.match(/damage done to Undead by magical spells and effects by up to (\d+)/i);
  if (undead) addStat(stats, "damageVsUndead", Number(undead[1]));
  const demon = text.match(/additional (\d+) spell damage against Demons/i);
  if (demon) addStat(stats, "damageVsDemon", Number(demon[1]));
  const spellHeal = text.match(/spell damage and healing by up to (\d+)/i);
  if (spellHeal) addStat(stats, "spellDamage", Number(spellHeal[1]));
  return stats;
}

export function parseEnchantStats(text: string): StatMap | null {
  const stats: StatMap = {};
  const stamina = text.match(/Stamina \+(\d+)/i);
  if (stamina) stats.stamina = Number(stamina[1]);
  return Object.keys(stats).length ? stats : null;
}

function parsePrimaryLine(line: string, stats: StatMap): boolean {
  const primary = line.match(/^\+(\d+)\s+(Strength|Agility|Stamina|Intellect|Spirit|Attack Power)$/i);
  if (primary) {
    const key = primary[2]!.toLowerCase() === "attack power" ? "attackPower" : primary[2]!.toLowerCase();
    addStat(stats, key, Number(primary[1]));
    return true;
  }
  const resist = line.match(/^\+(\d+)\s+(Fire|Frost|Nature|Shadow|Arcane) Resistance$/i);
  if (resist) {
    addStat(stats, `${resist[2]!.toLowerCase()}Resist`, Number(resist[1]));
    return true;
  }
  const all = line.match(/^\+(\d+)\s+All Resistances$/i);
  if (all) {
    for (const school of ["fire", "frost", "nature", "shadow", "arcane"]) addStat(stats, `${school}Resist`, Number(all[1]));
    return true;
  }
  return false;
}

export interface TooltipPayload {
  name: string;
  quality: number;
  icon: string;
  tooltip: string;
}

export function parseWowheadTooltip(payload: TooltipPayload, itemId: number, fetchedAt: string, sourceUrl: string): ItemDef {
  const html = payload.tooltip ?? "";
  const titled = html.match(/<b class="q\d+">([^<]+)<\/b>/);
  const displayName = titled ? decode(titled[1]!).trim() : payload.name;
  const text = stripTags(html);
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  const warnings: string[] = [];
  const stats: StatMap = {};
  const effects: ItemEffect[] = [];
  const extraLines: string[] = [];
  const sources: ItemDef["sources"] = [];
  let itemLevel: number | null = null;
  let requiredLevel: number | null = null;
  let binding: string | null = null;
  let unique: string | null = null;
  let armor: number | null = null;
  let durabilityMax: number | null = null;
  let sellPriceCopper: number | null = null;
  let description: string | null = null;
  let inventoryType: string | null = null;
  let subclass: string | null = null;
  let itemClass: string | null = null;
  let weapon: WeaponInfo | null = null;
  let setId: number | null = null;
  let randomEnchantment = false;
  const allowedClasses: string[] = [];

  const setMatch = html.match(/item-set=(\d+)/);
  if (setMatch) setId = Number(setMatch[1]);

  const slotNames = Object.keys(SLOT_WORDS).sort((a, b) => b.length - a.length);
  const slotLine = lines.find((line) => line !== payload.name && line !== displayName && slotNames.some((name) => line === name || line.startsWith(name + " ")));
  if (slotLine) {
    const slotName = slotNames.find((name) => slotLine === name || slotLine.startsWith(name + " "));
    if (slotName) {
      inventoryType = SLOT_WORDS[slotName] ?? null;
      const rest = slotLine.slice(slotName.length).trim();
      if (rest) subclass = rest;
      if (!subclass) {
        const slotIndex = lines.indexOf(slotLine);
        const next = slotIndex >= 0 ? lines[slotIndex + 1] : undefined;
        if (next && ITEM_SUBCLASSES.has(next)) subclass = next;
      }
      const armorSlots = ["HEAD", "SHOULDER", "CHEST", "WRIST", "HAND", "WAIST", "LEGS", "FEET", "CLOAK", "HOLDABLE", "SHIELD", "NECK", "FINGER", "TRINKET", "BODY", "TABARD"];
      itemClass = armorSlots.includes(inventoryType ?? "") ? "Armor" : "Weapon";
    }
  }

  const dmg = text.match(/(\d+)\s*-\s*(\d+)\s+(?:(Shadow|Fire|Frost|Arcane|Nature|Holy)\s+)?Damage/);
  const speed = text.match(/Speed\s+([\d.]+)/);
  const dps = text.match(/\(([\d.]+)\s+damage per second\)/);
  if (dmg && speed && dps) {
    weapon = {
      minDamage: Number(dmg[1]),
      maxDamage: Number(dmg[2]),
      school: dmg[3] ?? "Physical",
      speed: Number(speed[1]),
      dps: Number(dps[1]),
    };
  }

  for (const line of lines) {
    if (line === payload.name || line === displayName) continue;
    const ilvl = line.match(/^Item Level\s+(\d+)/);
    if (ilvl) { itemLevel = Number(ilvl[1]); continue; }
    if (/^Binds when /.test(line)) { binding = line; continue; }
    if (line === "Unique" || line === "Unique-Equipped" || line === "Unique-Equipped:") { unique = line.replace(/:$/, ""); continue; }
    const mana = line.match(/^Restores\s*\+?\s*(\d+)\s+mana per 5 sec\.?$/i);
    if (mana) { addStat(stats, "manaPer5", Number(mana[1])); continue; }
    const armorMatch = line.match(/^(\d+)\s+Armor$/);
    if (armorMatch) { armor = Number(armorMatch[1]); continue; }
    if (parsePrimaryLine(line, stats)) continue;
    const dura = line.match(/^Durability\s+\d+\s*\/\s*(\d+)/);
    if (dura) { durabilityMax = Number(dura[1]); continue; }
    const req = line.match(/^Requires Level\s+(\d+)/);
    if (req) { requiredLevel = Number(req[1]); continue; }
    if (line === "<Random enchantment>" || line === "Random enchantment") { randomEnchantment = true; extraLines.push("<Random enchantment>"); continue; }
    if (/^Classes:/.test(line)) {
      allowedClasses.push(...line.replace(/^Classes:\s*/, "").split(/,\s*/).map((part) => part.trim()).filter(Boolean));
      continue;
    }
    if (/^Equip:/.test(line) || /^Use:/.test(line) || /^Chance on hit:/.test(line)) {
      const kind = line.startsWith("Use:") ? "use" : line.startsWith("Chance") ? "chance" : "equip";
      effects.push({ kind, text: line });
      const parsed = parseEffectStats(line);
      for (const [key, value] of Object.entries(parsed)) addStat(stats, key, value);
      continue;
    }
    if (/^Dropped by:/.test(line)) {
      sources.push({ type: "drop", name: line.replace(/^Dropped by:\s*/, ""), dropChance: null });
      continue;
    }
    if (/^Drop Chance:/.test(line)) {
      const chance = Number(line.replace(/^Drop Chance:\s*/, "").replace("%", ""));
      const last = sources[sources.length - 1];
      if (last && Number.isFinite(chance)) last.dropChance = chance;
      continue;
    }
    if (/^Sell Price:/.test(line)) {
      const gold = Number(html.match(/moneygold">(\d+)/)?.[1] ?? 0);
      const silver = Number(html.match(/moneysilver">(\d+)/)?.[1] ?? 0);
      const copper = Number(html.match(/moneycopper">(\d+)/)?.[1] ?? 0);
      sellPriceCopper = gold * 10000 + silver * 100 + copper;
      continue;
    }
    if (line.startsWith('"') && line.endsWith('"')) { description = line.slice(1, -1); continue; }
    if (slotLine && line === slotLine) continue;
    if (subclass && line === subclass) continue;
    if (line === "Unique" || line === "Unique-Equipped") continue;
    if (/^\d+\s*-\s*\d+/.test(line) || /^Speed /.test(line) || /damage per second/.test(line)) continue;
    if (/Dreadmist|Set :|\(\d+\) Set|pieces:/.test(line)) continue;
    if (/^Item Level/.test(line)) continue;
    extraLines.push(line);
  }

  if (!displayName) warnings.push("Missing item name");

  return {
    id: itemId,
    game: "forever",
    locale: "enUS",
    name: displayName,
    quality: payload.quality,
    icon: payload.icon,
    itemLevel,
    requiredLevel,
    binding,
    unique,
    inventoryType,
    allowedSlots: slotsForInventoryType(inventoryType),
    itemClass,
    subclass,
    allowedClasses,
    allowedFactions: [],
    armor,
    stats,
    weapon,
    effects,
    setId,
    durabilityMax,
    sellPriceCopper,
    description,
    displayId: null,
    sources,
    extraLines,
    randomEnchantment,
    provenance: { provider: "wowhead", url: sourceUrl, fetchedAt },
    warnings,
  };
}
