import { describe, expect, it } from "vitest";
import { messageFromResponse } from "../../src/web/api-client";

describe("API error messages", () => {
  it("keeps the app error message", () => {
    expect(messageFromResponse(404, { error: { code: "not_found", message: "Character not found" } }, "")).toBe("Character not found");
  });

  it("explains a private-app sign-in rejection", () => {
    expect(messageFromResponse(401, { error: "sign_in_required" }, "{\"error\":\"sign_in_required\"}")).toBe(
      "Grok Bot sign-in is required. Reload the page and sign in.",
    );
  });

  it("explains an HTML error page", () => {
    expect(messageFromResponse(502, null, "<!doctype html><title>Bad gateway</title>")).toBe(
      "The server returned a web page (HTTP 502) instead of an app response.",
    );
  });

  it("includes the status when the body has no message", () => {
    expect(messageFromResponse(500, {}, "")).toBe("The server returned HTTP 500 with no error message.");
  });
});
