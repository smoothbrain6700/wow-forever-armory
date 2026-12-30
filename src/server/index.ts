import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { compose } from "./compose";

const port = Number(process.env.PORT ?? 8787);

const { app } = await compose();

app.use("/*", serveStatic({ root: "./dist" }));
app.get("*", async (c) => {
  if (c.req.path.startsWith("/api/")) return c.json({ error: { code: "not_found", message: "Not found", details: [] } }, 404);
  const html = await readFile(path.join(process.cwd(), "dist/index.html"), "utf8").catch(() => null);
  if (!html) return c.text("Frontend build is missing. Run npm run build.", 503);
  return c.html(html);
});

serve({ fetch: app.fetch, port, hostname: "0.0.0.0" }, () => {
  const adminConfigured = (process.env.ADMIN_ACCESS_KEY?.trim() ?? "").length >= 32;
  const databaseConfigured = (process.env.DATABASE_URL?.trim() ?? "") !== "";
  console.log(`listening on ${port}`);
  console.log(`admin key configured: ${adminConfigured}`);
  console.log(`database configured: ${databaseConfigured}`);
});
