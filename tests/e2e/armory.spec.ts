import { expect, test } from "@playwright/test";
import { compare } from "../../src/shared/domain/compare";
import type { CharacterDetail, ItemDef, ItemSet, StatProfile } from "../../src/shared/types";

async function openArmory(page: import("@playwright/test").Page) {
  await page.goto("/");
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
  await page.goto("/");
  await expect(page.getByLabel("Access key")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Admin keys" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Sign out" })).toHaveCount(0);
  const switcher = page.getByLabel("Character switcher");
  await expect(switcher).toBeVisible();
  await expect(switcher.locator("option").first()).toHaveText("Smooth Pain");
  await expect(page.getByRole("heading", { name: "Smooth Pain" })).toBeVisible();
  expect(page.url()).toContain("#/c/");
  if (isMobile) {
    const box = await switcher.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(box?.width ?? 0).toBeGreaterThan(300);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  }
});

test("adding a character puts it in the dropdown", async ({ page }) => {
  await openArmory(page);
  await page.evaluate(async () => {
    const listed = await fetch("/api/characters", { credentials: "same-origin" });
    const characters = ((await listed.json()) as { characters: { id: string }[] }).characters;
    for (const character of characters.slice(1)) {
      const detail = await fetch(`/api/characters/${character.id}`, { credentials: "same-origin" });
      const revision = ((await detail.json()) as { character: { revision: number } }).character.revision;
      await fetch(`/api/characters/${character.id}`, {
        method: "DELETE",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ revision }),
      });
    }
  });
  await page.reload();
  await openArmory(page);
  await page.getByLabel("Name or armory URL").fill("Shield Wall");
  await page.getByRole("button", { name: "Preview" }).click();
  await expect(page.getByRole("button", { name: "Save character" })).toBeVisible();
  await page.getByRole("button", { name: "Save character" }).click();
  const switcher = page.getByLabel("Character switcher");
  await expect(switcher.locator("option")).toHaveCount(2);
  const smooth = await switcher.locator("option").first().getAttribute("value");
  await expect(switcher).not.toHaveValue(smooth!);
  const selected = await switcher.inputValue();
  expect(selected).toBeTruthy();
  expect(selected).not.toBe(smooth);
  await page.getByLabel("Rename").fill("Shield Wall");
  await page.getByRole("button", { name: "Save name" }).click();
  await expect(switcher.locator("option", { hasText: "Shield Wall" })).toHaveCount(1);
  await switcher.selectOption({ label: "Smooth Pain" });
  await expect(page.getByRole("heading", { name: "Smooth Pain" })).toBeVisible();
  await switcher.selectOption({ label: "Shield Wall" });
  await expect(page.getByRole("heading", { name: "Shield Wall" })).toBeVisible();
  await expect(page.getByLabel("Rename")).toHaveValue("Shield Wall");
});

test("a character link opens that character and the last pick is remembered", async ({ page }) => {
  await openArmory(page);
  const created = await page.getByLabel("Character switcher").locator("option", { hasText: "Shield Wall" }).getAttribute("value");
  expect(created).toBeTruthy();
  await page.goto(`/#/c/${created}`);
  await expect(page.getByRole("heading", { name: "Shield Wall" })).toBeVisible();
  await expect(page.getByLabel("Character switcher")).toHaveValue(created!);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Shield Wall" })).toBeVisible();
  await expect(page.getByLabel("Character switcher")).toHaveValue(created!);
  const smooth = await page.getByLabel("Character switcher").locator("option").first().getAttribute("value");
  await page.getByLabel("Character switcher").selectOption(smooth!);
  await expect(page.getByRole("heading", { name: "Smooth Pain" })).toBeVisible();
});

