import { randomBytes } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const key = randomBytes(32).toString("base64url");
mkdirSync("test-results", { recursive: true });
writeFileSync("test-results/e2e-key", key, { mode: 0o600 });

const dataDir = path.resolve("test-results/e2e-data");
cpSync("data", dataDir, { recursive: true });
const profilePath = path.join(dataDir, "stat-profiles.json");
const profiles = JSON.parse(readFileSync(profilePath, "utf8"));
profiles.profiles.push({
  id: "warlock-affliction-probe",
  classId: "warlock",
  specId: "affliction",
  name: "Affliction probe",
  startingDefault: false,
  relevantSchool: "shadowDamage",
  weights: { spellDamage: 1, shadowDamage: 1, stamina: 50, intellect: 0.3, spirit: 0.15 },
});
writeFileSync(profilePath, JSON.stringify(profiles));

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
    WFA_DATA_ROOT: dataDir,
    NODE_ENV: "development",
  },
});
child.on("exit", (code) => process.exit(code ?? 1));
