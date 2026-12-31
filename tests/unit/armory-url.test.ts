import { describe, expect, it } from "vitest";
import { addCharacterIssueUrl, parseArmoryUrl } from "../../src/shared/armory-url";

describe("armory URL validation", () => {
  it("accepts a Forever armory URL and builds an unlabeled issue link", () => {
    const parsed = parseArmoryUrl("https://worldofwarcraft.blizzard.com/en-us/forever/us/armory/character/smooth-pain");
    expect(parsed?.name).toBe("Smooth Pain");
    expect(parsed?.region).toBe("us");
    const issue = addCharacterIssueUrl(parsed!);
    expect(issue).toContain("https://github.com/smoothbrain6700/wow-forever-armory/issues/new?");
    expect(issue).toContain("title=Add+character%3A+Smooth+Pain");
    expect(issue).not.toContain("labels=");
    expect(issue).toContain("smooth-pain");
  });

  it("rejects non-Blizzard URLs and overlong names", () => {
    expect(parseArmoryUrl("https://example.com/not-an-armory")).toBeNull();
    expect(parseArmoryUrl("https://worldofwarcraft.blizzard.com/en-us/")).toBeNull();
    expect(parseArmoryUrl(`https://worldofwarcraft.blizzard.com/en-us/forever/us/armory/character/${"a".repeat(30)}`)).toBeNull();
  });
});
