import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArmoryUrl } from "../src/shared/armory-url";

interface CharacterRequest {
  region: string;
  realm: string;
  name: string;
  armoryUrl: string;
}

export function urlFromIssue(body: string): string {
  const match = body.match(/https:\/\/worldofwarcraft\.blizzard\.com\/\S+/i) ?? body.match(/https?:\/\/\S+/i);
  return match?.[0]?.replace(/[)\].,]+$/, "") ?? "";
}

export async function appendCharacterFromIssue(body: string, file = path.join(process.cwd(), "data/characters.json")): Promise<{ added: boolean; name: string; armoryUrl: string }> {
  const raw = urlFromIssue(body);
  const parsed = parseArmoryUrl(raw);
  if (!parsed) throw new Error("Invalid armory URL");
  const current = JSON.parse(await readFile(file, "utf8")) as CharacterRequest[];
  if (current.some((entry) => entry.armoryUrl === parsed.armoryUrl || (entry.region === parsed.region && entry.armoryUrl.endsWith(`/${parsed.slug}`)))) {
    return { added: false, name: parsed.name, armoryUrl: parsed.armoryUrl };
  }
  current.push({ region: parsed.region, realm: "", name: parsed.name, armoryUrl: parsed.armoryUrl });
  await writeFile(file, `${JSON.stringify(current, null, 2)}\n`);
  return { added: true, name: parsed.name, armoryUrl: parsed.armoryUrl };
}

if (process.argv[1]?.includes("add-character-from-issue")) {
  const body = process.env.ISSUE_BODY ?? "";
  appendCharacterFromIssue(body).then((result) => {
    console.log(JSON.stringify(result));
  }).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "Invalid armory URL");
    process.exit(1);
  });
}
