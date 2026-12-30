import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Hono } from "hono";
import { getConnInfo } from "@hono/node-server/conninfo";
import { compare } from "../shared/domain/compare";
import { resolveProfile, listProfiles, listClasses } from "../shared/domain/stat-profiles";
import { applySettingsPatch, defaultSettings, resolveSettings } from "../shared/settings/resolve";
import { SETTINGS_SCHEMA } from "../shared/settings/schema";
import { CANONICAL_SLOTS, type EquippedItem, type GearMap, type ItemDef, type ItemSet, type NormalizedCharacter, type Principal, type RefreshMode, type UpgradeEntry } from "../shared/types";
import { isSlotId } from "../shared/slots";
import { authenticate, assertSameOrigin, clearSessionCookie, setSessionCookie } from "./auth/session";
import { newAccessKey, randomToken, sha256 } from "./auth/crypto";
import { AppError, errorBody } from "./http/errors";
import { ItemCache } from "./items/cache";
import { parseCharacterQuery } from "./names";
import { redeemClientKey } from "./redeem-limit";
import { assertRateLimit, hitRateLimit } from "./rate-limit";
import type { CharacterSource } from "./sources/armory-page";
import { blizzardConfigured } from "./sources/blizzard-api";
import type { Database } from "./storage/db";
import { dataRoot } from "./paths";
import { loadStatProfiles } from "./load-profiles";

export interface AppDeps {
  db: Database;
  items: ItemCache;
  sources: CharacterSource[];
  fixtureMode: boolean;
}

const refreshLocks = new Map<string, Promise<unknown>>();
const refreshAt = new Map<string, number>();