test("admin sees Smooth Pain paperdoll, header, and upgrades", async ({ page }) => {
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
  await expect(page.getByText("Skyshroud Leggings")).toBeVisible();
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
  await page.goto("/#invite=%E0%A4%A");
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
  test.setTimeout(180000);
  await openArmory(page);
  for (const viewport of [{ width: 1440, height: 900 }, { width: 1024, height: 768 }, { width: 861, height: 700 }]) {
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

test("weight saves stay ordered when leaving settings immediately", async ({ page }) => {
  await openArmory(page);
  let release: (() => void) | undefined;
  let held = false;
  await page.route("**/api/characters/*/settings", async (route) => {
    if (route.request().method() === "PATCH" && !held) {
      held = true;
      await new Promise<void>((resolve) => { release = resolve; });
    }
    await route.continue();
  });
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByLabel("Stamina").fill("9");
  await page.getByRole("button", { name: "Save weights" }).click();
  await page.getByRole("button", { name: "Armory" }).click();
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByLabel("Stamina")).toHaveValue("9");
  await page.getByLabel("Stamina").fill("8");
  release?.();
  await page.waitForTimeout(300);
  await expect(page.getByLabel("Stamina")).toHaveValue("8");
  await page.getByRole("button", { name: "Save weights" }).click();
  await expect(page.getByLabel("Stamina")).toHaveValue("8");
  await page.getByRole("button", { name: "Armory" }).click();
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByLabel("Stamina")).toHaveValue("8");
});

test("a data-only stat profile appears in settings", async ({ page }) => {
  await openArmory(page);
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByLabel("Stat profile")).toBeEnabled();
  await expect(page.getByLabel("Stat profile")).toContainText("Affliction probe");
  if (await page.getByLabel("Stat profile").inputValue()) {
    const cleared = page.waitForResponse((response) => response.url().includes("/settings") && response.request().method() === "PATCH");
    await page.getByLabel("Stat profile").selectOption("");
    expect((await cleared).status()).toBe(200);
  }
  await page.getByRole("button", { name: "Reset settings" }).click();
  await expect(page.getByLabel("Stamina")).toHaveValue("0.25");
  const profileSaved = page.waitForResponse((response) => response.url().includes("/settings") && response.request().method() === "PATCH");
  await page.getByLabel("Stat profile").selectOption("warlock-affliction-probe");
  expect((await profileSaved).status()).toBe(200);
  await expect(page.getByLabel("Stat profile")).toHaveValue("warlock-affliction-probe");
  const id = await page.getByLabel("Character switcher").inputValue();
  const packed = await (await page.request.get(`/api/characters/${id}`)).json() as { character: CharacterDetail; items: Record<string, ItemDef>; sets: ItemSet[] };
  const candidate = ((await (await page.request.get("/api/items/13170")).json()) as { item: ItemDef }).item;
  const profiles = ((await (await page.request.get("/api/profiles")).json()) as { profiles: StatProfile[] }).profiles;
  const probe = profiles.find((profile) => profile.id === "warlock-affliction-probe");
  expect(probe?.weights.stamina).toBe(50);
  const expected = compare(candidate, {
    gear: packed.character.gear,
    items: { ...packed.items, "13170": candidate },
    sets: packed.sets,
    weights: probe!.weights,
    classId: packed.character.classId,
    level: packed.character.level,
    faction: packed.character.character.faction,
    options: { includeSets: true, includeEnchants: false },
  }).scoreDelta;
  const wrong = compare(candidate, {
    gear: packed.character.gear,
    items: { ...packed.items, "13170": candidate },
    sets: packed.sets,
    weights: { ...probe!.weights, stamina: 1 },
    classId: packed.character.classId,
    level: packed.character.level,
    faction: packed.character.character.faction,
    options: { includeSets: true, includeEnchants: false },
  }).scoreDelta;
  expect(expected).not.toBe(wrong);
  await page.getByRole("button", { name: "Armory" }).click();
  await openUpgrades(page);
  const row = page.locator(".upgrade").filter({ hasText: "Skyshroud Leggings" });
  const label = `Score ${expected > 0 ? "+" : "−"}${Math.abs(expected)}`;
  await expect(row.getByText(label, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByLabel("Stat profile")).toBeEnabled();
  const profileCleared = page.waitForResponse((response) => response.url().includes("/settings") && response.request().method() === "PATCH");
  await page.getByLabel("Stat profile").selectOption("");
  expect((await profileCleared).status()).toBe(200);
  await page.getByRole("button", { name: "Reset settings" }).click();
  await expect(page.getByLabel("Stamina")).toHaveValue("0.25");
});

test("a stale settings reload does not overwrite a newer weight save", async ({ page }) => {
  await openArmory(page);
  let release: (() => void) | undefined;
  let held = false;
  await page.route("**/api/characters/*/settings", async (route) => {
    if (route.request().method() === "GET" && !held) {
      held = true;
      await new Promise<void>((resolve) => { release = resolve; });
    }
    await route.continue();
  });
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByLabel("Stamina")).toBeEnabled();
  await page.getByLabel("Stamina").fill("71");
  const saved = page.waitForResponse((response) => response.url().includes("/settings") && response.request().method() === "PATCH");
  await page.getByRole("button", { name: "Save weights" }).click();
  expect((await saved).status()).toBe(200);
  release?.();
  await expect(page.getByLabel("Stamina")).toHaveValue("71");
  await page.getByLabel("Stamina").fill("72");
  const again = page.waitForResponse((response) => response.url().includes("/settings") && response.request().method() === "PATCH");
  await page.getByRole("button", { name: "Save weights" }).click();
  expect((await again).status()).toBe(200);
  await expect(page.getByLabel("Stamina")).toHaveValue("72");
  await page.getByRole("button", { name: "Reset settings" }).click();
  await expect(page.getByLabel("Stamina")).not.toHaveValue("72");
});

