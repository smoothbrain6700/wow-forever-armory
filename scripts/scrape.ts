import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { extractInitialState, normalizeArmoryState } from "../src/shared/armory-page";
import { characterFileName, characterId, isAllowedRealm, parseArmoryUrl } from "../src/shared/armory-url";
import {
  buildItemSources,
  displayPlace,
  parseItemContainedIn,
  parseItemDroppedBy,
  parseItemRewardFrom,
  parseItemXmlSources,
  parseNpcTooltip,
  parseObjectTooltip,
  parseQuestTooltip,
  correctionForItem,
  parseZoneTooltip,
  sourcesAreNamed,
  type NpcTooltipInfo,
  type ObjectTooltipInfo,
  type QuestTooltipInfo,
} from "../src/shared/item-sources";
import { parseItemDisplayId } from "../src/shared/model-ids";
import { measureRenderBounds } from "./render-bounds";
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

async function fetchOptionalText(fetchImpl: typeof fetch, url: string, accept: string): Promise<string | null> {
  try {
    const response = await fetchImpl(url, { headers: { accept, "user-agent": "wow-forever-armory-scraper" }, signal: AbortSignal.timeout(15000) });
    if (!response.ok) return null;
    const text = await response.text();
    if (!text || text.length > 1_500_000) return null;
    return text;
  } catch {
    return null;
  }
}

