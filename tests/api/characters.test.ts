import { mkdtemp, cp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { sameOrigin, startApp } from "../helpers";
import { compose } from "../../src/server/compose";
import { openDatabase } from "../../src/server/storage/db";
import { AppError } from "../../src/server/http/errors";
import type { NormalizedCharacter } from "../../src/shared/types";
import { extractInitialState, normalizeArmoryState } from "../../src/server/sources/armory-page";
import { readFileSync } from "node:fs";
import { compare } from "../../src/shared/domain/compare";
import { resolveProfile } from "../../src/shared/domain/stat-profiles";
import type { CharacterDetail, ItemDef, ItemSet } from "../../src/shared/types";

describe("characters, import, refresh, and shared library", () => {
  it("opens the shared armory without a session and drops key routes", async () => {
    const { app } = await startApp();
    const open = [
      ["GET", "/api/characters"],
      ["GET", "/api/settings"],
      ["GET", "/api/profiles"],
      ["GET", "/api/items/search?q=hat"],
      ["GET", "/api/export"],
    ] as const;
    for (const [method, route] of open) {
      const response = await app.request(route, { method });
      expect(response.status).toBe(200);
    }
    const chars = await app.request("/api/characters");
    const listed = ((await chars.json()) as { characters: { displayName: string }[] }).characters;
    expect(listed[0]?.displayName).toBe("Smooth Pain");
    for (const route of ["/api/auth/me", "/api/auth/redeem", "/api/auth/logout", "/api/admin/keys", "/api/admin/spaces"]) {
      const response = await app.request(route, { method: route.includes("redeem") || route.includes("logout") ? "POST" : "GET", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: route.includes("redeem") || route.includes("logout") ? "{}" : undefined });
      expect(response.status).toBe(404);
    }
  });

  it("imports json and item ids, exports without secrets, and rejects bad input", async () => {
    const { app } = await startApp();
    const chars = await app.request("/api/characters", sameOrigin());
    const id = ((await chars.json()) as { characters: { id: string }[] }).characters[0]!.id;
    const detail = await app.request(`/api/characters/${id}`, sameOrigin());
    const revision = ((await detail.json()) as { character: { revision: number } }).character.revision;
    const bad = await app.request("/api/import/preview", sameOrigin({ method: "POST", body: JSON.stringify({ format: "json", content: "{nope" }) }));
    expect(bad.status).toBe(422);
    const preview = await app.request("/api/import/preview", sameOrigin({ method: "POST", body: JSON.stringify({ characterId: id, format: "ids", content: "head: 18727\nlegs: 10177 bonus=12745" }) }));
    expect(preview.status).toBe(200);
    const previewBody = await preview.json() as { detectedSlots: string[]; errors: unknown[] };
    expect(previewBody.errors).toEqual([]);
    expect(previewBody.detectedSlots).toContain("head");
    const committed = await app.request("/api/import/commit", sameOrigin({ method: "POST", body: JSON.stringify({ characterId: id, revision, format: "ids", content: "head: 18727\n18727" }) }));
    expect(committed.status).toBe(200);
    const exported = await app.request(`/api/characters/${id}/export`, sameOrigin());
    const text = await exported.text();
    expect(text).toContain("schemaVersion");
    expect(text.toLowerCase()).not.toContain("key_hash");
    const invalid = await app.request("/api/import/commit", sameOrigin({ method: "POST", body: JSON.stringify({ characterId: id, revision: revision + 1, format: "ids", content: "nope: -4" }) }));
    expect(invalid.status).toBe(422);
  });

  it("keeps the saved snapshot when refresh sources fail and preserves upgrades", async () => {
    process.env.WFA_PGLITE_MEMORY = "1";
    const db = await openDatabase({ memory: true });
    const failing = { id: "armory-page", fetch: async () => { throw new AppError(502, "upstream_error", "down"); } };
    const composed = await compose({ db, fixtureMode: true, sources: [failing] });
    const chars = await composed.app.request("/api/characters", sameOrigin());
    const id = ((await chars.json()) as { characters: { id: string }[] }).characters[0]!.id;
    const before = await composed.app.request(`/api/characters/${id}`, sameOrigin());
    const detail = (await before.json()) as { character: { revision: number; gear: { head: { itemId: number } } } };
    const upgrades = await composed.app.request(`/api/characters/${id}/upgrades`, sameOrigin());
    const count = ((await upgrades.json()) as { list: { entries: unknown[] } }).list.entries.length;
    const refreshed = await composed.app.request(`/api/characters/${id}/refresh`, sameOrigin({ method: "POST", body: JSON.stringify({ revision: detail.character.revision, mode: "armory" }) }));
    const body = await refreshed.json() as { refreshed: boolean; character: { gear: { head: { itemId: number } } } };
    expect(body.refreshed).toBe(false);
    expect(body.character.gear.head.itemId).toBe(18727);
    const after = await composed.app.request(`/api/characters/${id}/upgrades`, sameOrigin());
    expect(((await after.json()) as { list: { entries: unknown[] } }).list.entries.length).toBe(count);
  });

  it("falls back from a failed Blizzard lookup to the armory fixture", async () => {
    process.env.WFA_PGLITE_MEMORY = "1";
    process.env.BLIZZARD_CLIENT_ID = "id";
    process.env.BLIZZARD_CLIENT_SECRET = "secret";
    const db = await openDatabase({ memory: true });
    const html = readFileSync("tests/fixtures/armory-smooth-pain.html", "utf8");
    const character = normalizeArmoryState(extractInitialState(html), { firstName: "smooth", surname: "pain", slug: "smooth-pain", region: "us" }, "armory-page");
    const composed = await compose({
      db,
      fixtureMode: true,
      sources: [
        { id: "blizzard-api", fetch: async () => { throw new AppError(502, "upstream_error", "api down"); } },
        { id: "armory-page", fetch: async () => character },
      ],
    });
    const lookup = await composed.app.request("/api/characters/lookup", sameOrigin({ method: "POST", body: JSON.stringify({ name: "Other Warlock", region: "us" }) }));
    expect(lookup.status).toBe(200);
    expect(((await lookup.json()) as { source: string }).source).toBe("armory-page");
    delete process.env.BLIZZARD_CLIENT_ID;
    delete process.env.BLIZZARD_CLIENT_SECRET;
  });

  it("adds a protection warrior from a registered adapter and isolates weights", async () => {
    process.env.WFA_PGLITE_MEMORY = "1";
    const db = await openDatabase({ memory: true });
    const warrior: NormalizedCharacter = {
      firstName: "Shield", surname: "Wall", displayName: "Shield Wall", slug: "shield-wall", region: "us",
      ruleset: "pvp", rulesetName: "PvP", level: 60, gender: "Male", race: "Orc", faction: "Horde",
      classId: "warrior", className: "Warrior", guild: null,
      talents: [{ specId: "protection", name: "Protection", points: 31 }, { specId: "arms", name: "Arms", points: 20 }, { specId: "fury", name: "Fury", points: 0 }],
      specId: "protection", media: { avatarUrl: null, renderUrl: null },
      gear: { head: { itemId: 18727, displayName: "Crimson Felt Hat", variant: null, enchantments: [], durability: null, instanceOverrides: null }, neck: null, shoulder: null, back: null, chest: null, shirt: null, tabard: null, wrist: null, hands: null, waist: null, legs: null, feet: null, finger1: null, finger2: null, trinket1: null, trinket2: null, mainHand: null, offHand: null, ranged: null },
      source: "fixture", sourceUpdatedAt: null, capturedAt: new Date().toISOString(),
    };
    const composed = await compose({
      db, fixtureMode: true,
      sources: [{ id: "fixture-warrior", fetch: async (query) => {
        if (query.slug !== "shield-wall") throw new AppError(404, "not_found", "missing");
        return warrior;
      } }],
    });
    const created = await composed.app.request("/api/characters", sameOrigin({ method: "POST", body: JSON.stringify({ name: "Shield Wall", region: "us" }) }));
    expect(created.status).toBe(201);
    const warriorId = ((await created.json()) as { character: { id: string; specId: string } }).character;
    expect(warriorId.specId).toBe("protection");
    const settings = await composed.app.request(`/api/characters/${warriorId.id}/settings`, sameOrigin());
    const revision = ((await settings.json()) as { revision: number }).revision;
    const patched = await composed.app.request(`/api/characters/${warriorId.id}/settings`, sameOrigin({ method: "PATCH", body: JSON.stringify({ revision, weightOverrides: { stamina: 9 } }) }));
    expect(patched.status).toBe(200);
    const chars = await composed.app.request("/api/characters", sameOrigin());
    const smooth = ((await chars.json()) as { characters: { id: string; displayName: string }[] }).characters.find((row) => row.displayName === "Smooth Pain")!;
    const smoothSettings = await composed.app.request(`/api/characters/${smooth.id}/settings`, sameOrigin());
    expect(((await smoothSettings.json()) as { settings: { weightOverrides: Record<string, number> } }).settings.weightOverrides.stamina).toBeUndefined();
    const upgrades = await composed.app.request(`/api/characters/${warriorId.id}/upgrades`, sameOrigin());
    expect(((await upgrades.json()) as { list: { entries: unknown[] } }).list.entries).toEqual([]);
  });

  it("lists Smooth Pain first and keeps shared settings", async () => {
    const { app } = await startApp();
    const settings = await app.request("/api/settings");
    const body = await settings.json() as { revision: number; settings: { compactMode: boolean; snapshotRetention: number } };
    expect(body.settings.snapshotRetention).toBe(20);
    const saved = await app.request("/api/settings", sameOrigin({ method: "PATCH", body: JSON.stringify({ revision: body.revision, patch: { compactMode: true, snapshotRetention: 12 } }) }));
    expect(saved.status).toBe(200);
    const again = await app.request("/api/settings");
    const restored = await again.json() as { settings: { compactMode: boolean; snapshotRetention: number } };
    expect(restored.settings.compactMode).toBe(true);
    expect(restored.settings.snapshotRetention).toBe(12);
  });

  it("rejects malformed catalog drops and keeps UBRS out of the seed", async () => {
    const { app } = await startApp();
    const bad = await app.request("/api/admin/catalog", sameOrigin({ method: "PUT", body: JSON.stringify({ dungeons: [], drops: [{ id: "x" }] }) }));
    expect(bad.status).toBe(422);
    const catalog = await app.request("/api/catalog", sameOrigin());
    const body = await catalog.json() as { drops: { dungeonId: string }[]; dungeons: { id: string; fiveManEligible: boolean }[] };
    expect(body.drops.some((drop) => drop.dungeonId === "ubrs")).toBe(false);
    expect(body.dungeons.find((dungeon) => dungeon.id === "ubrs")?.fiveManEligible).toBe(false);
  });

  it("seeds edited data files without code changes", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "wfa-seed-"));
    await cp("data", dir, { recursive: true });
    const gearPath = path.join(dir, "seed/smooth-pain/gear.json");
    const priorityPath = path.join(dir, "seed/smooth-pain/priority.json");
    const gear = JSON.parse(await readFile(gearPath, "utf8")) as { gear: { head: { itemId: number; displayName: string } } };
    gear.gear.head = { ...gear.gear.head, itemId: 18727, displayName: "Crimson Felt Hat" };
    gear.gear.head.displayName = "Edited Hat";
    await writeFile(gearPath, JSON.stringify(gear));
    const priority = JSON.parse(await readFile(priorityPath, "utf8")) as { entries: unknown[] };
    priority.entries.push({ id: "extra-18727", itemId: 18727, tierId: "bonus", rank: 3, dungeonId: "brd", source: { type: "manual", name: "Test", url: null }, slot: "head", note: "", obtained: false, hidden: false, compareSlot: null, variant: null });
    await writeFile(priorityPath, JSON.stringify(priority));
    process.env.WFA_DATA_ROOT = dir;
    process.env.WFA_PGLITE_MEMORY = "1";
    try {
      const db = await openDatabase({ memory: true });
      const composed = await compose({ db, fixtureMode: true });
      const chars = await composed.app.request("/api/characters", sameOrigin());
      const id = ((await chars.json()) as { characters: { id: string }[] }).characters[0]!.id;
      const detail = await composed.app.request(`/api/characters/${id}`, sameOrigin());
      expect(((await detail.json()) as { character: { gear: { head: { displayName: string } } } }).character.gear.head.displayName).toBe("Edited Hat");
      const upgrades = await composed.app.request(`/api/characters/${id}/upgrades`, sameOrigin());
      expect(((await upgrades.json()) as { list: { entries: unknown[] } }).list.entries.length).toBe(19);
    } finally {
      delete process.env.WFA_DATA_ROOT;
    }
  });

  it("lists and scores a spec profile added only as data", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "wfa-profiles-"));
    await cp("data", dir, { recursive: true });
    const profilePath = path.join(dir, "stat-profiles.json");
    const file = JSON.parse(await readFile(profilePath, "utf8")) as { profiles: Array<{ id: string; classId: string; specId: string; name: string; startingDefault: boolean; relevantSchool: string | null; weights: Record<string, number> }> };
    file.profiles.push({
      id: "warlock-affliction-probe",
      classId: "warlock",
      specId: "affliction",
      name: "Affliction probe",
      startingDefault: false,
      relevantSchool: "shadowDamage",
      weights: { spellDamage: 1, shadowDamage: 1, stamina: 50, intellect: 0.3, spirit: 0.15 },
    });
    await writeFile(profilePath, JSON.stringify(file));
    const previousRoot = process.env.WFA_DATA_ROOT;
    process.env.WFA_DATA_ROOT = dir;
    process.env.WFA_PGLITE_MEMORY = "1";
    try {
      const db = await openDatabase({ memory: true });
      const composed = await compose({ db, fixtureMode: true });
      const listed = await composed.app.request("/api/profiles", sameOrigin());
      const profiles = ((await listed.json()) as { profiles: { id: string; name: string }[] }).profiles;
      expect(profiles.some((profile) => profile.id === "warlock-affliction-probe" && profile.name === "Affliction probe")).toBe(true);
      const chars = await composed.app.request("/api/characters", sameOrigin());
      const id = ((await chars.json()) as { characters: { id: string }[] }).characters[0]!.id;
      const upgrades = await composed.app.request(`/api/characters/${id}/upgrades`, sameOrigin());
      const entry = ((await upgrades.json()) as { list: { entries: { itemId: number }[] } }).list.entries[0]!;
      const before = await composed.app.request(`/api/characters/${id}/compare`, sameOrigin({ method: "POST", body: JSON.stringify({ itemId: entry.itemId }) }));
      const beforeScore = ((await before.json()) as { comparison: { scoreDelta: number } }).comparison.scoreDelta;
      const settings = await composed.app.request(`/api/characters/${id}/settings`, sameOrigin());
      const revision = ((await settings.json()) as { revision: number }).revision;
      const selected = await composed.app.request(`/api/characters/${id}/settings`, sameOrigin({ method: "PATCH", body: JSON.stringify({ revision, statProfileId: "warlock-affliction-probe" }) }));
      expect(selected.status).toBe(200);
      const after = await composed.app.request(`/api/characters/${id}/compare`, sameOrigin({ method: "POST", body: JSON.stringify({ itemId: entry.itemId }) }));
      const body = await after.json() as { comparison: { scoreDelta: number }; profile: { id: string; weights: { stamina: number } } };
      expect(body.profile.id).toBe("warlock-affliction-probe");
      expect(body.profile.weights.stamina).toBe(50);
      const detailResponse = await composed.app.request(`/api/characters/${id}`, sameOrigin());
      const packed = await detailResponse.json() as { character: CharacterDetail; items: Record<string, ItemDef>; sets: ItemSet[] };
      const itemResponse = await composed.app.request(`/api/items/${entry.itemId}`, sameOrigin());
      const candidate = ((await itemResponse.json()) as { item: ItemDef }).item;
      const probe = resolveProfile(packed.character.classId, packed.character.specId, null, "warlock-affliction-probe", file.profiles as import("../../src/shared/types").StatProfile[]);
      const expected = compare(candidate, {
        gear: packed.character.gear,
        items: { ...packed.items, [String(candidate.id)]: candidate },
        sets: packed.sets,
        weights: probe.weights,
        classId: packed.character.classId,
        level: packed.character.level,
        faction: packed.character.character.faction,
        options: { includeSets: true, includeEnchants: false },
      }).scoreDelta;
      const wrong = compare(candidate, {
        gear: packed.character.gear,
        items: { ...packed.items, [String(candidate.id)]: candidate },
        sets: packed.sets,
        weights: { ...probe.weights, stamina: 1 },
        classId: packed.character.classId,
        level: packed.character.level,
        faction: packed.character.character.faction,
        options: { includeSets: true, includeEnchants: false },
      }).scoreDelta;
      expect(expected).not.toBe(beforeScore);
      expect(expected).not.toBe(wrong);
      expect(body.comparison.scoreDelta).toBe(expected);
      await db.close();
    } finally {
      if (previousRoot === undefined) delete process.env.WFA_DATA_ROOT;
      else process.env.WFA_DATA_ROOT = previousRoot;
      const { loadStatProfiles } = await import("../../src/server/load-profiles");
      await loadStatProfiles();
    }
  });

  it("keeps a saved setting after the database is closed and reopened", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "wfa-persist-"));
    const previousMemory = process.env.WFA_PGLITE_MEMORY;
    const previousUrl = process.env.DATABASE_URL;
    delete process.env.WFA_PGLITE_MEMORY;
    delete process.env.DATABASE_URL;
    try {
      const firstDb = await openDatabase({ dataDir: dir });
      const first = await compose({ db: firstDb, fixtureMode: true });
      const settings = await first.app.request("/api/settings", sameOrigin());
      const revision = ((await settings.json()) as { revision: number }).revision;
      const saved = await first.app.request("/api/settings", sameOrigin({ method: "PATCH", body: JSON.stringify({ revision, patch: { compactMode: true } }) }));
      expect(saved.status).toBe(200);
      await firstDb.close();

      const secondDb = await openDatabase({ dataDir: dir });
      const second = await compose({ db: secondDb, fixtureMode: true });
      const restored = await second.app.request("/api/settings", sameOrigin());
      expect(((await restored.json()) as { settings: { compactMode: boolean } }).settings.compactMode).toBe(true);
      const chars = await second.app.request("/api/characters", sameOrigin());
      expect(((await chars.json()) as { characters: { displayName: string }[] }).characters.map((row) => row.displayName)).toContain("Smooth Pain");
      await secondDb.close();
    } finally {
      if (previousMemory === undefined) delete process.env.WFA_PGLITE_MEMORY;
      else process.env.WFA_PGLITE_MEMORY = previousMemory;
      if (previousUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previousUrl;
    }
  });

  it("returns one created character when the same add races", async () => {
    const previous = process.env.WFA_E2E;
    process.env.WFA_E2E = "1";
    try {
      const { app } = await startApp();
      const responses = await Promise.all([1, 2, 3].map(() => app.request("/api/characters", sameOrigin({
        method: "POST",
        body: JSON.stringify({ name: "Shield Wall", region: "us" }),
      }))));
      const statuses = responses.map((response) => response.status).sort();
      expect(statuses.filter((status) => status === 201)).toHaveLength(1);
      expect(statuses.filter((status) => status === 409)).toHaveLength(2);
      const listed = await app.request("/api/characters");
      const matches = ((await listed.json()) as { characters: { id: string }[] }).characters;
      const details = await Promise.all(matches.map(async (character) => {
        const response = await app.request(`/api/characters/${character.id}`);
        return ((await response.json()) as { character: { character: { slug: string } } }).character.character.slug;
      }));
      expect(details.filter((slug) => slug === "shield-wall")).toHaveLength(1);
    } finally {
      if (previous === undefined) delete process.env.WFA_E2E;
      else process.env.WFA_E2E = previous;
    }
  });

  it("rejects a non-Blizzard armory URL", async () => {
    const { app } = await startApp();
    const response = await app.request("/api/characters/lookup", sameOrigin({
      method: "POST",
      body: JSON.stringify({ url: "https://example.com/character", name: "https://example.com/character", region: "us" }),
    }));
    expect(response.status).toBe(422);
    expect(((await response.json()) as { error: { message: string } }).error.message).toBe("Invalid armory URL");
  });

  it("resets per-character weight overrides with settings", async () => {
    const { app } = await startApp();
    const chars = await app.request("/api/characters", sameOrigin());
    const id = ((await chars.json()) as { characters: { id: string }[] }).characters[0]!.id;
    const before = await app.request(`/api/characters/${id}/settings`, sameOrigin());
    const revision = ((await before.json()) as { revision: number }).revision;
    const saved = await app.request(`/api/characters/${id}/settings`, sameOrigin({ method: "PATCH", body: JSON.stringify({ revision, weightOverrides: { stamina: 9 } }) }));
    expect(saved.status).toBe(200);
    expect(((await saved.json()) as { settings: { weightOverrides: { stamina: number } } }).settings.weightOverrides.stamina).toBe(9);
    const settings = await app.request("/api/settings", sameOrigin());
    const userRevision = ((await settings.json()) as { revision: number }).revision;
    const reset = await app.request("/api/settings/reset", sameOrigin({ method: "POST", body: JSON.stringify({ revision: userRevision, scope: "user" }) }));
    expect(reset.status).toBe(200);
    const after = await app.request(`/api/characters/${id}/settings`, sameOrigin());
    expect(((await after.json()) as { settings: { weightOverrides: Record<string, number> } }).settings.weightOverrides).toEqual({});
  });
});
