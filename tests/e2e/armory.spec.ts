import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { compare } from "../../src/shared/domain/compare";
import type { ItemDef, ItemSet, StatProfile } from "../../src/shared/types";
import setsFile from "../../data/sets.json" with { type: "json" };
import profilesFile from "../../data/stat-profiles.json" with { type: "json" };

async function openArmory(page: import("@playwright/test").Page) {
  await page.goto("./");
  const switcher = page.getByLabel("Character switcher");
  await expect(switcher).toBeVisible();
  await expect(switcher.locator("option").first()).toHaveText("Smooth Pain");
  const smooth = await switcher.locator("option").first().getAttribute("value");
  if (smooth) await switcher.selectOption(smooth);
  await expect(page.getByRole("heading", { name: "Smooth Pain" })).toBeVisible();
}

async function openUpgrades(page: import("@playwright/test").Page) {
  const tab = page.getByRole("button", { name: "Upgrades" });
  if (await tab.isVisible()) await tab.click();
  await expect(page.getByRole("heading", { name: "Upgrades" })).toBeVisible();
}

test("opens straight to Smooth Pain with no access key screen", async ({ page, isMobile }) => {
  await page.goto("./");
  await expect(page.getByLabel("Access key")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Admin keys" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Sign out" })).toHaveCount(0);
  const switcher = page.getByLabel("Character switcher");
  await expect(switcher).toBeVisible();
  await expect(switcher.locator("option").first()).toHaveText("Smooth Pain");
  await expect(page.getByRole("heading", { name: "Smooth Pain" })).toBeVisible();
  expect(page.url()).toContain("/wow-forever-armory/");
  expect(page.url()).toContain("#/c/us-smooth-pain");
  if (isMobile) {
    expect(page.viewportSize()).toEqual({ width: 390, height: 844 });
    const box = await switcher.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(box?.width ?? 0).toBeGreaterThan(300);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  }
});

