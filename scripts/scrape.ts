import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { extractInitialState, normalizeArmoryState } from "../src/shared/armory-page";
import { characterFileName, characterId, isAllowedRealm, parseArmoryUrl } from "../src/shared/armory-url";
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

interface PublishedCharacter {
  id: string;
  displayName: string;
  character: NormalizedCharacter;
  gear: GearMap;
  upgrades: UpgradeList;
  snapshot: { source: string; capturedAt: string; sourceUpdatedAt: string | null };
}

export interface ScrapeOptions {
  root?: string;
  fetchImpl?: typeof fetch;
  offline?: boolean;
}

export interface ScrapeResult {
  published: number;
  kept: number;
  failed: number;
  items: number;
}

const dataEnv = process.env.WFA_DATA_ENV ?? "16";

async function readJson<T>(file: string): Promise<T> {
  return JSON.parse(await readFile(file, "utf8")) as T;
}

async function writeJson(file: string, value: unknown) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(value, null, 2)}\n`);
}

async function fetchText(fetchImpl: typeof fetch, url: string): Promise<string> {
  const response = await fetchImpl(url, {
    headers: { accept: "text/html", "user-agent": "wow-forever-armory-scraper" },
    redirect: "follow",
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`Armory request failed with HTTP ${response.status}`);
  const text = await response.text();
  if (text.length > 1_500_000) throw new Error("Armory response was too large");
  if (!text.includes("characterProfileInitialState")) throw new Error("Armory page did not include character data");
  return text;
}

async function fetchTooltip(fetchImpl: typeof fetch, itemId: number, bonusIds: number[] = []): Promise<{ payload: { name: string; quality: number; icon: string; tooltip: string }; item: ItemDef }> {
  const bonus = bonusIds.length ? `&bonus=${bonusIds.join(":")}` : "";
  const url = `https://nether.wowhead.com/tooltip/item/${itemId}?dataEnv=${encodeURIComponent(dataEnv)}&locale=0${bonus}`;
  const response = await fetchImpl(url, { headers: { accept: "application/json", "user-agent": "wow-forever-armory-scraper" }, signal: AbortSignal.timeout(15000) });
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

function indexFromPublished(published: PublishedCharacter, request: CharacterRequest): CharacterIndexEntry {
  return {
    id: published.id,
    displayName: published.displayName,
    region: published.character.region,
    realm: request.realm || published.character.ruleset || "",
    ruleset: published.character.ruleset,
    level: published.character.level,
    classId: published.character.classId,
    specId: published.character.specId,
    avatarUrl: published.character.media.avatarUrl,
    updatedAt: published.snapshot.capturedAt,
  };
}

