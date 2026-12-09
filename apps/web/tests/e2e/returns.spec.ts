import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { expectAppUrl } from "./navigation";

test.beforeEach(async ({ page }) => {
  await page.context().clearCookies({ name: "atlas_session" });
});

test("explains the synthetic price, FX, fee, and external-flow bridge accessibly", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/realms\/atlas\/protocol\/openid-connect\/auth/);
  await page.getByLabel(/username or email/i).fill("atlas-investor");
  await page.getByRole("textbox", { name: "Password" }).fill("atlas-investor-demo");
  await page.getByRole("button", { name: "Sign In" }).click();
  await expectAppUrl(page, /\/portfolios$/);

  await page.getByLabel("Portfolio name").fill(`Return explanation ${Date.now()}`);
  await page.getByRole("button", { name: "Create a portfolio" }).click();
  await expect(page.getByRole("heading", { name: /Return explanation/ })).toBeVisible();
  await page.getByRole("link", { name: "Explain returns", exact: true }).click();

  const attribution = page.getByRole("table", { name: "Return attribution components and evidence" });
  await expect(attribution).toBeVisible();
  await expect(attribution.getByRole("row", { name: /Price effect/ })).toContainText("50.00");
  await expect(attribution.getByRole("row", { name: /FX effect/ })).toContainText("22.00");
  await expect(attribution.getByRole("row", { name: /Fees/ })).toContainText("-R$2.00");
  await expect(attribution.getByRole("row", { name: /Investment gain/ })).toContainText("70.00");
  await expect(page.getByText(/period_end/)).toBeVisible();
  await expect(page.getByText(/changes portfolio value but is excluded from investment gain/)).toBeVisible();
  await expect(page.getByText(/When required FX data is missing/)).toBeVisible();
  await expect(page.getByText(/missing_start_fx/)).toBeVisible();
  await expect(page.getByText(/USD\/BRL 5\.0000000000 and 5\.4400000000 mean BRL per USD/)).toBeVisible();

  await page.getByRole("link", { name: "Reconciliation", exact: true }).click();
  await expect(page.getByRole("link", { name: "Explain returns", exact: true })).toBeVisible();

  await page.getByRole("link", { name: "Explain returns", exact: true }).click();
  await page.setViewportSize({ width: 320, height: 812 });
  await expect.poll(async () => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  const accessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(accessibility.violations).toEqual([]);
});