test("the character dropdown lists published characters", async ({ page }) => {
  await openArmory(page);
  const switcher = page.getByLabel("Character switcher");
  await expect(switcher.locator("option")).toHaveCount(2);
  await expect(switcher.locator("option", { hasText: "Shield Wall" })).toHaveCount(1);
  await switcher.selectOption({ label: "Shield Wall" });
  await expect(page.getByRole("heading", { name: "Shield Wall" })).toBeVisible();
  await expect(page).toHaveURL(/#\/c\/us-shield-wall$/);
  await page.getByLabel("Rename").fill("Shield Wall Local");
  await page.getByRole("button", { name: "Save name" }).click();
  await expect(page.getByRole("heading", { name: "Shield Wall Local" })).toBeVisible();
  await expect(switcher.locator("option", { hasText: "Shield Wall Local" })).toHaveCount(1);
  await switcher.selectOption({ label: "Smooth Pain" });
  await expect(page.getByRole("heading", { name: "Smooth Pain" })).toBeVisible();
  await switcher.selectOption({ label: "Shield Wall Local" });
  await expect(page.getByRole("heading", { name: "Shield Wall Local" })).toBeVisible();
  await expect(page.getByLabel("Rename")).toHaveValue("Shield Wall Local");
});

test("a character link opens that character and the last pick is remembered", async ({ page }) => {
  await openArmory(page);
  await page.goto("./#/c/us-shield-wall");
  await expect(page.getByRole("heading", { name: "Shield Wall" })).toBeVisible();
  await expect(page.getByLabel("Character switcher")).toHaveValue("us-shield-wall");
  await page.goto("./");
  await expect(page.getByRole("heading", { name: "Shield Wall" })).toBeVisible();
  await expect(page.getByLabel("Character switcher")).toHaveValue("us-shield-wall");
  await page.getByLabel("Character switcher").selectOption("us-smooth-pain");
  await expect(page.getByRole("heading", { name: "Smooth Pain" })).toBeVisible();
});

test("Smooth Pain paperdoll, header, and upgrades", async ({ page }) => {
  await openArmory(page);
  await expect(page.getByText("Level 60 Female Troll")).toBeVisible();
  await expect(page.getByText("Warlock", { exact: true })).toBeVisible();
  await expect(page.getByText("Affliction 35/11/5")).toBeVisible();
  await expect(page.getByText("CUPCAKE NOM NOM NOM")).toBeVisible();
  await expect(page.getByRole("button", { name: "Head: Crimson Felt Hat" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Off hand: Two-handed weapon equipped" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Shirt: Empty" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Tabard: Empty" })).toBeVisible();
  await expect(page.getByText("Stats from gear")).toBeVisible();
  await expect(page.getByText("493")).toBeVisible();
  await openUpgrades(page);
  await expect(page.getByText("Skyshroud Leggings")).toBeVisible();
  await expect(page.getByText("Balnazzar")).toBeVisible();
  await expect(page.getByText("Book of the Dead")).toBeVisible();
  expect(await page.locator(".upgrade").count()).toBeGreaterThanOrEqual(18);
});

test("tooltips open from keyboard and mobile tap", async ({ page, isMobile }) => {
  await openArmory(page);
  const head = page.getByRole("button", { name: "Head: Crimson Felt Hat" });
  if (isMobile) {
    const before = await page.evaluate(() => window.scrollY);
    await head.tap();
    await expect(page.getByRole("dialog", { name: "Crimson Felt Hat" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Close" })).toBeVisible();
    await page.getByRole("button", { name: "Close" }).click();
    expect(await page.evaluate(() => window.scrollY)).toBe(before);
    await openUpgrades(page);
    await page.getByRole("button", { name: "Skyshroud Leggings" }).tap();
    await expect(page.getByRole("dialog", { name: "Skyshroud Leggings" })).toBeVisible();
    await page.getByRole("button", { name: "Close" }).click();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  } else {
    await head.focus();
    await expect(page.getByRole("dialog", { name: "Crimson Felt Hat" })).toBeVisible();
    await expect(page.getByRole("dialog", { name: "Crimson Felt Hat" })).toContainText("Item Level");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Crimson Felt Hat" })).toHaveCount(0);
    await page.getByRole("button", { name: "Legs: Mystical Leggings of the Sorcerer" }).focus();
    await expect(page.getByRole("dialog", { name: "Mystical Leggings of the Sorcerer" })).toContainText("+17 Intellect");
    await expect(page.getByRole("dialog", { name: "Mystical Leggings of the Sorcerer" })).toContainText("+10 Stamina");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Chest: Robes of Servitude" }).focus();
    await expect(page.getByRole("dialog", { name: "Robes of Servitude" })).toContainText("Enchanted: Stamina +4");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Hands: Dreadmist Wraps" }).focus();
    const dreadmist = page.getByRole("dialog", { name: "Dreadmist Wraps" });
    await expect(dreadmist).toContainText("Dreadmist Raiment (3/8)");
    await expect(dreadmist.locator(".tip-set")).not.toHaveCount(0);
    await expect(dreadmist.locator(".tip-set-inactive")).not.toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Trinket: Chained Essence of Eranikus" }).focus();
    await expect(page.getByRole("dialog", { name: "Chained Essence of Eranikus" })).toContainText("6 yard");
  }
});

test("settings persist and default mode does not load Wowhead", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  await openArmory(page);
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByLabel("Compact mode").check();
  await page.getByRole("button", { name: "Armory" }).click();
  await page.reload();
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByLabel("Compact mode")).toBeChecked();
  expect(requests.some((url) => url.includes("wow.zamimg.com/js/tooltips.js"))).toBe(false);
});

test("desktop tooltips stay in the viewport next to the item", async ({ page, isMobile }) => {
  test.skip(Boolean(isMobile), "desktop tooltip placement");
  await openArmory(page);
  const head = page.getByRole("button", { name: "Head: Crimson Felt Hat" });
  await head.hover();
  await expectTooltipBeside(page, head, "Crimson Felt Hat", false);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Armory" }).focus();
  await head.focus();
  await expectTooltipBeside(page, head, "Crimson Felt Hat", true);
});

test("mobile upgrade sheets stay open for every upgrade", async ({ page, isMobile }) => {
  test.skip(!isMobile, "mobile upgrade sheets");
  await openArmory(page);
  await openUpgrades(page);
  const buttons = page.locator(".upgrade button.slot");
  const count = await buttons.count();
  expect(count).toBeGreaterThanOrEqual(18);
  for (let index = 0; index < count; index++) {
    const button = buttons.nth(index);
    const name = await button.getAttribute("aria-label");
    expect(name).toBeTruthy();
    await button.tap();
    const dialog = page.getByRole("dialog", { name: name! });
    await expect(dialog).toBeVisible();
    await page.waitForTimeout(350);
    await expect(dialog).toBeVisible();
    await page.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toHaveCount(0);
  }
});

test("stat weights persist, survive another setting, and reset", async ({ page }) => {
  await openArmory(page);
  await page.getByRole("button", { name: "Settings" }).click();
  const stamina = page.getByLabel("Stamina");
  await stamina.fill("9");
  await page.getByRole("button", { name: "Save weights" }).click();
  await expect(stamina).toHaveValue("9");
  await page.getByRole("button", { name: "Armory" }).click();
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByLabel("Stamina")).toHaveValue("9");
  await page.getByLabel("Stamina").fill("8");
  await expect(page.getByLabel("Stamina")).toHaveValue("8");
  const compact = page.getByLabel("Compact mode");
  if (await compact.isChecked()) await compact.uncheck();
  else await compact.check();
  await expect(page.getByLabel("Stamina")).toHaveValue("8");
  await page.getByRole("button", { name: "Save weights" }).click();
  await expect(page.getByLabel("Stamina")).toHaveValue("8");
  await page.getByRole("button", { name: "Reset settings" }).click();
  await expect(page.getByLabel("Stamina")).toHaveValue("0.25");
});

test("a malformed hash does not break the armory", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("./#invite=%E0%A4%A");
  await expect(page.getByLabel("Character switcher")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Smooth Pain" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("browser Back leaves Settings", async ({ page }) => {
  await openArmory(page);
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Smooth Pain" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Settings" })).toHaveCount(0);
});

test("header, upgrade labels, tooltip order, sort control, and footer taps", async ({ page, isMobile }) => {
  await openArmory(page);
  await expect(page.getByText("Warlock · Affliction")).toBeVisible();
  const head = page.getByRole("button", { name: "Head: Crimson Felt Hat" });
  if (isMobile) await head.tap();
  else await head.focus();
  const tip = page.getByRole("dialog", { name: "Crimson Felt Hat" });
  await expect(tip).toBeVisible();
  const text = await tip.innerText();
  expect(text.indexOf("Cloth")).toBeGreaterThanOrEqual(0);
  expect(text.indexOf("Cloth")).toBeLessThan(text.indexOf("Requires Level"));
  if (isMobile) await page.getByRole("button", { name: "Close" }).click();
  else await page.keyboard.press("Escape");
  await openUpgrades(page);
  await expect(page.locator(".upgrade").getByText("Spell damage").first()).toBeVisible();
  await expect(page.locator(".upgrade").getByText("spellDamage")).toHaveCount(0);
  const sort = page.locator(".sort-score");
  const box = await sort.boundingBox();
  const check = await sort.locator("input").boundingBox();
  expect(box && check).toBeTruthy();
  expect(Math.abs((check!.y + check!.height / 2) - (box!.y + box!.height / 2))).toBeLessThan(8);
  if (isMobile) {
    for (const name of ["Wowhead", "Blizzard"]) {
      const link = page.getByRole("link", { name });
      const linkBox = await link.boundingBox();
      expect(linkBox?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
  }
});

async function expectTooltipBeside(page: import("@playwright/test").Page, item: import("@playwright/test").Locator, name: string, requireVisible: boolean) {
  const tip = page.getByRole("dialog", { name });
  if (requireVisible) await expect(tip).toBeVisible();
  else await expect(page.locator(".tooltip")).toHaveCount(1);
  const tipBox = await tip.boundingBox();
  const itemBox = await item.boundingBox();
  const viewport = page.viewportSize();
  expect(tipBox && itemBox && viewport).toBeTruthy();
  expect(tipBox!.x).toBeGreaterThanOrEqual(0);
  expect(tipBox!.y).toBeGreaterThanOrEqual(0);
  expect(tipBox!.x + tipBox!.width).toBeLessThanOrEqual(viewport!.width + 1);
  expect(tipBox!.y + tipBox!.height).toBeLessThanOrEqual(viewport!.height + 1);
  expect(tipBox!.x).toBeGreaterThanOrEqual(itemBox!.x + itemBox!.width - 2);
  expect(Math.abs(tipBox!.y - itemBox!.y)).toBeLessThan(48);
}

test("every equipped and upgrade tooltip stays inside the viewport", async ({ page, isMobile }) => {
  test.skip(Boolean(isMobile), "desktop tooltip placement");
  test.setTimeout(300000);
  await openArmory(page);
  for (const viewport of [{ width: 1440, height: 900 }, { width: 1024, height: 768 }, { width: 861, height: 700 }, { width: 1280, height: 720 }, { width: 1440, height: 600 }]) {
    await page.setViewportSize(viewport);
    await page.getByRole("button", { name: "Armory" }).click();
    const equipped = page.locator(".paperdoll button.slot");
    const upgrades = page.locator(".upgrade button.slot");
    const equippedCount = await equipped.count();
    const upgradeCount = await upgrades.count();
    expect(equippedCount).toBeGreaterThanOrEqual(16);
    expect(upgradeCount).toBeGreaterThanOrEqual(18);
    for (const group of [equipped, upgrades]) {
      const count = await group.count();
      for (let index = 0; index < count; index++) {
        const item = group.nth(index);
        await item.scrollIntoViewIfNeeded();
        const label = await item.getAttribute("aria-label");
        await page.mouse.move(0, 0);
        await item.hover();
        await expectTooltipInViewport(page, `${viewport.width}x${viewport.height} hover ${label}`);
        await page.keyboard.press("Escape");
        await page.getByRole("button", { name: "Armory" }).focus();
        await item.focus();
        await expectTooltipInViewport(page, `${viewport.width}x${viewport.height} focus ${label}`);
        await page.keyboard.press("Escape");
        await page.mouse.move(0, 0);
      }
    }
  }
});

test("settings checkboxes stay beside their labels", async ({ page }) => {
  await openArmory(page);
  await page.getByRole("button", { name: "Settings" }).click();
  const checkbox = page.getByLabel("Compact mode");
  const label = page.locator("label").filter({ has: checkbox });
  const box = await checkbox.boundingBox();
  const labelBox = await label.boundingBox();
  expect(box && labelBox).toBeTruthy();
  expect(box!.width).toBeLessThan(32);
  expect(box!.x - labelBox!.x).toBeLessThan(12);
  expect(Math.abs((box!.y + box!.height / 2) - (labelBox!.y + labelBox!.height / 2))).toBeLessThan(8);
});

test("saved weights stay after leaving settings immediately", async ({ page }) => {
  await openArmory(page);
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByLabel("Stamina").fill("9");
  await page.getByRole("button", { name: "Save weights" }).click();
  await page.getByRole("button", { name: "Armory" }).click();
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByLabel("Stamina")).toHaveValue("9");
});

test("the selected stat profile changes upgrade scores", async ({ page }) => {
  await openArmory(page);
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByLabel("Stat profile")).toBeEnabled();
  await page.getByLabel("Stat profile").selectOption("warlock-affliction");
  const packed = await (await page.request.get("./data/characters/us-smooth-pain.json")).json() as { character: { gear: Record<string, unknown>; classId: string; level: number; faction: string }; gear: Record<string, unknown> };
  const items = await (await page.request.get("./data/items.json")).json() as Record<string, ItemDef>;
  const candidate = items["13170"]!;
  const profile = (profilesFile.profiles as unknown as StatProfile[]).find((entry) => entry.id === "warlock-affliction");
  const expected = compare(candidate, {
    gear: packed.gear as never,
    items,
    sets: setsFile.sets as unknown as ItemSet[],
    weights: profile!.weights,
    classId: packed.character.classId,
    level: packed.character.level,
    faction: packed.character.faction,
    options: { includeSets: true, includeEnchants: false },
  }).scoreDelta;
  await page.getByRole("button", { name: "Armory" }).click();
  await openUpgrades(page);
  const row = page.locator(".upgrade").filter({ hasText: "Skyshroud Leggings" });
  const label = `Score ${expected > 0 ? "+" : "−"}${Math.abs(expected)}`;
  await expect(row.getByText(label, { exact: true })).toBeVisible();
});

test("character settings stay disabled until the character loads", async ({ page }) => {
  await openArmory(page);
  await page.route("**/data/characters/us-*.json", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1200));
    await route.continue();
  });
  await page.goto("./#/settings/us-smooth-pain");
  await page.reload();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await expect(page.getByLabel("Stat profile")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Save weights" })).toBeDisabled();
  await expect(page.getByLabel("Stat profile")).toBeEnabled();
  await page.getByLabel("Comparison preference").selectOption("score");
  await expect(page.getByLabel("Comparison preference")).toHaveValue("score");
  await page.getByLabel("Comparison preference").selectOption("auto");
});

