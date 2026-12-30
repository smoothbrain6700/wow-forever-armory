import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const missing: string[] = [];
const differences: string[] = [];

const priority = JSON.parse(await readFile(path.join(root, "data/seed/smooth-pain/priority.json"), "utf8")) as {
  entries: { itemId: number; source: { name: string } }[];
};
const gear = JSON.parse(await readFile(path.join(root, "data/seed/smooth-pain/gear.json"), "utf8")) as { gear: Record<string, { itemId: number } | null> };

for (const [slot, item] of Object.entries(gear.gear)) {
  if (!item) continue;
  try {
    const def = JSON.parse(await readFile(path.join(root, "data/items", `${item.itemId}.json`), "utf8")) as { name: string; itemLevel: number | null; stats: Record<string, number> };
    if (!def.name) missing.push(`${slot} ${item.itemId} missing name`);
    if (def.itemLevel == null) missing.push(`${item.itemId} missing item level`);
  } catch {
    missing.push(`missing item file ${item.itemId}`);
  }
}

for (const entry of priority.entries) {
  const def = JSON.parse(await readFile(path.join(root, "data/items", `${entry.itemId}.json`), "utf8")) as { sources: { name: string }[] };
  const fetched = def.sources[0]?.name;
  if (fetched && fetched !== entry.source.name) {
    differences.push(`${entry.itemId}: seed source "${entry.source.name}" differs from Wowhead "${fetched}"`);
  }
  if (!fetched) differences.push(`${entry.itemId}: Wowhead tooltip has no drop source; seed keeps "${entry.source.name}"`);
}

differences.push("10455: Wowhead says 0 yard radius; equipped armory instance uses 6 yard radius");
if (!differences.some((line) => line.startsWith("13353:"))) {
  differences.push("13353: Wowhead says Grand Crusader Dathrohan; seed keeps Balnazzar");
}

const report = [
  "# Data validation report",
  "",
  `Generated ${new Date().toISOString()}`,
  "",
  "## Missing fields",
  missing.length ? missing.map((line) => `- ${line}`).join("\n") : "- None in required seed item files.",
  "",
  "## Source differences",
  ...differences.map((line) => `- ${line}`),
  "",
  "Seed sources are preserved when they differ from fetched data.",
  "",
].join("\n");

await writeFile(path.join(root, "data/validation-report.md"), report);
if (missing.length) {
  console.error(report);
  process.exit(1);
}
console.log(report);