export function createApp(deps: AppDeps) {
  const app = new Hono();

  app.use("*", async (c, next) => {
    await next();
    c.header("Cache-Control", "no-store");
    c.header("Referrer-Policy", "no-referrer");
    c.header("X-Content-Type-Options", "nosniff");
    c.header(
      "Content-Security-Policy",
      "default-src 'self'; img-src 'self' https://wow.zamimg.com https://render.worldofwarcraft.com data:; script-src 'self' https://wow.zamimg.com; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self'; frame-ancestors 'none'",
    );
  });

  app.onError((error, c) => {
    if (error instanceof AppError) {
      if (error.headers) for (const [key, value] of Object.entries(error.headers)) c.header(key, value);
      return c.json(errorBody(error), error.status as 400);
    }
    console.error("request failed", safeError(error));
    return c.json({ error: { code: "internal_error", message: publicError(error), details: [] } }, 500);
  });

  app.get("/api/health", async (c) => {
    try {
      await deps.db.query("select 1");
      return c.json({ ok: true });
    } catch (error) {
      console.error("health check failed", safeError(error));
      return c.json({ error: { code: "unavailable", message: "Database is unavailable", details: [] } }, 503);
    }
  });

  app.post("/api/auth/redeem", async (c) => {
    try {
      assertSameOrigin(c);
      const body = await readJson(c);
      const key = typeof body.key === "string" ? body.key.trim() : "";
      // Count only failed redemptions. A successful login never increments
      // the per-client bucket or the global failure bucket. The per-client
      // key is a verified platform identity when the gate supplied one,
      // otherwise the socket address. See redeemClientKey.
      const clientKey = await redeemClientKey(c.req.raw, socketAddress(c));
      const site = await siteSettings(deps.db);
      await assertRateLimit(deps.db, `redeem-client:${clientKey}`, Number(site.redeemPerIp), Number(site.redeemWindowMinutes));
      await assertRateLimit(deps.db, "redeem-global", Number(site.redeemGlobal), Number(site.redeemWindowMinutes));
      if (!key) {
        await hitRateLimit(deps.db, `redeem-client:${clientKey}`, Number(site.redeemPerIp), Number(site.redeemWindowMinutes));
        await hitRateLimit(deps.db, "redeem-global", Number(site.redeemGlobal), Number(site.redeemWindowMinutes));
        throw new AppError(401, "unauthorized", "Invalid access key");
      }
      const rows = await deps.db.query<{ id: string; user_id: string; space_id: string; status: string; expires_at: string | null; role: "admin" | "member"; display_name: string; space_name: string; user_status: string }>(
        `select k.id, k.user_id, k.space_id, k.status, k.expires_at, u.role, u.display_name, u.status as user_status, s.name as space_name
         from access_keys k join users u on u.id = k.user_id join spaces s on s.id = k.space_id
         where k.key_hash = $1`,
        [sha256(key)],
      );
      const row = rows[0];
      const expired = row?.expires_at && new Date(row.expires_at).getTime() < Date.now();
      if (!row || row.status !== "active" || row.user_status !== "active" || expired) {
        await hitRateLimit(deps.db, `redeem-client:${clientKey}`, Number(site.redeemPerIp), Number(site.redeemWindowMinutes));
        await hitRateLimit(deps.db, "redeem-global", Number(site.redeemGlobal), Number(site.redeemWindowMinutes));
        throw new AppError(401, "unauthorized", "Invalid access key");
      }
      const token = randomToken(32);
      const sessionId = randomUUID();
      await deps.db.query(
        "insert into sessions (id, token_hash, user_id, space_id, access_key_id, expires_at) values ($1,$2,$3,$4,$5, now() + interval '30 days')",
        [sessionId, sha256(token), row.user_id, row.space_id, row.id],
      );
      await deps.db.query("update access_keys set first_redeemed_at = coalesce(first_redeemed_at, now()), last_used_at = now() where id = $1", [row.id]);
      setSessionCookie(c, token);
      return c.json({ user: { id: row.user_id, displayName: row.display_name, role: row.role }, space: { id: row.space_id, name: row.space_name } });
    } catch (error) {
      if (error instanceof AppError) console.error("redeem failed", error.status, error.code);
      else console.error("redeem failed", 500, "internal_error");
      throw error;
    }
  });

  app.get("/api/auth/me", async (c) => {
    const principal = await authenticate(c, deps.db);
    const space = await deps.db.query<{ name: string }>("select name from spaces where id = $1", [principal.spaceId]);
    return c.json({ user: { id: principal.userId, displayName: principal.displayName, role: principal.role }, space: { id: principal.spaceId, name: space[0]?.name ?? "" } });
  });

  app.post("/api/auth/logout", async (c) => {
    assertSameOrigin(c);
    const principal = await authenticate(c, deps.db);
    await deps.db.query("delete from sessions where id = $1", [principal.sessionId]);
    clearSessionCookie(c);
    return c.body(null, 204);
  });

  app.get("/api/characters", async (c) => {
    const principal = await authenticate(c, deps.db);
    return c.json({ characters: await listCharacters(deps, principal.spaceId) });
  });

  app.post("/api/characters/lookup", async (c) => {
    const principal = await authenticate(c, deps.db);
    assertSameOrigin(c);
    const body = await readJson(c);
    const query = parseCharacterQuery(body as { name?: string; region?: string; ruleset?: string; url?: string });
    const settings = await userSettings(deps, principal);
    const result = await lookupCharacter(deps, query, String(settings.dataSourceMode) as RefreshMode);
    const mismatch = Boolean(query.ruleset && result.character.ruleset && query.ruleset !== result.character.ruleset);
    return c.json({ character: result.character, source: result.source, warnings: mismatch ? ["Ruleset does not match the selected ruleset"] : result.warnings });
  });

  app.post("/api/characters", async (c) => {
    const principal = await authenticate(c, deps.db);
    assertSameOrigin(c);
    const body = await readJson(c);
    const query = parseCharacterQuery(body as { name?: string; region?: string; ruleset?: string; url?: string });
    const dup = await deps.db.query("select id from characters where space_id = $1 and region = $2 and slug = $3", [principal.spaceId, query.region, query.slug]);
    if (dup[0]) throw new AppError(409, "conflict", "That character is already in this space");
    const settings = await userSettings(deps, principal);
    const result = await lookupCharacter(deps, query, String(settings.dataSourceMode) as RefreshMode);
    if (query.ruleset && result.character.ruleset && query.ruleset !== result.character.ruleset && body.confirmRuleset !== true) {
      throw new AppError(409, "ruleset_mismatch", "Ruleset does not match", [{ expected: query.ruleset, actual: result.character.ruleset }]);
    }
    const detail = await insertCharacter(deps, principal.spaceId, result.character, result.source);
    return c.json({ character: detail }, 201);
  });

  app.get("/api/characters/:id", async (c) => {
    const principal = await authenticate(c, deps.db);
    const detail = await loadCharacter(deps, principal.spaceId, c.req.param("id"));
    const packed = await packItems(deps, detail.gear);
    return c.json({ character: detail, items: packed.items, sets: packed.sets });
  });

  app.patch("/api/characters/:id", async (c) => {
    const principal = await authenticate(c, deps.db);
    assertSameOrigin(c);
    const body = await readJson(c);
    const current = await requireCharacter(deps, principal.spaceId, c.req.param("id"), Number(body.revision));
    const displayName = typeof body.displayName === "string" ? body.displayName.trim() : current.display_name;
    const specId = typeof body.specId === "string" ? body.specId : current.spec_id;
    const sortOrder = typeof body.sortOrder === "number" ? body.sortOrder : current.sort_order;
    await deps.db.query(
      "update characters set display_name = $1, spec_id = $2, sort_order = $3, revision = revision + 1, updated_at = now() where id = $4 and space_id = $5",
      [displayName, specId, sortOrder, current.id, principal.spaceId],
    );
    return c.json({ character: await loadCharacter(deps, principal.spaceId, current.id) });
  });

  app.delete("/api/characters/:id", async (c) => {
    const principal = await authenticate(c, deps.db);
    assertSameOrigin(c);
    const body = await readJson(c);
    const current = await requireCharacter(deps, principal.spaceId, c.req.param("id"), Number(body.revision));
    await deps.db.query("delete from characters where id = $1 and space_id = $2", [current.id, principal.spaceId]);
    return c.body(null, 204);
  });

  app.post("/api/characters/:id/refresh", async (c) => {
    const principal = await authenticate(c, deps.db);
    assertSameOrigin(c);
    const body = await readJson(c);
    const current = await requireCharacter(deps, principal.spaceId, c.req.param("id"), Number(body.revision));
    const mode = (body.mode as RefreshMode | undefined) ?? ((await userSettings(deps, principal)).dataSourceMode as RefreshMode);
    const refreshed = await refreshCharacter(deps, principal, current.id, mode);
    return c.json(refreshed);
  });

  app.get("/api/characters/:id/snapshots", async (c) => {
    const principal = await authenticate(c, deps.db);
    await requireCharacter(deps, principal.spaceId, c.req.param("id"));
    const rows = await deps.db.query<{ id: string; source: string; captured_at: string }>(
      "select id, source, captured_at from gear_snapshots where character_id = $1 and space_id = $2 order by captured_at desc",
      [c.req.param("id"), principal.spaceId],
    );
    return c.json({ snapshots: rows.map((row) => ({ id: row.id, source: row.source, capturedAt: row.captured_at })) });
  });

  app.post("/api/characters/:id/snapshots/:snapshotId/restore", async (c) => {
    const principal = await authenticate(c, deps.db);
    assertSameOrigin(c);
    const body = await readJson(c);
    const current = await requireCharacter(deps, principal.spaceId, c.req.param("id"), Number(body.revision));
    const snap = await deps.db.query<{ character_data: NormalizedCharacter; gear: GearMap; source: string; source_updated_at: string | null }>(
      "select character_data, gear, source, source_updated_at from gear_snapshots where id = $1 and character_id = $2 and space_id = $3",
      [c.req.param("snapshotId"), current.id, principal.spaceId],
    );
    if (!snap[0]) throw new AppError(404, "not_found", "Snapshot not found");
    await saveSnapshot(deps, principal.spaceId, current.id, snap[0].character_data, snap[0].gear, "restore", snap[0].source_updated_at);
    return c.json({ character: await loadCharacter(deps, principal.spaceId, current.id) });
  });

  app.put("/api/characters/:id/gear", async (c) => {
    const principal = await authenticate(c, deps.db);
    assertSameOrigin(c);
    const body = await readJson(c);
    const current = await requireCharacter(deps, principal.spaceId, c.req.param("id"), Number(body.revision));
    const detail = await loadCharacter(deps, principal.spaceId, current.id);
    const gear = normalizeGear(body.gear);
    await saveSnapshot(deps, principal.spaceId, current.id, { ...detail.character, gear }, gear, "manual", detail.character.sourceUpdatedAt);
    return c.json({ character: await loadCharacter(deps, principal.spaceId, current.id) });
  });

  app.post("/api/import/preview", async (c) => {
    await authenticate(c, deps.db);
    assertSameOrigin(c);
    const body = await readJson(c);
    return c.json(await previewImport(deps, body));
  });

  app.post("/api/import/commit", async (c) => {
    const principal = await authenticate(c, deps.db);
    assertSameOrigin(c);
    const body = await readJson(c);
    const preview = await previewImport(deps, body);
    if (preview.errors.length) throw new AppError(422, "validation_error", "Import has errors", preview.errors);
    const incompatible = preview.warnings.some((warning) => warning.includes("may not fit"));
    if (incompatible && body.confirmIncompatible !== true) {
      throw new AppError(409, "confirmation_required", "Some items do not fit their slots", preview.warnings);
    }
    if (body.characterId) {
      const current = await requireCharacter(deps, principal.spaceId, String(body.characterId), Number(body.revision));
      const detail = await loadCharacter(deps, principal.spaceId, current.id);
      await saveSnapshot(deps, principal.spaceId, current.id, { ...detail.character, gear: preview.normalized.gear }, preview.normalized.gear, "import", detail.character.sourceUpdatedAt);
      if (preview.normalized.upgrades) await replaceUpgrades(deps, principal.spaceId, current.id, preview.normalized.upgrades as { tiers?: { id: string; label: string; order: number }[]; entries?: Array<Record<string, unknown>> });
      return c.json({ character: await loadCharacter(deps, principal.spaceId, current.id) });
    }
    const created = await insertCharacter(deps, principal.spaceId, preview.normalized.character, "manual");
    if (preview.normalized.upgrades) await replaceUpgrades(deps, principal.spaceId, created.id, preview.normalized.upgrades as { tiers?: { id: string; label: string; order: number }[]; entries?: Array<Record<string, unknown>> });
    return c.json({ character: await loadCharacter(deps, principal.spaceId, created.id) }, 201);
  });

  app.get("/api/characters/:id/export", async (c) => {
    const principal = await authenticate(c, deps.db);
    const detail = await loadCharacter(deps, principal.spaceId, c.req.param("id"));
    const upgrades = await loadUpgrades(deps, principal.spaceId, detail.id);
    const settings = await deps.db.query("select stat_profile_id, weight_overrides, settings from character_settings where character_id = $1 and space_id = $2", [detail.id, principal.spaceId]);
    return c.json({ schemaVersion: 1, character: detail.character, gear: detail.gear, upgrades, settings: settings[0] ?? null });
  });

  app.get("/api/export", async (c) => {
    const principal = await authenticate(c, deps.db);
    const characters = await listCharacters(deps, principal.spaceId);
    const full = [];
    for (const summary of characters) {
      const detail = await loadCharacter(deps, principal.spaceId, summary.id);
      full.push({ character: detail.character, gear: detail.gear, upgrades: await loadUpgrades(deps, principal.spaceId, detail.id) });
    }
    return c.json({ schemaVersion: 1, settings: await userSettings(deps, principal), characters: full });
  });

  app.get("/api/characters/:id/upgrades", async (c) => {
    const principal = await authenticate(c, deps.db);
    await requireCharacter(deps, principal.spaceId, c.req.param("id"));
    return c.json({ list: await loadUpgrades(deps, principal.spaceId, c.req.param("id")) });
  });

  app.post("/api/characters/:id/upgrades/entries", async (c) => {
    const principal = await authenticate(c, deps.db);
    assertSameOrigin(c);
    const body = await readJson(c);
    await requireCharacter(deps, principal.spaceId, c.req.param("id"));
    const list = await loadUpgrades(deps, principal.spaceId, c.req.param("id"));
    if (list.revision !== Number(body.revision)) throw new AppError(409, "conflict", "Upgrade list changed on another device");
    const entry = body.entry as Record<string, unknown>;
    const itemId = Number(entry.itemId);
    if (!Number.isInteger(itemId) || itemId <= 0) throw new AppError(422, "validation_error", "Item ID must be a positive integer", [{ field: "itemId" }]);
    await deps.items.get({ itemId }, true);
    const tierId = String(entry.tierId ?? list.tiers[0]?.id ?? "tier-1");
    const rank = Number(entry.rank ?? list.entries.filter((item) => item.tierId === tierId).length + 1);
    await deps.db.query(
      `insert into upgrade_entries (id, list_id, space_id, item_id, variant, tier_id, rank, dungeon_id, dungeon_name, source, slot, note, obtained, hidden)
       values ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10::jsonb,$11,$12,false,false)`,
      [randomUUID(), list.id, principal.spaceId, itemId, entry.variant ? JSON.stringify(entry.variant) : null, tierId, rank, entry.dungeonId ?? null, entry.dungeonName ?? null, JSON.stringify(entry.source ?? { type: "manual", name: "Manual", url: null }), String(entry.slot ?? "head"), String(entry.note ?? "")],
    );
    await bumpList(deps, list.id, principal.spaceId);
    await normalizeRanks(deps, list.id, principal.spaceId);
    return c.json({ list: await loadUpgrades(deps, principal.spaceId, c.req.param("id")) }, 201);
  });

  app.patch("/api/characters/:id/upgrades/entries/:entryId", async (c) => {
    const principal = await authenticate(c, deps.db);
    assertSameOrigin(c);
    const body = await readJson(c);
    const list = await loadUpgrades(deps, principal.spaceId, c.req.param("id"));
    if (list.revision !== Number(body.revision)) throw new AppError(409, "conflict", "Upgrade list changed on another device");
    const patch = (body.patch ?? {}) as Record<string, unknown>;
    const current = list.entries.find((entry) => entry.id === c.req.param("entryId"));
    if (!current) throw new AppError(404, "not_found", "Upgrade entry not found");
    await deps.db.query(
      `update upgrade_entries set tier_id = $1, rank = $2, slot = $3, note = $4, obtained = $5, hidden = $6, compare_slot = $7, paired_item_id = $8,
        dungeon_id = $9, dungeon_name = $10, source = $11::jsonb, updated_at = now()
       where id = $12 and list_id = $13 and space_id = $14`,
      [
        patch.tierId ?? current.tierId,
        patch.rank ?? current.rank,
        patch.slot ?? current.slot,
        patch.note ?? current.note,
        patch.obtained ?? current.obtained,
        patch.hidden ?? current.hidden,
        patch.compareSlot === undefined ? current.compareSlot : patch.compareSlot,
        patch.pairedItemId === undefined ? current.pairedItemId : patch.pairedItemId,
        patch.dungeonId === undefined ? current.dungeonId : patch.dungeonId,
        patch.dungeonName === undefined ? current.dungeonName : patch.dungeonName,
        JSON.stringify(patch.source ?? current.source),
        current.id, list.id, principal.spaceId,
      ],
    );
    await bumpList(deps, list.id, principal.spaceId);
    await normalizeRanks(deps, list.id, principal.spaceId);
    return c.json({ list: await loadUpgrades(deps, principal.spaceId, c.req.param("id")) });
  });

  app.delete("/api/characters/:id/upgrades/entries/:entryId", async (c) => {
    const principal = await authenticate(c, deps.db);
    assertSameOrigin(c);
    const body = await readJson(c);
    const list = await loadUpgrades(deps, principal.spaceId, c.req.param("id"));
    if (list.revision !== Number(body.revision)) throw new AppError(409, "conflict", "Upgrade list changed on another device");
    const deleted = await deps.db.query("delete from upgrade_entries where id = $1 and list_id = $2 and space_id = $3 returning id", [c.req.param("entryId"), list.id, principal.spaceId]);
    if (!deleted[0]) throw new AppError(404, "not_found", "Upgrade entry not found");
    await bumpList(deps, list.id, principal.spaceId);
    await normalizeRanks(deps, list.id, principal.spaceId);
    return c.json({ list: await loadUpgrades(deps, principal.spaceId, c.req.param("id")) });
  });

  app.put("/api/characters/:id/upgrades/order", async (c) => {
    const principal = await authenticate(c, deps.db);
    assertSameOrigin(c);
    const body = await readJson(c);
    const list = await loadUpgrades(deps, principal.spaceId, c.req.param("id"));
    if (list.revision !== Number(body.revision)) throw new AppError(409, "conflict", "Upgrade list changed on another device");
    const entries = body.entries as { id: string; tierId: string; rank: number }[];
    const ids = new Set(list.entries.map((entry) => entry.id));
    if (!Array.isArray(entries) || entries.length !== ids.size || entries.some((entry) => !ids.has(entry.id))) {
      throw new AppError(422, "validation_error", "Order must include every existing entry");
    }
    if (Array.isArray(body.tiers)) {
      await deps.db.query("update upgrade_lists set tiers = $1::jsonb where id = $2 and space_id = $3", [JSON.stringify(body.tiers), list.id, principal.spaceId]);
    }
    for (const entry of entries) {
      await deps.db.query("update upgrade_entries set tier_id = $1, rank = $2, updated_at = now() where id = $3 and space_id = $4", [entry.tierId, entry.rank, entry.id, principal.spaceId]);
    }
    await bumpList(deps, list.id, principal.spaceId);
    await normalizeRanks(deps, list.id, principal.spaceId);
    return c.json({ list: await loadUpgrades(deps, principal.spaceId, c.req.param("id")) });
  });

  app.get("/api/items/search", async (c) => {
    await authenticate(c, deps.db);
    const q = c.req.query("q") ?? "";
    const slot = c.req.query("slot") ?? null;
    const limit = Math.min(25, Number(c.req.query("limit") ?? 10) || 10);
    const idMatch = q.match(/(?:item=)?(\d{2,})/) ;
    if (idMatch && (/^\d+$/.test(q.trim()) || q.includes("wowhead.com") || q.includes("item="))) {
      const itemId = Number(idMatch[1]);
      const got = await deps.items.get({ itemId }, true);
      return c.json({ items: [{ id: got.item.id, name: got.item.name, icon: got.item.icon, quality: got.item.quality, allowedSlots: got.item.allowedSlots }] });
    }
    const items = await deps.items.search(q, slot, limit);
    return c.json({ items: items.map((item) => ({ id: item.id, name: item.name, icon: item.icon, quality: item.quality, allowedSlots: item.allowedSlots })) });
  });

  app.get("/api/items/:itemId", async (c) => {
    await authenticate(c, deps.db);
    const itemId = Number(c.req.param("itemId"));
    if (!Number.isInteger(itemId) || itemId <= 0) throw new AppError(422, "validation_error", "Invalid item ID");
    const bonus = c.req.query("bonus");
    const got = await deps.items.get({ itemId, bonusIds: bonus ? bonus.split(/[:,]/).map(Number) : undefined }, true);
    return c.json({ item: got.item, stale: got.stale });
  });

  app.get("/api/profiles", async (c) => {
    await authenticate(c, deps.db);
    await loadStatProfiles();
    const stats = JSON.parse(await readFile(path.join(dataRoot(), "config/stats.json"), "utf8")) as { stats: unknown };
    return c.json({ profiles: listProfiles(), classes: listClasses(), stats: stats.stats });
  });

  app.get("/api/settings", async (c) => {
    const principal = await authenticate(c, deps.db);
    const row = await deps.db.query<{ settings: unknown; revision: number }>("select settings, revision from user_settings where user_id = $1", [principal.userId]);
    return c.json({
      settings: resolveSettings(defaultSettings("user"), row[0]?.settings),
      revision: row[0]?.revision ?? 1,
      schemaVersion: 1,
      schema: SETTINGS_SCHEMA.filter((entry) => entry.scope !== "site" || principal.role === "admin"),
    });
  });

  app.patch("/api/settings", async (c) => {
    const principal = await authenticate(c, deps.db);
    assertSameOrigin(c);
    const body = await readJson(c);
    const row = await deps.db.query<{ settings: unknown; revision: number }>("select settings, revision from user_settings where user_id = $1", [principal.userId]);
    if ((row[0]?.revision ?? 1) !== Number(body.revision)) throw new AppError(409, "conflict", "Settings changed on another device");
    const next = applySettingsPatch(resolveSettings(defaultSettings("user"), row[0]?.settings), body.patch, SETTINGS_SCHEMA.filter((entry) => entry.scope === "user"));
    await deps.db.query("update user_settings set settings = $1::jsonb, revision = revision + 1, updated_at = now() where user_id = $2", [JSON.stringify(next), principal.userId]);
    const updated = await deps.db.query<{ revision: number }>("select revision from user_settings where user_id = $1", [principal.userId]);
    return c.json({ settings: next, revision: updated[0]!.revision, schemaVersion: 1 });
  });

  app.post("/api/settings/reset", async (c) => {
    const principal = await authenticate(c, deps.db);
    assertSameOrigin(c);
    const body = await readJson(c);
    const row = await deps.db.query<{ revision: number }>("select revision from user_settings where user_id = $1", [principal.userId]);
    if ((row[0]?.revision ?? 1) !== Number(body.revision)) throw new AppError(409, "conflict", "Settings changed on another device");
    const next = body.scope === "appearance"
      ? { ...resolveSettings(defaultSettings("user"), (await deps.db.query<{ settings: unknown }>("select settings from user_settings where user_id = $1", [principal.userId]))[0]?.settings), themeAccent: defaultSettings("user").themeAccent!, compactMode: false, iconSize: defaultSettings("user").iconSize! }
      : defaultSettings("user");
    await deps.db.query("update user_settings set settings = $1::jsonb, revision = revision + 1, updated_at = now() where user_id = $2", [JSON.stringify(next), principal.userId]);
    if (body.scope !== "appearance") {
      await deps.db.query(
        "update character_settings set weight_overrides = '{}'::jsonb, revision = revision + 1, updated_at = now() where space_id = $1",
        [principal.spaceId],
      );
    }
    const updated = await deps.db.query<{ revision: number }>("select revision from user_settings where user_id = $1", [principal.userId]);
    return c.json({ settings: next, revision: updated[0]!.revision, schemaVersion: 1 });
  });

  app.get("/api/characters/:id/settings", async (c) => {
    const principal = await authenticate(c, deps.db);
    await requireCharacter(deps, principal.spaceId, c.req.param("id"));
    const row = await deps.db.query<{ stat_profile_id: string | null; weight_overrides: unknown; settings: unknown; revision: number }>(
      "select stat_profile_id, weight_overrides, settings, revision from character_settings where character_id = $1 and space_id = $2",
      [c.req.param("id"), principal.spaceId],
    );
    return c.json({ settings: { statProfileId: row[0]?.stat_profile_id ?? null, weightOverrides: row[0]?.weight_overrides ?? {}, ...(row[0]?.settings as object ?? {}) }, revision: row[0]?.revision ?? 1 });
  });

  app.patch("/api/characters/:id/settings", async (c) => {
    const principal = await authenticate(c, deps.db);
    assertSameOrigin(c);
    const body = await readJson(c);
    const character = await requireCharacter(deps, principal.spaceId, c.req.param("id"));
    await loadStatProfiles();
    const row = await deps.db.query<{ revision: number; weight_overrides: unknown; settings: unknown; stat_profile_id: string | null }>(
      "select revision, weight_overrides, settings, stat_profile_id from character_settings where character_id = $1 and space_id = $2",
      [character.id, principal.spaceId],
    );
    if ((row[0]?.revision ?? 1) !== Number(body.revision)) throw new AppError(409, "conflict", "Settings changed on another device");
    const profileId = body.statProfileId === undefined ? row[0]?.stat_profile_id ?? null : body.statProfileId;
    const weights = body.weightOverrides === undefined ? row[0]?.weight_overrides ?? {} : body.weightOverrides;
    const settings = body.settings === undefined ? row[0]?.settings ?? {} : body.settings;
    await deps.db.query(
      "update character_settings set stat_profile_id = $1, weight_overrides = $2::jsonb, settings = $3::jsonb, revision = revision + 1, updated_at = now() where character_id = $4 and space_id = $5",
      [profileId, JSON.stringify(weights), JSON.stringify(settings), character.id, principal.spaceId],
    );
    if (typeof body.statProfileId === "string") {
      const profile = listProfiles().find((entry) => entry.id === body.statProfileId);
      if (profile) await deps.db.query("update characters set spec_id = $1, revision = revision + 1 where id = $2 and space_id = $3", [profile.specId, character.id, principal.spaceId]);
    }
    const updated = await deps.db.query<{ revision: number }>("select revision from character_settings where character_id = $1", [character.id]);
    return c.json({ settings: { statProfileId: profileId, weightOverrides: weights, ...(settings as object) }, revision: updated[0]!.revision });
  });

  app.get("/api/catalog", async (c) => {
    await authenticate(c, deps.db);
    return c.json(await loadCatalog(deps.db));
  });

  app.get("/api/admin/keys", async (c) => {
    const principal = await requireAdmin(c, deps);
    const rows = await deps.db.query<Record<string, unknown>>(
      `select k.id, k.label, u.role, k.status, k.created_at as "createdAt", k.expires_at as "expiresAt", k.first_redeemed_at as "firstRedeemedAt", k.last_used_at as "lastUsedAt", k.space_id as "spaceId"
       from access_keys k join users u on u.id = k.user_id order by k.created_at`,
    );
    void principal;
    return c.json({ keys: rows });
  });

  app.post("/api/admin/keys", async (c) => {
    const principal = await requireAdmin(c, deps);
    assertSameOrigin(c);
    const body = await readJson(c);
    const label = String(body.label ?? "").trim();
    if (!label) throw new AppError(422, "validation_error", "Label is required", [{ field: "label" }]);
    const secret = newAccessKey();
    const userId = randomUUID();
    const spaceId = randomUUID();
    const keyId = randomUUID();
    await deps.db.withTransaction(async (tx) => {
      await tx.query("insert into users (id, display_name, role, status) values ($1,$2,'member','active')", [userId, label]);
      await tx.query("insert into spaces (id, owner_user_id, name) values ($1,$2,$3)", [spaceId, userId, label]);
      await tx.query("insert into user_settings (user_id, settings) values ($1,$2::jsonb)", [userId, JSON.stringify(defaultSettings("user"))]);
      await tx.query(
        "insert into access_keys (id, space_id, user_id, label, key_hash, status, expires_at) values ($1,$2,$3,$4,$5,'active',$6)",
        [keyId, spaceId, userId, label, sha256(secret), body.expiresAt ?? null],
      );
      await tx.query("insert into audit_log (id, actor_user_id, action, target_type, target_id, metadata) values ($1,$2,'create_key','access_key',$3,$4::jsonb)", [randomUUID(), principal.userId, keyId, JSON.stringify({ label })]);
    });
    return c.json({ key: { id: keyId, label, role: "member", status: "active", spaceId }, secret }, 201);
  });

  app.patch("/api/admin/keys/:id", async (c) => {
    await requireAdmin(c, deps);
    assertSameOrigin(c);
    const body = await readJson(c);
    const label = String(body.label ?? "").trim();
    if (!label) throw new AppError(422, "validation_error", "Label is required");
    const rows = await deps.db.query("update access_keys set label = $1 where id = $2 returning id, label, status", [label, c.req.param("id")]);
    if (!rows[0]) throw new AppError(404, "not_found", "Key not found");
    return c.json({ key: rows[0] });
  });

  app.post("/api/admin/keys/:id/revoke", async (c) => {
    const principal = await requireAdmin(c, deps);
    assertSameOrigin(c);
    const key = await deps.db.query<{ id: string; user_id: string; role: string }>(
      "select k.id, k.user_id, u.role from access_keys k join users u on u.id = k.user_id where k.id = $1",
      [c.req.param("id")],
    );
    if (!key[0]) throw new AppError(404, "not_found", "Key not found");
    if (key[0].role === "admin" || key[0].user_id === principal.userId) throw new AppError(403, "forbidden", "Admin access is managed through the host secret");
    await deps.db.withTransaction(async (tx) => {
      await tx.query("update access_keys set status = 'revoked', revoked_at = now() where id = $1", [key[0]!.id]);
      await tx.query("delete from sessions where access_key_id = $1", [key[0]!.id]);
    });
    return c.json({ key: { id: key[0].id, status: "revoked" } });
  });

  app.post("/api/admin/keys/:id/regenerate", async (c) => {
    const principal = await requireAdmin(c, deps);
    assertSameOrigin(c);
    const key = await deps.db.query<{ id: string; user_id: string; space_id: string; label: string; role: string }>(
      "select k.id, k.user_id, k.space_id, k.label, u.role from access_keys k join users u on u.id = k.user_id where k.id = $1",
      [c.req.param("id")],
    );
    if (!key[0]) throw new AppError(404, "not_found", "Key not found");
    if (key[0].role === "admin") throw new AppError(403, "forbidden", "Admin access is managed through the host secret");
    const secret = newAccessKey();
    const newId = randomUUID();
    await deps.db.withTransaction(async (tx) => {
      await tx.query("update access_keys set status = 'revoked', revoked_at = now(), replaced_by_key_id = $1 where user_id = $2 and status = 'active'", [newId, key[0]!.user_id]);
      await tx.query("delete from sessions where user_id = $1", [key[0]!.user_id]);
      await tx.query(
        "insert into access_keys (id, space_id, user_id, label, key_hash, status) values ($1,$2,$3,$4,$5,'active')",
        [newId, key[0]!.space_id, key[0]!.user_id, key[0]!.label, sha256(secret)],
      );
      await tx.query("update users set status = 'active' where id = $1", [key[0]!.user_id]);
    });
    void principal;
    return c.json({ key: { id: newId, label: key[0].label, status: "active", spaceId: key[0].space_id }, secret });
  });

  app.get("/api/admin/spaces", async (c) => {
    await requireAdmin(c, deps);
    const site = await siteSettings(deps.db);
    if (!site.allowAdminViewFriendSpaces) throw new AppError(403, "forbidden", "Friend space viewing is disabled");
    const rows = await deps.db.query(
      `select s.id, s.name, count(c.id)::int as "characterCount" from spaces s left join characters c on c.space_id = s.id group by s.id, s.name order by s.name`,
    );
    return c.json({ spaces: rows });
  });

  app.get("/api/admin/spaces/:spaceId", async (c) => {
    const principal = await requireAdmin(c, deps);
    const site = await siteSettings(deps.db);
    if (!site.allowAdminViewFriendSpaces) throw new AppError(403, "forbidden", "Friend space viewing is disabled");
    const spaceId = c.req.param("spaceId");
    const summaries = await listCharacters(deps, spaceId);
    const characters = [];
    for (const summary of summaries) {
      const detail = await loadCharacter(deps, spaceId, summary.id);
      const packed = await packItems(deps, detail.gear);
      characters.push({ character: detail, items: packed.items, sets: packed.sets, upgrades: await loadUpgrades(deps, spaceId, detail.id) });
    }
    await deps.db.query(
      "insert into audit_log (id, actor_user_id, action, target_type, target_id, metadata) values ($1,$2,'view_space','space',$3,'{}'::jsonb)",
      [randomUUID(), principal.userId, spaceId],
    );
    return c.json({ spaceId, characters, readOnly: true });
  });

  app.get("/api/admin/settings", async (c) => {
    await requireAdmin(c, deps);
    const row = await deps.db.query<{ settings: unknown; revision: number }>("select settings, revision from site_settings where id = 1");
    return c.json({ settings: resolveSettings(defaultSettings("site"), row[0]?.settings), revision: row[0]?.revision ?? 1, schema: SETTINGS_SCHEMA.filter((entry) => entry.scope === "site") });
  });

  app.patch("/api/admin/settings", async (c) => {
    await requireAdmin(c, deps);
    assertSameOrigin(c);
    const body = await readJson(c);
    const row = await deps.db.query<{ settings: unknown; revision: number }>("select settings, revision from site_settings where id = 1");
    if ((row[0]?.revision ?? 1) !== Number(body.revision)) throw new AppError(409, "conflict", "Settings changed on another device");
    const next = applySettingsPatch(resolveSettings(defaultSettings("site"), row[0]?.settings), body.patch, SETTINGS_SCHEMA.filter((entry) => entry.scope === "site"));
    await deps.db.query("update site_settings set settings = $1::jsonb, revision = revision + 1, updated_at = now() where id = 1", [JSON.stringify(next)]);
    const updated = await deps.db.query<{ revision: number }>("select revision from site_settings where id = 1");
    return c.json({ settings: next, revision: updated[0]!.revision });
  });

  app.post("/api/admin/items/refresh", async (c) => {
    await requireAdmin(c, deps);
    assertSameOrigin(c);
    const body = await readJson(c);
    const ids = Array.isArray(body.itemIds) ? body.itemIds.map(Number) : [];
    const updated: number[] = [];
    const failed: number[] = [];
    for (const itemId of ids) {
      try {
        await deps.items.get({ itemId }, true, true);
        updated.push(itemId);
      } catch {
        failed.push(itemId);
      }
    }
    return c.json({ updated, failed });
  });

  app.put("/api/admin/catalog", async (c) => {
    await requireAdmin(c, deps);
    assertSameOrigin(c);
    const body = await readJson(c);
    const catalog = validateCatalog(body);
    await deps.db.withTransaction(async (tx) => {
      await tx.query("delete from shared_catalog");
      for (const dungeon of catalog.dungeons) {
        await tx.query("insert into shared_catalog (id, kind, data) values ($1,'dungeon',$2::jsonb)", [dungeon.id, JSON.stringify(dungeon)]);
      }
      for (const drop of catalog.drops) {
        await tx.query("insert into shared_catalog (id, kind, data) values ($1,'drop',$2::jsonb)", [drop.id, JSON.stringify(drop)]);
      }
    });
    return c.json(catalog);
  });

  app.post("/api/characters/:id/compare", async (c) => {
    const principal = await authenticate(c, deps.db);
    assertSameOrigin(c);
    const body = await readJson(c);
    const detail = await loadCharacter(deps, principal.spaceId, c.req.param("id"));
    await loadStatProfiles();
    const itemId = Number(body.itemId);
    const bonusIds = Array.isArray(body.bonusIds) ? body.bonusIds.map(Number) : undefined;
    const got = await deps.items.get({ itemId, bonusIds }, true);
    const packed = await packItems(deps, detail.gear);
    const settingsRow = await deps.db.query<{ stat_profile_id: string | null; weight_overrides: Record<string, number> }>(
      "select stat_profile_id, weight_overrides from character_settings where character_id = $1",
      [detail.id],
    );
    const profile = resolveProfile(detail.classId, detail.specId, settingsRow[0]?.weight_overrides, settingsRow[0]?.stat_profile_id);
    const user = await userSettings(deps, principal);
    const result = compare(got.item, {
      gear: detail.gear,
      items: packed.items,
      sets: packed.sets,
      weights: profile.weights,
      classId: detail.classId,
      level: detail.level,
      faction: detail.character.faction,
      options: { includeSets: Boolean(user.includeSetBonuses), includeEnchants: Boolean(user.includeEnchants) },
      compareSlot: typeof body.compareSlot === "string" ? body.compareSlot : null,
      pairedItemId: body.pairedItemId ? Number(body.pairedItemId) : null,
    });
    return c.json({ comparison: result, profile });
  });

  return app;
}

