import { openDatabase, type Database } from "../src/server/storage/db";
import { compose } from "../src/server/compose";

export async function startApp() {
  process.env.WFA_PGLITE_MEMORY = "1";
  process.env.WFA_FIXTURE_MODE = "1";
  const db = await openDatabase({ memory: true });
  const composed = await compose({ db, fixtureMode: true });
  return { ...composed, db };
}

export function sameOrigin(init: RequestInit = {}): RequestInit {
  const headers = new Headers(init.headers);
  headers.set("sec-fetch-site", "same-origin");
  if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  return { ...init, headers };
}

export type { Database };