export async function runScrape(options: ScrapeOptions = {}): Promise<ScrapeResult> {
  const root = options.root ?? process.cwd();
  const fetchImpl = options.fetchImpl ?? fetch;
  const offline = options.offline ?? process.env.WFA_SCRAPE_OFFLINE === "1";
  const outDir = path.join(root, "public", "data");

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

  async function loadPublished(id: string): Promise<PublishedCharacter | null> {
    const fileName = characterFileName(id);
    if (!fileName) return null;
    try {
      const published = await readJson<PublishedCharacter>(path.join(outDir, "characters", fileName));
      if (!published?.character || !published.gear || !Array.isArray(published.upgrades?.tiers) || !Array.isArray(published.upgrades?.entries)) return null;
      return published;
    } catch {
      return null;
    }
  }

  async function seedUpgrades(): Promise<UpgradeList> {
    const priority = await readJson<{ tiers: UpgradeTier[]; entries: Array<UpgradeEntry & { dungeonId: string }> }>(path.join(root, "data/seed/smooth-pain/priority.json"));
    const dungeons = await readJson<{ dungeons: { id: string; name: string }[] }>(path.join(root, "data/catalog/dungeons.json"));
    return {
      id: "us-smooth-pain",
      revision: 1,
      tiers: priority.tiers,
      entries: priority.entries.map((entry) => ({
        ...entry,
        dungeonName: dungeons.dungeons.find((dungeon) => dungeon.id === entry.dungeonId)?.name ?? null,
        pairedItemId: entry.pairedItemId ?? null,
      })),
    };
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
      const response = await fetchImpl(`https://wow.zamimg.com/images/wow/icons/large/${icon}.jpg`, { headers: { "user-agent": "wow-forever-armory-scraper" }, signal: AbortSignal.timeout(15000) });
      if (!response.ok) return;
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length < 32 || bytes.length > 400_000) return;
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, bytes);
    } catch {
      // the site falls back to the placeholder icon
    }
  }

  async function collectItems(gear: GearMap, upgrades: UpgradeList, items: Map<string, ItemDef>) {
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
          const fetched = await fetchTooltip(fetchImpl, ref.itemId, ref.bonusIds);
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
  }

  const requests = await readJson<CharacterRequest[]>(path.join(root, "data/characters.json"));
  const items = new Map<string, ItemDef>();
  const index: CharacterIndexEntry[] = [];
  let publishedCount = 0;
  let kept = 0;
  let failed = 0;
  let previousAvailable = false;

  for (const request of requests) {
    const parsed = parseArmoryUrl(request.armoryUrl);
    const realm = (request.realm ?? "").trim().toLowerCase();
    if (!parsed || !isAllowedRealm(realm) || (request.name && request.name.length > 24)) {
      failed += 1;
      console.error(`Skipping invalid character entry ${request.name || request.armoryUrl}`);
      continue;
    }
    const id = characterId(parsed.region, parsed.slug);
    const fileName = characterFileName(id);
    if (!fileName) {
      failed += 1;
      console.error(`Skipping character with an unsafe file name: ${id}`);
      continue;
    }
    const previous = await loadPublished(id);
    if (previous) previousAvailable = true;

    try {
      if (offline) throw new Error("offline");
      const html = await fetchText(fetchImpl, parsed.armoryUrl);
      const character = normalizeArmoryState(extractInitialState(html), {
        firstName: parsed.name.split(" ")[0] ?? parsed.slug,
        surname: parsed.name.split(" ").slice(1).join(" ") || parsed.slug,
        slug: parsed.slug,
        region: parsed.region,
      }, "armory-page");
      const gear = character.gear;
      let upgrades: UpgradeList;
      if (previous?.upgrades) upgrades = previous.upgrades;
      else if (parsed.slug === "smooth-pain" && parsed.region === "us") upgrades = await seedUpgrades();
      else upgrades = { id, revision: 1, tiers: [{ id: "tier-1", label: "Tier 1", order: 1 }], entries: [] };

      await collectItems(gear, upgrades, items);
      const displayName = (request.name || character.displayName).slice(0, 24);
      const published: PublishedCharacter = {
        id,
        displayName,
        character: { ...character, displayName, gear },
        gear,
        upgrades,
        snapshot: { source: character.source, capturedAt: character.capturedAt, sourceUpdatedAt: character.sourceUpdatedAt },
      };
      await writeJson(path.join(outDir, "characters", fileName), published);
      index.push(indexFromPublished(published, { ...request, realm }));
      publishedCount += 1;
    } catch (error) {
      const reason = error instanceof Error ? error.message : "scrape failed";
      if (previous) {
        console.warn(`Keeping previously published data for ${request.name || id}: ${reason}`);
        try {
          await collectItems(previous.gear, previous.upgrades, items);
        } catch (itemError) {
          console.error(`Cached items for ${id}: ${itemError instanceof Error ? itemError.message : "missing"}`);
        }
        index.push(indexFromPublished(previous, { ...request, realm }));
        kept += 1;
      } else {
        failed += 1;
        console.error(`No published data to keep for ${request.name || id}: ${reason}`);
      }
    }
  }

  if (index.length === 0) {
    throw new Error(previousAvailable
      ? "Every character scrape failed and previously published data could not be kept"
      : "Every character scrape failed and no previously published data is available");
  }

  index.sort((a, b) => Number(b.displayName === "Smooth Pain") - Number(a.displayName === "Smooth Pain") || a.displayName.localeCompare(b.displayName));
  await writeJson(path.join(outDir, "characters.json"), { characters: index });
  await writeJson(path.join(outDir, "items.json"), Object.fromEntries(items));
  console.log(`Wrote ${index.length} characters and ${items.size} items (${publishedCount} scraped, ${kept} kept, ${failed} skipped)`);
  return { published: publishedCount, kept, failed, items: items.size };
}

const invoked = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(path.resolve(process.argv[1]!)).href;
if (invoked) {
  runScrape().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "Scrape failed");
    process.exit(1);
  });
}