function socketAddress(c: { env?: unknown }): string {
  try {
    return getConnInfo(c as never).remote.address ?? "";
  } catch {
    return "";
  }
}

function safeError(error: unknown): string {
  const message = error instanceof Error ? error.message : "unknown error";
  return message.replace(/postgres(?:ql)?:\/\/\S+/gi, "[database]").slice(0, 300);
}

function publicError(error: unknown): string {
  const message = safeError(error);
  if (/database|relation|postgres|ECONNREFUSED|password authentication/i.test(message)) return "Database request failed";
  return "The server could not complete the request";
}

async function readJson(c: { req: { json: () => Promise<unknown>; header: (name: string) => string | undefined } }): Promise<Record<string, unknown>> {
  const length = Number(c.req.header("content-length") ?? 0);
  if (length > 262144) throw new AppError(413, "payload_too_large", "Request body is too large");
  try {
    const body = await c.req.json();
    if (!body || typeof body !== "object") throw new Error("bad");
    return body as Record<string, unknown>;
  } catch {
    throw new AppError(400, "validation_error", "Request body must be JSON");
  }
}

async function requireAdmin(c: Parameters<typeof authenticate>[0], deps: AppDeps): Promise<Principal> {
  const principal = await authenticate(c, deps.db);
  if (principal.role !== "admin") throw new AppError(403, "forbidden", "Admin access required");
  return principal;
}

