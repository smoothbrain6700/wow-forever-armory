import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import net from "node:net";
import { describe, expect, it } from "vitest";

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close((error) => error ? reject(error) : resolve(port));
    });
    server.on("error", reject);
  });
}

function run(command: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: "ignore" });
    child.on("error", reject);
    child.on("exit", (code) => code === 0 ? resolve() : reject(new Error(`${command} failed`)));
  });
}

async function waitForHealth(port: number): Promise<void> {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (response.ok) return;
    } catch {
      // The server is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error("server did not become healthy");
}

async function startServer(port: number, databaseUrl: string, adminKey: string): Promise<ChildProcess> {
  const child = spawn("npx", ["tsx", "src/server/index.ts"], {
    env: {
      ...process.env,
      PORT: String(port),
      DATABASE_URL: databaseUrl,
      ADMIN_ACCESS_KEY: adminKey,
      NODE_ENV: "production",
      WFA_FIXTURE_MODE: "1",
      WFA_PGLITE_MEMORY: "",
      WFA_ALLOW_PGLITE: "",
      CURSOR_APP_ID: "",
    },
    stdio: "ignore",
  });
  await waitForHealth(port);
  return child;
}

async function stopServer(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return;
  child.kill("SIGTERM");
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      resolve();
    }, 4000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

describe("production database persistence", () => {
  it("keeps settings, session, character, and friend key across a server restart", async () => {
    const suffix = randomBytes(4).toString("hex");
    const role = `wfa_${suffix}`;
    const database = `wfa_${suffix}`;
    const password = randomBytes(18).toString("base64url");
    const adminKey = randomBytes(32).toString("base64url");
    const databaseUrl = `postgresql://${role}:${encodeURIComponent(password)}@127.0.0.1:5432/${database}`;
    await run("sudo", ["-u", "postgres", "psql", "-c", `create role ${role} login password '${password}'`]);
    await run("sudo", ["-u", "postgres", "createdb", "-O", role, database]);
    const port = await freePort();
    let server = await startServer(port, databaseUrl, adminKey);
    try {
      const login = await fetch(`http://127.0.0.1:${port}/api/auth/redeem`, {
        method: "POST",
        headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
        body: JSON.stringify({ key: adminKey }),
      });
      expect(login.status).toBe(200);
      const cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
      expect(cookie).toBeTruthy();
      const authed = { cookie, "sec-fetch-site": "same-origin", "content-type": "application/json" };

      const settings = await fetch(`http://127.0.0.1:${port}/api/settings`, { headers: authed });
      const settingsBody = await settings.json() as { revision: number };
      const saved = await fetch(`http://127.0.0.1:${port}/api/settings`, {
        method: "PATCH",
        headers: authed,
        body: JSON.stringify({ revision: settingsBody.revision, patch: { compactMode: true } }),
      });
      expect(saved.status).toBe(200);

      const chars = await fetch(`http://127.0.0.1:${port}/api/characters`, { headers: authed });
      const characterId = ((await chars.json()) as { characters: { id: string }[] }).characters[0]!.id;
      const charSettings = await fetch(`http://127.0.0.1:${port}/api/characters/${characterId}/settings`, { headers: authed });
      const charRevision = ((await charSettings.json()) as { revision: number }).revision;
      const weights = await fetch(`http://127.0.0.1:${port}/api/characters/${characterId}/settings`, {
        method: "PATCH",
        headers: authed,
        body: JSON.stringify({ revision: charRevision, weightOverrides: { stamina: 9 }, statProfileId: "warlock-affliction" }),
      });
      expect(weights.status).toBe(200);

      const created = await fetch(`http://127.0.0.1:${port}/api/admin/keys`, {
        method: "POST",
        headers: authed,
        body: JSON.stringify({ label: "Persist Friend" }),
      });
      expect(created.status).toBe(201);
      const friendKey = ((await created.json()) as { secret: string }).secret;

      await stopServer(server);
      server = await startServer(port, databaseUrl, adminKey);

      const me = await fetch(`http://127.0.0.1:${port}/api/auth/me`, { headers: { cookie } });
      expect(me.status).toBe(200);
      const restored = await fetch(`http://127.0.0.1:${port}/api/settings`, { headers: { cookie } });
      expect(((await restored.json()) as { settings: { compactMode: boolean } }).settings.compactMode).toBe(true);
      const restoredChars = await fetch(`http://127.0.0.1:${port}/api/characters`, { headers: { cookie } });
      const names = ((await restoredChars.json()) as { characters: { id: string; displayName: string }[] }).characters;
      expect(names.map((row) => row.displayName)).toContain("Smooth Pain");
      const restoredWeights = await fetch(`http://127.0.0.1:${port}/api/characters/${characterId}/settings`, { headers: { cookie } });
      const restoredBody = await restoredWeights.json() as { settings: { weightOverrides: { stamina: number }; statProfileId: string } };
      expect(restoredBody.settings.weightOverrides.stamina).toBe(9);
      expect(restoredBody.settings.statProfileId).toBe("warlock-affliction");

      const friend = await fetch(`http://127.0.0.1:${port}/api/auth/redeem`, {
        method: "POST",
        headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
        body: JSON.stringify({ key: friendKey }),
      });
      expect(friend.status).toBe(200);
    } finally {
      await stopServer(server);
      await run("sudo", ["-u", "postgres", "dropdb", "--if-exists", database]).catch(() => undefined);
      await run("sudo", ["-u", "postgres", "psql", "-c", `drop role if exists ${role}`]).catch(() => undefined);
    }
  }, 60000);
});
