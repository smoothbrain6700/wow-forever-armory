import { describe, expect, it, vi } from "vitest";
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
    expect(((await bad.response.json()) as { error: { message: string } }).error.message).toBe("Invalid access key");
    const ok = await login(app, adminKey);
    expect(ok.response.status).toBe(200);
  });

  it("accepts a pasted admin key with surrounding whitespace", async () => {
    const { app, adminKey } = await startApp();
    const response = await app.request("/api/auth/redeem", {
      method: "POST",
      headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
      body: JSON.stringify({ key: `  ${adminKey}\n` }),
    });
    expect(response.status).toBe(200);
  });

  it("sets a Secure host cookie when the proxy says the request is HTTPS", async () => {
    const { app, adminKey } = await startApp();
    const response = await app.request("/api/auth/redeem", {
      method: "POST",
      headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", "x-forwarded-proto": "https" },
      body: JSON.stringify({ key: adminKey }),
    });
    const cookie = response.headers.get("set-cookie") ?? "";
    expect(cookie.startsWith("__Host-wfa_session=")).toBe(true);
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Path=/");
    expect(cookie.toLowerCase()).not.toContain("domain=");
  });

  it("sets a Secure host cookie for a published app when the proxy omits the forwarded protocol", async () => {
    const previous = process.env.CURSOR_APP_ID;
    const previousPglite = process.env.WFA_ALLOW_PGLITE;
    process.env.CURSOR_APP_ID = "app_test_published";
    process.env.WFA_ALLOW_PGLITE = "1";
    try {
      const { app, adminKey } = await startApp();
      const response = await app.request("http://armory.internal/api/auth/redeem", {
        method: "POST",
        headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
        body: JSON.stringify({ key: adminKey }),
      });
      const cookie = response.headers.get("set-cookie") ?? "";
      expect(cookie.startsWith("__Host-wfa_session=")).toBe(true);
      expect(cookie).toContain("Secure");
      const token = cookie.split(";")[0] ?? "";
      const me = await app.request("http://armory.internal/api/auth/me", { headers: { cookie: token } });
      expect(me.status).toBe(200);
    } finally {
      if (previous === undefined) delete process.env.CURSOR_APP_ID;
      else process.env.CURSOR_APP_ID = previous;
      if (previousPglite === undefined) delete process.env.WFA_ALLOW_PGLITE;
      else process.env.WFA_ALLOW_PGLITE = previousPglite;
    }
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

  it("returns 401 for an unauthenticated logout", async () => {
    const { app } = await startApp();
    const missing = await app.request("/api/auth/logout", { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: "{}" });
    expect(missing.status).toBe(401);
    const invalid = await app.request("/api/auth/logout", { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", cookie: "wfa_session=nope" }, body: "{}" });
    expect(invalid.status).toBe(401);
  });

  it("rejects a valid key after the global failed-attempt limit trips", async () => {
    const { app, db, adminKey } = await startApp();
    for (let i = 0; i < 100; i++) {
      if (i % 10 === 0) await db.query("delete from rate_limits where bucket_key like 'redeem-client:%'");
      const response = await app.request("/api/auth/redeem", {
        method: "POST",
        headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", "x-real-ip": `203.0.113.${(i % 200) + 1}` },
        body: JSON.stringify({ key: "wrong-key-wrong-key-wrong-key-wrong" }),
      });
      expect(response.status).toBe(401);
    }
    await db.query("delete from rate_limits where bucket_key like 'redeem-client:%'");
    const blocked = await app.request("/api/auth/redeem", {
      method: "POST",
      headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", "x-real-ip": "198.51.100.20" },
      body: JSON.stringify({ key: adminKey }),
    });
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("Retry-After")).toBeTruthy();
  }, 60000);

  it("stops spoofed client IP headers at 10 failed attempts", async () => {
    const { app, adminKey } = await startApp();
    for (let i = 0; i < 10; i++) {
      const response = await app.request("/api/auth/redeem", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "sec-fetch-site": "same-origin",
          "x-forwarded-for": `198.51.100.${i + 1}`,
          "x-real-ip": `203.0.113.${i + 1}`,
          "x-vercel-forwarded-for": `192.0.2.${i + 1}`,
        },
        body: JSON.stringify({ key: "wrong-key-wrong-key-wrong-key-wrong" }),
      });
      expect(response.status).toBe(401);
    }
    const locked = await app.request("/api/auth/redeem", {
      method: "POST",
      headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", "x-real-ip": "203.0.113.200", "x-forwarded-for": "198.51.100.200" },
      body: JSON.stringify({ key: adminKey }),
    });
    expect(locked.status).toBe(429);
    expect(locked.headers.get("Retry-After")).toBeTruthy();
  });

  it("still applies the per-connection limit in published mode when no client IP header is present", async () => {
    const previousId = process.env.CURSOR_APP_ID;
    const previousPglite = process.env.WFA_ALLOW_PGLITE;
    process.env.CURSOR_APP_ID = "app_test_published";
    process.env.WFA_ALLOW_PGLITE = "1";
    try {
      const { app, adminKey } = await startApp();
      for (let i = 0; i < 10; i++) {
        const response = await app.request("http://armory.internal/api/auth/redeem", {
          method: "POST",
          headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
          body: JSON.stringify({ key: "wrong-key-wrong-key-wrong-key-wrong" }),
        });
        expect(response.status).toBe(401);
      }
      const locked = await app.request("http://armory.internal/api/auth/redeem", {
        method: "POST",
        headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
        body: JSON.stringify({ key: adminKey }),
      });
      expect(locked.status).toBe(429);
    } finally {
      if (previousId === undefined) delete process.env.CURSOR_APP_ID;
      else process.env.CURSOR_APP_ID = previousId;
      if (previousPglite === undefined) delete process.env.WFA_ALLOW_PGLITE;
      else process.env.WFA_ALLOW_PGLITE = previousPglite;
    }
  });

  it("rate limits a real socket even when forwarding headers rotate", async () => {
    const { serve } = await import("@hono/node-server");
    const { app, adminKey } = await startApp();
    const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 });
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    try {
      for (let i = 0; i < 10; i++) {
        const response = await fetch(`http://127.0.0.1:${port}/api/auth/redeem`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "sec-fetch-site": "same-origin",
            "x-real-ip": `203.0.113.${i + 10}`,
            "x-forwarded-for": `198.51.100.${i + 10}`,
          },
          body: JSON.stringify({ key: "wrong-key-wrong-key-wrong-key-wrong" }),
        });
        expect(response.status).toBe(401);
      }
      const locked = await fetch(`http://127.0.0.1:${port}/api/auth/redeem`, {
        method: "POST",
        headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", "x-real-ip": "203.0.113.250" },
        body: JSON.stringify({ key: adminKey }),
      });
      expect(locked.status).toBe(429);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
  });

  it("does not count successful logins toward the per-client limit", async () => {
    const { app, adminKey } = await startApp();
    for (let i = 0; i < 12; i++) {
      const response = await app.request("/api/auth/redeem", {
        method: "POST",
        headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
        body: JSON.stringify({ key: adminKey }),
      });
      expect(response.status).toBe(200);
    }
    for (let i = 0; i < 10; i++) {
      const response = await app.request("/api/auth/redeem", {
        method: "POST",
        headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
        body: JSON.stringify({ key: "wrong-key-wrong-key-wrong-key-wrong" }),
      });
      expect(response.status).toBe(401);
    }
    const locked = await app.request("/api/auth/redeem", {
      method: "POST",
      headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
      body: JSON.stringify({ key: adminKey }),
    });
    expect(locked.status).toBe(429);
  });

  it("always sets Secure on a published app even when the proxy reports http", async () => {
    const previousId = process.env.CURSOR_APP_ID;
    const previousPglite = process.env.WFA_ALLOW_PGLITE;
    process.env.CURSOR_APP_ID = "app_test_published";
    process.env.WFA_ALLOW_PGLITE = "1";
    try {
      const { app, adminKey } = await startApp();
      const response = await app.request("http://armory.internal/api/auth/redeem", {
        method: "POST",
        headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", "x-forwarded-proto": "http" },
        body: JSON.stringify({ key: adminKey }),
      });
      const cookie = response.headers.get("set-cookie") ?? "";
      expect(cookie.startsWith("__Host-wfa_session=")).toBe(true);
      expect(cookie).toContain("Secure");
    } finally {
      if (previousId === undefined) delete process.env.CURSOR_APP_ID;
      else process.env.CURSOR_APP_ID = previousId;
      if (previousPglite === undefined) delete process.env.WFA_ALLOW_PGLITE;
      else process.env.WFA_ALLOW_PGLITE = previousPglite;
    }
  });

  it("clears both session cookie names on logout", async () => {
    const { app, adminKey } = await startApp();
    const admin = await login(app, adminKey);
    const response = await app.request("/api/auth/logout", authed(admin.cookie, { method: "POST", body: "{}" }));
    expect(response.status).toBe(204);
    const cookies = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [response.headers.get("set-cookie") ?? ""];
    const joined = cookies.join("\n");
    expect(joined).toContain("__Host-wfa_session=");
    expect(joined).toContain("wfa_session=");
  });

  it("logs redeem failures without the access key", async () => {
    const { app } = await startApp();
    const logs: string[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((...args) => { logs.push(args.map(String).join(" ")); });
    try {
      const response = await app.request("/api/auth/redeem", {
        method: "POST",
        headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
        body: JSON.stringify({ key: "wrong-key-wrong-key-wrong-key-wrong" }),
      });
      expect(response.status).toBe(401);
      expect(logs.some((line) => line.includes("redeem failed") && line.includes("401") && line.includes("unauthorized"))).toBe(true);
      expect(logs.join("\n")).not.toContain("wrong-key-wrong-key-wrong-key-wrong");
    } finally {
      spy.mockRestore();
    }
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