test("character settings stay disabled until the character loads", async ({ page }) => {
  await openArmory(page);
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByLabel("Stat profile")).toBeEnabled();
  await page.route("**/api/characters/*", async (route) => {
    if (route.request().method() === "GET") await new Promise((resolve) => setTimeout(resolve, 1200));
    await route.continue();
  });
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
  const created = await page.evaluate(async () => {
    const listed = await fetch("/api/characters", { credentials: "same-origin" });
    const existing = ((await listed.json()) as { characters: { id: string; displayName: string }[] }).characters.find((character) => character.displayName === "Shield Wall");
    if (existing) return existing.id;
    const response = await fetch("/api/characters", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Shield Wall", region: "us" }),
    });
    const body = await response.json() as { character: { id: string; revision: number } };
    await fetch(`/api/characters/${body.character.id}`, {
      method: "PATCH",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ revision: body.character.revision, displayName: "Shield Wall" }),
    });
    return body.character.id;
  });
  await page.reload();
  await page.getByLabel("Character switcher").selectOption(created);
  await expect(page.getByLabel("Character switcher")).toHaveValue(created);
  await expect(page.getByRole("heading", { name: "Shield Wall" })).toBeVisible();
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  expect(page.url()).toContain(`#/settings/${created}`);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await expect(page.getByLabel("Character switcher")).toHaveValue(created);
  const smooth = await page.getByLabel("Character switcher").locator("option").first().getAttribute("value");
  await page.getByLabel("Character switcher").selectOption(smooth!);
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await expect(page.getByLabel("Character switcher")).toHaveValue(smooth!);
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
  if (await switcher.locator("option").count() < 2) {
    await page.getByLabel("Name or armory URL").fill("Shield Wall");
    await page.getByRole("button", { name: "Preview" }).click();
    await page.getByRole("button", { name: "Save character" }).click();
    await expect(switcher.locator("option")).toHaveCount(2);
  }
  const smooth = await switcher.locator("option").first().getAttribute("value");
  const other = await switcher.locator("option").nth(1).getAttribute("value");
  await page.getByRole("button", { name: "Settings" }).click();
  await page.evaluate(async (id) => {
    const current = await fetch(`/api/characters/${id}/settings`, { credentials: "same-origin" });
    const revision = ((await current.json()) as { revision: number }).revision;
    const saved = await fetch(`/api/characters/${id}/settings`, {
      method: "PATCH",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ revision, weightOverrides: { stamina: 5 } }),
    });
    if (!saved.ok) throw new Error(`Could not seed weights: ${saved.status}`);
  }, other!);
  await switcher.selectOption(smooth!);
  await expect(page.getByLabel("Stamina")).toBeVisible();
  await page.getByLabel("Stamina").fill("99");
  await switcher.selectOption(other!);
  await expect(page).toHaveURL(new RegExp(`#/settings/${other}$`));
  await expect(page.getByLabel("Stamina")).toHaveValue("5");
  await page.getByRole("button", { name: "Save weights" }).click();
  const saved = await page.evaluate(async (id) => {
    const response = await fetch(`/api/characters/${id}/settings`, { credentials: "same-origin" });
    return ((await response.json()) as { settings: { weightOverrides: Record<string, number> } }).settings.weightOverrides;
  }, other!);
  expect(saved.stamina).toBe(5);
  const smoothSaved = await page.evaluate(async (id) => {
    const response = await fetch(`/api/characters/${id}/settings`, { credentials: "same-origin" });
    return ((await response.json()) as { settings: { weightOverrides: Record<string, number> } }).settings.weightOverrides;
  }, smooth!);
  expect(smoothSaved.stamina).not.toBe(99);
});

