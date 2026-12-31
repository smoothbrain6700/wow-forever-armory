import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { isAddCharacterTitle, isAllowedRealm, parseArmoryUrl } from "../src/shared/armory-url";

interface CharacterRequest {
  region: string;
  realm: string;
  name: string;
  armoryUrl: string;
}

export const INVALID_ARMORY_HELP = "This request could not be added. Paste a Forever armory URL such as https://worldofwarcraft.blizzard.com/en-us/forever/us/armory/character/character-name. The region must be us, eu, kr, or tw, the character name must be 24 characters or fewer, and an optional Realm line must be one of normal, pve, pvp, rp, or rppvp.";

export function urlFromIssue(body: string): string {
  const match = body.match(/https:\/\/worldofwarcraft\.blizzard\.com\/\S+/i) ?? body.match(/https?:\/\/\S+/i);
  return match?.[0]?.replace(/[)\].,]+$/, "") ?? "";
}

export function realmFromIssue(body: string): string {
  const match = body.match(/^\s*Realm:\s*(\S+)\s*$/im);
  return match?.[1]?.trim().toLowerCase() ?? "";
}

export async function appendCharacterFromIssue(body: string, file = path.join(process.cwd(), "data/characters.json"), title = "Add character:", write = true): Promise<{ added: boolean; name: string; armoryUrl: string }> {
  if (title && !isAddCharacterTitle(title) && title !== "Add character:") throw new Error(INVALID_ARMORY_HELP);
  const raw = urlFromIssue(body);
  const parsed = parseArmoryUrl(raw);
  const realm = realmFromIssue(body);
  if (!parsed || !isAllowedRealm(realm) || realm.length > 24) throw new Error(INVALID_ARMORY_HELP);
  const current = JSON.parse(await readFile(file, "utf8")) as CharacterRequest[];
  if (current.some((entry) => entry.armoryUrl === parsed.armoryUrl || (entry.region === parsed.region && entry.armoryUrl.endsWith(`/${parsed.slug}`)))) {
    return { added: false, name: parsed.name, armoryUrl: parsed.armoryUrl };
  }
  if (!write) return { added: true, name: parsed.name, armoryUrl: parsed.armoryUrl };
  current.push({ region: parsed.region, realm, name: parsed.name, armoryUrl: parsed.armoryUrl });
  await writeFile(file, `${JSON.stringify(current, null, 2)}\n`);
  return { added: true, name: parsed.name, armoryUrl: parsed.armoryUrl };
}

const invoked = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(path.resolve(process.argv[1]!)).href;
if (invoked) {
  const body = process.env.ISSUE_BODY ?? "";
  const title = process.env.ISSUE_TITLE ?? "";
  const write = process.env.CHECK_ONLY !== "1";
  appendCharacterFromIssue(body, undefined, title || "Add character:", write).then((result) => {
    console.log(JSON.stringify(result));
  }).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : INVALID_ARMORY_HELP);
    process.exit(1);
  });
}
