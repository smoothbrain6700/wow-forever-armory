import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { compare } from "../../src/shared/domain/compare";
import { computeTotals, score } from "../../src/shared/domain/stats";
import { resolveProfile, listProfiles } from "../../src/shared/domain/stat-profiles";
import { extractInitialState, normalizeArmoryState } from "../../src/server/sources/armory-page";
import { parseWowheadTooltip } from "../../src/shared/tooltip-parser";
import { buildTooltip } from "../../src/shared/domain/tooltip-model";
import type { GearMap, ItemDef, ItemSet } from "../../src/shared/types";

const root = path.resolve(import.meta.dirname, "../..");

function loadItems(): Record<string, ItemDef> {
  const items: Record<string, ItemDef> = {};
  for (const file of readdirSync(path.join(root, "data/items"))) {
    if (!file.endsWith(".json")) continue;
    const item = JSON.parse(readFileSync(path.join(root, "data/items", file), "utf8")) as ItemDef;
    items[String(item.id)] = item;
  }
  for (const file of readdirSync(path.join(root, "data/items/variants"))) {
    const item = JSON.parse(readFileSync(path.join(root, "data/items/variants", file), "utf8")) as ItemDef;
    items[file.replace(".json", "")] = item;
  }
  return items;
}

describe("seed stats and comparisons", () => {
  const gear = JSON.parse(readFileSync(path.join(root, "data/seed/smooth-pain/gear.json"), "utf8")).gear as GearMap;
  const items = loadItems();
  const sets = JSON.parse(readFileSync(path.join(root, "data/sets.json"), "utf8")).sets as ItemSet[];
  const weights = resolveProfile("warlock", "affliction").weights;

  it("matches Smooth Pain gear totals without enchants", () => {
    const totals = computeTotals(gear, items, sets, { includeSets: true, includeEnchants: false });
    expect(totals.stats.armor).toBe(493);
    expect(totals.stats.stamina).toBe(131);
    expect(totals.stats.intellect).toBe(137);
    expect(totals.stats.spirit).toBe(63);
    expect(totals.stats.spellDamage).toBe(144);
    expect(totals.stats.shadowDamage).toBe(96);
    expect(totals.effectiveShadowDamage).toBe(240);
    expect(totals.stats.fireDamage).toBe(23);
    expect(totals.stats.hit).toBe(2.5);
    expect(totals.stats.fireResist).toBe(8);
    const withEnchant = computeTotals(gear, items, sets, { includeSets: true, includeEnchants: true });
    expect(withEnchant.stats.stamina).toBe(135);
  });

  it("scores the four comparison examples", () => {
    const ctx = {
      gear, items, sets, weights, classId: "warlock", level: 60, faction: "Horde",
      options: { includeSets: true, includeEnchants: false },
    };
    const legs = compare(items["13170"]!, ctx);
    expect(legs.deltas.armor).toBe(12);
    expect(legs.deltas.stamina).toBe(1);
    expect(legs.deltas.intellect).toBe(-5);
    expect(legs.deltas.spellDamage).toBe(21);
    expect(legs.scoreDelta).toBe(19.75);

    const hands = compare(items["13253"]!, ctx);
    expect(hands.deltas.spellDamage).toBe(5);
    expect(hands.scoreDelta).toBe(-11.15);
    const handsNoSets = compare(items["13253"]!, { ...ctx, options: { includeSets: false, includeEnchants: false } });
    expect(handsNoSets.scoreDelta).toBe(6.85);

    const ring = compare(items["276073"]!, ctx);
    expect(ring.compareSlot).toBe("finger2");
    expect(ring.scoreDelta).toBe(6.65);
    const ringEye = compare(items["276073"]!, { ...ctx, compareSlot: "finger1" });
    expect(ringEye.deltas.spellDamage).toBe(-3);
    expect(ringEye.scoreDelta).toBe(-1.3);

    const blade = compare(items["18372"]!, ctx);
    expect(blade.deltas.shadowDamage).toBe(15);
    expect(blade.scoreDelta).toBe(-2.8);
  });

  it("parses the saved armory page and the suffix variant", () => {
    const html = readFileSync(path.join(root, "tests/fixtures/armory-smooth-pain.html"), "utf8");
    const normalized = normalizeArmoryState(extractInitialState(html), { firstName: "smooth", surname: "pain", slug: "smooth-pain", region: "us" }, "armory-page");
    expect(normalized.displayName).toBe("Smooth Pain");
    expect(normalized.gear.legs?.variant?.bonusIds).toEqual([12745]);
    expect(normalized.gear.trinket2?.instanceOverrides?.effects?.[0]?.text).toContain("6 yard");
    const variant = parseWowheadTooltip(JSON.parse(readFileSync(path.join(root, "tests/fixtures/tooltips/10177-b12745.json"), "utf8")), 10177, "2026-12-30T00:00:00.000Z", "https://www.wowhead.com/forever/item=10177");
    expect(variant.name).toContain("Sorcerer");
    expect(variant.stats.intellect).toBe(17);
    const base = items["10177"]!;
    expect(base.randomEnchantment).toBe(true);
    expect(base.stats.intellect).toBeUndefined();
  });

  it("resolves a profile for every seeded class and spec", () => {
    const profiles = listProfiles().filter((profile) => profile.id !== "generic");
    expect(profiles.length).toBeGreaterThanOrEqual(28);
    for (const profile of profiles) {
      expect(resolveProfile(profile.classId, profile.specId).id).toBe(profile.id);
    }
    expect(score({ spellDamage: 21, stamina: 1, intellect: -5 }, weights)).toBe(19.75);
  });

  it("builds suffix, enchant, and set tooltips from seed gear", () => {
    const legs = gear.legs!;
    const tip = buildTooltip(items["10177-b12745"]!, legs, gear, items, sets, { showSellPrice: true, characterLevel: 60 });
    expect(tip.title).toContain("Sorcerer");
    expect(tip.lines.some((line) => line.text.includes("+17 Intellect"))).toBe(true);
    expect(tip.lines.some((line) => line.text.includes("Random enchantment"))).toBe(false);
    const chest = buildTooltip(items["20530"]!, gear.chest!, gear, items, sets, { showSellPrice: false, characterLevel: 60 });
    expect(chest.lines.some((line) => line.text.includes("Enchanted: Stamina +4"))).toBe(true);
    const hands = buildTooltip(items["16705"]!, gear.hands!, gear, items, sets, { showSellPrice: false, characterLevel: 60 });
    expect(hands.lines.some((line) => line.text === "Dreadmist Raiment (3/8)")).toBe(true);
  });
});
