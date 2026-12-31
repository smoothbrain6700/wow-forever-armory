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
    for (let i = 0; i < 30; i++) {
      const response = await app.request("/api/characters/lookup", sameOrigin({
        method: "POST",
        body: JSON.stringify({ name: "Smooth Pain", region: "us" }),
      }));
      expect(response.status).toBe(200);
    }
    const blocked = await app.request("/api/characters/lookup", sameOrigin({
      method: "POST",
      body: JSON.stringify({ name: "Smooth Pain", region: "us" }),
    }));
    expect(blocked.status).toBe(429);
  });
});
