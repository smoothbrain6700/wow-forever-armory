import type { GearMap, ItemDef, StatProfile } from "../../shared/types";

export interface CatalogDrop {
  id: string;
  itemId: number;
  dungeonId: string;
  source: { type: string; name: string; url: string | null };
  dropChance: number | null;
  requiredClass: string[];
  requiredFaction: string[];
  variant: unknown;
}

export interface GeneratorFilters {
  dungeonIds?: string[];
  slots?: string[];
  limit?: number;
}

export interface SuggestedEntry {
  itemId: number;
  dungeonId: string;
  source: CatalogDrop["source"];
  slot: string;
  scoreDelta: number;
}

export interface UpgradeGenerator {
  generate(
    character: { classId: string; level: number; faction: string; gear: GearMap },
    catalog: { dungeons: { id: string; fiveManEligible: boolean }[]; drops: CatalogDrop[] },
    profile: StatProfile,
    items: Record<string, ItemDef>,
    filters: GeneratorFilters,
  ): SuggestedEntry[];
}
