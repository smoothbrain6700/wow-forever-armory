import type { TooltipModel } from "../../shared/domain/tooltip-model";

export function TooltipView(props: { model: TooltipModel; mobile: boolean; onClose: () => void }) {
  return (
    <div
      class={props.mobile ? "tooltip sheet" : "tooltip"}
      role="dialog"
      aria-label={props.model.title}
      onMouseDown={(event) => event.stopPropagation()}
    >
      <div class="tooltip-head">
        <strong style={{ color: props.model.color }}>{props.model.title}</strong>
        {props.mobile ? <button type="button" class="close" onClick={props.onClose}>Close</button> : null}
      </div>
      <div class="tooltip-body">
        {props.model.lines.map((line, index) => (
          <div key={index} class={`tip-${line.tone}`}>{line.text}</div>
        ))}
      </div>
    </div>
  );
}
