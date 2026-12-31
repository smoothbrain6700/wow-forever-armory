import { AppError } from "./http/errors";

const REGIONS = new Set(["us", "eu", "kr", "tw"]);

export interface ParsedName {
  firstName: string;
  surname: string;
  slug: string;
  region: string;
  ruleset: string | null;
}

export function parseCharacterQuery(input: { name?: string; region?: string; ruleset?: string | null; url?: string }): ParsedName {
  let region = (input.region ?? "us").toLowerCase();
  let raw = (input.name ?? "").trim();
  if (!input.url && /^https?:\/\//i.test(raw)) {
    throw new AppError(422, "validation_error", "Invalid armory URL", [{ field: "url" }]);
  }
  if (input.url) {
    const match = input.url.match(/worldofwarcraft\.blizzard\.com\/[^/]+\/forever\/([a-z]+)\/armory\/character\/([a-z0-9-]+)/i)
      ?? input.url.match(/\/forever\/([a-z]+)\/armory\/character\/([a-z0-9-]+)/i);
    if (!match) throw new AppError(422, "validation_error", "Invalid armory URL", [{ field: "url" }]);
    region = match[1]!.toLowerCase();
    raw = match[2]!;
  }
  if (!REGIONS.has(region)) throw new AppError(422, "validation_error", "Region must be us, eu, kr, or tw", [{ field: "region" }]);
  const slug = raw.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const parts = slug.split("-").filter(Boolean);
  if (parts.length < 2) throw new AppError(422, "validation_error", "Enter the full character name, including surname", [{ field: "name" }]);
  return {
    firstName: parts[0]!,
    surname: parts.slice(1).join("-"),
    slug,
    region,
    ruleset: input.ruleset?.trim() ? input.ruleset.trim().toLowerCase() : null,
  };
}
