import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { extractArmoryIdentity, parseItemDisplayId, zamGender } from "../../src/shared/model-ids";

const root = path.resolve(import.meta.dirname, "../..");

describe("model identity and display ids", () => {
  it("extracts Smooth Pain race and gender ids from armory character data", () => {
    const state = JSON.parse(readFileSync(path.join(root, "tests/fixtures/armory-smooth-pain.json"), "utf8")) as { character: unknown };
    expect(extractArmoryIdentity(state.character)).toEqual({
      race: "Troll",
      raceId: 8,
      gender: "Female",
      genderId: 1,
    });
  });

  it("reads display ids from Wowhead Forever item XML", () => {
    const xml = readFileSync(path.join(root, "tests/fixtures/wowhead/item-13170.xml"), "utf8");
    expect(parseItemDisplayId(xml)).toBe(25208);
    expect(parseItemDisplayId('<icon displayId="31177">inv_helmet_51</icon>')).toBe(31177);
    expect(parseItemDisplayId('"displayid":0')).toBeNull();
    expect(parseItemDisplayId("<item></item>")).toBeNull();
  });

  it("maps Blizzard gender ids onto Zam viewer gender ids", () => {
    expect(zamGender(1, "Female")).toBe(0);
    expect(zamGender(0, "Male")).toBe(1);
    expect(zamGender(null, "")).toBeNull();
  });
});
