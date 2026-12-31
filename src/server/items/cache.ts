import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { parseWowheadTooltip } from "../../shared/tooltip-parser";
import type { ItemDef } from "../../shared/types";
import type { Database } from "../storage/db";
import { AppError } from "../http/errors";
import { dataRoot } from "../paths";

export interface ItemRef {
  itemId: number;
  bonusIds?: number[];
  rand?: number | null;
}

function cacheKey(ref: ItemRef): string {
  if (ref.bonusIds?.length) return `forever:enUS:${ref.itemId}:b${ref.bonusIds.join("-")}`;
  if (ref.rand) return `forever:enUS:${ref.itemId}:r${ref.rand}`;
  return `forever:enUS:${ref.itemId}`;
}

export class ItemCache {
  private committed = new Map<string, ItemDef>();
  constructor(
    private db: Database,
    private options: { fixtureMode: boolean; dataEnv: string; timeoutMs: number; ttlDays: number; fetchImpl?: typeof fetch },
  ) {}

  async loadCommitted(): Promise<void> {
    const dir = path.join(dataRoot(), "items");
    for (const file of await readdir(dir).catch(() => [])) {
      if (!file.endsWith(".json")) continue;
      const item = JSON.parse(await readFile(path.join(dir, file), "utf8")) as ItemDef;
      this.committed.set(cacheKey({ itemId: item.id }), item);
    }
    const variants = path.join(dir, "variants");
    for (const file of await readdir(variants).catch(() => [])) {
      if (!file.endsWith(".json")) continue;
      const item = JSON.parse(await readFile(path.join(variants, file), "utf8")) as ItemDef;
      const bonus = file.replace(".json", "").split("-b")[1];
      this.committed.set(cacheKey({ itemId: item.id, bonusIds: bonus ? bonus.split("-").map(Number) : [] }), item);
    }
  }

  committedItems(): ItemDef[] {
    return [...this.committed.values()];
  }

  async get(ref: ItemRef, allowFetch: boolean, force = false): Promise<{ item: ItemDef; stale: boolean }> {
    const key = cacheKey(ref);
    const committed = this.committed.get(key);
    const rows = await this.db.query<{ data: ItemDef; expires_at: string; fetched_at: string }>(
      "select data, expires_at, fetched_at from shared_items where cache_key = $1",
      [key],
    );
    const cached = rows[0];
    const fresh = Boolean(cached && new Date(cached.expires_at).getTime() > Date.now());
    if (!force && cached && fresh) return { item: cached.data, stale: false };
    if (!force && committed) return { item: committed, stale: false };
    if (!force && cached) return { item: cached.data, stale: true };
    if (this.options.fixtureMode) {
      if (committed) return { item: committed, stale: false };
      if (cached) return { item: cached.data, stale: true };
      throw new AppError(404, "not_found", "Item is not in the local cache");
    }
    if (!allowFetch && !force) {
      if (cached) return { item: cached.data, stale: true };
      throw new AppError(404, "not_found", "Item is not cached");
    }
    try {
      const item = await this.fetchUpstream(ref);
      await this.save(key, ref, item);
      return { item, stale: false };
    } catch (error) {
      if (cached) return { item: cached.data, stale: true };
      if (committed) return { item: committed, stale: true };
      throw error;
    }
  }

  async search(query: string, slot: string | null, limit: number): Promise<ItemDef[]> {
    const q = query.trim().toLowerCase();
    const found = new Map<number, ItemDef>();
    for (const item of this.committed.values()) {
      if (item.randomEnchantment && item.name.toLowerCase() !== q && !String(item.id).includes(q)) {
        // base random items remain searchable by base name
      }
      if (item.name.toLowerCase().includes(q) || String(item.id) === q) found.set(item.id, item);
    }
    const rows = await this.db.query<{ data: ItemDef }>(
      "select data from shared_items where lower(name) like $1 order by name limit $2",
      [`%${q}%`, limit],
    );
    for (const row of rows) found.set(row.data.id, row.data);
    let list = [...found.values()];
    if (slot) list = list.filter((item) => item.allowedSlots.includes(slot as never) || item.allowedSlots.some((entry) => entry.startsWith(slot)));
    return list.slice(0, limit);
  }

  private async fetchUpstream(ref: ItemRef): Promise<ItemDef> {
    if (this.options.fixtureMode) throw new AppError(404, "not_found", "Item is not in the local cache");
    const negative = await this.db.query<{ expires_at: string }>("select expires_at from item_negatives where cache_key = $1", [cacheKey(ref)]);
    if (negative[0] && new Date(negative[0].expires_at).getTime() > Date.now()) {
      throw new AppError(404, "not_found", "Item was not found");
    }
    const bonus = ref.bonusIds?.length ? `&bonus=${ref.bonusIds.join(":")}` : "";
    const url = `https://nether.wowhead.com/tooltip/item/${ref.itemId}?dataEnv=${encodeURIComponent(this.options.dataEnv)}&locale=0${bonus}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.options.timeoutMs);
    const fetcher = this.options.fetchImpl ?? fetch;
    try {
      const response = await fetcher(url, { signal: controller.signal, headers: { accept: "application/json" } });
      if (response.status === 404) {
        await this.db.query(
          "insert into item_negatives (cache_key, expires_at) values ($1, now() + interval '1 hour') on conflict (cache_key) do update set expires_at = excluded.expires_at",
          [cacheKey(ref)],
        );
        throw new AppError(404, "not_found", "Item was not found");
      }
      if (response.status === 403 || response.status === 429) throw new AppError(503, "upstream_error", "Item source is unavailable");
      if (!response.ok) throw new AppError(502, "upstream_error", "Item lookup failed");
      const payload = await response.json() as { name: string; quality: number; icon: string; tooltip: string };
      if (!payload?.name || !payload.tooltip) throw new AppError(502, "upstream_error", "Item response was malformed");
      return parseWowheadTooltip(payload, ref.itemId, new Date().toISOString(), `https://www.wowhead.com/forever/item=${ref.itemId}`);
    } finally {
      clearTimeout(timer);
    }
  }

  private async save(key: string, ref: ItemRef, item: ItemDef): Promise<void> {
    const expires = new Date(Date.now() + this.options.ttlDays * 86400_000).toISOString();
    await this.db.query(
      `insert into shared_items (cache_key, item_id, game, locale, variant_key, name, data, provider, fetched_at, expires_at)
       values ($1,$2,'forever','enUS',$3,$4,$5::jsonb,'wowhead', now(), $6)
       on conflict (cache_key) do update set name = excluded.name, data = excluded.data, fetched_at = excluded.fetched_at, expires_at = excluded.expires_at`,
      [key, ref.itemId, ref.bonusIds?.join("-") ?? null, item.name, JSON.stringify(item), expires],
    );
  }
}