async function siteSettings(db: Database) {
  const row = await db.query<{ settings: unknown }>("select settings from site_settings where id = 1");
  return resolveSettings(defaultSettings("site"), row[0]?.settings);
}

async function userSettings(deps: AppDeps, principal: Principal) {
  const row = await deps.db.query<{ settings: unknown }>("select settings from user_settings where user_id = $1", [principal.userId]);
  return resolveSettings(defaultSettings("user"), row[0]?.settings);
}

async function listCharacters(deps: AppDeps, spaceId: string) {
  const rows = await deps.db.query<{ id: string; display_name: string; region: string; ruleset: string | null; class_id: string; spec_id: string; updated_at: string; character_data: NormalizedCharacter }>(
    `select c.id, c.display_name, c.region, c.ruleset, c.class_id, c.spec_id, c.updated_at, s.character_data
     from characters c join gear_snapshots s on s.id = c.current_snapshot_id
     where c.space_id = $1 order by c.sort_order, c.display_name`,
    [spaceId],
  );
  return rows.map((row) => ({
    id: row.id,
    displayName: row.display_name,
    region: row.region,
    ruleset: row.ruleset,
    level: row.character_data.level,
    classId: row.class_id,
    specId: row.spec_id,
    avatarUrl: row.character_data.media?.avatarUrl ?? null,
    updatedAt: row.updated_at,
  }));
}

