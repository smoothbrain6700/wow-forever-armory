import { describe, expect, it } from "vitest";
import { matchesPrioritySearch } from "../../src/shared/priority-search";

const skyshroud = {
  itemName: "Skyshroud Leggings",
  sourceNames: ["Highlord Omokk"],
  places: ["Blackrock Spire Lower", "Blackrock Spire"],
};

describe("priority list search", () => {
  it("matches item, boss, quest, and dungeon text without caring about case", () => {
    expect(matchesPrioritySearch("", skyshroud)).toBe(true);
    expect(matchesPrioritySearch("  ", skyshroud)).toBe(true);
    expect(matchesPrioritySearch("SKYSHROUD", skyshroud)).toBe(true);
    expect(matchesPrioritySearch("omokk", skyshroud)).toBe(true);
    expect(matchesPrioritySearch("blackrock spire lower", skyshroud)).toBe(true);
    expect(matchesPrioritySearch("harnessing", {
      itemName: "Royal Seal of Eldre'Thalas",
      sourceNames: ["Harnessing Shadows"],
      places: ["Dire Maul"],
    })).toBe(true);
  });

  it("rejects text that is not on the row", () => {
    expect(matchesPrioritySearch("thunderfury", skyshroud)).toBe(false);
  });
});
