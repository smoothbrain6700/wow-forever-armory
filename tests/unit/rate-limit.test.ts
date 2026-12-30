import { describe, expect, it } from "vitest";
import { clientIp } from "../../src/server/rate-limit";

describe("client IP selection", () => {
  it("uses the socket address and ignores spoofable forwarding headers", () => {
    expect(clientIp("203.0.113.9")).toBe("203.0.113.9");
    expect(clientIp("::ffff:198.51.100.4")).toBe("198.51.100.4");
  });

  it("falls back to a stable connection bucket when the socket address is missing", () => {
    expect(clientIp(undefined)).toBe("local");
    expect(clientIp("")).toBe("local");
  });
});
