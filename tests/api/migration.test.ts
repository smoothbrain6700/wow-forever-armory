import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { bootstrap } from "../../src/server/bootstrap";
import { compose } from "../../src/server/compose";
import { openDatabase } from "../../src/server/storage/db";
import { sameOrigin } from "../helpers";

describe("shared library migration", () => {
  it("keeps Smooth Pain, friend characters, and earlier settings", async () => {
    process.env.WFA_PGLITE_MEMORY = "1";
    process.env.WFA_FIXTURE_MODE = "1";
    const db = await openDatabase({ memory: true });
    await compose({ db, fixtureMode: true });

    const admin = await db.query<{ value: { spaceId: string; userId: string } }>("select value from app_meta where key = 'shared_library'");
    const adminSpace = admin[0]!.value.spaceId;
    const adminUser = admin[0]!.value.userId;
    await db.query(
      "insert into user_settings (user_id, settings) values ($1, $2::jsonb) on conflict (user_id) do update set settings = excluded.settings",
      [adminUser, JSON.stringify({ compactMode: true, themeAccent: "#4aa3ff" })],
    );
    await db.query("update site_settings set settings = $1::jsonb where id = 1", [JSON.stringify({ snapshotRetention: 8, itemCacheTtlDays: 7 })]);

    const friendUser = randomUUID();
    const friendSpace = randomUUID();
    const friendCharacter = randomUUID();
    const friendSnapshot = randomUUID();
    const friendList = randomUUID();
    await db.query("insert into users (id, display_name, role, status) values ($1, 'Friend', 'member', 'active')", [friendUser]);
    await db.query("insert into spaces (id, owner_user_id, name) values ($1, $2, 'Friend')", [friendSpace, friendUser]);
    await db.query(
      `insert into characters (id, space_id, region, slug, display_name, class_id, spec_id, ruleset, current_snapshot_id)
       values ($1,$2,'us','friend-mage','Friend Mage','mage','frost',null,$3)`,
      [friendCharacter, friendSpace, friendSnapshot],
    );
    await db.query(
      `insert into gear_snapshots (id, character_id, space_id, source, captured_at, character_data, gear)
       values ($1,$2,$3,'manual',now(),$4::jsonb,$5::jsonb)`,
      [friendSnapshot, friendCharacter, friendSpace, JSON.stringify({ displayName: "Friend Mage", level: 60, gear: {} }), JSON.stringify({})],
    );
    await db.query("insert into upgrade_lists (id, character_id, space_id, tiers) values ($1,$2,$3,'[]'::jsonb)", [friendList, friendCharacter, friendSpace]);
    await db.query("insert into character_settings (character_id, space_id, weight_overrides) values ($1,$2,$3::jsonb)", [friendCharacter, friendSpace, JSON.stringify({ intellect: 4 })]);

    await db.query("delete from app_meta where key = 'shared_library'");
    await db.query("delete from shared_settings");
    await bootstrap(db);

    const moved = await db.query<{ space_id: string }>("select space_id from characters where id = $1", [friendCharacter]);
    expect(moved[0]?.space_id).toBe(adminSpace);
    const composed = await compose({ db, fixtureMode: true });
    const listed = await composed.app.request("/api/characters", sameOrigin());
    const names = ((await listed.json()) as { characters: { displayName: string }[] }).characters.map((row) => row.displayName);
    expect(names[0]).toBe("Smooth Pain");
    expect(names).toContain("Friend Mage");
    const settings = await composed.app.request("/api/settings", sameOrigin());
    const body = await settings.json() as { settings: { compactMode: boolean; themeAccent: string; snapshotRetention: number } };
    expect(body.settings.compactMode).toBe(true);
    expect(body.settings.themeAccent).toBe("#4aa3ff");
    expect(body.settings.snapshotRetention).toBe(8);
    const weights = await composed.app.request(`/api/characters/${friendCharacter}/settings`, sameOrigin());
    expect(((await weights.json()) as { settings: { weightOverrides: { intellect: number } } }).settings.weightOverrides.intellect).toBe(4);
    await db.close();
  });
});
