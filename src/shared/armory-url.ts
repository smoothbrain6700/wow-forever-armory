export interface ArmoryCharacterRef {
  region: string;
  slug: string;
  name: string;
  armoryUrl: string;
}

const ARMORY_URL = /^https:\/\/worldofwarcraft\.blizzard\.com\/(?:[a-z]{2}-[a-z]{2}\/)?forever\/(us|eu|kr|tw)\/armory\/character\/([a-z0-9]+(?:-[a-z0-9]+)*)\/?(?:[?#].*)?$/i;

export function parseArmoryUrl(value: string): ArmoryCharacterRef | null {
  const trimmed = value.trim();
  const match = trimmed.match(ARMORY_URL);
  if (!match) return null;
  const region = match[1]!.toLowerCase();
  const slug = match[2]!.toLowerCase();
  return {
    region,
    slug,
    name: displayNameFromSlug(slug),
    armoryUrl: `https://worldofwarcraft.blizzard.com/en-us/forever/${region}/armory/character/${slug}`,
  };
}

export function displayNameFromSlug(slug: string): string {
  return slug.split("-").filter(Boolean).map((part) => part.slice(0, 1).toUpperCase() + part.slice(1)).join(" ");
}

export function characterId(region: string, slug: string): string {
  return `${region.toLowerCase()}-${slug.toLowerCase()}`;
}

export function isCharacterId(value: string): boolean {
  return /^(us|eu|kr|tw)-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

export function addCharacterIssueUrl(ref: ArmoryCharacterRef, repo = "smoothbrain6700/wow-forever-armory"): string {
  const url = new URL(`https://github.com/${repo}/issues/new`);
  url.searchParams.set("title", `Add character: ${ref.name}`);
  url.searchParams.set("body", `Armory URL: ${ref.armoryUrl}\n`);
  url.searchParams.set("labels", "add-character");
  return url.toString();
}
