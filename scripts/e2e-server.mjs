import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";

const key = randomBytes(32).toString("base64url");
mkdirSync("test-results", { recursive: true });
writeFileSync("test-results/e2e-key", key, { mode: 0o600 });

const child = spawn("npx", ["tsx", "src/server/index.ts"], {
  stdio: "inherit",
  env: {
    ...process.env,
    PORT: "8791",
    ADMIN_ACCESS_KEY: key,
    WFA_PGLITE_MEMORY: "1",
    WFA_ALLOW_PGLITE: "1",
    WFA_FIXTURE_MODE: "1",
    WFA_E2E: "1",
    WFA_E2E_REDEEM_LIMIT: "1000",
    NODE_ENV: "development",
  },
});
child.on("exit", (code) => process.exit(code ?? 1));