test("an invalid character link falls back quietly", async ({ page }) => {
  await page.goto("/#/c/-");
  await expect(page.getByRole("heading", { name: "Smooth Pain" })).toBeVisible();
  await expect(page.getByRole("status")).toHaveCount(0);
  await expect(page.getByText("Character not found")).toHaveCount(0);
  await expect(page.getByText("The server could not complete the request")).toHaveCount(0);
  const smooth = await page.getByLabel("Character switcher").locator("option").first().getAttribute("value");
  await expect(page).toHaveURL(new RegExp(`#/c/${smooth}$`));
  await page.goto(`/#/c/${smooth}ffff`);
  await expect(page.getByRole("heading", { name: "Smooth Pain" })).toBeVisible();
  await expect(page).not.toHaveURL(new RegExp(`${smooth}ffff`));
  await expect(page).toHaveURL(/#\/c\/[0-9a-f-]{36}$/);
});

test("Back returns to the previous dropdown character", async ({ page }) => {
  await openArmory(page);
  const switcher = page.getByLabel("Character switcher");
  if (await switcher.locator("option").count() < 2) {
    await page.getByLabel("Name or armory URL").fill("Shield Wall");
    await page.getByRole("button", { name: "Preview" }).click();
    await page.getByRole("button", { name: "Save character" }).click();
    await expect(switcher.locator("option")).toHaveCount(2);
  }
  const smooth = await switcher.locator("option").first().getAttribute("value");
  await switcher.selectOption(smooth!);
  await expect(page).toHaveURL(new RegExp(`#/c/${smooth}$`));
  await expect(page.getByRole("heading", { name: "Smooth Pain" })).toBeVisible();
  const other = await switcher.locator("option").nth(1).getAttribute("value");
  await switcher.selectOption(other!);
  await expect(page).toHaveURL(new RegExp(`#/c/${other}$`));
  await expect(switcher).toHaveValue(other!);
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`#/c/${smooth}$`));
  await expect(switcher).toHaveValue(smooth!);
  await expect(page.getByRole("heading", { name: "Smooth Pain" })).toBeVisible();
});

test("a non-Blizzard URL shows Invalid armory URL", async ({ page }) => {
  await openArmory(page);
  await page.getByLabel("Name or armory URL").fill("https://example.com/not-an-armory");
  await page.getByRole("button", { name: "Preview" }).click();
  await expect(page.getByRole("alert")).toHaveText("Invalid armory URL");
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

test("upgrade edits persist across a fresh session", async ({ page, browser }) => {
  await openArmory(page);
  await openUpgrades(page);
  await page.getByRole("button", { name: "Edit list" }).click();
  const hats = page.getByRole("button", { name: "Crimson Felt Hat" });
  const before = await hats.count();
  await page.getByLabel("Add item by ID, URL, or name").fill("18727");
  await page.getByRole("button", { name: "Add item" }).click();
  await expect(hats).toHaveCount(before + 1);
  const context = await browser.newContext();
  const fresh = await context.newPage();
  await fresh.goto("/");
  await expect(fresh.getByRole("heading", { name: "Smooth Pain" })).toBeVisible();
  const tab = fresh.getByRole("button", { name: "Upgrades" });
  if (await tab.isVisible()) await tab.click();
  await expect(fresh.getByRole("button", { name: "Crimson Felt Hat" }).first()).toBeVisible();
  await context.close();
});
