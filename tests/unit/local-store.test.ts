import { beforeEach, describe, expect, it } from "vitest";
import { exportLocalData, importLocalData, loadCharacterLocal, resetLocalData, resetStorageForTests, saveCharacterLocal, saveSettings, loadSettings, storageBanner } from "../../src/web/local-store";

const memory = new Map<string, string>();

beforeEach(() => {
  memory.clear();
  resetStorageForTests();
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
    expect(saveCharacterLocal("us-smooth-pain", { statProfileId: null, weightOverrides: { stamina: 9 }, comparisonPreference: "auto" }).ok).toBe(true);
    expect(saveCharacterLocal("us-shield-wall", { statProfileId: null, weightOverrides: { stamina: 5 }, comparisonPreference: "score" }).ok).toBe(true);
    expect(saveSettings({ ...loadSettings(), compactMode: true }).ok).toBe(true);
    const exported = exportLocalData(["us-smooth-pain", "us-shield-wall"]);
    resetLocalData(["us-smooth-pain", "us-shield-wall"]);
    expect(loadCharacterLocal("us-smooth-pain").weightOverrides.stamina).toBeUndefined();
    importLocalData(exported);
    expect(loadCharacterLocal("us-smooth-pain").weightOverrides.stamina).toBe(9);
    expect(loadCharacterLocal("us-shield-wall").weightOverrides.stamina).toBe(5);
    expect(loadSettings().compactMode).toBe(true);
  });

  it("rejects an import with the wrong structure and ignores corrupt stored state", () => {
    expect(() => importLocalData({ version: 1, settings: {}, characters: { "us-smooth-pain": { weightOverrides: {}, upgrades: {} } } })).toThrow(/not valid/);
    memory.set("wfa:character:us-smooth-pain", JSON.stringify({ upgrades: {} }));
    expect(loadCharacterLocal("us-smooth-pain").upgrades).toBeUndefined();
    expect(storageBanner()).toMatch(/reset/);
  });

  it("falls back to memory when localStorage throws", () => {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() { throw new DOMException("denied", "SecurityError"); },
    });
    resetStorageForTests();
    expect(loadSettings().compactMode).toBe(false);
    expect(saveSettings({ ...loadSettings(), compactMode: true }).ok).toBe(true);
    expect(storageBanner()).toMatch(/won't be saved/);
  });

  it("does not keep a value that failed with QuotaExceededError", () => {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (key: string) => memory.get(key) ?? null,
        setItem: () => { throw new DOMException("full", "QuotaExceededError"); },
        removeItem: (key: string) => { memory.delete(key); },
      },
    });
    resetStorageForTests();
    const saved = saveCharacterLocal("us-smooth-pain", { statProfileId: null, weightOverrides: { stamina: 8 }, comparisonPreference: "auto" });
    expect(saved.ok).toBe(false);
    expect(saved.message).toMatch(/full/);
    expect(loadCharacterLocal("us-smooth-pain").weightOverrides.stamina).toBeUndefined();
  });
});