test("reloading settings keeps the selected character", async ({ page }) => {
  await openArmory(page);
  await page.getByLabel("Character switcher").selectOption("us-shield-wall");
  await expect(page.getByRole("heading", { name: "Shield Wall" })).toBeVisible();
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  expect(page.url()).toContain("#/settings/us-shield-wall");
  await page.reload();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await expect(page.getByLabel("Character switcher")).toHaveValue("us-shield-wall");
  await page.getByLabel("Character switcher").selectOption("us-smooth-pain");
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await expect(page.getByLabel("Character switcher")).toHaveValue("us-smooth-pain");
});

test("a bottom-edge tooltip stays next to the item", async ({ page, isMobile }) => {
  test.skip(Boolean(isMobile), "desktop tooltip placement");
  await openArmory(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const item = page.locator(".paperdoll button.slot").last();
  await item.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    window.scrollBy(0, rect.bottom - (window.innerHeight - 2));
  });
  await page.mouse.move(0, 0);
  await item.hover();
  const tip = page.locator(".tooltip");
  await expect(tip).toHaveCount(1);
  const tipBox = await tip.boundingBox();
  const itemBox = await item.boundingBox();
  expect(tipBox && itemBox).toBeTruthy();
  expect(tipBox!.y).toBeGreaterThan(40);
  expect(tipBox!.y + tipBox!.height).toBeLessThanOrEqual(901);
  const gap = Math.min(Math.abs(itemBox!.y - (tipBox!.y + tipBox!.height)), Math.abs(tipBox!.y - (itemBox!.y + itemBox!.height)));
  expect(gap).toBeLessThan(24);
});

