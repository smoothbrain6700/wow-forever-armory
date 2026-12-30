export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export function placeTooltip(
  anchor: Box,
  tip: { width: number; height: number },
  viewport: { width: number; height: number },
  margin = 8,
): { x: number; y: number } {
  const maxX = Math.max(margin, viewport.width - tip.width - margin);
  let x = anchor.right + margin;
  if (x + tip.width > viewport.width - margin) x = anchor.left - tip.width - margin;
  x = Math.min(Math.max(margin, x), maxX);

  let y = anchor.top;
  if (y + tip.height > viewport.height - margin) {
    const above = anchor.bottom - tip.height;
    y = above >= margin ? above : Math.max(margin, viewport.height - tip.height - margin);
  }
  if (y < margin) y = margin;
  if (y + tip.height > viewport.height - margin) y = margin;
  return { x, y };
}
