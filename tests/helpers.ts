import { randomBytes } from "node:crypto";
import { openDatabase, type Database } from "../src/server/storage/db";
import { compose } from "../src/server/compose";

export function testKey(): string {
  return randomBytes(32).toString("base64url");
}

export async function startApp(adminKey = testKey()) {
  process.env.WFA_PGLITE_MEMORY = "1";
  process.env.WFA_FIXTURE_MODE = "1";
  const db = await openDatabase({ memory: true });
  const composed = await compose({ db, adminKey, fixtureMode: true });
  return { ...composed, adminKey };
}

export async function login(app: { request: (path: string, init?: RequestInit) => Response | Promise<Response> }, key: string) {
  const response = await app.request("/api/auth/redeem", {
    method: "POST",
    headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
    body: JSON.stringify({ key }),
  });
  const cookie = response.headers.get("set-cookie")?.split(";")[0] ?? "";
  return { response, cookie };
}

export function authed(cookie: string, init: RequestInit = {}): RequestInit {
  const headers = new Headers(init.headers);
  headers.set("cookie", cookie);
  headers.set("sec-fetch-site", "same-origin");
  if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  return { ...init, headers };
}

export type { Database };
