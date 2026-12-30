import { readFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { defaultSettings } from "../shared/settings/resolve";
import type { GearMap, NormalizedCharacter, UpgradeEntry, UpgradeTier } from "../shared/types";
import { sha256 } from "./auth/crypto";
import type { Database } from "./storage/db";
import { dataRoot } from "./paths";

export async function bootstrap(db: Database, adminKey: string | undefined): Promise<void> {
  const key = adminKey?.trim() ?? "";
  const existing = await db.query<{ value: { hash?: string } }>("select value from app_meta where key = 'admin_bootstrap'");
  if (!existing[0]) {
    if (key.length < 32) throw new Error("ADMIN_ACCESS_KEY is missing or shorter than 32 characters");
    await db.withTransaction(async (tx) => {
      const again = await tx.query("select value from app_meta where key = 'admin_bootstrap'");
      if (again[0]) return;
      const userId = randomUUID();
      const spaceId = randomUUID();
      const keyId = randomUUID();
      await tx.query("insert into users (id, display_name, role, status) values ($1, $2, 'admin', 'active')", [userId, "Mike"]);
      await tx.query("insert into spaces (id, owner_user_id, name) values ($1, $2, $3)", [spaceId, userId, "Mike"]);
      await tx.query(
        "insert into access_keys (id, space_id, user_id, label, key_hash, status) values ($1,$2,$3,$4,$5,'active')",
        [keyId, spaceId, userId, "Admin", sha256(key)],
      );
      await tx.query("insert into user_settings (user_id, settings) values ($1, $2::jsonb)", [userId, JSON.stringify(defaultSettings("user"))]);
      await tx.query("insert into site_settings (id, settings) values (1, $1::jsonb) on conflict (id) do nothing", [JSON.stringify(defaultSettings("site"))]);
      await tx.query("insert into app_meta (key, value) values ('admin_bootstrap', $1::jsonb)", [JSON.stringify({ hash: sha256(key), userId, spaceId })]);
      await seedAdmin(tx, spaceId);
    });
    return;
  }
  if (key.length < 32) return;
  const stored = existing[0].value?.hash;
  if (stored && stored !== sha256(key)) {
    await db.withTransaction(async (tx) => {
      const meta = await tx.query<{ value: { userId: string; spaceId: string } }>("select value from app_meta where key = 'admin_bootstrap'");
      const userId = meta[0]!.value.userId;
      await tx.query("update access_keys set status = 'revoked', revoked_at = now() where user_id = $1 and status = 'active'", [userId]);
      await tx.query("delete from sessions where user_id = $1", [userId]);
      await tx.query(
        "insert into access_keys (id, space_id, user_id, label, key_hash, status) values ($1,$2,$3,'Admin',$4,'active')",
        [randomUUID(), meta[0]!.value.spaceId, userId, sha256(key)],
      );
      await tx.query("update app_meta set value = $1::jsonb where key = 'admin_bootstrap'", [JSON.stringify({ hash: sha256(key), userId, spaceId: meta[0]!.value.spaceId })]);
    });
  }
}

async function seedAdmin(tx: { query: Database["query"] }, spaceId: string): Promise<void> {
  const seeded = await tx.query("select value from app_meta where key = 'seed_smooth_pain'");
  if (seeded[0]) return;
  const character = JSON.parse(await readFile(path.join(dataRoot(), "seed/smooth-pain/character.json"), "utf8")) as NormalizedCharacter;
  const gearFile = JSON.parse(await readFile(path.join(dataRoot(), "seed/smooth-pain/gear.json"), "utf8")) as { gear: GearMap };
  const priority = JSON.parse(await readFile(path.join(dataRoot(), "seed/smooth-pain/priority.json"), "utf8")) as { tiers: UpgradeTier[]; entries: Array<UpgradeEntry & { dungeonId: string }> };
  const characterId = randomUUID();
  const snapshotId = randomUUID();
  const listId = randomUUID();
  character.gear = gearFile.gear;
  await tx.query(
    `insert into characters (id, space_id, region, slug, display_name, class_id, spec_id, ruleset, current_snapshot_id, sort_order, revision)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,0,1)`,
    [characterId, spaceId, character.region, character.slug, character.displayName, character.classId, character.specId, character.ruleset, snapshotId],
  );
  await tx.query(
    `insert into gear_snapshots (id, character_id, space_id, source, captured_at, source_updated_at, character_data, gear, schema_version)
     values ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,1)`,
    [snapshotId, characterId, spaceId, "snapshot", character.capturedAt, character.sourceUpdatedAt, JSON.stringify(character), JSON.stringify(gearFile.gear)],
  );
  await tx.query("insert into upgrade_lists (id, character_id, space_id, revision, tiers) values ($1,$2,$3,1,$4::jsonb)", [listId, characterId, spaceId, JSON.stringify(priority.tiers)]);
  const dungeons = JSON.parse(await readFile(path.join(dataRoot(), "catalog/dungeons.json"), "utf8")) as { dungeons: { id: string; name: string }[] };
  for (const entry of priority.entries) {
    const dungeonName = dungeons.dungeons.find((dungeon) => dungeon.id === entry.dungeonId)?.name ?? null;
    await tx.query(
      `insert into upgrade_entries (id, list_id, space_id, item_id, variant, tier_id, rank, dungeon_id, dungeon_name, source, slot, note, obtained, hidden, compare_slot, paired_item_id)
       values ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10::jsonb,$11,$12,$13,$14,$15,$16)`,
      [randomUUID(), listId, spaceId, entry.itemId, entry.variant ? JSON.stringify(entry.variant) : null, entry.tierId, entry.rank, entry.dungeonId, dungeonName, JSON.stringify(entry.source), entry.slot, entry.note ?? "", entry.obtained, entry.hidden, entry.compareSlot, null],
    );
  }
  await tx.query("insert into character_settings (character_id, space_id, settings) values ($1,$2,'{}'::jsonb)", [characterId, spaceId]);
  await tx.query("insert into app_meta (key, value) values ('seed_smooth_pain', $1::jsonb)", [JSON.stringify({ characterId, seededAt: new Date().toISOString() })]);
}
