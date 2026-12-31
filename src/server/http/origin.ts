import type { Context } from "hono";
import { AppError } from "./errors";

export function assertSameOrigin(c: Context): void {
  const site = c.req.header("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") {
    throw new AppError(403, "forbidden", "Cross-site request blocked");
  }
  const origin = c.req.header("origin");
  if (origin && origin !== "null") {
    if (!originMatchesHost(c, origin)) throw new AppError(403, "forbidden", "Cross-site request blocked");
    return;
  }
  if (site === "same-origin" || site === "none") return;
  throw new AppError(403, "forbidden", "Cross-site request blocked");
}

function originMatchesHost(c: Context, origin: string): boolean {
  let originHost: string;
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {
    return false;
  }
  if (!originHost) return false;
  return requestHosts(c).includes(originHost);
}

function requestHosts(c: Context): string[] {
  const hosts = new Set<string>();
  const host = c.req.header("host")?.trim().toLowerCase();
  if (host) hosts.add(host);
  try {
    const urlHost = new URL(c.req.url).host.toLowerCase();
    if (urlHost) hosts.add(urlHost);
  } catch {
    // The request URL is not always absolute in tests.
  }
  return [...hosts];
}
