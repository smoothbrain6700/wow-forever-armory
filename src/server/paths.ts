import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function projectRoot(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    process.cwd(),
    path.resolve(here, ".."),
    path.resolve(here, "../.."),
    path.resolve(here, "../../.."),
  ];
  for (const candidate of candidates) {
    if (existsSync(path.join(candidate, "data", "config", "defaults.json"))) return candidate;
  }
  return process.cwd();
}

export function dataRoot(): string {
  const override = process.env.WFA_DATA_ROOT?.trim();
  if (override) return override;
  return path.join(projectRoot(), "data");
}
