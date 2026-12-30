import classesFile from "../../../../data/classes.json" with { type: "json" };
import { computeTotals, deltaStats, resolvePieceItem, score, type TotalsOptions } from "../stats";
import { CANONICAL_SLOTS, type EquippedItem, type GearMap, type ItemDef, type ItemSet, type SlotId, type StatMap } from "../../types";
import { isSlotId } from "../../slots";

export interface CompareContext {
  gear: GearMap;
  items: Record<string, ItemDef>;
  sets: ItemSet[];
  weights: StatMap;
  classId: string;
  level: number;
  faction: string;
  options: TotalsOptions;
  compareSlot?: string | null;
  pairedItemId?: number | null;
}

export interface Comparison {
  candidateSlots: SlotId[];
  replacedSlots: SlotId[];
  compareSlot: SlotId | null;
  deltas: StatMap;
  setDelta: StatMap;
  enchantDelta: StatMap;
  scoreDelta: number;
  warnings: string[];
  notes: string[];
}

function cloneGear(gear: GearMap): GearMap {
  return { ...gear };
}

function classInfo(classId: string) {
  return classesFile.classes.find((entry) => entry.id === classId) ?? null;
}

function isTwoHand(item: ItemDef | null): boolean {
  return item?.inventoryType === "TWOHWEAPON";
}

function equippedItem(gear: GearMap, slot: SlotId, items: Record<string, ItemDef>): ItemDef | null {
  const eq = gear[slot];
  return eq ? resolvePieceItem(eq, items) : null;
}

function choosePairedSlot(slots: SlotId[], candidate: ItemDef, ctx: CompareContext): SlotId {
  if (ctx.compareSlot && isSlotId(ctx.compareSlot) && slots.includes(ctx.compareSlot)) return ctx.compareSlot;
  const empty = slots.find((slot) => !ctx.gear[slot]);
  if (empty) return empty;
  let best = slots[0]!;
  let bestScore = -Infinity;
  for (const slot of slots) {
    const trial = compareOnSlots(candidate, [slot], ctx, false);
    if (trial.scoreDelta > bestScore) {
      bestScore = trial.scoreDelta;
      best = slot;
    }
  }
  return best;
}

function warningsFor(candidate: ItemDef, ctx: CompareContext): string[] {
  const warnings: string[] = [];
  if (candidate.requiredLevel && candidate.requiredLevel > ctx.level) warnings.push(`Requires level ${candidate.requiredLevel}`);
  if (candidate.allowedClasses.length && !candidate.allowedClasses.some((name) => name.toLowerCase() === ctx.classId || name.toLowerCase() === classInfo(ctx.classId)?.name.toLowerCase())) {
    warnings.push(`Classes: ${candidate.allowedClasses.join(", ")}`);
  }
  if (candidate.allowedFactions.length && !candidate.allowedFactions.some((name) => name.toLowerCase() === ctx.faction.toLowerCase())) {
    warnings.push(`Factions: ${candidate.allowedFactions.join(", ")}`);
  }
  const klass = classInfo(ctx.classId);
  if (klass && candidate.subclass && candidate.itemClass === "Armor" && !["Miscellaneous", ""].includes(candidate.subclass)) {
    const armor = candidate.subclass.toLowerCase();
    if (["cloth", "leather", "mail", "plate"].includes(armor) && !klass.armor.includes(armor)) {
      warnings.push(`Cannot wear ${candidate.subclass}`);
    }
  }
  for (const slot of CANONICAL_SLOTS) {
    const eq = ctx.gear[slot];
    if (eq && eq.itemId === candidate.id && candidate.unique) warnings.push("Unique item is already equipped");
  }
  return warnings;
}

function compareOnSlots(candidate: ItemDef, replaceSlots: SlotId[], ctx: CompareContext, withSets: boolean): Comparison {
  const next = cloneGear(ctx.gear);
  const equipped: EquippedItem = {
    itemId: candidate.id,
    displayName: candidate.name,
    variant: null,
    enchantments: [],
    durability: null,
    instanceOverrides: null,
  };
  for (const slot of replaceSlots) next[slot] = null;
  const place = replaceSlots[0]!;
  next[place] = equipped;
  if (ctx.pairedItemId && replaceSlots.includes("offHand") && place === "mainHand") {
    const paired = ctx.items[String(ctx.pairedItemId)];
    if (paired) {
      next.offHand = { itemId: paired.id, displayName: paired.name, variant: null, enchantments: [], durability: null, instanceOverrides: null };
    }
  }
  const items = { ...ctx.items, [String(candidate.id)]: candidate };
  const before = computeTotals(ctx.gear, ctx.items, ctx.sets, { includeSets: withSets && (ctx.options.includeSets ?? true), includeEnchants: ctx.options.includeEnchants ?? false });
  const after = computeTotals(next, items, ctx.sets, { includeSets: withSets && (ctx.options.includeSets ?? true), includeEnchants: ctx.options.includeEnchants ?? false });
  const beforeNoSets = computeTotals(ctx.gear, ctx.items, ctx.sets, { includeSets: false, includeEnchants: false });
  const afterNoSets = computeTotals(next, items, ctx.sets, { includeSets: false, includeEnchants: false });
  const beforeEnch = computeTotals(ctx.gear, ctx.items, ctx.sets, { includeSets: false, includeEnchants: true });
  const afterEnch = computeTotals(next, items, ctx.sets, { includeSets: false, includeEnchants: true });
  return {
    candidateSlots: replaceSlots,
    replacedSlots: replaceSlots.filter((slot) => ctx.gear[slot]),
    compareSlot: replaceSlots.length === 1 ? replaceSlots[0]! : null,
    deltas: deltaStats(after.stats, before.stats),
    setDelta: deltaStats(after.stats, afterNoSets.stats),
    enchantDelta: deltaStats(
      deltaStats(afterEnch.stats, afterNoSets.stats),
      deltaStats(beforeEnch.stats, beforeNoSets.stats),
    ),
    scoreDelta: Math.round((score(after.stats, ctx.weights) - score(before.stats, ctx.weights)) * 1000) / 1000,
    warnings: [],
    notes: [],
  };
}

