import type { NormalizedCharacter } from "../../shared/types";
import { AppError } from "../http/errors";
import type { CharacterQuery, CharacterSource } from "./armory-page";

let cachedToken: { value: string; expiresAt: number } | null = null;

export function blizzardConfigured(): boolean {
  return Boolean(process.env.BLIZZARD_CLIENT_ID?.trim() && process.env.BLIZZARD_CLIENT_SECRET?.trim());
}

async function token(timeoutMs: number): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 30_000) return cachedToken.value;
  const id = process.env.BLIZZARD_CLIENT_ID!.trim();
  const secret = process.env.BLIZZARD_CLIENT_SECRET!.trim();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch("https://oauth.battle.net/token", {
      method: "POST",
      signal: controller.signal,
      headers: {
        authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=client_credentials",
    });
    if (!response.ok) throw new AppError(502, "upstream_error", "Blizzard authentication failed");
    const body = await response.json() as { access_token?: string; expires_in?: number };
    if (!body.access_token) throw new AppError(502, "upstream_error", "Blizzard authentication failed");
    cachedToken = { value: body.access_token, expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000 };
    return body.access_token;
  } finally {
    clearTimeout(timer);
  }
}

export function createBlizzardSource(options: { fixtureMode: boolean; timeoutMs: number; fetchImpl?: typeof fetch }): CharacterSource {
  return {
    id: "blizzard-api",
    async fetch(query: CharacterQuery): Promise<NormalizedCharacter> {
      if (!blizzardConfigured()) throw new AppError(503, "upstream_unavailable", "Blizzard API credentials are not configured");
      if (options.fixtureMode && !options.fetchImpl) throw new AppError(503, "upstream_unavailable", "Blizzard API is disabled in fixture mode");
      const access = options.fetchImpl ? "fixture" : await token(options.timeoutMs);
      const fetcher = options.fetchImpl ?? fetch;
      const region = query.region;
      const url = `https://${region}.api.blizzard.com/profile/wow/character/${query.firstName}-${query.surname}?namespace=profile-forever-${region}&locale=en_US`;
      const response = await fetcher(url, { headers: { authorization: `Bearer ${access}` } });
      if (response.status === 404) throw new AppError(404, "not_found", "Character was not found");
      if (!response.ok) throw new AppError(502, "upstream_error", "Blizzard character lookup failed");
      const body = await response.json() as Record<string, unknown>;
      if (!body || typeof body !== "object") throw new AppError(502, "upstream_error", "Blizzard response was malformed");
      const { normalizeArmoryState } = await import("./armory-page");
      if (body.character) return normalizeArmoryState(body, query, "blizzard-api");
      throw new AppError(502, "upstream_error", "Blizzard character payload could not be normalized");
    },
  };
}

export function createMockBlizzardSource(handler: (query: CharacterQuery) => Promise<NormalizedCharacter>): CharacterSource {
  return { id: "blizzard-api", fetch: handler };
}