async function expectTooltipInViewport(page: import("@playwright/test").Page, label = "tooltip") {
  const tip = page.locator(".tooltip");
  await expect(tip, label).toHaveCount(1);
  await expect.poll(async () => {
    const box = await tip.boundingBox();
    const viewport = page.viewportSize();
    if (!box || !viewport) return false;
    return box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width + 1 && box.y + box.height <= viewport.height + 1;
  }).toBe(true);
}

test("unsaved weights do not carry over to another character", async ({ page }) => {
  await openArmory(page);
  const switcher = page.getByLabel("Character switcher");
  await page.getByRole("button", { name: "Settings" }).click();
  await page.evaluate(() => {
    localStorage.setItem("wfa:character:us-shield-wall", JSON.stringify({ statProfileId: null, weightOverrides: { stamina: 5 }, comparisonPreference: "auto" }));
  });
  await switcher.selectOption("us-smooth-pain");
  await expect(page.getByLabel("Stamina")).toBeVisible();
  await page.getByLabel("Stamina").fill("99");
  await switcher.selectOption("us-shield-wall");
  await expect(page).toHaveURL(/#\/settings\/us-shield-wall$/);
  await expect(page.getByLabel("Stamina")).toHaveValue("5");
  await page.getByRole("button", { name: "Save weights" }).click();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("wfa:character:us-shield-wall") || "{}") as { weightOverrides: Record<string, number> });
  expect(saved.weightOverrides.stamina).toBe(5);
  const smoothSaved = await page.evaluate(() => JSON.parse(localStorage.getItem("wfa:character:us-smooth-pain") || "{}") as { weightOverrides?: Record<string, number> });
  expect(smoothSaved.weightOverrides?.stamina).not.toBe(99);
});

test("an invalid character link falls back quietly", async ({ page }) => {
  await page.goto("./#/c/-");
  await expect(page.getByRole("heading", { name: "Smooth Pain" })).toBeVisible();
  await expect(page.getByRole("status")).toHaveCount(0);
  await expect(page.getByText("Character not found")).toHaveCount(0);
  await expect(page).toHaveURL(/#\/c\/us-smooth-pain$/);
  await page.goto("./#/c/us-smooth-painffff");
  await expect(page.getByRole("heading", { name: "Smooth Pain" })).toBeVisible();
  await expect(page).not.toHaveURL(/us-smooth-painffff/);
  await expect(page).toHaveURL(/#\/c\/us-smooth-pain$/);
});

test("Back returns to the previous dropdown character", async ({ page }) => {
  await openArmory(page);
  const switcher = page.getByLabel("Character switcher");
  await switcher.selectOption("us-smooth-pain");
  await expect(page).toHaveURL(/#\/c\/us-smooth-pain$/);
  await expect(page.getByRole("heading", { name: "Smooth Pain" })).toBeVisible();
  await switcher.selectOption("us-shield-wall");
  await expect(page).toHaveURL(/#\/c\/us-shield-wall$/);
  await expect(switcher).toHaveValue("us-shield-wall");
  await page.goBack();
  await expect(page).toHaveURL(/#\/c\/us-smooth-pain$/);
  await expect(switcher).toHaveValue("us-smooth-pain");
  await expect(page.getByRole("heading", { name: "Smooth Pain" })).toBeVisible();
});

test("a non-Blizzard URL shows Invalid armory URL", async ({ page }) => {
  await openArmory(page);
  await page.getByLabel("Armory URL").fill("https://example.com/not-an-armory");
  await page.getByRole("button", { name: "Add character" }).click();
  await expect(page.getByRole("alert")).toHaveText("Invalid armory URL");
});

test("a valid armory URL opens a prefilled GitHub issue link", async ({ page }) => {
  await openArmory(page);
  await page.evaluate(() => {
    window.open = () => null;
  });
  await page.getByLabel("Armory URL").fill("https://worldofwarcraft.blizzard.com/en-us/forever/us/armory/character/shield-wall");
  await page.getByRole("button", { name: "Add character" }).click();
  const link = page.getByRole("link", { name: "Open GitHub issue to add this character" });
  await expect(link).toBeVisible();
  const href = await link.getAttribute("href");
  expect(href).toContain("https://github.com/smoothbrain6700/wow-forever-armory/issues/new?");
  expect(href).toContain("title=Add+character%3A+Shield+Wall");
  expect(href).not.toContain("labels=");
  expect(decodeURIComponent(href || "")).toContain("https://worldofwarcraft.blizzard.com/en-us/forever/us/armory/character/shield-wall");
  await expect(page.getByText("Requests are processed automatically within a few minutes, then published by the next scrape.")).toBeVisible();
});

test("an overlong character name shows Invalid armory URL", async ({ page }) => {
  await openArmory(page);
  await page.getByLabel("Armory URL").fill(`https://worldofwarcraft.blizzard.com/en-us/forever/us/armory/character/${"a".repeat(30)}`);
  await page.getByRole("button", { name: "Add character" }).click();
  await expect(page.getByRole("alert")).toHaveText("Invalid armory URL");
});

test("an unknown realm shows Invalid armory URL", async ({ page }) => {
  await openArmory(page);
  await page.getByLabel("Armory URL").fill("https://worldofwarcraft.blizzard.com/en-us/forever/us/armory/character/shield-wall");
  await page.getByLabel("Realm (optional)").fill("not-a-realm");
  await page.getByRole("button", { name: "Add character" }).click();
  await expect(page.getByRole("alert")).toHaveText("Invalid armory URL");
});

test("the armory still opens when localStorage is blocked", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get() { throw new DOMException("denied", "SecurityError"); },
    });
  });
  await page.goto("./");
  await expect(page.getByRole("heading", { name: "Smooth Pain" })).toBeVisible();
  await expect(page.getByText("Settings won't be saved in this browser.")).toBeVisible();
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
});

