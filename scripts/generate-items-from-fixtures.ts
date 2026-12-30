import { readdir, readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { parseWowheadTooltip } from "../src/shared/tooltip-parser";

const root = path.resolve(import.meta.dirname, "..");
const fixtureDir = path.join(root, "tests/fixtures/tooltips");
const fetchedAt = "2026-12-30T20:01:00.000Z";

async function main() {
  await mkdir(path.join(root, "data/items/variants"), { recursive: true });
  const files = (await readdir(fixtureDir)).filter((file) => file.endsWith(".json") && file !== "set-183.json");
  for (const file of files) {
    const raw = JSON.parse(await readFile(path.join(fixtureDir, file), "utf8")) as { name: string; quality: number; icon: string; tooltip: string };
    const variant = file.includes("-b");
    const itemId = Number(file.split(/[-.]/)[0]);
    const bonus = variant ? file.replace(".json", "").split("-b")[1] : null;
    const url = bonus
      ? `https://www.wowhead.com/forever/item=${itemId}&bonus=${bonus}`
      : `https://www.wowhead.com/forever/item=${itemId}`;
    const item = parseWowheadTooltip(raw, itemId, fetchedAt, url);
    const dest = variant
      ? path.join(root, "data/items/variants", file)
      : path.join(root, "data/items", `${itemId}.json`);
    await writeFile(dest, JSON.stringify(item, null, 2) + "\n");
    console.log(file, item.name, JSON.stringify(item.stats), item.allowedSlots.join(","), item.warnings?.join(";") ?? "");
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
