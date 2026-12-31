export interface RenderBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CharacterFit {
  scale: number;
  imageWidth: number;
  imageHeight: number;
  left: number;
  top: number;
  boundsWidth: number;
  boundsHeight: number;
  originX: number;
  originY: number;
}

const FIT_PADDING = 8;

export function alphaBounds(
  data: ArrayLike<number>,
  width: number,
  height: number,
  threshold = 8,
): RenderBounds | null {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const alpha = data[(y * width + x) * 4 + 3] ?? 0;
      if (alpha <= threshold) continue;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < minX || maxY < minY) return null;
  return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

export function defaultRenderBounds(imageWidth: number, imageHeight: number): RenderBounds {
  const x = Math.round(imageWidth * 0.34);
  const y = Math.round(imageHeight * 0.22);
  const right = Math.round(imageWidth * 0.66);
  const bottom = Math.round(imageHeight * 0.86);
  return { x, y, width: Math.max(1, right - x), height: Math.max(1, bottom - y) };
}

export function fitCharacterBounds(
  stageWidth: number,
  stageHeight: number,
  imageWidth: number,
  imageHeight: number,
  bounds: RenderBounds,
  padding = FIT_PADDING,
): CharacterFit {
  const availWidth = Math.max(1, stageWidth - padding * 2);
  const availHeight = Math.max(1, stageHeight - padding * 2);
  const scale = Math.min(availWidth / bounds.width, availHeight / bounds.height);
  const imageDrawWidth = imageWidth * scale;
  const imageDrawHeight = imageHeight * scale;
  const originX = (bounds.x + bounds.width / 2) * scale;
  const originY = (bounds.y + bounds.height / 2) * scale;
  return {
    scale,
    imageWidth: imageDrawWidth,
    imageHeight: imageDrawHeight,
    left: stageWidth / 2 - originX,
    top: stageHeight / 2 - originY,
    boundsWidth: bounds.width * scale,
    boundsHeight: bounds.height * scale,
    originX,
    originY,
  };
}

export function rotatedSize(width: number, height: number, degrees: number): { width: number; height: number } {
  const radians = (degrees * Math.PI) / 180;
  const cos = Math.abs(Math.cos(radians));
  const sin = Math.abs(Math.sin(radians));
  return { width: width * cos + height * sin, height: width * sin + height * cos };
}
