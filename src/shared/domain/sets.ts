import type { ItemSet, StatMap } from "../types";

export interface ResolvedSetBonus {
  requiredCount: number;
  text: string;
  stats: StatMap;
  active: boolean;
}

export interface ResolvedSet {
  id: number;
  name: string;
  equippedCount: number;
  total: number;
  pieces: { id: number; name: string; equipped: boolean }[];
  bonuses: ResolvedSetBonus[];
}

export function resolveSetBonuses(equippedItemIds: number[], sets: ItemSet[]): ResolvedSet[] {
  const equipped = new Set(equippedItemIds);
  const result: ResolvedSet[] = [];
  for (const set of sets) {
    const pieces = set.items.map((item) => ({ ...item, equipped: equipped.has(item.id) }));
    const equippedCount = pieces.filter((piece) => piece.equipped).length;
    if (equippedCount === 0) continue;
    result.push({
      id: set.id,
      name: set.name,
      equippedCount,
      total: set.items.length,
      pieces,
      bonuses: set.bonuses.map((bonus) => ({
        ...bonus,
        active: equippedCount >= bonus.requiredCount,
      })),
    });
  }
  return result;
}
