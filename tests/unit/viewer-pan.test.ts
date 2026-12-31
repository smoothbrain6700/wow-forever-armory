import { describe, expect, it } from "vitest";
import { clampPan } from "../../src/shared/viewer-pan";
import { alphaBounds, defaultRenderBounds, fitCharacterBounds } from "../../src/shared/render-bounds";

describe("character viewer pan limits", () => {
  it("keeps at least 30% of the character inside the stage", () => {
    const far = clampPan(3904, -3904, 400, 500, 180, 360);
    const left = (400 - 180) / 2 + far.x;
    const right = left + 180;
    const top = (500 - 360) / 2 + far.y;
    const bottom = top + 360;
    const visibleWidth = Math.min(400, right) - Math.max(0, left);
    const visibleHeight = Math.min(500, bottom) - Math.max(0, top);
    expect(visibleWidth).toBeGreaterThanOrEqual(180 * 0.3 - 0.01);
    expect(visibleHeight).toBeGreaterThanOrEqual(360 * 0.3 - 0.01);
  });

  it("leaves a small in-bounds pan unchanged", () => {
    expect(clampPan(12, -8, 400, 500, 180, 360)).toEqual({ x: 12, y: -8 });
  });
});

describe("character render bounds", () => {
  it("finds the opaque pixels and ignores transparent margins", () => {
    const width = 6;
    const height = 5;
    const data = new Uint8ClampedArray(width * height * 4);
    const set = (x: number, y: number) => {
      data[(y * width + x) * 4 + 3] = 255;
    };
    set(2, 1);
    set(4, 3);
    expect(alphaBounds(data, width, height)).toEqual({ x: 2, y: 1, width: 3, height: 3 });
  });

  it("fits the visible character to most of the stage", () => {
    const bounds = { x: 617, y: 310, width: 288, height: 673 };
    const fit = fitCharacterBounds(570, 416, 1600, 1200, bounds);
    expect(fit.boundsHeight).toBeGreaterThanOrEqual(416 * 0.8);
    expect(fit.boundsWidth).toBeLessThanOrEqual(570);
    expect(fit.top + bounds.y * fit.scale).toBeGreaterThanOrEqual(0);
    expect(fit.top + (bounds.y + bounds.height) * fit.scale).toBeLessThanOrEqual(416);
  });

  it("uses a main-raw crop instead of the full image", () => {
    const crop = defaultRenderBounds(1600, 1200);
    expect(crop.width).toBeLessThan(1600 * 0.5);
    expect(crop.height).toBeLessThan(1200 * 0.8);
    expect(crop.x).toBeGreaterThan(0);
    expect(crop.y).toBeGreaterThan(0);
  });
});
