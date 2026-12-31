import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { extractInitialState, normalizeArmoryState } from "../src/shared/armory-page";
import { characterId, parseArmoryUrl } from "../src/shared/armory-url";
import { parseWowheadTooltip } from "../src/shared/tooltip-parser";
import type { GearMap, ItemDef, NormalizedCharacter, UpgradeEntry, UpgradeList, UpgradeTier } from "../src/shared/types";

interface CharacterRequest {
  region: string;
  realm: string;
  name: string;
  armoryUrl: string;
}

interface CharacterIndexEntry {
  id: string;
  displayName: string;
  region: string;
  realm: string;
  ruleset: string | null;
  level: number;
  classId: string;
  specId: string;
  avatarUrl: string | null;
  updatedAt: string;
}

const root = process.cwd();
const outDir = path.join(root, "public", "data");
const dataEnv = process.env.WFA_DATA_ENV ?? "16";
const offline = process.env.WFA_SCRAPE_OFFLINE === "1";

async function readJson<T>(file: string): Promise<T> {
  return JSON.parse(await readFile(file, "utf8")) as T;
}

async function writeJson(file: string, value: unknown) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(value, null, 2)}\n`);
}

async function fetchText(url: string): Promise<string> {
  const response = await fetch(url, { headers: { accept: "text/html", "user-agent": "wow-forever-armory-scraper" }, redirect: "follow" });
  if (!response.ok) throw new Error(`Armory request failed with HTTP ${response.status}`);
  const text = await response.text();
  if (text.length > 1_500_000) throw new Error("Armory response was too large");
  return text;
}

async function fetchTooltip(itemId: number, bonusIds: number[] = []): Promise<{ payload: { name: string; quality: number; icon: string; tooltip: string }; item: ItemDef }> {
  const bonus = bonusIds.length ? `&bonus=${bonusIds.join(":")}` : "";
  const url = `https://nether.wowhead.com/tooltip/item/${itemId}?dataEnv=${encodeURIComponent(dataEnv)}&locale=0${bonus}`;
  const response = await fetch(url, { headers: { accept: "application/json", "user-agent": "wow-forever-armory-scraper" } });
  if (!response.ok) throw new Error(`Wowhead request failed with HTTP ${response.status}`);
  const payload = await response.json() as { name: string; quality: number; icon: string; tooltip: string };
  if (!payload?.name || !payload.tooltip) throw new Error("Wowhead response was malformed");
  return {
    payload,
    item: parseWowheadTooltip(payload, itemId, new Date().toISOString(), `https://www.wowhead.com/forever/item=${itemId}`),
  };
}

function itemKey(itemId: number, bonusIds: number[] = []): string {
  return bonusIds.length ? `${itemId}-b${bonusIds.join("-")}` : String(itemId);
}

async function loadExistingItem(key: string): Promise<ItemDef | null> {
  const candidates = [
    path.join(outDir, "items", `${key}.json`),
    path.join(root, "data", "items", key.includes("-b") ? path.join("variants", `${key}.json`) : `${key}.json`),
  ];
  for (const file of candidates) {
    try {
      return await readJson<ItemDef>(file);
    } catch {
      // try the next cache
    }
  }
  return null;
}

async function seedCharacter(): Promise<{ character: NormalizedCharacter; gear: GearMap; upgrades: UpgradeList }> {
  const character = await readJson<NormalizedCharacter>(path.join(root, "data/seed/smooth-pain/character.json"));
  const gearFile = await readJson<{ gear: GearMap }>(path.join(root, "data/seed/smooth-pain/gear.json"));
  const priority = await readJson<{ tiers: UpgradeTier[]; entries: Array<UpgradeEntry & { dungeonId: string }> }>(path.join(root, "data/seed/smooth-pain/priority.json"));
  const dungeons = await readJson<{ dungeons: { id: string; name: string }[] }>(path.join(root, "data/catalog/dungeons.json"));
  character.gear = gearFile.gear;
  return {
    character,
    gear: gearFile.gear,
    upgrades: {
      id: "us-smooth-pain",
      revision: 1,
      tiers: priority.tiers,
      entries: priority.entries.map((entry) => ({
        ...entry,
        dungeonName: dungeons.dungeons.find((dungeon) => dungeon.id === entry.dungeonId)?.name ?? null,
        pairedItemId: entry.pairedItemId ?? null,
      })),
    },
  };
}

async function emptyUpgrades(id: string): Promise<UpgradeList> {
  return { id, revision: 1, tiers: [{ id: "tier-1", label: "Tier 1", order: 1 }], entries: [] };
}

