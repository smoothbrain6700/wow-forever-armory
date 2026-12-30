import type { Context } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import type { Principal } from "../../shared/types";
import type { Database } from "../storage/db";
import { sha256 } from "./crypto";
import { AppError } from "../http/errors";

export function cookieName(secure: boolean): string {
  return secure ? "__Host-wfa_session" : "wfa_session";
}

export function requestIsSecure(c: Context): boolean {
  const proto = c.req.header("x-forwarded-proto");
  if (proto) return proto.split(",")[0]!.trim() === "https";
  // Published apps are served over HTTPS even when the proxy hop to this process is HTTP.
  if ((process.env.CURSOR_APP_ID?.trim() ?? "") !== "") return true;
  return new URL(c.req.url).protocol === "https:";
}

export async function authenticate(c: Context, db: Database): Promise<Principal> {
  const secure = requestIsSecure(c);
  const token = getCookie(c, cookieName(secure)) ?? getCookie(c, "wfa_session") ?? getCookie(c, "__Host-wfa_session");
  if (!token) throw new AppError(401, "unauthorized", "Sign in required");
  const rows = await db.query<{
    session_id: string; user_id: string; space_id: string; key_id: string; role: "admin" | "member"; display_name: string;
    expires_at: string; key_status: string; user_status: string; key_expires: string | null;
  }>(
    `select s.id as session_id, s.user_id, s.space_id, s.access_key_id as key_id, s.expires_at,
            u.role, u.display_name, u.status as user_status, k.status as key_status, k.expires_at as key_expires
     from sessions s
     join users u on u.id = s.user_id
     join access_keys k on k.id = s.access_key_id
     where s.token_hash = $1`,
    [sha256(token)],
  );
  const row = rows[0];
  if (!row || row.user_status !== "active" || row.key_status !== "active" || new Date(row.expires_at).getTime() < Date.now()) {
    throw new AppError(401, "unauthorized", "Sign in required");
  }
  if (row.key_expires && new Date(row.key_expires).getTime() < Date.now()) throw new AppError(401, "unauthorized", "Sign in required");
  await db.query("update access_keys set last_used_at = now() where id = $1", [row.key_id]);
  return { userId: row.user_id, spaceId: row.space_id, role: row.role, displayName: row.display_name, sessionId: row.session_id, keyId: row.key_id };
}

export function setSessionCookie(c: Context, token: string): void {
  const secure = requestIsSecure(c);
  setCookie(c, cookieName(secure), token, {
    httpOnly: true,
    secure,
    sameSite: "Lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
}

export function clearSessionCookie(c: Context): void {
  const secure = requestIsSecure(c);
  deleteCookie(c, cookieName(secure), { path: "/", secure });
  deleteCookie(c, "wfa_session", { path: "/" });
}

export function assertSameOrigin(c: Context): void {
  const site = c.req.header("sec-fetch-site");
  if (site === "same-origin" || site === "none") return;
  if (site && site !== "same-origin" && site !== "none") throw new AppError(403, "forbidden", "Cross-site request blocked");
  const origin = c.req.header("origin");
  if (!origin || origin === "null") throw new AppError(403, "forbidden", "Cross-site request blocked");
}