async function requireCharacter(deps: AppDeps, spaceId: string, id: string, revision?: number) {
  const rows = await deps.db.query<{ id: string; display_name: string; spec_id: string; sort_order: number; revision: number; slug: string; region: string }>(
    "select id, display_name, spec_id, sort_order, revision, slug, region from characters where id = $1 and space_id = $2",
    [id, spaceId],
  );
  if (!rows[0]) throw new AppError(404, "not_found", "Character not found");
  if (revision !== undefined && rows[0].revision !== revision) throw new AppError(409, "conflict", "Character changed on another device");
  return rows[0];
}

async function loadCharacter(deps: AppDeps, spaceId: string, id: string) {
  const rows = await deps.db.query<{
    id: string; display_name: string; region: string; ruleset: string | null; class_id: string; spec_id: string; revision: number; updated_at: string;
    snapshot_id: string; source: string; captured_at: string; source_updated_at: string | null; character_data: NormalizedCharacter; gear: GearMap;
  }>(
    `select c.id, c.display_name, c.region, c.ruleset, c.class_id, c.spec_id, c.revision, c.updated_at,
            s.id as snapshot_id, s.source, s.captured_at, s.source_updated_at, s.character_data, s.gear
     from characters c join gear_snapshots s on s.id = c.current_snapshot_id
     where c.id = $1 and c.space_id = $2`,
    [id, spaceId],
  );
  const row = rows[0];
  if (!row) throw new AppError(404, "not_found", "Character not found");
  return {
    id: row.id,
    displayName: row.display_name,
    region: row.region,
    ruleset: row.ruleset,
    level: row.character_data.level,
    classId: row.class_id,
    specId: row.spec_id,
    avatarUrl: row.character_data.media?.avatarUrl ?? null,
    updatedAt: row.updated_at,
    revision: row.revision,
    character: { ...row.character_data, gear: row.gear, specId: row.spec_id },
    gear: row.gear,
    snapshot: { id: row.snapshot_id, source: row.source, capturedAt: row.captured_at, sourceUpdatedAt: row.source_updated_at },
  };
}