async function fetchOptionalJson<T>(fetchImpl: typeof fetch, url: string): Promise<T | null> {
  const text = await fetchOptionalText(fetchImpl, url, "application/json");
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

function applyUpgradeSources(upgrades: UpgradeList, items: Map<string, ItemDef>): UpgradeList {
  return {
    ...upgrades,
    entries: upgrades.entries.map((entry) => {
      const item = items.get(itemKey(entry.itemId, entry.variant?.bonusIds ?? [])) ?? items.get(String(entry.itemId));
      const source = item?.sources.find((row) => row.name);
      if (!source) return entry;
      const place = displayPlace(source);
      return {
        ...entry,
        dungeonName: place ?? entry.dungeonName,
        source: { type: source.type, name: source.name, url: source.url ?? null },
      };
    }),
  };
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

  const npcCache = new Map<number, NpcTooltipInfo | null>();
  const questCache = new Map<number, QuestTooltipInfo | null>();
  const objectCache = new Map<number, ObjectTooltipInfo | null>();
  const zoneCache = new Map<number, string | null>();

  async function npcInfo(npcId: number): Promise<NpcTooltipInfo | null> {
    if (npcCache.has(npcId)) return npcCache.get(npcId) ?? null;
    const payload = await fetchOptionalJson<{ name?: string; tooltip?: string; map?: { zone?: number } }>(fetchImpl, `https://nether.wowhead.com/tooltip/npc/${npcId}?dataEnv=${encodeURIComponent(dataEnv)}&locale=0`);
    const info = payload?.name ? parseNpcTooltip(payload, npcId) : null;
    npcCache.set(npcId, info);
    await new Promise((resolve) => setTimeout(resolve, 80));
    return info;
  }

  async function questInfo(questId: number): Promise<QuestTooltipInfo | null> {
    if (questCache.has(questId)) return questCache.get(questId) ?? null;
    const payload = await fetchOptionalJson<{ name?: string }>(fetchImpl, `https://nether.wowhead.com/tooltip/quest/${questId}?dataEnv=${encodeURIComponent(dataEnv)}&locale=0`);
    const info = payload?.name ? parseQuestTooltip(payload, questId) : null;
    questCache.set(questId, info);
    await new Promise((resolve) => setTimeout(resolve, 80));
    return info;
  }

  async function objectInfo(objectId: number): Promise<ObjectTooltipInfo | null> {
    if (objectCache.has(objectId)) return objectCache.get(objectId) ?? null;
    const payload = await fetchOptionalJson<{ name?: string; map?: { zone?: number } }>(fetchImpl, `https://nether.wowhead.com/tooltip/object/${objectId}?dataEnv=${encodeURIComponent(dataEnv)}&locale=0`);
    const info = payload?.name ? parseObjectTooltip(payload, objectId) : null;
    objectCache.set(objectId, info);
    await new Promise((resolve) => setTimeout(resolve, 80));
    return info;
  }

  async function zoneName(zoneId: number): Promise<string | null> {
    if (zoneCache.has(zoneId)) return zoneCache.get(zoneId) ?? null;
    const payload = await fetchOptionalJson<{ name?: string }>(fetchImpl, `https://nether.wowhead.com/tooltip/zone/${zoneId}?dataEnv=${encodeURIComponent(dataEnv)}&locale=0`);
    const name = payload ? parseZoneTooltip(payload) : null;
    zoneCache.set(zoneId, name);
    await new Promise((resolve) => setTimeout(resolve, 80));
    return name;
  }

  async function enrichItem(item: ItemDef, previous: ItemDef | null): Promise<ItemDef> {
    if (offline) return previous?.sources?.length ? { ...item, sources: previous.sources } : item;
    try {
      const xml = await fetchOptionalText(fetchImpl, `https://www.wowhead.com/forever/item=${item.id}&xml`, "application/xml");
      if (!xml || !xml.includes("<wowhead>")) {
        const displayId = previous?.displayId ?? item.displayId ?? null;
        if (previous?.sources?.length) return { ...item, sources: previous.sources, displayId };
        return { ...item, displayId };
      }
      const displayId = parseItemDisplayId(xml) ?? previous?.displayId ?? item.displayId ?? null;
      item = { ...item, displayId };
      const xmlSources = parseItemXmlSources(xml);
      const tooltipDropChance = item.sources.find((source) => source.dropChance != null)?.dropChance ?? null;
      const namedXml = xmlSources.some((row) => row.n && row.ti);
      let droppedBy = [] as ReturnType<typeof parseItemDroppedBy>;
      let rewards = [] as ReturnType<typeof parseItemRewardFrom>;
      let containedIn = [] as ReturnType<typeof parseItemContainedIn>;
      if (!namedXml) {
        const html = await fetchOptionalText(fetchImpl, `https://www.wowhead.com/forever/item=${item.id}`, "text/html");
        if (html && html.includes("new Listview")) {
          droppedBy = parseItemDroppedBy(html);
          rewards = parseItemRewardFrom(html);
          containedIn = parseItemContainedIn(html);
        }
      } else if (xmlSources.some((row) => row.t === 2)) {
        const html = await fetchOptionalText(fetchImpl, `https://www.wowhead.com/forever/item=${item.id}`, "text/html");
        if (html && html.includes("new Listview")) containedIn = parseItemContainedIn(html);
      }

      const npcs = new Map<number, NpcTooltipInfo>();
      const quests = new Map<number, QuestTooltipInfo>();
      const objects = new Map<number, ObjectTooltipInfo>();
      const zones = new Map<number, string>();
      const npcIds = new Set<number>();
      for (const row of xmlSources) if (row.t === 1 && row.ti) npcIds.add(row.ti);
      for (const npc of droppedBy) npcIds.add(npc.id);
      const correction = correctionForItem(item.id);
      if (correction) npcIds.add(correction.npcId);
      for (const npcId of npcIds) {
        const info = await npcInfo(npcId);
        if (info) npcs.set(npcId, info);
      }
      for (const row of xmlSources) {
        if (row.t === 5 && row.ti) {
          const info = await questInfo(row.ti);
          if (info) quests.set(row.ti, info);
        }
        if (row.t === 2 && row.ti) {
          const info = await objectInfo(row.ti);
          if (info) objects.set(row.ti, info);
        }
      }
      for (const quest of rewards) {
        const info = await questInfo(quest.id);
        if (info) quests.set(quest.id, info);
      }
      const zoneIds = new Set<number>();
      for (const row of xmlSources) {
        if (row.z) zoneIds.add(row.z);
        if (row.c) zoneIds.add(row.c);
      }
      for (const npc of npcs.values()) if (npc.zoneId) zoneIds.add(npc.zoneId);
      for (const object of objects.values()) if (object.zoneId) zoneIds.add(object.zoneId);
      for (const npc of droppedBy) if (npc.zoneId) zoneIds.add(npc.zoneId);
      for (const quest of rewards) if (quest.zoneId) zoneIds.add(quest.zoneId);
      for (const object of containedIn) if (object.zoneId) zoneIds.add(object.zoneId);
      for (const zoneId of zoneIds) {
        const name = await zoneName(zoneId);
        if (name) zones.set(zoneId, name);
      }

      const sources = buildItemSources({
        itemId: item.id,
        xmlSources,
        tooltipDropChance,
        droppedBy,
        rewards,
        containedIn,
        npcs,
        quests,
        objects,
        zones,
      });
      if (sourcesAreNamed(sources)) {
        const merged = sources.map((source) => {
          if (source.dropChance != null || !previous) return source;
          const prior = previous.sources.find((row) => (source.npcId && row.npcId === source.npcId) || (source.questId && row.questId === source.questId) || (source.objectId && row.objectId === source.objectId) || row.name === source.name);
          return prior?.dropChance != null ? { ...source, dropChance: prior.dropChance } : source;
        });
        return { ...item, sources: merged };
      }
      if (previous && sourcesAreNamed(previous.sources)) return { ...item, sources: previous.sources };
      if (sources.length) return { ...item, sources };
      if (previous?.sources?.length) return { ...item, sources: previous.sources };
      return item;
    } catch (error) {
      console.error(`Item source ${item.id}: ${error instanceof Error ? error.message : "fetch failed"}`);
      const displayId = previous?.displayId ?? item.displayId ?? null;
      if (previous?.sources?.length) return { ...item, sources: previous.sources, displayId };
      return { ...item, displayId };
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
      const previous = await loadExistingItem(key);
      let item = offline ? previous : null;
      let fetchedFresh = false;
      if (!item && !offline) {
        try {
          const fetched = await fetchTooltip(fetchImpl, ref.itemId, ref.bonusIds);
          item = fetched.item;
          fetchedFresh = true;
          await writeJson(path.join(outDir, "tooltips", `${key}.json`), fetched.payload);
          await new Promise((resolve) => setTimeout(resolve, 150));
        } catch (error) {
          console.error(`Item ${key}: ${error instanceof Error ? error.message : "fetch failed"}`);
          item = previous;
        }
      }
      if (!item) item = previous;
      if (!item) throw new Error(`No item data for ${key}`);
      if (fetchedFresh) item = await enrichItem(item, previous);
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
      upgrades = applyUpgradeSources(upgrades, items);
      const displayName = (request.name || character.displayName).slice(0, 24);
      const measuredBounds = character.media.renderUrl ? await measureRenderBounds(fetchImpl, character.media.renderUrl) : null;
      const renderBounds = measuredBounds ?? previous?.character.media.renderBounds ?? null;
      const published: PublishedCharacter = {
        id,
        displayName,
        character: { ...character, displayName, gear, media: { ...character.media, renderBounds } },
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
