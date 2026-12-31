import { createServer, type Server } from "node:http";
import { generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { serve } from "@hono/node-server";
import { startApp } from "../helpers";

function base64url(value: Buffer | string): string {
  return Buffer.from(value).toString("base64url");
}

async function withIdentityIssuer<T>(run: (issue: (userId: number) => string) => Promise<T>): Promise<T> {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = publicKey.export({ format: "jwk" });
  const server: Server = createServer((request, response) => {
    if (request.url === "/keys") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ keys: [{ ...jwk, kid: "test-key", alg: "RS256", use: "sig" }] }));
      return;
    }
    response.writeHead(404);
    response.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  const issuer = `http://127.0.0.1:${port}`;
  const previousId = process.env.CURSOR_APP_ID;
  const previousIssuer = process.env.CURSOR_APP_IDENTITY_ISSUER;
  const previousPglite = process.env.WFA_ALLOW_PGLITE;
  process.env.CURSOR_APP_ID = "app_test_identity";
  process.env.CURSOR_APP_IDENTITY_ISSUER = issuer;
  process.env.WFA_ALLOW_PGLITE = "1";
  const issue = (userId: number) => {
    const now = Math.floor(Date.now() / 1000);
    const header = base64url(JSON.stringify({ alg: "RS256", kid: "test-key" }));
    const payload = base64url(JSON.stringify({
      iss: issuer,
      aud: "app_test_identity",
      exp: now + 300,
      sub: `user:${userId}`,
      email: `user${userId}@example.com`,
      email_verified: true,
      name: `User ${userId}`,
      idp: { provider: "cursor", sub: String(userId) },
      kind: "person",
      ver: 2,
      app_visibility: "private",
    }));
    const signature = sign("RSA-SHA256", Buffer.from(`${header}.${payload}`), privateKey).toString("base64url");
    return `${header}.${payload}.${signature}`;
  };
  try {
    return await run(issue);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    if (previousId === undefined) delete process.env.CURSOR_APP_ID;
    else process.env.CURSOR_APP_ID = previousId;
    if (previousIssuer === undefined) delete process.env.CURSOR_APP_IDENTITY_ISSUER;
    else process.env.CURSOR_APP_IDENTITY_ISSUER = previousIssuer;
    if (previousPglite === undefined) delete process.env.WFA_ALLOW_PGLITE;
    else process.env.WFA_ALLOW_PGLITE = previousPglite;
  }
}

describe("verified identity write limit", () => {
  it("keeps distinct verified identities on one socket from locking each other out", async () => {
    await withIdentityIssuer(async (issue) => {
      const { app } = await startApp();
      const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 });
      await new Promise<void>((resolve) => server.once("listening", () => resolve()));
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      const cookies = new Map<string, string>();
      const lookup = async (token: string | undefined) => {
        const jar = token && token.split(".").length === 3 ? token : "anonymous";
        const response = await fetch(`http://127.0.0.1:${port}/api/characters/lookup`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "sec-fetch-site": "same-origin",
            ...(token ? { "x-cursor-identity-v2": token } : {}),
            ...(cookies.get(jar) ? { cookie: cookies.get(jar)! } : {}),
          },
          body: JSON.stringify({ name: "Smooth Pain", region: "us" }),
        });
        const setCookie = response.headers.get("set-cookie");
        const match = setCookie?.match(/wfa-client=([^;]+)/);
        if (match) cookies.set(jar, `wfa-client=${match[1]}`);
        return response;
      };
      try {
        const clientA = issue(101);
        const clientB = issue(202);
        for (let i = 0; i < 30; i++) {
          const response = await lookup(clientA);
          expect(response.status).toBe(200);
        }
        const lockedA = await lookup(clientA);
        expect(lockedA.status).toBe(429);
        const allowedB = await lookup(clientB);
        expect(allowedB.status).toBe(200);

        for (let i = 0; i < 30; i++) {
          const response = await lookup("not-a-verified-token");
          expect(response.status).toBe(200);
        }
        const forgedLocked = await lookup("another-forged-token");
        expect(forgedLocked.status).toBe(429);
        const stillAllowed = await lookup(issue(303));
        expect(stillAllowed.status).toBe(200);
      } finally {
        await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      }
    });
  });
});
