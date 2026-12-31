import { describe, expect, it } from "vitest";
import { GET } from "../../api/[...path]";

describe("published API handler", () => {
  it("serves health and the character list through the host function", async () => {
    process.env.WFA_PGLITE_MEMORY = "1";
    process.env.WFA_FIXTURE_MODE = "1";
    const health = await GET(new Request("http://armory.local/api/health"));
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ ok: true });
    const characters = await GET(new Request("http://armory.local/api/characters"));
    expect(characters.status).toBe(200);
    const body = await characters.json() as { characters: { displayName: string }[] };
    expect(body.characters[0]?.displayName).toBe("Smooth Pain");
  });
});
