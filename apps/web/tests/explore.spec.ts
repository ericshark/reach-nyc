import { expect, test, type Page } from "@playwright/test";
import { existsSync } from "node:fs";

test.skip(!existsSync(new URL("../public/data/nyc/manifest.json", import.meta.url)), "Run `npm run data:build` first: e2e tests use the real NYC data build.");
test.describe.configure({ mode: "serial" });

async function ready(page: Page) {
  await expect(page.locator(".boot")).toHaveCount(0, { timeout: 60_000 });
  await expect(page.locator(".status-line")).toContainText("Computed on your device", { timeout: 60_000 });
}

test("computes a transit field for the default origin and explains hovered points", async ({ page }) => {
  await page.goto("/");
  await ready(page);
  await expect(page.getByRole("combobox", { name: "Starting point" })).toHaveValue("Union Square");
  await expect(page.locator(".reach-area strong")).toContainText("sq mi");
  const groceries = page.locator(".essential", { hasText: "Groceries" }).locator("strong");
  expect(Number((await groceries.innerText()).replace(/,/g, ""))).toBeGreaterThan(50);
  await page.mouse.move(900, 450);
  await expect(page.locator(".hover-card")).toContainText("min");
});

test("search moves the origin and the URL captures the view", async ({ page }) => {
  await page.goto("/");
  await ready(page);
  const input = page.getByRole("combobox", { name: "Starting point" });
  await input.click();
  await input.fill("Park Slope");
  await expect(page.getByRole("option").first()).toContainText("Park Slope");
  await page.keyboard.press("Enter");
  await expect(input).toHaveValue(/Park Slope/);
  await expect(page).toHaveURL(/l=Park\+Slope/);
  await page.getByRole("button", { name: "Bike" }).click();
  await expect(page).toHaveURL(/m=bike/);
  await expect(page.locator(".status-line")).toContainText("Computed on your device");
});

test("a shared link reproduces mode, time limit and origin", async ({ page }) => {
  await page.goto("/?o=40.75800,-73.98550&l=Times+Square&m=walk&d=saturday&t=12:30&c=20");
  await ready(page);
  await expect(page.getByRole("combobox", { name: "Starting point" })).toHaveValue("Times Square");
  await expect(page.getByRole("button", { name: "Walk" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Saturday" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".reach-minutes")).toContainText("20");
});

test("places list opens a place with its route", async ({ page }) => {
  await page.goto("/?o=40.68570,-73.97840&l=Fort+Greene&m=walk&c=15");
  await ready(page);
  await page.locator(".place-row").first().click();
  await expect(page.locator(".place-card")).toBeVisible();
  await expect(page.locator(".place-card .journey-steps")).toContainText("Walk");
  await page.getByRole("button", { name: "Back to the list" }).click();
  await expect(page.locator(".place-card")).toHaveCount(0);
});

test("points outside New York City are reported, not computed", async ({ page }) => {
  await page.goto("/?o=40.74400,-74.03230&l=Hoboken&m=walk");
  await expect(page.locator(".toast")).toContainText("outside Reach's coverage", { timeout: 60_000 });
});

test("methodology discloses feeds and their status", async ({ page }) => {
  await page.goto("/methodology");
  await expect(page.getByRole("heading", { name: "How Reach works" })).toBeVisible();
  await expect(page.locator("table").filter({ hasText: "MTA New York City Transit subway" })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("PATH (Port Authority of NY & NJ)")).toBeVisible();
});
