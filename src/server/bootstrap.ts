import { readFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { defaultSettings } from "../shared/settings/resolve";
import type { GearMap, NormalizedCharacter, UpgradeEntry, UpgradeTier } from "../shared/types";
import type { Database, Queryable } from "./storage/db";
import { dataRoot } from "./paths";

const SHARED_LIBRARY = "shared_library";

export function sharedDefaults() {
  return { ...defaultSettings("user"), ...defaultSettings("site") };
}

export async function bootstrap(db: Database): Promise<void> {
  await collapseSharedLibrary(db);
  await ensureSharedSettings(db);
  const spaceId = await sharedSpaceId(db);
  await db.withTransaction(async (tx) => {
    await seedLibrary(tx, spaceId);
  });
}

export async function sharedSpaceId(db: Queryable): Promise<string> {
  const row = await db.query<{ value: { spaceId?: string } }>("select value from app_meta where key = $1", [SHARED_LIBRARY]);
  const spaceId = row[0]?.value?.spaceId;
  if (!spaceId) throw new Error("Shared library is not ready");
  return spaceId;
}

export async function collapseSharedLibrary(db: Database): Promise<void> {
  const existing = await db.query<{ value: { spaceId?: string } }>("select value from app_meta where key = $1", [SHARED_LIBRARY]);
  if (existing[0]?.value?.spaceId) {
    await moveCharacters(db, existing[0].value.spaceId);
    return;
  }

  await db.withTransaction(async (tx) => {
    const again = await tx.query("select value from app_meta where key = $1", [SHARED_LIBRARY]);
    if (again[0]) return;

    const admin = await tx.query<{ value: { userId?: string; spaceId?: string } }>("select value from app_meta where key = 'admin_bootstrap'");
    let spaceId = admin[0]?.value?.spaceId ?? "";
    let userId = admin[0]?.value?.userId ?? "";
    if (!spaceId) {
      const spaces = await tx.query<{ id: string; owner_user_id: string }>("select id, owner_user_id from spaces order by created_at");
      spaceId = spaces[0]?.id ?? "";
      userId = spaces[0]?.owner_user_id ?? "";
    }
    if (!spaceId) {
      userId = randomUUID();
      spaceId = randomUUID();
      await tx.query("insert into users (id, display_name, role, status) values ($1, $2, 'admin', 'active')", [userId, "Library"]);
      await tx.query("insert into spaces (id, owner_user_id, name) values ($1, $2, $3)", [spaceId, userId, "Library"]);
    }

    await moveCharactersTx(tx, spaceId);
    await tx.query("insert into app_meta (key, value) values ($1, $2::jsonb)", [SHARED_LIBRARY, JSON.stringify({ spaceId, userId })]);
  });
}

async function moveCharacters(db: Database, spaceId: string): Promise<void> {
  const stray = await db.query<{ id: string }>("select id from characters where space_id <> $1 limit 1", [spaceId]);
  if (!stray[0]) return;
  await db.withTransaction(async (tx) => {
    await moveCharactersTx(tx, spaceId);
  });
}

async function moveCharactersTx(tx: Queryable, spaceId: string): Promise<void> {
  const constraints = await tx.query<{ conname: string; table_name: string }>(
    `select c.conname, rel.relname as table_name
     from pg_constraint c
     join pg_class rel on rel.oid = c.conrelid
     where c.contype = 'f'
       and rel.relname in ('gear_snapshots', 'upgrade_lists', 'upgrade_entries', 'character_settings')`,
  );
  for (const row of constraints) {
    await tx.query(`alter table ${row.table_name} drop constraint if exists ${quoteIdent(row.conname)}`);
  }
  await tx.query("update characters set space_id = $1 where space_id <> $1", [spaceId]);
  await tx.query("update gear_snapshots set space_id = $1 where space_id <> $1", [spaceId]);
  await tx.query("update upgrade_lists set space_id = $1 where space_id <> $1", [spaceId]);
  await tx.query("update upgrade_entries set space_id = $1 where space_id <> $1", [spaceId]);
  await tx.query("update character_settings set space_id = $1 where space_id <> $1", [spaceId]);
  await tx.query(
    `alter table gear_snapshots add constraint gear_snapshots_character_space_fkey
     foreign key (character_id, space_id) references characters(id, space_id) on delete cascade`,
  );
  await tx.query(
    `alter table upgrade_lists add constraint upgrade_lists_character_space_fkey
     foreign key (character_id, space_id) references characters(id, space_id) on delete cascade`,
  );
  await tx.query(
    `alter table upgrade_entries add constraint upgrade_entries_list_space_fkey
     foreign key (list_id, space_id) references upgrade_lists(id, space_id) on delete cascade`,
  );
  await tx.query(
    `alter table character_settings add constraint character_settings_character_space_fkey
     foreign key (character_id, space_id) references characters(id, space_id) on delete cascade`,
  );
}

async function ensureSharedSettings(db: Database): Promise<void> {
  const current = await db.query("select id from shared_settings where id = 1");
  if (current[0]) return;
  const admin = await db.query<{ value: { userId?: string } }>("select value from app_meta where key = 'admin_bootstrap'");
  const userId = admin[0]?.value?.userId;
  const userRow = userId
    ? await db.query<{ settings: unknown }>("select settings from user_settings where user_id = $1", [userId])
    : await db.query<{ settings: unknown }>("select settings from user_settings order by user_id limit 1");
  const siteRow = await db.query<{ settings: unknown }>("select settings from site_settings where id = 1");
  const merged = {
    ...sharedDefaults(),
    ...(siteRow[0]?.settings && typeof siteRow[0].settings === "object" ? siteRow[0].settings as object : {}),
    ...(userRow[0]?.settings && typeof userRow[0].settings === "object" ? userRow[0].settings as object : {}),
  };
  await db.query(
    "insert into shared_settings (id, settings) values (1, $1::jsonb) on conflict (id) do nothing",
    [JSON.stringify(merged)],
  );
  await db.query(
    "insert into site_settings (id, settings) values (1, $1::jsonb) on conflict (id) do nothing",
    [JSON.stringify(defaultSettings("site"))],
  );
}

async function seedLibrary(tx: Queryable, spaceId: string): Promise<void> {
  const seeded = await tx.query("select value from app_meta where key = 'seed_smooth_pain'");
  if (seeded[0]) return;
  const already = await tx.query<{ id: string }>("select id from characters where slug = 'smooth-pain' limit 1");
  if (already[0]) {
    await tx.query("insert into app_meta (key, value) values ('seed_smooth_pain', $1::jsonb)", [JSON.stringify({ characterId: already[0].id, seededAt: new Date().toISOString() })]);
    return;
  }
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

function quoteIdent(name: string): string {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)) throw new Error("Unexpected constraint name");
  return `"${name}"`;
}
