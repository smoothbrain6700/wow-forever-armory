import type { Context } from "hono";
import { AppError } from "./errors";

export function assertSameOrigin(c: Context): void {
  const site = c.req.header("sec-fetch-site");
  if (site === "same-origin" || site === "none") return;
  if (site && site !== "same-origin" && site !== "none") throw new AppError(403, "forbidden", "Cross-site request blocked");
  const origin = c.req.header("origin");
  if (!origin || origin === "null") throw new AppError(403, "forbidden", "Cross-site request blocked");
}
