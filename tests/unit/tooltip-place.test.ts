import { describe, expect, it } from "vitest";
import { placeTooltip } from "../../src/web/tooltip-place";

describe("tooltip placement", () => {
  it("flips a tall tooltip above the item and keeps the whole box in the viewport", () => {
    const placed = placeTooltip(
      { left: 40, top: 620, right: 88, bottom: 668, width: 48, height: 48 },
      { width: 320, height: 420 },
      { width: 1440, height: 900 },
    );
    expect(placed.y).toBeGreaterThanOrEqual(8);
    expect(placed.y + 420).toBeLessThanOrEqual(900 - 8);
    expect(placed.x).toBeGreaterThanOrEqual(8);
    expect(placed.x + 320).toBeLessThanOrEqual(1440 - 8);
  });

  it("keeps a bottom-edge tooltip next to the item instead of jumping to the top", () => {
    const placed = placeTooltip(
      { left: 40, top: 852, right: 88, bottom: 900, width: 48, height: 48 },
      { width: 280, height: 240 },
      { width: 1440, height: 900 },
    );
    expect(placed.y).toBe(852 - 240 - 8);
    expect(placed.y).toBeGreaterThan(8);
    expect(placed.y + 240).toBeLessThanOrEqual(900 - 8);
    expect(852 - (placed.y + 240)).toBeLessThanOrEqual(8);
  });

  it("opens to the left when the right edge cannot fit the tooltip", () => {
    const placed = placeTooltip(
      { left: 980, top: 40, right: 1020, bottom: 80, width: 40, height: 40 },
      { width: 320, height: 200 },
      { width: 1024, height: 768 },
    );
    expect(placed.x + 320).toBeLessThanOrEqual(1024 - 8);
    expect(placed.x).toBeLessThan(980);
  });
});
