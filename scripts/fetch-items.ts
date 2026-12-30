import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseWowheadTooltip } from "../src/shared/tooltip-parser";

const root = process.cwd();
const dataEnv = process.env.WFA_DATA_ENV ?? "16";
const ids = new Set<number>();
const gear = JSON.parse(await readFile(path.join(root, "data/seed/smooth-pain/gear.json"), "utf8")) as { gear: Record<string, { itemId: number; variant?: { bonusIds?: number[] } } | null> };
const priority = JSON.parse(await readFile(path.join(root, "data/seed/smooth-pain/priority.json"), "utf8")) as { entries: { itemId: number }[] };
for (const item of Object.values(gear.gear)) if (item) ids.add(item.itemId);
for (const entry of priority.entries) ids.add(entry.itemId);

await mkdir(path.join(root, "data/items/variants"), { recursive: true });
let stopped = false;
for (const id of ids) {
  const dest = path.join(root, "data/items", `${id}.json`);
  try {
    await readFile(dest);
    continue;
  } catch {
    // cache miss
  }
  if (stopped) continue;
  const url = `https://nether.wowhead.com/tooltip/item/${id}?dataEnv=${dataEnv}&locale=0`;
  const response = await fetch(url, { headers: { accept: "application/json" } });
  if (response.status === 403 || response.status === 429) {
    stopped = true;
    console.error(`stopped upstream fetch after HTTP ${response.status}`);
    continue;
  }
  if (!response.ok) {
    console.error(`failed ${id}: ${response.status}`);
    continue;
  }
  const payload = await response.json() as { name: string; quality: number; icon: string; tooltip: string };
  const item = parseWowheadTooltip(payload, id, new Date().toISOString(), `https://www.wowhead.com/forever/item=${id}`);
  await writeFile(dest, JSON.stringify(item, null, 2) + "\n");
  await new Promise((resolve) => setTimeout(resolve, 150));
}
console.log(`fetch complete for ${ids.size} items`);
