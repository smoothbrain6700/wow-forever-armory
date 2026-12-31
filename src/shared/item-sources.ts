import bossOrderFile from "../../data/catalog/boss-order.json" with { type: "json" };
import npcWingsFile from "../../data/catalog/npc-wings.json" with { type: "json" };
import correctionsFile from "../../data/catalog/source-corrections.json" with { type: "json" };
import type { ItemSource } from "./types";

export interface SourceMore {
  t?: number;
  ti?: number;
  n?: string;
  z?: number;
  c?: number;
  bd?: number;
  dd?: number;
}

export interface NpcTooltipInfo {
  id: number;
  name: string;
  zoneId: number | null;
  rare: boolean;
}

export interface QuestTooltipInfo {
  id: number;
  name: string;
}

export interface ObjectTooltipInfo {
  id: number;
  name: string;
  zoneId: number | null;
}

export interface LootNpc {
  id: number;
  name: string;
  zoneId: number | null;
  classification: number | null;
  boss: boolean;
  dropChance: number | null;
}

export interface BossOrderEntry {
  order: number;
  npcId: number;
  name: string;
  rare: boolean;
  classification: number;
}

export interface BossOrderTable {
  source: string;
  wings: Record<string, { journal: string; zonePage: string; bosses: BossOrderEntry[] }>;
}

export interface NpcWingTable {
  source: string;
  npcs: Record<string, string>;
}

export interface SourceCorrectionTable {
  source: string;
  items: Record<string, { npcId: number; name: string }>;
}

const bossOrder = bossOrderFile as BossOrderTable;
const npcWings = npcWingsFile as NpcWingTable;
const corrections = correctionsFile as SourceCorrectionTable;

const orderByNpc = new Map<number, BossOrderEntry & { wing: string }>();
for (const [wing, info] of Object.entries(bossOrder.wings)) {
  for (const boss of info.bosses) orderByNpc.set(boss.npcId, { ...boss, wing });
}

export function wingForNpc(npcId: number, table: NpcWingTable = npcWings): string | null {
  return table.npcs[String(npcId)] ?? null;
}

export function bossOrderForNpc(npcId: number, table: BossOrderTable = bossOrder): (BossOrderEntry & { wing: string }) | null {
  if (table === bossOrder) return orderByNpc.get(npcId) ?? null;
  for (const [wing, info] of Object.entries(table.wings)) {
    const boss = info.bosses.find((entry) => entry.npcId === npcId);
    if (boss) return { ...boss, wing };
  }
  return null;
}

export function bossOrderLabel(order: number): string {
  const mod100 = order % 100;
  const suffix = mod100 >= 11 && mod100 <= 13 ? "th" : order % 10 === 1 ? "st" : order % 10 === 2 ? "nd" : order % 10 === 3 ? "rd" : "th";
  return `${order}${suffix} boss`;
}

export function sourceTypeLabel(type: string | null | undefined): string | null {
  if (type === "boss") return "Boss drop";
  if (type === "quest") return "Quest reward";
  if (type === "rare") return "Rare spawn";
  if (type === "trash") return "Trash drop";
  return null;
}

export function formatDropChance(chance: number): string {
  const rounded = Math.round(chance * 100) / 100;
  return `${rounded}%`;
}

export function npcUrl(npcId: number): string {
  return `https://www.wowhead.com/forever/npc=${npcId}`;
}

export function questUrl(questId: number): string {
  return `https://www.wowhead.com/forever/quest=${questId}`;
}

export function parseItemXmlSources(xml: string): SourceMore[] {
  const block = xml.match(/<json><!\[CDATA\[([\s\S]*?)\]\]><\/json>/);
  if (!block?.[1]) return [];
  const parsed = JSON.parse(`{${block[1]}}`) as { sourcemore?: SourceMore[] };
  return Array.isArray(parsed.sourcemore) ? parsed.sourcemore : [];
}

export function parseTooltipDropChance(tooltipHtml: string): number | null {
  const match = tooltipHtml.match(/Drop Chance:\s*([0-9]+(?:\.[0-9]+)?)%/i);
  if (!match) return null;
  const chance = Number(match[1]);
  return Number.isFinite(chance) ? chance : null;
}

