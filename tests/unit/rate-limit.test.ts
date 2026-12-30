import { describe, expect, it } from "vitest";
import { clientIp } from "../../src/server/rate-limit";

describe("client IP selection", () => {
  it("prefers the platform x-real-ip over a shared forwarded hop", () => {
    const headers = new Headers({
      "x-forwarded-for": "10.0.0.1",
      "x-real-ip": "203.0.113.9",
    });
    expect(clientIp(headers, "local", true)).toBe("203.0.113.9");
  });

  it("does not invent a shared bucket when a trusted proxy sent no client IP", () => {
    expect(clientIp(new Headers(), "local", true)).toBe("");
  });
});
