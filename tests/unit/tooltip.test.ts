import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseWowheadTooltip } from "../../src/shared/tooltip-parser";
import { buildTooltip } from "../../src/shared/domain/tooltip-model";
import type { GearMap, ItemDef, ItemSet } from "../../src/shared/types";

const root = path.resolve(import.meta.dirname, "../..");

describe("tooltip armor type and labels", () => {
  it("reads Cloth from the Wowhead slot row and shows it before the required level", () => {
    const payload = JSON.parse(readFileSync(path.join(root, "tests/fixtures/tooltips/18727.json"), "utf8")) as { name: string; quality: number; icon: string; tooltip: string };
    const parsed = parseWowheadTooltip(payload, 18727, "2026-12-30T20:01:00.000Z", "https://www.wowhead.com/forever/item=18727");
    expect(parsed.subclass).toBe("Cloth");
    expect(parsed.extraLines).not.toContain("Cloth");

    const stored = JSON.parse(readFileSync(path.join(root, "data/items/18727.json"), "utf8")) as ItemDef;
    expect(stored.subclass).toBe("Cloth");
    const gear = JSON.parse(readFileSync(path.join(root, "data/seed/smooth-pain/gear.json"), "utf8")).gear as GearMap;
    const sets = JSON.parse(readFileSync(path.join(root, "data/sets.json"), "utf8")).sets as ItemSet[];
    const tip = buildTooltip(stored, gear.head!, gear, { "18727": stored }, sets, { showSellPrice: false, characterLevel: 60 });
    const cloth = tip.lines.findIndex((line) => line.text.includes("Cloth"));
    const required = tip.lines.findIndex((line) => line.text.startsWith("Requires Level"));
    expect(cloth).toBeGreaterThanOrEqual(0);
    expect(required).toBeGreaterThan(cloth);
  });

  it("labels comparison deltas with human stat names", () => {
    const stored = JSON.parse(readFileSync(path.join(root, "data/items/13170.json"), "utf8")) as ItemDef;
    const gear = JSON.parse(readFileSync(path.join(root, "data/seed/smooth-pain/gear.json"), "utf8")).gear as GearMap;
    const sets = JSON.parse(readFileSync(path.join(root, "data/sets.json"), "utf8")).sets as ItemSet[];
    const tip = buildTooltip(stored, null, gear, { "13170": stored }, sets, {
      showSellPrice: false,
      characterLevel: 60,
      comparison: { candidateSlots: ["legs"], replacedSlots: ["legs"], compareSlot: "legs", deltas: { spellDamage: 21 }, setDelta: {}, enchantDelta: {}, scoreDelta: 19.75, warnings: [], notes: [] },
    });
    expect(tip.lines.some((line) => line.text.includes("Spell damage"))).toBe(true);
    expect(tip.lines.some((line) => line.text.includes("spellDamage"))).toBe(false);
  });
});
