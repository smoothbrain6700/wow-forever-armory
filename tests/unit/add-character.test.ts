import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { appendCharacterFromIssue } from "../../scripts/add-character-from-issue";

describe("issue to characters.json", () => {
  it("appends a validated armory URL", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "wfa-"));
    const file = path.join(dir, "characters.json");
    await writeFile(file, `${JSON.stringify([{ region: "us", realm: "pvp", name: "Smooth Pain", armoryUrl: "https://worldofwarcraft.blizzard.com/en-us/forever/us/armory/character/smooth-pain" }], null, 2)}\n`);
    const result = await appendCharacterFromIssue("Armory URL: https://worldofwarcraft.blizzard.com/en-us/forever/eu/armory/character/shield-wall\n", file, "Add character: Shield Wall");
    expect(result.added).toBe(true);
    expect(result.name).toBe("Shield Wall");
    const saved = JSON.parse(await readFile(file, "utf8")) as { name: string; region: string }[];
    expect(saved).toHaveLength(2);
    expect(saved[1]?.name).toBe("Shield Wall");
    expect(saved[1]?.region).toBe("eu");
  });

  it("rejects a non-Blizzard URL, a bad realm, and an overlong name", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "wfa-"));
    const file = path.join(dir, "characters.json");
    await writeFile(file, "[]\n");
    await expect(appendCharacterFromIssue("https://example.com/character", file, "Add character: Test")).rejects.toThrow(/could not be added/);
    await expect(appendCharacterFromIssue("Armory URL: https://worldofwarcraft.blizzard.com/en-us/forever/us/armory/character/shield-wall\nRealm: not-a-realm\n", file, "Add character: Shield Wall")).rejects.toThrow(/could not be added/);
    await expect(appendCharacterFromIssue(`https://worldofwarcraft.blizzard.com/en-us/forever/us/armory/character/${"b".repeat(30)}`, file, "Add character: Long")).rejects.toThrow(/could not be added/);
    await expect(appendCharacterFromIssue(`Armory URL: https://worldofwarcraft.blizzard.com/en-us/forever/us/armory/character/shield-wall\nRealm: ${"r".repeat(30)}\n`, file, "Add character: Shield Wall")).rejects.toThrow(/could not be added/);
  });

  it("can validate without writing characters.json", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "wfa-"));
    const file = path.join(dir, "characters.json");
    await writeFile(file, "[]\n");
    const result = await appendCharacterFromIssue("Armory URL: https://worldofwarcraft.blizzard.com/en-us/forever/us/armory/character/shield-wall\n", file, "Add character: Shield Wall", false);
    expect(result.added).toBe(true);
    expect(JSON.parse(await readFile(file, "utf8"))).toEqual([]);
  });
});