test("a full browser store does not pretend a weight was saved", async ({ page }) => {
  await openArmory(page);
  await page.getByRole("button", { name: "Settings" }).click();
  await page.evaluate(() => {
    Storage.prototype.setItem = () => { throw new DOMException("full", "QuotaExceededError"); };
  });
  await page.getByLabel("Stamina").fill("8");
  await page.getByRole("button", { name: "Save weights" }).click();
  await expect(page.getByText("Browser storage is full. This change was not saved.")).toBeVisible();
  await expect(page.getByLabel("Stamina")).toHaveValue("0.25");
});

test("corrupt stored character data falls back and Settings stays reachable", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("wfa:character:us-smooth-pain", JSON.stringify({ upgrades: {} }));
  });
  await page.goto("./");
  await expect(page.getByRole("heading", { name: "Smooth Pain" })).toBeVisible();
  await expect(page.getByText("Saved settings were reset because the stored data was invalid.")).toBeVisible();
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await page.getByRole("button", { name: "Reset settings" }).click();
  await expect(page.getByLabel("Stamina")).toHaveValue("0.25");
});


test("an open item sheet does not block adding an upgrade", async ({ page, isMobile }) => {
  test.skip(!isMobile, "mobile item sheet");
  await openArmory(page);
  await openUpgrades(page);
  await page.getByRole("button", { name: "Edit list" }).click();
  const slot = page.locator(".upgrade button.slot").first();
  await slot.tap();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByLabel("Add item by ID, URL, or name").fill("18727");
  await page.getByRole("button", { name: "Add item" }).click();
  await expect(page.getByRole("button", { name: "Crimson Felt Hat" })).toBeVisible();
});

test("upgrade edits persist in this browser", async ({ page }) => {
  await openArmory(page);
  await openUpgrades(page);
  await page.getByRole("button", { name: "Edit list" }).click();
  const hats = page.getByRole("button", { name: "Crimson Felt Hat" });
  const before = await hats.count();
  await page.getByLabel("Add item by ID, URL, or name").fill("18727");
  await page.getByRole("button", { name: "Add item" }).click();
  await expect(hats).toHaveCount(before + 1);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Smooth Pain" })).toBeVisible();
  await openUpgrades(page);
  await expect(page.getByRole("button", { name: "Crimson Felt Hat" })).toHaveCount(before + 1);
});