export function compare(candidate: ItemDef, ctx: CompareContext): Comparison {
  const notes: string[] = [];
  const slots = candidate.allowedSlots.length ? candidate.allowedSlots : (["mainHand"] as SlotId[]);
  let replace: SlotId[];

  const main = equippedItem(ctx.gear, "mainHand", ctx.items);
  const mainEquipped = ctx.gear.mainHand;
  const mainIsTwoHand = isTwoHand(main);

  if (candidate.inventoryType === "TWOHWEAPON") {
    replace = ["mainHand", "offHand"];
    notes.push("Two-hand weapon replaces main hand and off hand");
  } else if (slots.includes("finger1") || slots.includes("finger2") || candidate.inventoryType === "FINGER") {
    replace = [choosePairedSlot(["finger1", "finger2"], candidate, ctx)];
  } else if (slots.includes("trinket1") || candidate.inventoryType === "TRINKET") {
    replace = [choosePairedSlot(["trinket1", "trinket2"], candidate, ctx)];
  } else if (candidate.inventoryType === "HOLDABLE" || candidate.inventoryType === "WEAPONOFFHAND" || candidate.inventoryType === "SHIELD" || (slots.length === 1 && slots[0] === "offHand")) {
    if (mainIsTwoHand) {
      replace = ["mainHand", "offHand"];
      notes.push("Replacing the two-hand weapon leaves the other hand empty");
    } else {
      replace = ["offHand"];
    }
  } else if (slots.includes("mainHand") || ["WEAPON", "WEAPONMAINHAND"].includes(candidate.inventoryType ?? "")) {
    if (mainIsTwoHand) {
      replace = ["mainHand", "offHand"];
      notes.push("Replacing the two-hand weapon leaves the off hand empty");
    } else if (ctx.compareSlot === "offHand" && classInfo(ctx.classId)?.dualWield) {
      replace = ["offHand"];
    } else {
      replace = ["mainHand"];
    }
  } else {
    const slot = slots.find((entry) => isSlotId(entry)) ?? "mainHand";
    replace = [slot];
  }

  if (candidate.unique) {
    const held = CANONICAL_SLOTS.find((slot) => ctx.gear[slot]?.itemId === candidate.id);
    if (held && replace.includes(held)) {
      replace = [held];
    }
  }

  const result = compareOnSlots(candidate, replace, ctx, true);
  const setOnlyBefore = computeTotals(ctx.gear, ctx.items, ctx.sets, { includeSets: true, includeEnchants: false });
  const nextGear = cloneGear(ctx.gear);
  for (const slot of replace) nextGear[slot] = null;
  nextGear[replace[0]!] = { itemId: candidate.id, displayName: candidate.name, variant: null, enchantments: [], durability: null, instanceOverrides: null };
  const setOnlyAfter = computeTotals(nextGear, { ...ctx.items, [String(candidate.id)]: candidate }, ctx.sets, { includeSets: true, includeEnchants: false });
  const noSetBefore = computeTotals(ctx.gear, ctx.items, ctx.sets, { includeSets: false, includeEnchants: false });
  const noSetAfter = computeTotals(nextGear, { ...ctx.items, [String(candidate.id)]: candidate }, ctx.sets, { includeSets: false, includeEnchants: false });
  result.setDelta = deltaStats(deltaStats(setOnlyAfter.stats, noSetAfter.stats), deltaStats(setOnlyBefore.stats, noSetBefore.stats));
  result.warnings = warningsFor(candidate, ctx);
  result.notes = notes;
  if (mainEquipped && replace.includes("mainHand") && replace.includes("offHand") && candidate.inventoryType !== "TWOHWEAPON") {
    result.notes.push("The other hand would become empty");
  }
  return result;
}

export function scoreWithoutSets(candidate: ItemDef, ctx: CompareContext): number {
  const withSets = compare(candidate, { ...ctx, options: { ...ctx.options, includeSets: false } });
  return withSets.scoreDelta;
}
