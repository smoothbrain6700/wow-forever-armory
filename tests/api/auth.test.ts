import { describe, expect, it } from "vitest";
import { authed, login, startApp, testKey } from "../helpers";
import { openDatabase } from "../../src/server/storage/db";
import { compose } from "../../src/server/compose";
import { sha256 } from "../../src/server/auth/crypto";

describe("auth, isolation, and keys", () => {
  it("rejects missing sessions and invalid keys", async () => {
    const { app, adminKey } = await startApp();
    expect((await app.request("/api/characters")).status).toBe(401);
    expect((await app.request("/api/characters", { headers: { cookie: "wfa_session=nope" } })).status).toBe(401);
    const bad = await login(app, "not-a-real-key-value-that-is-long-enough");
    expect(bad.response.status).toBe(401);
    const ok = await login(app, adminKey);
    expect(ok.response.status).toBe(200);
  });

  it("stores only hashes and isolates spaces", async () => {
    const { app, db, adminKey } = await startApp();
    const admin = await login(app, adminKey);
    const created = await app.request("/api/admin/keys", authed(admin.cookie, { method: "POST", body: JSON.stringify({ label: "Alex", expiresAt: null }) }));
    expect(created.status).toBe(201);
    const payload = await created.json() as { secret: string; key: { id: string } };
    expect(payload.secret.startsWith("wfa_")).toBe(true);
    const listed = await app.request("/api/admin/keys", authed(admin.cookie));
    const listText = await listed.text();
    expect(listText).not.toContain(payload.secret);
    const hashes = await db.query<{ key_hash: string }>("select key_hash from access_keys");
    expect(hashes.some((row) => row.key_hash === payload.secret)).toBe(false);
    expect(hashes.some((row) => row.key_hash === sha256(payload.secret))).toBe(true);
    const sessions = await db.query<{ token_hash: string }>("select token_hash from sessions");
    expect(sessions.every((row) => row.token_hash.length === 64)).toBe(true);

    const friend = await login(app, payload.secret);
    expect(friend.response.status).toBe(200);
    const friendChars = await app.request("/api/characters", authed(friend.cookie));
    expect(((await friendChars.json()) as { characters: unknown[] }).characters).toEqual([]);

    const adminChars = await app.request("/api/characters", authed(admin.cookie));
    const adminId = ((await adminChars.json()) as { characters: { id: string }[] }).characters[0]!.id;
    expect((await app.request(`/api/characters/${adminId}`, authed(friend.cookie))).status).toBe(404);
    expect((await app.request(`/api/characters/${adminId}`, authed(friend.cookie, { method: "DELETE", body: JSON.stringify({ revision: 1 }) }))).status).toBe(404);
    expect((await app.request("/api/admin/keys", authed(friend.cookie))).status).toBe(403);

    const revoked = await app.request(`/api/admin/keys/${payload.key.id}/revoke`, authed(admin.cookie, { method: "POST", body: "{}" }));
    expect(revoked.status).toBe(200);
    expect((await login(app, payload.secret)).response.status).toBe(401);
    expect((await app.request("/api/auth/me", authed(friend.cookie))).status).toBe(401);
  });

  it("regenerates a friend key and keeps the space", async () => {
    const { app, adminKey } = await startApp();
    const admin = await login(app, adminKey);
    const created = await app.request("/api/admin/keys", authed(admin.cookie, { method: "POST", body: JSON.stringify({ label: "Sam" }) }));
    const first = await created.json() as { secret: string; key: { id: string } };
    const friend = await login(app, first.secret);
    const regen = await app.request(`/api/admin/keys/${first.key.id}/regenerate`, authed(admin.cookie, { method: "POST", body: "{}" }));
    const second = await regen.json() as { secret: string };
    expect(second.secret).not.toBe(first.secret);
    expect((await login(app, first.secret)).response.status).toBe(401);
    expect((await app.request("/api/auth/me", authed(friend.cookie))).status).toBe(401);
    const again = await login(app, second.secret);
    expect(again.response.status).toBe(200);
    const chars = await app.request("/api/characters", authed(again.cookie));
    expect(((await chars.json()) as { characters: unknown[] }).characters).toEqual([]);
  });

  it("rate limits redemption across two app instances", async () => {
    process.env.WFA_PGLITE_MEMORY = "1";
    const db = await openDatabase({ memory: true });
    const key = testKey();
    const a = await compose({ db, adminKey: key, fixtureMode: true });
    const b = await compose({ db, adminKey: key, fixtureMode: true });
    let last = 0;
    for (let i = 0; i < 11; i++) {
      const app = i % 2 === 0 ? a.app : b.app;
      const response = await app.request("/api/auth/redeem", {
        method: "POST",
        headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
        body: JSON.stringify({ key: "wrong-key-wrong-key-wrong-key-wrong" }),
      });
      last = response.status;
      if (response.status === 429) {
        expect(response.headers.get("Retry-After")).toBeTruthy();
        return;
      }
    }
    expect(last).toBe(429);
  });

  it("fails closed without a bootstrap secret and does not reseed", async () => {
    process.env.WFA_PGLITE_MEMORY = "1";
    const db = await openDatabase({ memory: true });
    await expect(compose({ db, adminKey: "", fixtureMode: true })).rejects.toThrow(/ADMIN_ACCESS_KEY/);
    const key = testKey();
    const first = await compose({ db, adminKey: key, fixtureMode: true });
    const admin = await login(first.app, key);
    const chars = await first.app.request("/api/characters", authed(admin.cookie));
    const id = ((await chars.json()) as { characters: { id: string }[] }).characters[0]!;
    const detail = await first.app.request(`/api/characters/${id.id}`, authed(admin.cookie));
    const revision = ((await detail.json()) as { character: { revision: number } }).character.revision;
    const patched = await first.app.request(`/api/characters/${id.id}`, authed(admin.cookie, { method: "PATCH", body: JSON.stringify({ revision, displayName: "Edited" }) }));
    expect(patched.status).toBe(200);
    const second = await compose({ db, adminKey: key, fixtureMode: true });
    const again = await login(second.app, key);
    const listed = await second.app.request("/api/characters", authed(again.cookie));
    const names = ((await listed.json()) as { characters: { displayName: string }[] }).characters.map((row) => row.displayName);
    expect(names).toEqual(["Edited"]);
    const rotated = testKey();
    const third = await compose({ db, adminKey: rotated, fixtureMode: true });
    expect((await login(third.app, key)).response.status).toBe(401);
    expect((await login(third.app, rotated)).response.status).toBe(200);
  });
});