async function packItems(deps: AppDeps, gear: GearMap) {
  const items: Record<string, ItemDef> = {};
  for (const slot of CANONICAL_SLOTS) {
    const equipped = gear[slot];
    if (!equipped) continue;
    const base = await deps.items.get({ itemId: equipped.itemId }, true).catch(() => null);
    if (base) items[String(equipped.itemId)] = base.item;
    if (equipped.variant?.bonusIds?.length) {
      const variant = await deps.items.get({ itemId: equipped.itemId, bonusIds: equipped.variant.bonusIds }, true).catch(() => null);
      if (variant) items[equipped.variant.resolvedItemKey ?? `${equipped.itemId}`] = variant.item;
    }
  }
    const sets = JSON.parse(await readFile(path.join(dataRoot(), "sets.json"), "utf8")) as { sets: ItemSet[] };
  return { items, sets: sets.sets };
}

async function lookupCharacter(deps: AppDeps, query: ReturnType<typeof parseCharacterQuery>, mode: RefreshMode) {
  const order = sourceOrder(deps, mode);
    const warnings: string[] = [];
  let sawNotFound = false;
  for (const source of order) {
    try {
      const character = await source.fetch(query);
      return { character, source: source.id, warnings };
    } catch (error) {
      if (error instanceof AppError && error.status === 404) sawNotFound = true;
      warnings.push(`${source.id} failed`);
    }
  }
  if (sawNotFound && order.length > 0) throw new AppError(404, "not_found", "Character was not found", warnings);
  throw new AppError(502, "upstream_error", "Character lookup failed", warnings);
}

function sourceOrder(deps: AppDeps, mode: RefreshMode): CharacterSource[] {
  const byId = new Map(deps.sources.map((source) => [source.id, source]));
  if (mode === "blizzard") return [byId.get("blizzard-api")].filter(Boolean) as CharacterSource[];
  if (mode === "armory") return [byId.get("armory-page")].filter(Boolean) as CharacterSource[];
  if (mode === "snapshot") return [];
  const list: CharacterSource[] = [];
  if (blizzardConfigured() && byId.get("blizzard-api")) list.push(byId.get("blizzard-api")!);
  if (byId.get("armory-page")) list.push(byId.get("armory-page")!);
  for (const source of deps.sources) if (!list.includes(source) && source.id !== "blizzard-api") list.push(source);
  return list;
}

