export function clampPan(
  x: number,
  y: number,
  stageWidth: number,
  stageHeight: number,
  imageWidth: number,
  imageHeight: number,
  margin = 32,
): { x: number; y: number } {
  const maxX = Math.max(0, (stageWidth + imageWidth) / 2 - margin);
  const maxY = Math.max(0, (stageHeight + imageHeight) / 2 - margin);
  return {
    x: Math.min(maxX, Math.max(-maxX, x)),
    y: Math.min(maxY, Math.max(-maxY, y)),
  };
}

export function containedImageSize(
  stageWidth: number,
  stageHeight: number,
  naturalWidth: number,
  naturalHeight: number,
  scale: number,
): { width: number; height: number } {
  if (stageWidth <= 0 || stageHeight <= 0 || naturalWidth <= 0 || naturalHeight <= 0) {
    return { width: stageWidth, height: stageHeight };
  }
  const contain = Math.min(stageWidth / naturalWidth, stageHeight / naturalHeight);
  return { width: naturalWidth * contain * scale, height: naturalHeight * contain * scale };
}
