import type { TooltipModel } from "../../shared/domain/tooltip-model";
import type { ItemSource } from "../../shared/types";
import { SourceDetail } from "./SourceDetail";

export function TooltipView(props: { model: TooltipModel; mobile: boolean; onClose: () => void; tipRef?: { current: HTMLDivElement | null }; x?: number; y?: number; sources?: ItemSource[] }) {
  return (
    <div
      ref={props.tipRef}
      class={props.mobile ? "tooltip sheet" : "tooltip"}
      role="dialog"
      aria-label={props.model.title}
      style={props.mobile ? undefined : { left: `${props.x ?? 8}px`, top: `${props.y ?? 8}px` }}
      onMouseDown={(event) => event.stopPropagation()}
    >
      <div class="tooltip-head">
        <strong style={{ color: props.model.color }}>{props.model.title}</strong>
        {props.mobile ? <button type="button" class="close" onClick={props.onClose}>Close</button> : null}
      </div>
      <div class="tooltip-body">
        {props.sources?.length ? <SourceDetail sources={props.sources} /> : null}
        {props.model.lines.map((line, index) => (
          <div key={index} class={`tip-${line.tone}`}>{line.text}</div>
        ))}
      </div>
    </div>
  );
}