function extractJsonArray(html: string, from: number): unknown[] | null {
  const start = html.indexOf("[", from);
  if (start < 0) return null;
  let depth = 0;
  for (let index = start; index < html.length; index++) {
    const char = html[index];
    if (char === "[") depth += 1;
    else if (char === "]") {
      depth -= 1;
      if (depth === 0) {
        try {
          const parsed = JSON.parse(html.slice(start, index + 1)) as unknown;
          return Array.isArray(parsed) ? parsed : null;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function listviewData(html: string, viewId: string): Record<string, unknown>[] {
  const marker = `id: '${viewId}'`;
  const at = html.indexOf(marker);
  if (at < 0) return [];
  const dataAt = html.indexOf("data:", at);
  if (dataAt < 0) return [];
  const rows = extractJsonArray(html, dataAt);
  if (!rows) return [];
  return rows.filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === "object" && !Array.isArray(row));
}

function lootPercent(row: Record<string, unknown>): number | null {
  const count = typeof row.count === "number" ? row.count : null;
  const outof = typeof row.outof === "number" ? row.outof : null;
  if (count == null || outof == null || outof <= 0) return null;
  return Math.round((count / outof) * 10000) / 100;
}

export function parseItemDroppedBy(html: string): LootNpc[] {
  return listviewData(html, "dropped-by").flatMap((row) => {
    const id = typeof row.id === "number" ? row.id : null;
    const name = typeof row.name === "string" ? row.name : null;
    if (id == null || !name) return [];
    const location = Array.isArray(row.location) ? row.location.find((value) => typeof value === "number") : null;
    return [{
      id,
      name,
      zoneId: typeof location === "number" ? location : null,
      classification: typeof row.classification === "number" ? row.classification : null,
      boss: row.boss === 1,
      dropChance: lootPercent(row),
    }];
  });
}

export function parseItemRewardFrom(html: string): { id: number; name: string; zoneId: number | null }[] {
  return listviewData(html, "reward-from-q").flatMap((row) => {
    const id = typeof row.id === "number" ? row.id : null;
    const name = typeof row.name === "string" ? row.name : null;
    if (id == null || !name) return [];
    return [{ id, name, zoneId: typeof row.category === "number" ? row.category : null }];
  });
}

export function parseItemContainedIn(html: string): { id: number; name: string; zoneId: number | null; dropChance: number | null }[] {
  return listviewData(html, "contained-in-object").flatMap((row) => {
    const id = typeof row.id === "number" ? row.id : null;
    const name = typeof row.name === "string" ? row.name : null;
    if (id == null || !name) return [];
    const location = Array.isArray(row.location) ? row.location.find((value) => typeof value === "number") : null;
    return [{
      id,
      name,
      zoneId: typeof location === "number" ? location : null,
      dropChance: lootPercent(row),
    }];
  });
}

export function parseNpcTooltip(payload: { name?: string; tooltip?: string; map?: { zone?: number } }, npcId: number): NpcTooltipInfo {
  const tooltip = payload.tooltip ?? "";
  return {
    id: npcId,
    name: payload.name ?? "",
    zoneId: typeof payload.map?.zone === "number" ? payload.map.zone : null,
    rare: /\(Rare(?: Elite)?\)/i.test(tooltip) || /\bRare Elite\b/i.test(tooltip),
  };
}

export function parseQuestTooltip(payload: { name?: string }, questId: number): QuestTooltipInfo {
  return { id: questId, name: payload.name ?? "" };
}

export function parseObjectTooltip(payload: { name?: string; map?: { zone?: number } }, objectId: number): ObjectTooltipInfo {
  return {
    id: objectId,
    name: payload.name ?? "",
    zoneId: typeof payload.map?.zone === "number" ? payload.map.zone : null,
  };
}

export function parseZoneTooltip(payload: { name?: string }): string | null {
  return payload.name?.trim() ? payload.name.trim() : null;
}

function classifyNpc(npcId: number, rareHint: boolean, bossDrop: boolean): string {
  const ordered = bossOrderForNpc(npcId);
  if (rareHint || ordered?.rare || ordered?.classification === 2) return "rare";
  if (ordered || bossDrop) return "boss";
  return "trash";
}

function placeFields(npcId: number | null, zoneId: number | null, zoneName: string | null): Pick<ItemSource, "wing" | "zoneId" | "zoneName" | "bossOrder"> {
  const wing = npcId != null ? wingForNpc(npcId) : null;
  const ordered = npcId != null ? bossOrderForNpc(npcId) : null;
  return {
    wing,
    zoneId,
    zoneName,
    bossOrder: ordered?.order ?? null,
  };
}

export function correctionForItem(itemId: number): { npcId: number; name: string } | null {
  return corrections.items[String(itemId)] ?? null;
}

export function buildItemSources(input: {
  itemId: number;
  xmlSources: SourceMore[];
  tooltipDropChance: number | null;
  droppedBy?: LootNpc[];
  rewards?: { id: number; name: string; zoneId: number | null }[];
  containedIn?: { id: number; name: string; zoneId: number | null; dropChance: number | null }[];
  npcs?: Map<number, NpcTooltipInfo>;
  quests?: Map<number, QuestTooltipInfo>;
  objects?: Map<number, ObjectTooltipInfo>;
  zones?: Map<number, string>;
}): ItemSource[] {
  const sources: ItemSource[] = [];
  const namedXml = input.xmlSources.filter((row) => row.n || row.ti);
  const droppedBy = input.droppedBy ?? [];
  const rewards = input.rewards ?? [];
  const containedIn = input.containedIn ?? [];

  if (droppedBy.length) {
    for (const npc of droppedBy) {
      const tip = input.npcs?.get(npc.id);
      const zoneId = tip?.zoneId ?? npc.zoneId;
      const zoneName = zoneId != null ? input.zones?.get(zoneId) ?? null : null;
      sources.push({
        type: classifyNpc(npc.id, Boolean(tip?.rare) || npc.classification === 2, npc.boss),
        name: tip?.name || npc.name,
        dropChance: npc.dropChance,
        url: npcUrl(npc.id),
        npcId: npc.id,
        questId: null,
        objectId: null,
        ...placeFields(npc.id, zoneId, zoneName),
      });
    }
  } else if (rewards.length) {
    for (const quest of rewards) {
      const tip = input.quests?.get(quest.id);
      const zoneName = quest.zoneId != null ? input.zones?.get(quest.zoneId) ?? null : null;
      sources.push({
        type: "quest",
        name: tip?.name || quest.name,
        dropChance: null,
        url: questUrl(quest.id),
        npcId: null,
        questId: quest.id,
        objectId: null,
        wing: null,
        zoneId: quest.zoneId,
        zoneName,
        bossOrder: null,
      });
    }
  } else {
    for (const row of namedXml) {
      if (row.t === 5 && row.ti) {
        const tip = input.quests?.get(row.ti);
        const zoneId = row.c ?? row.z ?? null;
        const zoneName = zoneId != null ? input.zones?.get(zoneId) ?? null : null;
        sources.push({
          type: "quest",
          name: tip?.name || row.n || "",
          dropChance: null,
          url: questUrl(row.ti),
          npcId: null,
          questId: row.ti,
          objectId: null,
          wing: null,
          zoneId,
          zoneName,
          bossOrder: null,
        });
        continue;
      }
      if (row.t === 2 && row.ti) {
        const tip = input.objects?.get(row.ti);
        const contained = containedIn.find((entry) => entry.id === row.ti);
        const zoneId = tip?.zoneId ?? contained?.zoneId ?? row.z ?? null;
        const zoneName = zoneId != null ? input.zones?.get(zoneId) ?? null : null;
        sources.push({
          type: "object",
          name: tip?.name || contained?.name || row.n || "",
          dropChance: contained?.dropChance ?? input.tooltipDropChance,
          url: null,
          npcId: null,
          questId: null,
          objectId: row.ti,
          wing: null,
          zoneId,
          zoneName,
          bossOrder: null,
        });
        continue;
      }
      if (row.t === 1 && row.ti) {
        const tip = input.npcs?.get(row.ti);
        const zoneId = tip?.zoneId ?? row.z ?? null;
        const zoneName = zoneId != null ? input.zones?.get(zoneId) ?? null : null;
        const chance = namedXml.filter((entry) => entry.t === 1).length === 1 ? input.tooltipDropChance : null;
        sources.push({
          type: classifyNpc(row.ti, Boolean(tip?.rare), row.bd === 1),
          name: tip?.name || row.n || "",
          dropChance: chance,
          url: npcUrl(row.ti),
          npcId: row.ti,
          questId: null,
          objectId: null,
          ...placeFields(row.ti, zoneId, zoneName),
        });
      }
    }
  }

  const correction = correctionForItem(input.itemId);
  if (correction) {
    const tip = input.npcs?.get(correction.npcId);
    const previousChance = sources.find((source) => source.dropChance != null)?.dropChance ?? input.tooltipDropChance;
    const zoneId = tip?.zoneId ?? sources[0]?.zoneId ?? null;
    const zoneName = zoneId != null ? input.zones?.get(zoneId) ?? sources[0]?.zoneName ?? null : sources[0]?.zoneName ?? null;
    return [{
      type: classifyNpc(correction.npcId, Boolean(tip?.rare), true),
      name: correction.name,
      dropChance: previousChance ?? null,
      url: npcUrl(correction.npcId),
      npcId: correction.npcId,
      questId: null,
      objectId: null,
      ...placeFields(correction.npcId, zoneId, zoneName),
    }];
  }

  return sources.filter((source) => source.name);
}

export function sourcesAreNamed(sources: ItemSource[] | undefined): boolean {
  return Boolean(sources?.some((source) => source.name && (source.npcId || source.questId || source.objectId || source.url)));
}

export function displayPlace(source: ItemSource): string | null {
  return source.wing || source.zoneName || null;
}
