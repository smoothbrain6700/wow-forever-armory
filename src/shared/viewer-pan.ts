const VISIBLE_FRACTION = 0.3;

export function clampPan(
  x: number,
  y: number,
  stageWidth: number,
  stageHeight: number,
  boundsWidth: number,
  boundsHeight: number,
): { x: number; y: number } {
  const minVisibleX = Math.min(stageWidth, Math.max(1, boundsWidth * VISIBLE_FRACTION));
  const minVisibleY = Math.min(stageHeight, Math.max(1, boundsHeight * VISIBLE_FRACTION));
  const maxX = Math.max(0, (stageWidth + boundsWidth) / 2 - minVisibleX);
  const maxY = Math.max(0, (stageHeight + boundsHeight) / 2 - minVisibleY);
  return {
    x: Math.min(maxX, Math.max(-maxX, x)),
    y: Math.min(maxY, Math.max(-maxY, y)),
  };
}
