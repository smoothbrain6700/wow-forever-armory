export interface ArmoryCharacterRef {
  region: string;
  slug: string;
  name: string;
  armoryUrl: string;
}

export const ARMORY_REGIONS = ["us", "eu", "kr", "tw"] as const;
export const ARMORY_REALMS = ["", "normal", "pve", "pvp", "rp", "rppvp"] as const;
export const MAX_CHARACTER_NAME = 24;
export const MAX_REALM_LENGTH = 24;
export const MAX_SLUG_LENGTH = 48;
export const MAX_CHARACTER_ID_LENGTH = 64;

const ARMORY_URL = /^https:\/\/worldofwarcraft\.blizzard\.com\/(?:[a-z]{2}-[a-z]{2}\/)?forever\/(us|eu|kr|tw)\/armory\/character\/([a-z0-9]+(?:-[a-z0-9]+)*)\/?(?:[?#].*)?$/i;

export function parseArmoryUrl(value: string): ArmoryCharacterRef | null {
  const trimmed = value.trim();
  if (trimmed.length > 300) return null;
  const match = trimmed.match(ARMORY_URL);
  if (!match) return null;
  const region = match[1]!.toLowerCase();
  const slug = match[2]!.toLowerCase();
  if (!isAllowedRegion(region) || !isSafeSlug(slug)) return null;
  const name = displayNameFromSlug(slug);
  if (!name || name.length > MAX_CHARACTER_NAME) return null;
  const id = characterId(region, slug);
  if (!isCharacterId(id)) return null;
  return {
    region,
    slug,
    name,
    armoryUrl: `https://worldofwarcraft.blizzard.com/en-us/forever/${region}/armory/character/${slug}`,
  };
}

export function displayNameFromSlug(slug: string): string {
  return slug.split("-").filter(Boolean).map((part) => part.slice(0, 1).toUpperCase() + part.slice(1)).join(" ");
}

export function characterId(region: string, slug: string): string {
  return `${region.toLowerCase()}-${slug.toLowerCase()}`;
}

export function isAllowedRegion(value: string): boolean {
  return (ARMORY_REGIONS as readonly string[]).includes(value.toLowerCase());
}

export function isAllowedRealm(value: string): boolean {
  const realm = value.trim().toLowerCase();
  return realm.length <= MAX_REALM_LENGTH && (ARMORY_REALMS as readonly string[]).includes(realm);
}

export function isSafeSlug(slug: string): boolean {
  return slug.length > 0 && slug.length <= MAX_SLUG_LENGTH && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug);
}

export function isCharacterId(value: string): boolean {
  return value.length <= MAX_CHARACTER_ID_LENGTH && /^(us|eu|kr|tw)-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

export function characterFileName(id: string): string | null {
  return isCharacterId(id) ? `${id}.json` : null;
}

export function addCharacterIssueUrl(ref: ArmoryCharacterRef, repo = "smoothbrain6700/wow-forever-armory", realm = ""): string {
  const url = new URL(`https://github.com/${repo}/issues/new`);
  const realmLine = realm.trim() ? `Realm: ${realm.trim().toLowerCase()}\n` : "";
  url.searchParams.set("title", `Add character: ${ref.name}`);
  url.searchParams.set("body", `Armory URL: ${ref.armoryUrl}\n${realmLine}`);
  return url.toString();
}

export function isAddCharacterTitle(title: string): boolean {
  return title.startsWith("Add character:");
}
