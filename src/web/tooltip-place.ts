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

  const maxY = Math.max(margin, viewport.height - tip.height - margin);
  let y = anchor.top;
  if (y + tip.height > viewport.height - margin) {
    // Prefer sitting above the item. If that does not fit, clamp to the
    // nearest edge instead of jumping to the top of the viewport.
    const above = anchor.top - tip.height - margin;
    y = above >= margin ? above : maxY;
  }
  if (y < margin) y = margin;
  if (y > maxY) y = maxY;
  return { x, y };
}
