import defaults from "../../data/config/defaults.json" with { type: "json" };
import { ItemCache } from "./items/cache";
import { createArmorySource, type CharacterSource } from "./sources/armory-page";
import { createBlizzardSource } from "./sources/blizzard-api";
import { openDatabase, type Database } from "./storage/db";
import { bootstrap } from "./bootstrap";
import { createApp } from "./app";
import { loadStatProfiles } from "./load-profiles";

export async function compose(options?: { db?: Database; sources?: CharacterSource[]; adminKey?: string; fixtureMode?: boolean }) {
  const fixtureMode = options?.fixtureMode ?? process.env.WFA_FIXTURE_MODE === "1";
  const db = options?.db ?? await openDatabase({ memory: process.env.WFA_PGLITE_MEMORY === "1" });
  await loadStatProfiles();
  await bootstrap(db, options?.adminKey ?? process.env.ADMIN_ACCESS_KEY);
  const items = new ItemCache(db, {
    fixtureMode,
    dataEnv: process.env.WFA_DATA_ENV ?? "16",
    timeoutMs: defaults.limits.upstreamTimeoutMs,
    ttlDays: defaults.limits.itemTtlDays,
  });
  await items.loadCommitted();
  const sources = options?.sources ?? [
    createBlizzardSource({ fixtureMode, timeoutMs: defaults.limits.upstreamTimeoutMs }),
    createArmorySource({ fixtureMode, timeoutMs: defaults.limits.upstreamTimeoutMs, maxBytes: defaults.limits.upstreamMaxBytes }),
  ];
  const app = createApp({ db, items, sources, fixtureMode });
  return { app, db, items, sources };
}
