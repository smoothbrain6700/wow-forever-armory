import layout from "../../data/config/layout.json" with { type: "json" };
import { CANONICAL_SLOTS, type SlotId } from "./types";

export const SLOT_DEFS = layout.slots as { id: SlotId; label: string; column: string; order: number; group: string }[];

export function isSlotId(value: string): value is SlotId {
  return (CANONICAL_SLOTS as readonly string[]).includes(value);
}

export function mapArmorySlot(raw: string): SlotId | null {
  const mapped = (layout.armorySlotMap as Record<string, string>)[raw];
  return mapped && isSlotId(mapped) ? mapped : null;
}

export function slotsForInventoryType(inventoryType: string | null): SlotId[] {
  if (!inventoryType) return [];
  const slots = (layout.inventoryTypeSlots as Record<string, string[]>)[inventoryType] ?? [];
  return slots.filter(isSlotId);
}

export function emptyGear(): Record<SlotId, null> {
  return Object.fromEntries(CANONICAL_SLOTS.map((slot) => [slot, null])) as Record<SlotId, null>;
}

export function slotLabel(slot: SlotId): string {
  return SLOT_DEFS.find((entry) => entry.id === slot)?.label ?? slot;
}
