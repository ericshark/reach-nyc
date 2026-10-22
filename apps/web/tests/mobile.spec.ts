import { expect, test } from "@playwright/test";
import { existsSync } from "node:fs";

test.skip(!existsSync(new URL("../public/data/nyc/manifest.json", import.meta.url)), "Requires the NYC data build.");

test("mobile bottom sheet resizes and keeps controls reachable", async ({ page }) => {
  await page.goto("/?m=walk");
  await expect(page.locator(".boot")).toHaveCount(0, { timeout: 60_000 });
  const panel = page.locator(".panel");
  await expect(panel).toHaveAttribute("data-sheet", "half");
  await page.getByRole("button", { name: "Resize panel" }).click();
  await expect(panel).toHaveAttribute("data-sheet", "full");
  await expect(page.getByRole("button", { name: "Transit" })).toBeVisible();
  const box = await panel.boundingBox();
  const viewport = page.viewportSize()!;
  expect(box!.width).toBeLessThanOrEqual(viewport.width);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