test("priority rows show wing, boss, source, drop chance, order, and Wowhead links", async ({ page, isMobile }) => {
  await openArmory(page);
  await openUpgrades(page);
  const row = page.locator(".upgrade", { hasText: "Skyshroud Leggings" });
  await expect(row).toContainText("Blackrock Spire Lower");
  await expect(row).toContainText("Highlord Omokk");
  await expect(row).toContainText("Boss drop");
  await expect(row).toContainText("14%");
  await expect(row).toContainText("1st boss");
  const boss = row.getByRole("link", { name: "Highlord Omokk" });
  await expect(boss).toHaveAttribute("href", "https://www.wowhead.com/forever/npc=9196");
  await expect(boss).toHaveAttribute("target", "_blank");
  await expect(boss).toHaveAttribute("rel", /noopener/);
  await expect(boss).toHaveAttribute("rel", /noreferrer/);

  const questRow = page.locator(".upgrade", { hasText: "Royal Seal of Eldre'Thalas" });
  await expect(questRow).toContainText("Quest reward");
  await expect(questRow).toContainText("Harnessing Shadows");
  const quest = questRow.getByRole("link", { name: "Harnessing Shadows" });
  await expect(quest).toHaveAttribute("href", "https://www.wowhead.com/forever/quest=7502");
  await expect(quest).toHaveAttribute("target", "_blank");
  await expect(quest).toHaveAttribute("rel", /noreferrer/);

  const book = page.locator(".upgrade", { hasText: "Book of the Dead" });
  await expect(book).toContainText("Balnazzar");
  await expect(book).toContainText("Stratholme Live");
  await expect(book.getByRole("link", { name: "Balnazzar" })).toHaveAttribute("href", "https://www.wowhead.com/forever/npc=10813");

  if (isMobile) {
    await page.getByRole("button", { name: "Skyshroud Leggings" }).tap();
    const sheet = page.getByRole("dialog", { name: "Skyshroud Leggings" });
    await expect(sheet).toBeVisible();
    await expect(sheet).toContainText("Blackrock Spire Lower");
    await expect(sheet).toContainText("Highlord Omokk");
    await expect(sheet).toContainText("Boss drop");
    await expect(sheet).toContainText("14%");
    await expect(sheet).toContainText("1st boss");
    const sheetLink = sheet.getByRole("link", { name: "Highlord Omokk" });
    await expect(sheetLink).toHaveAttribute("href", "https://www.wowhead.com/forever/npc=9196");
    await expect(sheetLink).toHaveAttribute("target", "_blank");
    await expect(sheetLink).toHaveAttribute("rel", /noopener/);
    await page.getByRole("button", { name: "Close" }).click();
  }

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test("local data can be exported and imported", async ({ page }) => {
  await openArmory(page);
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByLabel("Stamina").fill("9");
  await page.getByRole("button", { name: "Save weights" }).click();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export local data" }).click();
  const download = await downloadPromise;
  const file = await download.path();
  expect(file).toBeTruthy();
  const exported = readFileSync(file!, "utf8");
  expect(exported).toContain("\"stamina\": 9");
  await page.getByRole("button", { name: "Reset settings" }).click();
  await expect(page.getByLabel("Stamina")).toHaveValue("0.25");
  await page.getByLabel("Import local data").fill(exported);
  await page.getByRole("button", { name: "Import local data" }).click();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await expect(page.getByLabel("Stamina")).toHaveValue("9");
  await page.getByLabel("Import local data").fill(JSON.stringify({ version: 1, settings: {}, characters: { "us-smooth-pain": { weightOverrides: {}, upgrades: {} } } }));
  await page.getByRole("button", { name: "Import local data" }).click();
  await expect(page.getByRole("alert")).toHaveText("Import file is not valid armory data.");
  await expect(page.getByLabel("Stamina")).toHaveValue("9");
});

async function expectNoOverflow(page: import("@playwright/test").Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

async function measureVisibleCharacter(page: import("@playwright/test").Page) {
  await expect(page.locator(".character-viewer")).toHaveAttribute("data-load-state", "ready");
  await expect.poll(async () => page.locator(".character-fallback").evaluate((node) => (node as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await expect.poll(async () => Number(await page.locator(".character-viewer").getAttribute("data-bounds-w"))).toBeGreaterThan(0);
  return page.evaluate(() => {
    const stage = document.querySelector(".character-stage")!.getBoundingClientRect();
    const image = document.querySelector(".character-fallback") as HTMLImageElement;
    const viewer = document.querySelector(".character-viewer")!;
    const bounds = {
      x: Number(viewer.getAttribute("data-bounds-x")),
      y: Number(viewer.getAttribute("data-bounds-y")),
      width: Number(viewer.getAttribute("data-bounds-w")),
      height: Number(viewer.getAttribute("data-bounds-h")),
    };
    const rect = image.getBoundingClientRect();
    const scaleX = rect.width / image.naturalWidth;
    const scaleY = rect.height / image.naturalHeight;
    const left = rect.left + bounds.x * scaleX;
    const top = rect.top + bounds.y * scaleY;
    const right = left + bounds.width * scaleX;
    const bottom = top + bounds.height * scaleY;
    const visibleWidth = Math.max(0, Math.min(stage.right, right) - Math.max(stage.left, left));
    const visibleHeight = Math.max(0, Math.min(stage.bottom, bottom) - Math.max(stage.top, top));
    return {
      stageWidth: stage.width,
      stageHeight: stage.height,
      width: bounds.width * scaleX,
      height: bounds.height * scaleY,
      left: left - stage.left,
      top: top - stage.top,
      right: right - stage.left,
      bottom: bottom - stage.top,
      visibleWidth,
      visibleHeight,
    };
  });
}

async function expectCharacterFillsStage(page: import("@playwright/test").Page) {
  await expect.poll(async () => {
    const measured = await measureVisibleCharacter(page);
    const heightOk = measured.height >= measured.stageHeight * 0.8;
    const widthLimited = measured.width >= measured.stageWidth * 0.8;
    const inside = measured.left >= -2 && measured.top >= -2 && measured.right <= measured.stageWidth + 2 && measured.bottom <= measured.stageHeight + 2;
    return (heightOk || widthLimited) && inside && measured.height > 0;
  }).toBe(true);
}

test("the character viewer is large and keeps a fallback render", async ({ page, isMobile }) => {
  await openArmory(page);
  const viewer = page.locator(".character-viewer");
  const stage = page.locator(".character-stage");
  const image = page.locator(".character-fallback");
  await expect(viewer).toBeVisible();
  await expect(image).toBeVisible();
  await expect.poll(async () => image.evaluate((node) => (node as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  const box = await stage.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(400);
  expect(box?.width ?? 0).toBeGreaterThan(isMobile ? 280 : 420);
  await expect(image).toHaveAttribute("alt", "Smooth Pain, Troll Warlock");
  await expect(viewer).toHaveAttribute("data-scale", "1.00");
  await expect(viewer).toHaveAttribute("data-viewer-mode", "fallback");
  await page.getByRole("button", { name: "Rotate right" }).click();
  await expect(viewer).toHaveAttribute("data-rotation", "15");
  await page.getByRole("button", { name: "Reset view" }).click();
  await expect(viewer).toHaveAttribute("data-rotation", "0");
  await expect(viewer).toHaveAttribute("data-scale", "1.00");
  if (!isMobile) {
    await stage.hover();
    await page.mouse.wheel(0, -240);
    await expect(viewer).not.toHaveAttribute("data-scale", "1.00");
    await page.getByRole("button", { name: "Reset view" }).click();
    await expect(viewer).toHaveAttribute("data-scale", "1.00");
  }
  if (isMobile) {
    expect(page.viewportSize()).toEqual({ width: 390, height: 844 });
    await expectNoOverflow(page);
  }
});

test("the character viewer falls back when WebGL is unavailable", async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...args: unknown[]) {
      if (String(type).includes("webgl")) return null;
      return original.apply(this, [type, ...args] as never);
    } as typeof HTMLCanvasElement.prototype.getContext;
  });
  await openArmory(page);
  await expect(page.locator(".character-viewer")).toHaveAttribute("data-viewer-mode", "fallback");
  await expect(page.locator(".character-fallback")).toBeVisible();
  await expect(page.locator(".character-model canvas")).toHaveCount(0);
});

test("the character viewer falls back when the model host is blocked", async ({ page }) => {
  await page.route("https://wow.zamimg.com/**", (route) => route.abort());
  await openArmory(page);
  await expect(page.locator(".character-fallback")).toBeVisible();
  await expect(page.locator(".character-viewer")).toHaveAttribute("data-viewer-mode", "fallback");
  await expect(page.locator(".character-stage")).toBeVisible();
});

test("dragging the character viewer does not scroll the page", async ({ page, isMobile }) => {
  await openArmory(page);
  const stage = page.locator(".character-stage");
  await stage.scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => window.scrollY);
  const box = await stage.boundingBox();
  expect(box).toBeTruthy();
  const startX = (box?.x ?? 0) + (box?.width ?? 0) / 2;
  const startY = (box?.y ?? 0) + Math.min(120, (box?.height ?? 0) / 2);
  if (isMobile) await expect(stage).toHaveCSS("touch-action", "none");
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX, startY + 80, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator(".character-fallback")).toHaveAttribute("style", /translate\(0px, 80px\)/);
  expect(await page.evaluate(() => window.scrollY)).toBe(before);
  if (isMobile) await expectNoOverflow(page);
});

test("priority search filters rows and leaves list order unchanged", async ({ page, isMobile }) => {
  await openArmory(page);
  await openUpgrades(page);
  const search = page.getByLabel("Search priority list");
  await expect(search).toBeVisible();
  const ranksBefore = await page.locator(".upgrade > span").allTextContents();
  const storedBefore = await page.evaluate(() => localStorage.getItem("wfa:character:us-smooth-pain"));
  const countBefore = await page.locator(".upgrade").count();
  expect(countBefore).toBeGreaterThanOrEqual(18);

  await search.fill("SKYSHROUD");
  await expect(page.locator(".upgrade", { hasText: "Skyshroud Leggings" })).toBeVisible();
  await expect(page.locator(".upgrade", { hasText: "Book of the Dead" })).toHaveCount(0);

  await search.fill("omokk");
  await expect(page.locator(".upgrade", { hasText: "Skyshroud Leggings" })).toBeVisible();
  await expect(page.locator(".upgrade")).toHaveCount(1);

  await search.fill("harnessing");
  await expect(page.locator(".upgrade", { hasText: "Royal Seal of Eldre'Thalas" })).toBeVisible();

  await search.fill("blackrock spire lower");
  await expect(page.locator(".upgrade", { hasText: "Skyshroud Leggings" })).toBeVisible();

  await search.fill("zzzz-not-on-this-list");
  await expect(page.getByText("Not on your list", { exact: true })).toBeVisible();
  await expect(page.locator(".upgrade")).toHaveCount(0);

  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(search).toHaveValue("");
  await expect(page.getByText("Not on your list")).toHaveCount(0);
  await expect(page.locator(".upgrade")).toHaveCount(countBefore);
  expect(await page.locator(".upgrade > span").allTextContents()).toEqual(ranksBefore);
  expect(await page.evaluate(() => localStorage.getItem("wfa:character:us-smooth-pain"))).toBe(storedBefore);

  if (isMobile) {
    expect(page.viewportSize()).toEqual({ width: 390, height: 844 });
    await search.fill("balnazzar");
    await expect(page.locator(".upgrade", { hasText: "Book of the Dead" })).toBeVisible();
    await expectNoOverflow(page);
  }
});

test("leaving fullscreen clears the overlay", async ({ page }) => {
  await openArmory(page);
  await page.getByRole("button", { name: "Fullscreen", exact: true }).click();
  await expect(page.locator(".character-viewer")).toHaveClass(/is-fullscreen/);
  await expect(page.getByRole("button", { name: "Exit fullscreen", exact: true })).toBeVisible();
  const native = await page.evaluate(() => Boolean(document.fullscreenElement || (document as Document & { webkitFullscreenElement?: Element | null }).webkitFullscreenElement));
  if (native) await page.evaluate(() => document.exitFullscreen());
  else await page.keyboard.press("Escape");
  await expect(page.locator(".character-viewer")).not.toHaveClass(/is-fullscreen/);
  await expect(page.getByRole("button", { name: "Fullscreen", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Fullscreen", exact: true }).click();
  await expect(page.locator(".character-viewer")).toHaveClass(/is-fullscreen/);
  await page.keyboard.press("Escape");
  await expect(page.locator(".character-viewer")).not.toHaveClass(/is-fullscreen/);
  await expect(page.getByRole("button", { name: "Fullscreen", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Close fullscreen" })).toHaveCount(0);
});

test("fullscreen falls back to a closable overlay when element fullscreen is unavailable", async ({ page }) => {
  await page.addInitScript(() => {
    HTMLElement.prototype.requestFullscreen = () => Promise.reject(new Error("unsupported"));
  });
  await openArmory(page);
  await page.getByRole("button", { name: "Fullscreen", exact: true }).click();
  await expect(page.locator(".character-viewer")).toHaveClass(/is-fullscreen/);
  await expect(page.getByRole("button", { name: "Close fullscreen" })).toBeVisible();
  await page.getByRole("button", { name: "Close fullscreen" }).click();
  await expect(page.locator(".character-viewer")).not.toHaveClass(/is-fullscreen/);
  await expect(page.getByRole("button", { name: "Fullscreen" })).toBeVisible();
});

test("the character viewer shows a placeholder while the render loads and text if it fails", async ({ page }) => {
  await page.route("https://render.worldofwarcraft.com/**", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue();
  });
  await page.goto("./");
  await expect(page.getByRole("heading", { name: "Smooth Pain" })).toBeVisible();
  await expect(page.locator(".character-placeholder")).toBeVisible();
  await expect(page.getByText("Loading character")).toBeVisible();
  await expect(page.locator(".character-fallback")).toBeVisible();
  await expect(page.locator(".character-viewer")).toHaveAttribute("data-load-state", "ready");

  await page.unroute("https://render.worldofwarcraft.com/**");
  await page.route("https://render.worldofwarcraft.com/**", (route) => route.abort());
  await page.route("**/icons/silhouette.svg", (route) => route.abort());
  await page.reload();
  await expect(page.getByRole("heading", { name: "Smooth Pain" })).toBeVisible();
  await expect(page.getByText("Character image unavailable")).toBeVisible();
  await expect(page.locator(".character-placeholder svg")).toBeVisible();
  await expect(page.locator(".character-fallback")).toHaveCount(0);
});

test("a failed character render resets when switching to a character with a valid render", async ({ page }) => {
  await page.route("https://render.worldofwarcraft.com/**", (route) => route.abort());
  await openArmory(page);
  await expect(page.getByText("Character image unavailable")).toBeVisible();
  await page.unroute("https://render.worldofwarcraft.com/**");
  await page.getByLabel("Character switcher").selectOption({ label: "Shield Wall" });
  await expect(page.getByRole("heading", { name: "Shield Wall" })).toBeVisible();
  await expect(page.locator(".character-viewer")).toHaveAttribute("data-load-state", "ready");
  await expect(page.locator(".character-fallback")).toHaveAttribute("alt", "Shield Wall, Troll Warlock");
  await expect(page.locator(".character-fallback")).toBeVisible();
});

test("panning cannot move the character completely off the stage", async ({ page }) => {
  await openArmory(page);
  const stage = page.locator(".character-stage");
  await stage.scrollIntoViewIfNeeded();
  for (const zoomClicks of [0, 4, 8]) {
    await page.getByRole("button", { name: "Reset view" }).click();
    for (let click = 0; click < zoomClicks; click += 1) await page.getByRole("button", { name: "Zoom in" }).click();
    const rest = await measureVisibleCharacter(page);
    const box = await stage.boundingBox();
    expect(box).toBeTruthy();
    const startX = (box?.x ?? 0) + (box?.width ?? 0) / 2;
    const startY = (box?.y ?? 0) + (box?.height ?? 0) / 2;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + 3904, startY + 3904, { steps: 12 });
    await page.mouse.up();
    const panned = await measureVisibleCharacter(page);
    expect(panned.visibleWidth).toBeGreaterThanOrEqual(Math.min(panned.stageWidth, rest.width * 0.3) - 2);
    expect(panned.visibleHeight).toBeGreaterThanOrEqual(Math.min(panned.stageHeight, rest.height * 0.3) - 2);
  }
});

test("blocked item icons fall back once", async ({ page }) => {
  let iconRequests = 0;
  await page.route("**/icons/**", (route) => {
    iconRequests += 1;
    return route.abort();
  });
  await openArmory(page);
  await page.waitForTimeout(1500);
  expect(iconRequests).toBeLessThan(80);
  await openUpgrades(page);
  await page.waitForTimeout(1000);
  expect(iconRequests).toBeLessThan(120);
});

test("the default character view keeps the whole render inside the stage", async ({ page, isMobile }) => {
  const viewports = isMobile ? [{ width: 390, height: 844 }] : [{ width: 1440, height: 900 }, { width: 1024, height: 768 }];
  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    await openArmory(page);
    await expect(page.locator(".character-viewer")).toHaveAttribute("data-scale", "1.00");
    await expectCharacterFillsStage(page);
    if (isMobile) {
      const box = await page.locator(".character-stage").boundingBox();
      expect(box?.width ?? 0).toBeGreaterThan(280);
      await expectNoOverflow(page);
    }
    await page.getByRole("button", { name: "Fullscreen", exact: true }).click();
    await expect(page.locator(".character-viewer")).toHaveClass(/is-fullscreen/);
    await expectCharacterFillsStage(page);
    await page.keyboard.press("Escape");
    await expect(page.locator(".character-viewer")).not.toHaveClass(/is-fullscreen/);
  }
});

test("the armory does not request the Wowhead model viewer", async ({ page }) => {
  const modelRequests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("wow.zamimg.com/modelviewer")) modelRequests.push(request.url());
  });
  await openArmory(page);
  await page.waitForTimeout(800);
  expect(modelRequests).toEqual([]);
});

test("the character stage supports keyboard pan and zoom", async ({ page }) => {
  await openArmory(page);
  const stage = page.getByRole("application", { name: "Smooth Pain, Troll Warlock" });
  await stage.focus();
  await page.keyboard.press("+");
  await expect(page.locator(".character-viewer")).not.toHaveAttribute("data-scale", "1.00");
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".character-viewer")).not.toHaveAttribute("data-pan-x", "0");
  await page.getByRole("button", { name: "Zoom out" }).click();
  await page.getByRole("button", { name: "Reset view" }).click();
  await expect(page.locator(".character-viewer")).toHaveAttribute("data-scale", "1.00");
  await expect(page.locator(".character-viewer")).toHaveAttribute("data-pan-x", "0");
  await page.getByRole("button", { name: "Zoom in" }).click();
  await expect(page.locator(".character-viewer")).not.toHaveAttribute("data-scale", "1.00");
});

test("filtering the priority list closes a tooltip whose row disappeared", async ({ page, isMobile }) => {
  await openArmory(page);
  await openUpgrades(page);
  const search = page.getByLabel("Search priority list");
  await search.fill("Omokk");
  const icon = page.getByRole("button", { name: "Skyshroud Leggings" });
  if (isMobile) await icon.tap();
  else await icon.focus();
  await expect(page.getByRole("dialog", { name: "Skyshroud Leggings" })).toBeVisible();
  await search.fill("zzzz");
  await expect(page.getByRole("dialog", { name: "Skyshroud Leggings" })).toHaveCount(0);
  await expect(page.getByText("Not on your list", { exact: true })).toBeVisible();
});

test("an empty filtered priority list shows that nothing matches", async ({ page }) => {
  await openArmory(page);
  await openUpgrades(page);
  await page.getByLabel("Search priority list").fill("Hand");
  await page.getByLabel("Slot").selectOption("head");
  await expect(page.locator(".upgrade")).toHaveCount(0);
  await expect(page.getByText("Not on your list", { exact: true })).toBeVisible();
});
