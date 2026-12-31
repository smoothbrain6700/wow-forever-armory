import { assetUrl } from "./asset";
import type { CharacterDetail, CharacterSummary, GearMap, ItemDef, ItemSet, NormalizedCharacter, UpgradeList } from "../shared/types";
import setsFile from "../../data/sets.json" with { type: "json" };

export interface CharacterFile {
  id: string;
  displayName: string;
  character: NormalizedCharacter;
  gear: GearMap;
  upgrades: UpgradeList;
  snapshot: { source: string; capturedAt: string; sourceUpdatedAt: string | null };
}

async function getJson<T>(path: string): Promise<T> {
  const response = await fetch(assetUrl(path), { cache: "no-cache" });
  if (!response.ok) throw new Error("The armory data could not be loaded.");
  return response.json() as Promise<T>;
}

export async function loadCharacterIndex(): Promise<CharacterSummary[]> {
  const data = await getJson<{ characters: CharacterSummary[] }>("data/characters.json");
  return data.characters;
}

export async function loadCharacterFile(id: string): Promise<CharacterFile> {
  return getJson<CharacterFile>(`data/characters/${id}.json`);
}

export async function loadItems(): Promise<Record<string, ItemDef>> {
  return getJson<Record<string, ItemDef>>("data/items.json");
}

export function loadSets(): ItemSet[] {
  return setsFile.sets as unknown as ItemSet[];
}

export function toDetail(file: CharacterFile, displayName: string, gear: GearMap): CharacterDetail {
  return {
    id: file.id,
    displayName,
    region: file.character.region,
    ruleset: file.character.ruleset,
    level: file.character.level,
    classId: file.character.classId,
    specId: file.character.specId,
    avatarUrl: file.character.media.avatarUrl,
    updatedAt: file.snapshot.capturedAt,
    revision: 1,
    character: { ...file.character, displayName, gear },
    gear,
    snapshot: {
      id: file.id,
      source: file.snapshot.source,
      capturedAt: file.snapshot.capturedAt,
      sourceUpdatedAt: file.snapshot.sourceUpdatedAt,
    },
  };
}