async function insertCharacter(deps: AppDeps, spaceId: string, character: NormalizedCharacter, source: string) {
  const id = randomUUID();
  const snapshotId = randomUUID();
  const listId = randomUUID();
  await deps.db.withTransaction(async (tx) => {
    await tx.query(
      `insert into characters (id, space_id, region, slug, display_name, class_id, spec_id, ruleset, current_snapshot_id)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [id, spaceId, character.region, character.slug, character.displayName, character.classId, character.specId, character.ruleset, snapshotId],
    );
    await tx.query(
      `insert into gear_snapshots (id, character_id, space_id, source, captured_at, source_updated_at, character_data, gear)
       values ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb)`,
      [snapshotId, id, spaceId, source, character.capturedAt, character.sourceUpdatedAt, JSON.stringify(character), JSON.stringify(character.gear)],
    );
    await tx.query(
      "insert into upgrade_lists (id, character_id, space_id, tiers) values ($1,$2,$3,$4::jsonb)",
      [listId, id, spaceId, JSON.stringify([{ id: "tier-1", label: "Tier 1", order: 1 }])],
    );
    await tx.query("insert into character_settings (character_id, space_id) values ($1,$2)", [id, spaceId]);
  });
  return loadCharacter(deps, spaceId, id);
}

async function saveSnapshot(deps: AppDeps, spaceId: string, characterId: string, character: NormalizedCharacter, gear: GearMap, source: string, sourceUpdatedAt: string | null) {
  const snapshotId = randomUUID();
  const site = await siteSettings(deps.db);
  await deps.db.withTransaction(async (tx) => {
    await tx.query(
      `insert into gear_snapshots (id, character_id, space_id, source, captured_at, source_updated_at, character_data, gear)
       values ($1,$2,$3,$4, now(), $5, $6::jsonb, $7::jsonb)`,
      [snapshotId, characterId, spaceId, source, sourceUpdatedAt, JSON.stringify({ ...character, gear }), JSON.stringify(gear)],
    );
    await tx.query(
      "update characters set current_snapshot_id = $1, class_id = $2, spec_id = $3, ruleset = $4, revision = revision + 1, updated_at = now() where id = $5 and space_id = $6",
      [snapshotId, character.classId, character.specId, character.ruleset, characterId, spaceId],
    );
    const keep = Number(site.snapshotRetention) || 20;
    const old = await tx.query<{ id: string }>(
      "select id from gear_snapshots where character_id = $1 and space_id = $2 order by captured_at desc offset $3",
      [characterId, spaceId, keep],
    );
    for (const row of old) {
      if (row.id !== snapshotId) await tx.query("delete from gear_snapshots where id = $1 and id <> (select current_snapshot_id from characters where id = $2)", [row.id, characterId]);
    }
  });
}

async function refreshCharacter(deps: AppDeps, principal: Principal, characterId: string, mode: RefreshMode) {
  const last = refreshAt.get(characterId) ?? 0;
  if (Date.now() - last < 60_000 && mode !== "snapshot") {
    const saved = await loadCharacter(deps, principal.spaceId, characterId);
    return { character: saved, refreshed: false, source: saved.snapshot.source, warnings: ["Refresh cooldown is active"] };
  }
  const existing = refreshLocks.get(characterId);
  if (existing) return existing;
  const task = (async () => {
    const saved = await loadCharacter(deps, principal.spaceId, characterId);
    if (mode === "snapshot") return { character: saved, refreshed: false, source: "snapshot", warnings: ["Saved snapshot only"] };
    const query = parseCharacterQuery({ name: saved.character.slug, region: saved.region });
    try {
      const result = await lookupCharacter(deps, query, mode);
      result.character.specId = saved.specId;
      await saveSnapshot(deps, principal.spaceId, characterId, result.character, result.character.gear, result.source, result.character.sourceUpdatedAt);
      refreshAt.set(characterId, Date.now());
      return { character: await loadCharacter(deps, principal.spaceId, characterId), refreshed: true, source: result.source, warnings: result.warnings };
    } catch (error) {
      refreshAt.set(characterId, Date.now());
      return { character: saved, refreshed: false, source: saved.snapshot.source, warnings: [error instanceof Error ? error.message : "Refresh failed", `Saved snapshot from ${saved.snapshot.capturedAt}`] };
    } finally {
      refreshLocks.delete(characterId);
    }
  })();
  refreshLocks.set(characterId, task);
  return task;
}

async function loadUpgrades(deps: AppDeps, spaceId: string, characterId: string) {
  const list = await deps.db.query<{ id: string; revision: number; tiers: UpgradeEntry[] }>(
    "select id, revision, tiers from upgrade_lists where character_id = $1 and space_id = $2",
    [characterId, spaceId],
  );
  if (!list[0]) throw new AppError(404, "not_found", "Upgrade list not found");
  const entries = await deps.db.query<Record<string, unknown>>(
    `select id, item_id as "itemId", variant, tier_id as "tierId", rank, dungeon_id as "dungeonId", dungeon_name as "dungeonName", source, slot, note, obtained, hidden, compare_slot as "compareSlot", paired_item_id as "pairedItemId"
     from upgrade_entries where list_id = $1 and space_id = $2 order by rank`,
    [list[0].id, spaceId],
  );
  return { id: list[0].id, revision: list[0].revision, tiers: list[0].tiers, entries };
}

async function bumpList(deps: AppDeps, listId: string, spaceId: string) {
  await deps.db.query("update upgrade_lists set revision = revision + 1, updated_at = now() where id = $1 and space_id = $2", [listId, spaceId]);
}

async function normalizeRanks(deps: AppDeps, listId: string, spaceId: string) {
  const rows = await deps.db.query<{ id: string; tier_id: string; rank: number }>(
    "select id, tier_id, rank from upgrade_entries where list_id = $1 and space_id = $2 order by tier_id, rank, updated_at",
    [listId, spaceId],
  );
  const counters = new Map<string, number>();
  for (const row of rows) {
    const next = (counters.get(row.tier_id) ?? 0) + 1;
    counters.set(row.tier_id, next);
    if (row.rank !== next) await deps.db.query("update upgrade_entries set rank = $1 where id = $2", [next, row.id]);
  }
}

function normalizeGear(input: unknown): GearMap {
  if (!input || typeof input !== "object") throw new AppError(422, "validation_error", "Gear must be an object");
  const gear = Object.fromEntries(CANONICAL_SLOTS.map((slot) => [slot, null])) as GearMap;
  for (const [slot, value] of Object.entries(input as Record<string, unknown>)) {
    if (!isSlotId(slot)) throw new AppError(422, "validation_error", `Unknown slot ${slot}`, [{ field: slot }]);
    if (value == null) { gear[slot] = null; continue; }
    const item = value as GearMap[typeof slot];
    if (!item || !Number.isInteger(item.itemId) || item.itemId <= 0) throw new AppError(422, "validation_error", `Invalid item in ${slot}`, [{ field: slot }]);
    gear[slot] = item;
  }
  return gear;
}

async function previewImport(deps: AppDeps, body: Record<string, unknown>) {
  const format = body.format === "ids" ? "ids" : "json";
  const content = String(body.content ?? "");
  const errors: { field: string; message: string }[] = [];
  const warnings: string[] = [];
  const gear = Object.fromEntries(CANONICAL_SLOTS.map((slot) => [slot, null])) as GearMap;
  let character: Partial<NormalizedCharacter> = {};
  let upgrades: unknown = null;
  if (format === "json") {
    let parsed: { schemaVersion?: number; character?: Partial<NormalizedCharacter>; gear?: Record<string, { itemId?: number; displayName?: string; variant?: EquippedVariant; enchantments?: EquippedItem["enchantments"]; durability?: EquippedItem["durability"]; instanceOverrides?: EquippedItem["instanceOverrides"] } | null>; upgrades?: unknown };
    try { parsed = JSON.parse(content); } catch { throw new AppError(422, "validation_error", "Invalid JSON", [{ field: "content" }]); }
    if (parsed.schemaVersion !== 1) errors.push({ field: "schemaVersion", message: "schemaVersion must be 1" });
    character = parsed.character ?? {};
    upgrades = parsed.upgrades ?? null;
    for (const [slot, value] of Object.entries(parsed.gear ?? {})) {
      if (!isSlotId(slot)) { errors.push({ field: slot, message: "Unknown slot" }); continue; }
      if (!value) continue;
      const itemId = Number(value.itemId);
      if (!Number.isInteger(itemId) || itemId <= 0) { errors.push({ field: slot, message: "Item ID must be a positive integer" }); continue; }
      const item = await deps.items.get({ itemId, bonusIds: value.variant?.bonusIds }, true).catch(() => null);
      if (!item) warnings.push(`Unknown item ${itemId} in ${slot}`);
      else if (item.item.allowedSlots.length && !item.item.allowedSlots.includes(slot)) warnings.push(`${item.item.name} may not fit ${slot}`);
      gear[slot] = {
        itemId,
        displayName: value.displayName ?? item?.item.name ?? `Item ${itemId}`,
        variant: value.variant ?? null,
        enchantments: value.enchantments ?? [],
        durability: value.durability ?? null,
        instanceOverrides: value.instanceOverrides ?? null,
        incompatible: Boolean(item && item.item.allowedSlots.length && !item.item.allowedSlots.includes(slot)),
      };
    }
  } else {
    const lines = content.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    for (const line of lines) {
      const explicit = line.match(/^([A-Za-z0-9]+)\s*:\s*(\d+)(?:\s+bonus=(\d+))?$/);
      const url = line.match(/item=(\d+)/);
      const bare = line.match(/^(\d+)(?:\s+bonus=(\d+))?$/);
      const itemId = Number(explicit?.[2] ?? url?.[1] ?? bare?.[1]);
      const bonus = explicit?.[3] ?? bare?.[2];
      if (!Number.isInteger(itemId) || itemId <= 0) { errors.push({ field: line, message: "Invalid item ID" }); continue; }
      const item = await deps.items.get({ itemId, bonusIds: bonus ? [Number(bonus)] : undefined }, true).catch(() => null);
      if (!item) { warnings.push(`Unknown item ${itemId}`); }
      let slot = explicit?.[1] && isSlotId(explicit[1]) ? explicit[1] : null;
      if (explicit && !slot) { errors.push({ field: explicit[1]!, message: "Unknown slot" }); continue; }
      if (!slot) {
        const candidates = item?.item.allowedSlots ?? [];
        slot = candidates.find((candidate) => !gear[candidate]) ?? candidates[0] ?? null;
      }
      if (!slot) { warnings.push(`Could not assign a slot for ${itemId}`); continue; }
      gear[slot] = {
        itemId,
        displayName: item?.item.name ?? `Item ${itemId}`,
        variant: bonus ? { suffixName: null, rand: null, bonusIds: [Number(bonus)], resolvedItemKey: `${itemId}-b${bonus}`, manualAddedStats: null } : null,
        enchantments: [],
        durability: null,
        instanceOverrides: null,
      };
    }
  }
  const normalizedCharacter: NormalizedCharacter = {
    firstName: String(character.firstName ?? "Imported"),
    surname: String(character.surname ?? "Character"),
    displayName: String(character.displayName ?? "Imported Character"),
    slug: String(character.slug ?? `imported-${Date.now()}`),
    region: String(character.region ?? "us"),
    ruleset: character.ruleset ?? null,
    rulesetName: character.rulesetName ?? null,
    level: Number(character.level ?? 60),
    gender: String(character.gender ?? ""),
    race: String(character.race ?? ""),
    faction: String(character.faction ?? ""),
    classId: String(character.classId ?? "warrior"),
    className: String(character.className ?? "Warrior"),
    guild: character.guild ?? null,
    talents: character.talents ?? [],
    specId: String(character.specId ?? "arms"),
    media: character.media ?? { avatarUrl: null, renderUrl: null },
    gear,
    source: "manual",
    sourceUpdatedAt: null,
    capturedAt: new Date().toISOString(),
  };
  return { normalized: { character: normalizedCharacter, gear, upgrades }, warnings, errors, detectedSlots: CANONICAL_SLOTS.filter((slot) => gear[slot]) };
}

type EquippedVariant = { suffixName: string | null; rand: number | null; bonusIds: number[]; resolvedItemKey: string | null; manualAddedStats: Record<string, number> | null };

async function replaceUpgrades(deps: AppDeps, spaceId: string, characterId: string, upgrades: { tiers?: { id: string; label: string; order: number }[]; entries?: Array<Record<string, unknown>> }) {
  const list = await deps.db.query<{ id: string }>("select id from upgrade_lists where character_id = $1 and space_id = $2", [characterId, spaceId]);
  if (!list[0]) return;
  if (Array.isArray(upgrades.tiers)) {
    await deps.db.query("update upgrade_lists set tiers = $1::jsonb, revision = revision + 1, updated_at = now() where id = $2", [JSON.stringify(upgrades.tiers), list[0].id]);
  }
  if (!Array.isArray(upgrades.entries)) return;
  await deps.db.query("delete from upgrade_entries where list_id = $1 and space_id = $2", [list[0].id, spaceId]);
  for (const entry of upgrades.entries) {
    const itemId = Number(entry.itemId);
    if (!Number.isInteger(itemId) || itemId <= 0) continue;
    await deps.db.query(
      `insert into upgrade_entries (id, list_id, space_id, item_id, variant, tier_id, rank, dungeon_id, dungeon_name, source, slot, note, obtained, hidden, compare_slot, paired_item_id)
       values ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10::jsonb,$11,$12,$13,$14,$15,$16)`,
      [randomUUID(), list[0].id, spaceId, itemId, entry.variant ? JSON.stringify(entry.variant) : null, String(entry.tierId ?? "tier-1"), Number(entry.rank ?? 1), entry.dungeonId ?? null, entry.dungeonName ?? null, JSON.stringify(entry.source ?? { type: "manual", name: "Manual", url: null }), String(entry.slot ?? "head"), String(entry.note ?? ""), Boolean(entry.obtained), Boolean(entry.hidden), entry.compareSlot ?? null, entry.pairedItemId ?? null],
    );
  }
}

async function loadCatalog(db?: Database) {
  if (db) {
    const rows = await db.query<{ kind: string; data: unknown }>("select kind, data from shared_catalog");
    if (rows.length) {
      return {
        dungeons: rows.filter((row) => row.kind === "dungeon").map((row) => row.data),
        drops: rows.filter((row) => row.kind === "drop").map((row) => row.data),
      };
    }
  }
  const dungeons = JSON.parse(await readFile(path.join(dataRoot(), "catalog/dungeons.json"), "utf8")) as { dungeons: unknown[] };
  const drops = JSON.parse(await readFile(path.join(dataRoot(), "catalog/drops.json"), "utf8")) as { drops: unknown[] };
  return { dungeons: dungeons.dungeons, drops: drops.drops };
}

function validateCatalog(body: Record<string, unknown>) {
  const dungeons = Array.isArray(body.dungeons) ? body.dungeons as { id?: string; name?: string; playerCount?: number }[] : null;
  const drops = Array.isArray(body.drops) ? body.drops as { id?: string; itemId?: number; dungeonId?: string }[] : null;
  if (!dungeons || !drops) throw new AppError(422, "validation_error", "Catalog must include dungeons and drops");
  for (const drop of drops) {
    if (!drop.id || !Number.isInteger(drop.itemId) || !drop.dungeonId) throw new AppError(422, "validation_error", "Malformed drop", [drop]);
  }
  return { dungeons, drops };
}
