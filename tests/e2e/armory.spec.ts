import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

function adminKey() {
  return readFileSync("test-results/e2e-key", "utf8").trim();
}

async function signIn(page: import("@playwright/test").Page) {
  await page.goto("/");
  await page.getByLabel("Access key").fill(adminKey());
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "Smooth Pain" })).toBeVisible();
}

async function openUpgrades(page: import("@playwright/test").Page) {
  const tab = page.getByRole("button", { name: "Upgrades" });
  if (await tab.isVisible()) await tab.click();
  await expect(page.getByRole("heading", { name: "Upgrades" })).toBeVisible();
}

test("signed-out page has no seed character data", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByLabel("Access key")).toBeVisible();
  await expect(page.getByText("Smooth Pain")).toHaveCount(0);
});

test("login shows the server error and accepts a pasted key with spaces", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Access key").fill("not-a-real-key");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("alert")).toHaveText("Invalid access key");
  await page.getByLabel("Access key").fill(`  ${adminKey()}  `);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "Smooth Pain" })).toBeVisible();
});

test("admin can create a friend key and the friend signs in to an empty space", async ({ page, browser }) => {
  await signIn(page);
  await page.getByRole("button", { name: "Admin keys" }).click();
  await page.getByLabel("Friend label").fill("Probe Friend");
  await page.getByRole("button", { name: "Create key" }).click();
  const secret = (await page.getByRole("dialog", { name: "New access key" }).locator("code").innerText()).trim();
  expect(secret.startsWith("wfa_")).toBe(true);
  const context = await browser.newContext();
  const friend = await context.newPage();
  await friend.goto("/");
  await friend.getByLabel("Access key").fill(secret);
  await friend.getByRole("button", { name: "Continue" }).click();
  await expect(friend.getByText("Add a character to start. Your space is private.")).toBeVisible();
  await expect(friend.getByText("Smooth Pain")).toHaveCount(0);
  await context.close();
});

test("admin sees Smooth Pain paperdoll, header, and upgrades", async ({ page }) => {
  await signIn(page);
  await expect(page.getByText("Level 60 Female Troll")).toBeVisible();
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
  await signIn(page);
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
    await expect(page.getByRole("dialog", { name: "Dreadmist Wraps" })).toContainText("Dreadmist Raiment (3/8)");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Trinket: Chained Essence of Eranikus" }).focus();
    await expect(page.getByRole("dialog", { name: "Chained Essence of Eranikus" })).toContainText("6 yard");
  }
});

test("settings persist and default mode does not load Wowhead", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  await signIn(page);
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByLabel("Compact mode").check();
  await page.getByRole("button", { name: "Armory" }).click();
  await page.reload();
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByLabel("Compact mode")).toBeChecked();
  expect(requests.some((url) => url.includes("wow.zamimg.com/js/tooltips.js"))).toBe(false);
});

test("upgrade edits persist across a fresh session", async ({ page, browser }) => {
  await signIn(page);
  await openUpgrades(page);
  await page.getByRole("button", { name: "Edit list" }).click();
  await page.getByLabel("Add item by ID, URL, or name").fill("18727");
  await page.getByRole("button", { name: "Add item" }).click();
  await expect(page.getByRole("button", { name: "Crimson Felt Hat" })).toBeVisible();
  const context = await browser.newContext();
  const fresh = await context.newPage();
  await fresh.goto("/");
  await fresh.getByLabel("Access key").fill(adminKey());
  await fresh.getByRole("button", { name: "Continue" }).click();
  await expect(fresh.getByRole("heading", { name: "Smooth Pain" })).toBeVisible();
  const tab = fresh.getByRole("button", { name: "Upgrades" });
  if (await tab.isVisible()) await tab.click();
  await expect(fresh.getByRole("button", { name: "Crimson Felt Hat" }).first()).toBeVisible();
  await context.close();
});
