import qualities from "../../../data/config/qualities.json" with { type: "json" };
import { SLOT_DEFS } from "../../shared/slots";
import type { GearMap, ItemDef, SlotId } from "../../shared/types";
import { resolvePieceItem } from "../../shared/domain/stats";
import { assetUrl } from "../asset";

function qualityColor(quality: number): string {
  return qualities.qualities.find((entry) => entry.id === quality)?.color ?? "#777";
}

export function Paperdoll(props: {
  gear: GearMap;
  items: Record<string, ItemDef>;
  renderUrl: string | null;
  twoHand: boolean;
  iconSize: number;
  wowhead: boolean;
  onOpen: (slot: SlotId, anchor: HTMLElement) => void;
  onCloseSoon: () => void;
  onHover: (slot: SlotId, anchor: HTMLElement) => void;
  onPin?: () => void;
  openOnFocus?: boolean;
}) {
  const left = SLOT_DEFS.filter((slot) => slot.column === "left");
  const right = SLOT_DEFS.filter((slot) => slot.column === "right");
  const bottom = SLOT_DEFS.filter((slot) => slot.column === "bottom");
  return (
    <div class="paperdoll" style={{ ["--icon" as string]: `${props.iconSize}px` }}>
      <div class="slot-col">{left.map((slot) => <SlotButton key={slot.id} slot={slot.id} label={slot.label} {...props} />)}</div>
      <img class="render" alt="" src={props.renderUrl || assetUrl("icons/silhouette.svg")} onError={(event) => { (event.currentTarget as HTMLImageElement).src = assetUrl("icons/silhouette.svg"); }} />
      <div class="slot-col">{right.map((slot) => <SlotButton key={slot.id} slot={slot.id} label={slot.label} {...props} />)}</div>
      <div class="weapons">{bottom.map((slot) => <SlotButton key={slot.id} slot={slot.id} label={slot.label} {...props} />)}</div>
    </div>
  );
}

function SlotButton(props: {
  slot: SlotId;
  label: string;
  gear: GearMap;
  items: Record<string, ItemDef>;
  twoHand: boolean;
  wowhead: boolean;
  onOpen: (slot: SlotId, anchor: HTMLElement) => void;
  onCloseSoon: () => void;
  onHover: (slot: SlotId, anchor: HTMLElement) => void;
  onPin?: () => void;
  openOnFocus?: boolean;
}) {
  const equipped = props.gear[props.slot];
  const item = equipped ? resolvePieceItem(equipped, props.items) : null;
  const name = equipped ? equipped.displayName : props.slot === "offHand" && props.twoHand ? "Two-handed weapon equipped" : "Empty";
  const icon = item?.icon ? assetUrl(`icons/${item.icon}.jpg`) : null;
  const bonus = equipped?.variant?.bonusIds?.length ? `&bonus=${equipped.variant.bonusIds.join(":")}` : "";
  return (
    <button
      type="button"
      class="slot"
      style={{ borderColor: item ? qualityColor(item.quality) : "#5c5346" }}
      aria-label={`${props.label}: ${name}`}
      data-slot={props.slot}
      data-wowhead={props.wowhead && equipped ? `domain=forever&item=${equipped.itemId}${bonus}` : undefined}
      onMouseEnter={(event) => props.onHover(props.slot, event.currentTarget)}
      onMouseLeave={props.onCloseSoon}
      onFocus={(event) => { if (props.openOnFocus !== false) props.onOpen(props.slot, event.currentTarget); }}
      onClick={(event) => props.onOpen(props.slot, event.currentTarget)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          props.onOpen(props.slot, event.currentTarget);
          props.onPin?.();
        }
      }}
    >
      {equipped && icon ? <img src={icon} alt="" onError={(event) => { (event.currentTarget as HTMLImageElement).src = assetUrl("icons/placeholder.svg"); }} /> : <span class="empty">{props.slot === "offHand" && props.twoHand ? "2H" : props.label}</span>}
    </button>
  );
}
