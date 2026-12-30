import { readFile } from "node:fs/promises";
import path from "node:path";
import { resetProfiles, setProfiles } from "../shared/domain/stat-profiles";
import type { StatProfile } from "../shared/types";
import { dataRoot } from "./paths";

export async function loadStatProfiles(): Promise<void> {
  try {
    const raw = JSON.parse(await readFile(path.join(dataRoot(), "stat-profiles.json"), "utf8")) as { profiles?: StatProfile[] };
    if (Array.isArray(raw.profiles) && raw.profiles.length > 0) {
      setProfiles(raw.profiles);
      return;
    }
  } catch {
    // Fall back to the bundled profiles when the data file cannot be read.
  }
  resetProfiles();
}
