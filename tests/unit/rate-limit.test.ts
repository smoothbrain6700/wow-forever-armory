import { describe, expect, it } from "vitest";
import { redeemClientKey } from "../../src/server/redeem-limit";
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

  it("ignores the simulated local viewer and keys the limit on the socket address", async () => {
    const previousId = process.env.CURSOR_APP_ID;
    delete process.env.CURSOR_APP_ID;
    try {
      const key = await redeemClientKey(new Request("http://armory.local/api/auth/redeem"), "203.0.113.9");
      expect(key).toBe("ip:203.0.113.9");
    } finally {
      if (previousId === undefined) delete process.env.CURSOR_APP_ID;
      else process.env.CURSOR_APP_ID = previousId;
    }
  });
});
