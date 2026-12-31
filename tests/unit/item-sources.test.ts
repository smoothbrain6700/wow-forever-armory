import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  bossOrderForNpc,
  bossOrderLabel,
  buildItemSources,
  parseItemContainedIn,
  parseItemDroppedBy,
  parseItemRewardFrom,
  parseItemXmlSources,
  parseNpcTooltip,
  parseQuestTooltip,
  parseZoneTooltip,
  wingForNpc,
} from "../../src/shared/item-sources";

const root = path.resolve(import.meta.dirname, "../..");

function fixture(name: string): string {
  return readFileSync(path.join(root, "tests/fixtures/wowhead", name), "utf8");
}

describe("Wowhead source parsing", () => {
  it("reads NPC id, name, and zone from item XML Dropped by data", () => {
    const sources = parseItemXmlSources(fixture("item-13170.xml"));
    expect(sources).toEqual([{ bd: 1, dd: -1, n: "Highlord Omokk", t: 1, ti: 9196, z: 1583 }]);
  });

  it("reads a quest reward from item XML when the tooltip has no drop line", () => {
    const sources = parseItemXmlSources(fixture("item-18467.xml"));
    expect(sources[0]).toMatchObject({ n: "Harnessing Shadows", t: 5, ti: 7502, c: 2557 });
  });

  it("leaves the NPC empty when item XML has only a zone", () => {
    const sources = parseItemXmlSources(fixture("item-18681.xml"));
    expect(sources).toEqual([{ dd: -1, z: 2057 }]);
  });

  it("reads Dropped by NPCs and loot percents from the item page list", () => {
    const dropped = parseItemDroppedBy(fixture("item-18681-dropped-by.html"));
    expect(dropped.map((npc) => npc.name)).toEqual([
      "Lady Illucia Barov",
      "Lord Alexei Barov",
      "Instructor Malicia",
      "The Ravenian",
      "Lorekeeper Polkelt",
      "Doctor Theolen Krastinov",
    ]);
    expect(dropped.find((npc) => npc.id === 10504)?.dropChance).toBe(2.65);
    const wrists = parseItemDroppedBy(fixture("item-18497-dropped-by.html"));
    expect(wrists.map((npc) => [npc.id, npc.name, npc.dropChance])).toEqual([
      [14323, "Guard Slip'kik", 6.03],
      [14326, "Guard Mol'dar", 5.31],
    ]);
  });

  it("reads Reward from and contained-in rows", () => {
    expect(parseItemRewardFrom(fixture("item-18467-reward.html"))).toEqual([
      { id: 7502, name: "Harnessing Shadows", zoneId: 2557 },
    ]);
    expect(parseItemContainedIn(fixture("item-22256-contained.html"))[0]).toMatchObject({
      id: 161495,
      name: "Secret Safe",
      zoneId: 1584,
      dropChance: 25.38,
    });
  });

  it("reads NPC zone and rare classification from the NPC tooltip", () => {
    const omokk = parseNpcTooltip(JSON.parse(fixture("npc-9196.json")), 9196);
    expect(omokk).toMatchObject({ name: "Highlord Omokk", zoneId: 1583, rare: false });
    const skul = parseNpcTooltip(JSON.parse(fixture("npc-10393.json")), 10393);
    expect(skul.rare).toBe(true);
    expect(skul.zoneId).toBe(2017);
    expect(parseQuestTooltip(JSON.parse(fixture("quest-7502.json")), 7502).name).toBe("Harnessing Shadows");
    expect(parseZoneTooltip(JSON.parse(fixture("zone-1583.json")))).toBe("Blackrock Spire");
  });

  it("builds a boss source with wing, order, drop chance, and NPC link", () => {
    const sources = buildItemSources({
      itemId: 13170,
      xmlSources: parseItemXmlSources(fixture("item-13170.xml")),
      tooltipDropChance: 14,
      npcs: new Map([[9196, parseNpcTooltip(JSON.parse(fixture("npc-9196.json")), 9196)]]),
      zones: new Map([[1583, "Blackrock Spire"]]),
    });
    expect(sources).toEqual([expect.objectContaining({
      type: "boss",
      name: "Highlord Omokk",
      dropChance: 14,
      url: "https://www.wowhead.com/forever/npc=9196",
      npcId: 9196,
      wing: "Blackrock Spire Lower",
      zoneName: "Blackrock Spire",
      bossOrder: 1,
    })]);
  });

  it("keeps the Balnazzar correction for Book of the Dead", () => {
    const sources = buildItemSources({
      itemId: 13353,
      xmlSources: parseItemXmlSources(fixture("item-13353.xml")),
      tooltipDropChance: 1.68,
      npcs: new Map([[10813, parseNpcTooltip(JSON.parse(fixture("npc-10813.json")), 10813)]]),
      zones: new Map([[2017, "Stratholme"]]),
    });
    expect(sources).toHaveLength(1);
    expect(sources[0]).toMatchObject({
      name: "Balnazzar",
      npcId: 10813,
      wing: "Stratholme Live",
      bossOrder: 8,
      dropChance: 1.68,
      url: "https://www.wowhead.com/forever/npc=10813",
    });
  });
});

describe("wing mapping and boss order", () => {
  it("maps Dire Maul, Stratholme, and Spire bosses to the required wing labels", () => {
    expect(wingForNpc(14354)).toBe("Dire Maul East");
    expect(wingForNpc(11496)).toBe("Dire Maul West");
    expect(wingForNpc(14326)).toBe("Dire Maul North");
    expect(wingForNpc(9196)).toBe("Blackrock Spire Lower");
    expect(wingForNpc(10363)).toBe("Upper Blackrock Spire");
    expect(wingForNpc(10813)).toBe("Stratholme Live");
    expect(wingForNpc(10440)).toBe("Stratholme Undead");
    expect(wingForNpc(1853)).toBe("Scholomance");
    expect(wingForNpc(8983)).toBe("Blackrock Depths");
    expect(wingForNpc(1)).toBeNull();
  });

  it("uses the Dungeon Journal clear order for bosses listed on the zone page", () => {
    expect(bossOrderForNpc(9196)?.order).toBe(1);
    expect(bossOrderForNpc(11496)?.order).toBe(4);
    expect(bossOrderForNpc(9736)?.order).toBe(7);
    expect(bossOrderForNpc(8983)?.order).toBe(10);
    expect(bossOrderForNpc(1853)?.order).toBe(15);
    expect(bossOrderLabel(1)).toBe("1st boss");
    expect(bossOrderLabel(2)).toBe("2nd boss");
    expect(bossOrderLabel(3)).toBe("3rd boss");
    expect(bossOrderLabel(4)).toBe("4th boss");
    expect(bossOrderForNpc(10812)).toBeNull();
  });
});
