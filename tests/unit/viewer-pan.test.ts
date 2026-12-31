import { describe, expect, it } from "vitest";
import { clampPan, containedImageSize } from "../../src/shared/viewer-pan";

describe("character viewer pan limits", () => {
  it("keeps part of the image inside the stage at every zoom", () => {
    const size = containedImageSize(400, 500, 1600, 1200, 1);
    const far = clampPan(3904, -3904, 400, 500, size.width, size.height);
    expect(Math.abs(far.x)).toBeLessThan(3904);
    expect(Math.abs(far.y)).toBeLessThan(3904);
    const imageLeft = (400 - size.width) / 2 + far.x;
    const imageRight = imageLeft + size.width;
    const imageTop = (500 - size.height) / 2 + far.y;
    const imageBottom = imageTop + size.height;
    expect(imageRight).toBeGreaterThan(0);
    expect(imageLeft).toBeLessThan(400);
    expect(imageBottom).toBeGreaterThan(0);
    expect(imageTop).toBeLessThan(500);
  });

  it("leaves a small in-bounds pan unchanged", () => {
    expect(clampPan(12, -8, 400, 500, 300, 400)).toEqual({ x: 12, y: -8 });
  });
});
