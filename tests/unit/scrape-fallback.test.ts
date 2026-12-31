import { cp, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { runScrape } from "../../scripts/scrape";

const root = path.resolve(import.meta.dirname, "../..");

async function workspace(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wfa-scrape-"));
  await mkdir(path.join(dir, "data"), { recursive: true });
  await mkdir(path.join(dir, "public", "data", "characters"), { recursive: true });
  await mkdir(path.join(dir, "public", "data", "items"), { recursive: true });
  await cp(path.join(root, "data/characters.json"), path.join(dir, "data/characters.json"));
  await cp(path.join(root, "public/data"), path.join(dir, "public/data"), { recursive: true });
  await cp(path.join(root, "data/items"), path.join(dir, "data/items"), { recursive: true });
  await cp(path.join(root, "data/seed"), path.join(dir, "data/seed"), { recursive: true });
  await cp(path.join(root, "data/catalog"), path.join(dir, "data/catalog"), { recursive: true });
  return dir;
}

function forbiddenFetch(): typeof fetch {
  return (async () => new Response("blocked", { status: 403 })) as typeof fetch;
}

describe("scrape fallback", () => {
  it("keeps previously published data when the armory returns 403", async () => {
    const dir = await workspace();
    const file = path.join(dir, "public/data/characters/us-smooth-pain.json");
    const previous = JSON.parse(await readFile(file, "utf8")) as { snapshot: { capturedAt: string }; displayName: string };
    previous.snapshot.capturedAt = "2026-12-31T01:15:11.000Z";
    previous.displayName = "Smooth Pain Live";
    await writeFile(file, `${JSON.stringify(previous, null, 2)}\n`);

    const result = await runScrape({ root: dir, fetchImpl: forbiddenFetch() });
    expect(result.kept).toBe(1);
    expect(result.published).toBe(0);
    const kept = JSON.parse(await readFile(file, "utf8")) as { snapshot: { capturedAt: string }; displayName: string };
    expect(kept.snapshot.capturedAt).toBe("2026-12-31T01:15:11.000Z");
    expect(kept.displayName).toBe("Smooth Pain Live");
    expect(kept.snapshot.capturedAt).not.toBe("2026-12-30T04:44:48.000Z");
  });

  it("continues with other characters when one armory request returns 403", async () => {
    const dir = await workspace();
    const characters = [
      { region: "us", realm: "pvp", name: "Smooth Pain", armoryUrl: "https://worldofwarcraft.blizzard.com/en-us/forever/us/armory/character/smooth-pain" },
      { region: "us", realm: "pvp", name: "Shield Wall", armoryUrl: "https://worldofwarcraft.blizzard.com/en-us/forever/us/armory/character/shield-wall" },
    ];
    await writeFile(path.join(dir, "data/characters.json"), `${JSON.stringify(characters, null, 2)}\n`);
    const smooth = JSON.parse(await readFile(path.join(dir, "public/data/characters/us-smooth-pain.json"), "utf8")) as Record<string, unknown>;
    const shield = structuredClone(smooth) as { id: string; displayName: string; character: { displayName: string; slug: string }; snapshot: { capturedAt: string } };
    shield.id = "us-shield-wall";
    shield.displayName = "Shield Wall Kept";
    shield.character.displayName = "Shield Wall Kept";
    shield.character.slug = "shield-wall";
    shield.snapshot.capturedAt = "2026-12-31T02:00:00.000Z";
    await writeFile(path.join(dir, "public/data/characters/us-shield-wall.json"), `${JSON.stringify(shield, null, 2)}\n`);

    const html = await readFile(path.join(root, "tests/fixtures/armory-smooth-pain.html"), "utf8");
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/character/shield-wall")) return new Response("blocked", { status: 403 });
      if (url.includes("worldofwarcraft.blizzard.com")) return new Response(html, { status: 200 });
      if (url.includes("nether.wowhead.com/tooltip/item/")) {
        const id = url.match(/item\/(\d+)/)?.[1] ?? "18727";
        const bonus = url.includes("bonus=") ? "-b12745" : "";
        const fixture = path.join(root, "tests/fixtures/tooltips", `${id}${bonus}.json`);
        try {
          return new Response(await readFile(fixture, "utf8"), { status: 200, headers: { "content-type": "application/json" } });
        } catch {
          return new Response(await readFile(path.join(root, "tests/fixtures/tooltips/18727.json"), "utf8"), { status: 200, headers: { "content-type": "application/json" } });
        }
      }
      return new Response("missing", { status: 404 });
    }) as typeof fetch;

    const result = await runScrape({ root: dir, fetchImpl });
    expect(result.published).toBe(1);
    expect(result.kept).toBe(1);
    const kept = JSON.parse(await readFile(path.join(dir, "public/data/characters/us-shield-wall.json"), "utf8")) as { displayName: string; snapshot: { capturedAt: string } };
    expect(kept.displayName).toBe("Shield Wall Kept");
    expect(kept.snapshot.capturedAt).toBe("2026-12-31T02:00:00.000Z");
    const index = JSON.parse(await readFile(path.join(dir, "public/data/characters.json"), "utf8")) as { characters: { id: string }[] };
    expect(index.characters.map((character) => character.id).sort()).toEqual(["us-shield-wall", "us-smooth-pain"]);
    const published = JSON.parse(await readFile(path.join(dir, "public/data/characters/us-smooth-pain.json"), "utf8")) as { character: { raceId: number; genderId: number } };
    expect(published.character.raceId).toBe(8);
    expect(published.character.genderId).toBe(1);
    const hat = JSON.parse(await readFile(path.join(dir, "public/data/items/18727.json"), "utf8")) as { displayId: number | null };
    expect(hat.displayId).toBe(31177);
  });

  it("keeps previously published data when the armory returns a challenge page", async () => {
    const dir = await workspace();
    const file = path.join(dir, "public/data/characters/us-smooth-pain.json");
    const previous = JSON.parse(await readFile(file, "utf8")) as { snapshot: { capturedAt: string }; displayName: string };
    previous.snapshot.capturedAt = "2026-12-31T01:15:11.000Z";
    previous.displayName = "Smooth Pain Live";
    await writeFile(file, `${JSON.stringify(previous, null, 2)}\n`);
    const challengeFetch = (async () => new Response("<html>challenge</html>", { status: 200 })) as typeof fetch;
    const result = await runScrape({ root: dir, fetchImpl: challengeFetch });
    expect(result.kept).toBe(1);
    const kept = JSON.parse(await readFile(file, "utf8")) as { snapshot: { capturedAt: string }; displayName: string };
    expect(kept.displayName).toBe("Smooth Pain Live");
    expect(kept.snapshot.capturedAt).toBe("2026-12-31T01:15:11.000Z");
  });

  it("keeps previously published data when the armory page cannot be parsed", async () => {
    const dir = await workspace();
    const file = path.join(dir, "public/data/characters/us-smooth-pain.json");
    const previous = JSON.parse(await readFile(file, "utf8")) as { snapshot: { capturedAt: string }; displayName: string };
    previous.displayName = "Smooth Pain Live";
    await writeFile(file, `${JSON.stringify(previous, null, 2)}\n`);
    const parseFetch = (async () => new Response("<script>var characterProfileInitialState = {not json</script>", { status: 200 })) as typeof fetch;
    const result = await runScrape({ root: dir, fetchImpl: parseFetch });
    expect(result.kept).toBe(1);
    const kept = JSON.parse(await readFile(file, "utf8")) as { displayName: string };
    expect(kept.displayName).toBe("Smooth Pain Live");
  });

  it("fails only when every scrape fails and no published data exists", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "wfa-scrape-empty-"));
    await mkdir(path.join(dir, "data"), { recursive: true });
    await writeFile(path.join(dir, "data/characters.json"), await readFile(path.join(root, "data/characters.json")));
    await expect(runScrape({ root: dir, fetchImpl: forbiddenFetch() })).rejects.toThrow(/no previously published data/);
  });
});
