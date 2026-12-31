import { describe, expect, it } from "vitest";
import { nextIconFallback } from "../../src/shared/icon-fallback";

describe("icon fallback", () => {
  it("returns the placeholder only on the first failure", () => {
    expect(nextIconFallback(false, "/icons/placeholder.svg")).toBe("/icons/placeholder.svg");
    expect(nextIconFallback(true, "/icons/placeholder.svg")).toBeNull();
  });
});
