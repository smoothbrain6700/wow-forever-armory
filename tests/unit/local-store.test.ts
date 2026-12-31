import { beforeEach, describe, expect, it } from "vitest";
import { exportLocalData, importLocalData, loadCharacterLocal, resetLocalData, saveCharacterLocal, saveSettings, loadSettings } from "../../src/web/local-store";

const memory = new Map<string, string>();

beforeEach(() => {
  memory.clear();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => memory.get(key) ?? null,
      setItem: (key: string, value: string) => { memory.set(key, value); },
      removeItem: (key: string) => { memory.delete(key); },
    },
  });
});

describe("local armory storage", () => {
  it("keeps weights per character and round-trips export", () => {
    saveCharacterLocal("us-smooth-pain", { statProfileId: null, weightOverrides: { stamina: 9 }, comparisonPreference: "auto" });
    saveCharacterLocal("us-shield-wall", { statProfileId: null, weightOverrides: { stamina: 5 }, comparisonPreference: "score" });
    saveSettings({ ...loadSettings(), compactMode: true });
    const exported = exportLocalData(["us-smooth-pain", "us-shield-wall"]);
    resetLocalData(["us-smooth-pain", "us-shield-wall"]);
    expect(loadCharacterLocal("us-smooth-pain").weightOverrides.stamina).toBeUndefined();
    importLocalData(exported);
    expect(loadCharacterLocal("us-smooth-pain").weightOverrides.stamina).toBe(9);
    expect(loadCharacterLocal("us-shield-wall").weightOverrides.stamina).toBe(5);
    expect(loadSettings().compactMode).toBe(true);
  });
});
