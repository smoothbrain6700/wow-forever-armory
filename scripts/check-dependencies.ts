import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const problems: string[] = [];

async function walk(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await walk(full));
    else if (/\.(ts|tsx)$/.test(entry.name)) files.push(full);
  }
  return files;
}

const files = await walk(path.join(root, "src"));
for (const file of files) {
  const text = await readFile(file, "utf8");
  const rel = path.relative(root, file);
  const imports = [...text.matchAll(/from\s+["']([^"']+)["']/g)].map((match) => match[1]!);
  for (const spec of imports) {
    if (rel.startsWith("src/shared/") && (spec.includes("/server/") || spec.includes("/web/"))) problems.push(`${rel} imports ${spec}`);
    if (rel.startsWith("src/web/") && (spec.includes("/server/") || spec.includes("seed/"))) problems.push(`${rel} imports ${spec}`);
    if (rel.startsWith("src/server/") && spec.includes("/web/")) problems.push(`${rel} imports ${spec}`);
  }
  if (rel.startsWith("src/web/") && text.includes("data/seed")) problems.push(`${rel} reads seed data`);
}

if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log("dependency check passed");
