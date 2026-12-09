import { expect, test, type Page } from "@playwright/test";
import { expectAppUrl } from "./navigation";

const partialCsv = [
  "external_id,kind,currency,effective_at,amount,instrument,quantity,unit_price,fees",
  "accepted-deposit,deposit,BRL,2026-12-04T12:00:00Z,50,,,,0",
  "invalid-deposit,deposit,BRL,2026-12-05T12:00:00Z,,,,,0",
].join("\n");

const previewCsv = [
  "external_id,kind,currency,effective_at,amount,instrument,quantity,unit_price,fees",
  "preview-deposit,deposit,BRL,2026-12-06T12:00:00Z,25,,,,0",
].join("\n");

async function signIn(page: Page, allowExistingKeycloakSession = false) {
  await page.goto("/");
  await page.getByRole("link", { name: "Sign in" }).click();
  const username = page.getByLabel(/username or email/i);
  if (allowExistingKeycloakSession) {
    await page.waitForURL((url) => url.pathname.startsWith("/realms/atlas/") || url.pathname === "/portfolios", { timeout: 10000 });
  } else {
    await expect(page).toHaveURL(/\/realms\/atlas\/protocol\/openid-connect\/auth/);
  }
  if (new URL(page.url()).pathname.startsWith("/realms/atlas/")) {
    await username.waitFor({ state: "visible", timeout: 10000 });
    await username.fill("atlas-investor");
    await page.getByRole("textbox", { name: "Password" }).fill("atlas-investor-demo");
    await page.getByRole("button", { name: "Sign In" }).click();
  }
  await expectAppUrl(page, /\/portfolios$/);
}

async function uploadCsv(page: Page, content: string, filename: string) {
  await page.getByLabel("CSV statement").setInputFiles({
    name: filename,
    mimeType: "text/csv",
    buffer: Buffer.from(content),
  });
  await page.getByRole("button", { name: "Create preview" }).click();
  await expect(page).toHaveURL(/\/imports\/[a-f0-9]+$/);
}

test("reopens preview and partial import batches from history after a new session", async ({ page }) => {
  await page.context().clearCookies({ name: "atlas_session" });
  await page.route("**/api/auth/logout", async (route) => {
    await route.fulfill({
      json: { logged_out: true },
      headers: { "set-cookie": "atlas_session=; Path=/; Max-Age=0; SameSite=Lax" },
    });
  });
  await signIn(page);
  const portfolioName = `Import history ${Date.now()}`;
  await page.getByLabel("Portfolio name").fill(portfolioName);
  await page.getByRole("button", { name: "Create a portfolio" }).click();
  await expect(page.getByRole("heading", { name: portfolioName })).toBeVisible();
  const portfolioId = new URL(page.url()).pathname.split("/")[2];
  await page.getByRole("link", { name: "Imports", exact: true }).click();

  await uploadCsv(page, partialCsv, "partial-import.csv");
  await expect(page.getByText("Amount is required")).toBeVisible();
  await page.getByRole("button", { name: "Confirm import" }).click();
  await expect(page.locator(".import-state")).toContainText("Partially completed", { timeout: 30000 });
  const partialBatchUrl = page.url();

  await page.getByRole("link", { name: "Upload another CSV" }).click();
  await uploadCsv(page, previewCsv, "preview-import.csv");
  await expect(page.getByRole("button", { name: "Confirm import" })).toBeVisible();
  const previewBatchUrl = page.url();

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();
  await signIn(page, true);

  await page.getByLabel("Choose a portfolio").selectOption(portfolioId);
  await expect(page.getByRole("heading", { name: portfolioName })).toBeVisible();
  await page.getByRole("link", { name: "Imports", exact: true }).click();
  const history = page.getByRole("list").filter({ has: page.getByRole("link", { name: "Open import" }).first() });
  await expect(history).toContainText("Preview");
  await expect(history).toContainText("Partially completed");
  await page.screenshot({ path: "test-results/stage-5-import-history-desktop.png", fullPage: true });
  await page.setViewportSize({ width: 320, height: 900 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.screenshot({ path: "test-results/stage-5-import-history-mobile.png", fullPage: true });

  await history.getByRole("link", { name: "Open import" }).first().click();
  await expect(page).toHaveURL(previewBatchUrl);
  await expect(page.getByRole("button", { name: "Confirm import" })).toBeVisible();
  await page.getByRole("link", { name: "Upload another CSV" }).click();
  const partialSummary = page.locator(".import-history-list li").filter({ hasText: "Partially completed" });
  await partialSummary.getByRole("link", { name: "Open import" }).click();
  await expect(page).toHaveURL(partialBatchUrl);
  await expect(page.locator(".import-state")).toContainText("Partially completed");
  await expect(page.locator(".import-summary")).toContainText("Accepted: 1");
  await expect(page.locator(".import-summary")).toContainText("Rejected: 1");
});
