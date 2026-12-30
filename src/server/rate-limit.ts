import type { Database } from "./storage/db";
import { AppError } from "./http/errors";

function effectiveLimit(limit: number): number {
  const override = Number(process.env.WFA_E2E_REDEEM_LIMIT ?? "");
  if (process.env.WFA_E2E === "1" && Number.isFinite(override) && override > 0) return override;
  return limit;
}

export async function hitRateLimit(db: Database, bucket: string, limit: number, windowMinutes: number): Promise<void> {
  limit = effectiveLimit(limit);
  const now = new Date();
  const windowMs = windowMinutes * 60_000;
  const cutoff = new Date(now.getTime() - windowMs).toISOString();
  try {
    const rows = await db.query<{ count: number; window_start: string }>(
      `insert into rate_limits (bucket_key, window_start, count, expires_at)
       values ($1, $2, 1, $3)
       on conflict (bucket_key) do update set
         count = case when rate_limits.window_start <= $4 then 1 else rate_limits.count + 1 end,
         window_start = case when rate_limits.window_start <= $4 then excluded.window_start else rate_limits.window_start end,
         expires_at = case when rate_limits.window_start <= $4 then excluded.expires_at else rate_limits.expires_at end
       returning count, window_start`,
      [bucket, now.toISOString(), new Date(now.getTime() + windowMs).toISOString(), cutoff],
    );
    const row = rows[0];
    if (!row) throw new Error("rate limit write failed");
    if (row.count > limit) {
      const retry = Math.max(1, Math.ceil((new Date(row.window_start).getTime() + windowMs - now.getTime()) / 1000));
      throw new AppError(429, "rate_limited", "Too many attempts", [], { "Retry-After": String(retry) });
    }
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(503, "unavailable", "Rate limiter unavailable");
  }
}

export async function assertRateLimit(db: Database, bucket: string, limit: number, windowMinutes: number): Promise<void> {
  limit = effectiveLimit(limit);
  const now = new Date();
  const windowMs = windowMinutes * 60_000;
  try {
    const rows = await db.query<{ count: number; window_start: string }>(
      "select count, window_start from rate_limits where bucket_key = $1",
      [bucket],
    );
    const row = rows[0];
    if (!row) return;
    const started = new Date(row.window_start).getTime();
    if (started <= now.getTime() - windowMs) return;
    if (row.count >= limit) {
      const retry = Math.max(1, Math.ceil((started + windowMs - now.getTime()) / 1000));
      throw new AppError(429, "rate_limited", "Too many attempts", [], { "Retry-After": String(retry) });
    }
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(503, "unavailable", "Rate limiter unavailable");
  }
}

export function normalizeIp(value: string | undefined): string {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) return "";
  return trimmed.startsWith("::ffff:") ? trimmed.slice(7) : trimmed;
}

// Grok Build's app docs do not name an inbound client-IP header that the proxy
// overwrites, and a private published app does not deliver requests far enough
// to observe one. Client-supplied X-Forwarded-For, x-real-ip, and similar
// headers are ignored. The socket address is the client identity; when the
// socket is unavailable, callers still pass a stable connection fallback.
export function clientIp(socketAddress: string | undefined, fallback = "local"): string {
  return normalizeIp(socketAddress) || fallback;
}