async function cacheIcon(icon: string) {
  if (!icon || offline) return;
  const file = path.join(root, "public", "icons", `${icon}.jpg`);
  try {
    await readFile(file);
    return;
  } catch {
    // download the missing icon
  }
  try {
    const response = await fetch(`https://wow.zamimg.com/images/wow/icons/large/${icon}.jpg`, { headers: { "user-agent": "wow-forever-armory-scraper" } });
    if (!response.ok) return;
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length < 32 || bytes.length > 400_000) return;
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, bytes);
  } catch {
    // the site falls back to the placeholder icon
  }
}

async function main() {
  const requests = await readJson<CharacterRequest[]>(path.join(root, "data/characters.json"));
  const items = new Map<string, ItemDef>();
  const index: CharacterIndexEntry[] = [];

  for (const request of requests) {
    const parsed = parseArmoryUrl(request.armoryUrl);
    if (!parsed) throw new Error(`Invalid armory URL for ${request.name}`);
    const id = characterId(parsed.region, parsed.slug);
    let character: NormalizedCharacter;
    let gear: GearMap;
    let upgrades: UpgradeList;
    try {
      if (offline) throw new Error("offline");
      const html = await fetchText(parsed.armoryUrl);
      character = normalizeArmoryState(extractInitialState(html), {
        firstName: parsed.name.split(" ")[0] ?? parsed.slug,
        surname: parsed.name.split(" ").slice(1).join(" ") || parsed.slug,
        slug: parsed.slug,
        region: parsed.region,
      }, "armory-page");
      gear = character.gear;
    } catch (error) {
      if (parsed.slug !== "smooth-pain" || parsed.region !== "us") throw error;
      const seed = await seedCharacter();
      character = seed.character;
      gear = seed.gear;
      console.error(`Using seed data for ${request.name}: ${error instanceof Error ? error.message : "scrape failed"}`);
    }
    if (parsed.slug === "smooth-pain" && parsed.region === "us") {
      upgrades = (await seedCharacter()).upgrades;
    } else {
      try {
        const previous = await readJson<{ upgrades: UpgradeList }>(path.join(outDir, "characters", `${id}.json`));
        upgrades = previous.upgrades;
      } catch {
        upgrades = await emptyUpgrades(id);
      }
    }

    const needed = new Map<string, { itemId: number; bonusIds: number[] }>();
    for (const piece of Object.values(gear)) {
      if (!piece) continue;
      needed.set(itemKey(piece.itemId, piece.variant?.bonusIds ?? []), { itemId: piece.itemId, bonusIds: piece.variant?.bonusIds ?? [] });
    }
    for (const entry of upgrades.entries) needed.set(itemKey(entry.itemId, entry.variant?.bonusIds ?? []), { itemId: entry.itemId, bonusIds: entry.variant?.bonusIds ?? [] });

    for (const [key, ref] of needed) {
      if (items.has(key)) continue;
      let item = offline ? await loadExistingItem(key) : null;
      if (!item && !offline) {
        try {
          const fetched = await fetchTooltip(ref.itemId, ref.bonusIds);
          item = fetched.item;
          await writeJson(path.join(outDir, "tooltips", `${key}.json`), fetched.payload);
          await new Promise((resolve) => setTimeout(resolve, 150));
        } catch (error) {
          console.error(`Item ${key}: ${error instanceof Error ? error.message : "fetch failed"}`);
          item = await loadExistingItem(key);
        }
      }
      if (!item) item = await loadExistingItem(key);
      if (!item) throw new Error(`No item data for ${key}`);
      items.set(key, item);
      await writeJson(path.join(outDir, "items", `${key}.json`), item);
      await cacheIcon(item.icon);
    }

    const displayName = request.name || character.displayName;
    await writeJson(path.join(outDir, "characters", `${id}.json`), {
      id,
      displayName,
      character: { ...character, displayName, gear },
      gear,
      upgrades,
      snapshot: { source: character.source, capturedAt: character.capturedAt, sourceUpdatedAt: character.sourceUpdatedAt },
    });
    index.push({
      id,
      displayName,
      region: character.region,
      realm: request.realm || character.ruleset || "",
      ruleset: character.ruleset,
      level: character.level,
      classId: character.classId,
      specId: character.specId,
      avatarUrl: character.media.avatarUrl,
      updatedAt: character.capturedAt,
    });
  }

  index.sort((a, b) => Number(b.displayName === "Smooth Pain") - Number(a.displayName === "Smooth Pain") || a.displayName.localeCompare(b.displayName));
  await writeJson(path.join(outDir, "characters.json"), { characters: index });
  await writeJson(path.join(outDir, "items.json"), Object.fromEntries(items));
  console.log(`Wrote ${index.length} characters and ${items.size} items`);
}

await main();
