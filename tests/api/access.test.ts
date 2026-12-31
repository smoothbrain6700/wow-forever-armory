import { describe, expect, it } from "vitest";
import { sameOrigin, startApp } from "../helpers";

describe("open armory writes", () => {
  it("rejects a cross-site write and accepts a same-origin settings save", async () => {
    const { app } = await startApp();
    const blocked = await app.request("/api/settings", {
      method: "PATCH",
      headers: { "content-type": "application/json", "sec-fetch-site": "cross-site" },
      body: JSON.stringify({ revision: 1, patch: { compactMode: true } }),
    });
    expect(blocked.status).toBe(403);
    const settings = await app.request("/api/settings");
    const revision = ((await settings.json()) as { revision: number }).revision;
    const saved = await app.request("/api/settings", sameOrigin({
      method: "PATCH",
      body: JSON.stringify({ revision, patch: { compactMode: true } }),
    }));
    expect(saved.status).toBe(200);
  });

  it("limits repeated lookups from one client", async () => {
    const { app } = await startApp();
    let cookie = "";
    for (let i = 0; i < 30; i++) {
      const response = await app.request("/api/characters/lookup", sameOrigin({
        method: "POST",
        headers: cookie ? { cookie } : undefined,
        body: JSON.stringify({ name: "Smooth Pain", region: "us" }),
      }));
      expect(response.status).toBe(200);
      cookie = cookieFrom(response) || cookie;
    }
    const blocked = await app.request("/api/characters/lookup", sameOrigin({
      method: "POST",
      headers: { cookie },
      body: JSON.stringify({ name: "Smooth Pain", region: "us" }),
    }));
    expect(blocked.status).toBe(429);
    const other = await app.request("/api/characters/lookup", sameOrigin({
      method: "POST",
      body: JSON.stringify({ name: "Smooth Pain", region: "us" }),
    }));
    expect(other.status).toBe(200);
  });

  it("refuses a foreign Origin even when Sec-Fetch-Site is absent", async () => {
    const { app } = await startApp();
    const blocked = await app.request("http://armory.local/api/characters", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://example.invalid", host: "armory.local" },
      body: JSON.stringify({ name: "Shield Wall", region: "us" }),
    });
    expect(blocked.status).toBe(403);
  });

  it("returns 404 for a character id that is not a UUID", async () => {
    const { app } = await startApp();
    const response = await app.request("/api/characters/-");
    expect(response.status).toBe(404);
  });

  it("limits rename, and does not count an automatic refresh against the client", async () => {
    const { app } = await startApp();
    const listed = await app.request("/api/characters");
    const id = ((await listed.json()) as { characters: { id: string }[] }).characters[0]!.id;
    let cookie = "";
    for (let i = 0; i < 31; i++) {
      const latest = await app.request(`/api/characters/${id}`);
      const currentRevision = ((await latest.json()) as { character: { revision: number } }).character.revision;
      const response = await app.request(`/api/characters/${id}/refresh`, sameOrigin({
        method: "POST",
        headers: cookie ? { cookie } : undefined,
        body: JSON.stringify({ revision: currentRevision, auto: true }),
      }));
      expect(response.status).not.toBe(429);
      cookie = cookieFrom(response) || cookie;
    }
    const renamed = await app.request(`/api/characters/${id}`);
    let currentRevision = ((await renamed.json()) as { character: { revision: number } }).character.revision;
    for (let i = 0; i < 30; i++) {
      const response = await app.request(`/api/characters/${id}`, sameOrigin({
        method: "PATCH",
        headers: { cookie },
        body: JSON.stringify({ revision: currentRevision, displayName: "Smooth Pain" }),
      }));
      expect(response.status).toBe(200);
      currentRevision = ((await response.json()) as { character: { revision: number } }).character.revision;
      cookie = cookieFrom(response) || cookie;
    }
    const blocked = await app.request(`/api/characters/${id}`, sameOrigin({
      method: "PATCH",
      headers: { cookie },
      body: JSON.stringify({ revision: currentRevision, displayName: "Smooth Pain" }),
    }));
    expect(blocked.status).toBe(429);
  });
});

function cookieFrom(response: Response): string {
  const header = response.headers.get("set-cookie") ?? "";
  const match = header.match(/wfa-client=([^;]+)/);
  return match ? `wfa-client=${match[1]}` : "";
}
