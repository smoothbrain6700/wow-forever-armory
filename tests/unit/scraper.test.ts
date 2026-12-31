import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { extractInitialState, normalizeArmoryState } from "../../src/shared/armory-page";

const root = path.resolve(import.meta.dirname, "../..");

describe("armory scraper parsing", () => {
  it("reads the embedded character JSON from the armory page", () => {
    const html = readFileSync(path.join(root, "tests/fixtures/armory-smooth-pain.html"), "utf8");
    const state = extractInitialState(html);
    const character = normalizeArmoryState(state, { firstName: "Smooth", surname: "Pain", slug: "smooth-pain", region: "us" }, "armory-page");
    expect(character.displayName).toBe("Smooth Pain");
    expect(character.level).toBe(60);
    expect(character.className).toBe("Warlock");
    expect(character.race).toBe("Troll");
    expect(character.raceId).toBe(8);
    expect(character.gender).toBe("Female");
    expect(character.genderId).toBe(1);
    expect(character.gear.head?.itemId).toBe(18727);
    expect(character.gear.legs?.variant?.resolvedItemKey).toBe("10177-b12745");
    expect(character.gear.trinket2?.instanceOverrides?.effects?.[0]?.text).toContain("6 yard");
  });

  it("rejects a page without embedded character data", () => {
    expect(() => extractInitialState("<html></html>")).toThrow(/character data/);
  });
});
