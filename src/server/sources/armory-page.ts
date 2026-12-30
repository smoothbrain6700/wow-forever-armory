import { readFile } from "node:fs/promises";
import path from "node:path";
import { convertRating } from "../../shared/domain/stats";
import { defaultSpecFromTalents } from "../../shared/domain/stat-profiles";
import { emptyGear, mapArmorySlot } from "../../shared/slots";
import type { Enchantment, EquippedItem, GearMap, NormalizedCharacter } from "../../shared/types";
import { parseEnchantStats } from "../../shared/tooltip-parser";
import { AppError } from "../http/errors";

const QUALITY: Record<string, number> = { POOR: 0, COMMON: 1, UNCOMMON: 2, RARE: 3, EPIC: 4, LEGENDARY: 5 };

export interface CharacterQuery {
  firstName: string;
  surname: string;
  slug: string;
  region: string;
  ruleset?: string | null;
}

export interface CharacterSource {
  id: string;
  fetch(query: CharacterQuery): Promise<NormalizedCharacter>;
}

export function extractInitialState(html: string): unknown {
  const marker = "var characterProfileInitialState = ";
  const start = html.indexOf(marker);
  if (start < 0) throw new AppError(502, "upstream_error", "Armory page did not include character data");
  const raw = html.slice(start + marker.length);
  let depth = 0;
  let inString = false;
  let escape = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (inString) {
      if (escape) escape = false;
      else if (ch === "\\") escape = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return JSON.parse(raw.slice(0, i + 1));
    }
  }
  throw new AppError(502, "upstream_error", "Armory character data was incomplete");
}

function classIdFromName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, "-");
}

export function normalizeArmoryState(state: unknown, query: CharacterQuery, source: string): NormalizedCharacter {
  const root = state as { character?: Record<string, unknown> };
  const ch = root.character;
  if (!ch || typeof ch !== "object") throw new AppError(502, "upstream_error", "Armory response was malformed");
  const gearRaw = (ch.gear ?? {}) as Record<string, Record<string, unknown> | null>;
  const gear = emptyGear() as GearMap;
  let equipped = 0;
  for (const [rawSlot, item] of Object.entries(gearRaw)) {
    const slot = mapArmorySlot(rawSlot);
    if (!slot || !item) continue;
    const id = Number(item.id);
    if (!Number.isInteger(id) || id <= 0) continue;
    const bonusIds = Array.isArray(item.bonus_list) ? item.bonus_list.map(Number).filter((n) => Number.isInteger(n)) : [];
    const enchantments: Enchantment[] = Array.isArray(item.enchantments)
      ? (item.enchantments as { display_string?: string; enchantment_id?: number }[]).map((enchant) => ({
          id: enchant.enchantment_id ?? null,
          text: enchant.display_string ?? "",
          stats: parseEnchantStats(enchant.display_string ?? ""),
        }))
      : [];
    let durability: EquippedItem["durability"] = null;
    const dura = item.durability as { value?: number; display_string?: string } | undefined;
    if (dura?.value != null) {
      const max = dura.display_string?.includes("/") ? Number(dura.display_string.split("/")[1]) : dura.value;
      durability = { current: dura.value, max: Number.isFinite(max) ? max : dura.value };
    }
    const spells = Array.isArray(item.spells) ? item.spells as { description?: string }[] : [];
    const instanceOverrides = spells.length
      ? { effects: spells.map((spell) => ({ kind: "use" as const, text: spell.description ?? "" })).filter((effect) => effect.text) }
      : null;
    gear[slot] = {
      itemId: id,
      displayName: String(item.name ?? `Item ${id}`),
      variant: bonusIds.length ? { suffixName: null, rand: null, bonusIds, resolvedItemKey: `${id}-b${bonusIds.join("-")}`, manualAddedStats: null } : null,
      enchantments,
      durability,
      instanceOverrides,
    };
    equipped++;
  }
  if (equipped === 0 && Object.keys(gearRaw).length > 0) {
    // A valid character may have no equipment; empty gear object with no recognized slots is still accepted.
  }
  const specs = Array.isArray(ch.specs) ? ch.specs as { id?: string; name?: string; spentPoints?: number }[] : [];
  const talents = specs.map((spec) => ({ specId: String(spec.id ?? ""), name: String(spec.name ?? spec.id ?? ""), points: Number(spec.spentPoints ?? 0) }));
  const className = String((ch.class as { name?: string } | undefined)?.name ?? "");
  const classId = classIdFromName(className);
  const ruleset = ch.ruleset as { slug?: string; name?: string } | undefined;
  const media = ch.media as { avatar?: { url?: string } } | undefined;
  const render = ch.render as { foreground?: { url?: string } } | undefined;
  const updated = ch.lastUpdatedTimestamp as { iso8601?: string } | undefined;
  const firstName = String(ch.name ?? query.firstName);
  const surname = String(ch.surname ?? query.surname);
  return {
    firstName,
    surname,
    displayName: `${firstName} ${surname}`.trim(),
    slug: query.slug,
    region: String(ch.region ?? query.region),
    ruleset: ruleset?.slug ?? null,
    rulesetName: ruleset?.name ?? null,
    level: Number(ch.level ?? 0),
    gender: String((ch.gender as { name?: string } | undefined)?.name ?? ""),
    race: String((ch.race as { name?: string } | undefined)?.name ?? ""),
    faction: String((ch.faction as { name?: string } | undefined)?.name ?? ""),
    classId,
    className,
    guild: (ch.guild as { name?: string } | undefined)?.name ?? null,
    talents,
    specId: defaultSpecFromTalents(classId, talents),
    media: { avatarUrl: media?.avatar?.url ?? null, renderUrl: render?.foreground?.url ?? null },
    gear,
    source,
    sourceUpdatedAt: updated?.iso8601 ?? null,
    capturedAt: new Date().toISOString(),
  };
}

export function armoryUrl(query: CharacterQuery): string {
  return `https://worldofwarcraft.blizzard.com/en-us/forever/${query.region}/armory/character/${query.slug}`;
}

async function readLimited(response: Response, maxBytes: number): Promise<string> {
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.byteLength > maxBytes) throw new AppError(502, "upstream_error", "Armory response was too large");
  return buffer.toString("utf8");
}

export function createArmorySource(options: { fixtureMode: boolean; timeoutMs: number; maxBytes: number }): CharacterSource {
  return {
    id: "armory-page",
    async fetch(query) {
      let html: string;
      if (options.fixtureMode) {
        const e2eSecond = process.env.WFA_E2E === "1" && query.slug === "shield-wall";
        if ((query.slug !== "smooth-pain" && !e2eSecond) || query.region !== "us") {
          throw new AppError(404, "not_found", "Character was not found");
        }
        html = await readFile(path.join(process.cwd(), "tests/fixtures/armory-smooth-pain.html"), "utf8");
      } else {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), options.timeoutMs);
        try {
          const response = await fetch(armoryUrl(query), { signal: controller.signal, headers: { accept: "text/html" }, redirect: "error" });
          if (response.status === 404) throw new AppError(404, "not_found", "Character was not found");
          if (!response.ok) throw new AppError(502, "upstream_error", "Armory lookup failed");
          html = await readLimited(response, options.maxBytes);
        } finally {
          clearTimeout(timer);
        }
      }
      return normalizeArmoryState(extractInitialState(html), query, "armory-page");
    },
  };
}

export function ratingNote(level: number, rating: number) {
  return convertRating("hit", rating, level);
}

export { QUALITY };
