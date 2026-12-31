import { bossOrderLabel, displayPlace, formatDropChance, sourceTypeLabel } from "../../shared/item-sources";
import type { ItemSource } from "../../shared/types";

export function SourceDetail(props: { sources: ItemSource[] }) {
  const rows = props.sources.filter((source) => source.name || displayPlace(source) || sourceTypeLabel(source.type) || source.dropChance != null || source.bossOrder != null);
  if (!rows.length) return null;
  return (
    <div class="source-detail">
      {rows.map((source, index) => {
        const place = displayPlace(source);
        const typeLabel = sourceTypeLabel(source.type);
        const order = source.bossOrder != null ? bossOrderLabel(source.bossOrder) : null;
        const chance = source.dropChance != null ? formatDropChance(source.dropChance) : null;
        return (
          <div class="source-line" key={`${source.npcId ?? source.questId ?? source.objectId ?? source.name}-${index}`}>
            {place ? <span>{place}</span> : null}
            {source.url && (source.npcId || source.questId) ? (
              <a href={source.url} target="_blank" rel="noopener noreferrer">{source.name}</a>
            ) : source.name ? <span>{source.name}</span> : null}
            {typeLabel ? <span>{typeLabel}</span> : null}
            {chance ? <span>{chance}</span> : null}
            {order ? <span>{order}</span> : null}
          </div>
        );
      })}
    </div>
  );
}
