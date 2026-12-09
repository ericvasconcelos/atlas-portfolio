import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.context().clearCookies({ name: "atlas_session" });
});
import { expectAppUrl } from "./navigation";

test("runs, rejects, and repeats a frozen trade without changing the ledger", async ({ page }) => {
  const simulationSnapshotAt = "2026-12-07T21:00:00Z";
  await page.clock.install({ time: new Date(simulationSnapshotAt) });
  await page.route("**/api/v1/portfolios/*/entries", async (route) => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }

    const payload = route.request().postDataJSON() as Record<string, unknown>;
    await route.continue({
      postData: JSON.stringify({ ...payload, effective_at: "2026-12-07T20:00:00Z" }),
    });
  });

  const openMobileNavigation = async () => {
    await page.getByRole("button", { name: "Open navigation menu" }).click();
    await expect(page.getByRole("dialog", { name: "Portfolio navigation" })).toBeVisible();
  };

  await page.goto("/");
  await page.getByRole("link", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/realms\/atlas\/protocol\/openid-connect\/auth/);
  await page.getByLabel(/username or email/i).fill("atlas-investor");
  await page.getByRole("textbox", { name: "Password" }).fill("atlas-investor-demo");
  await page.getByRole("button", { name: "Sign In" }).click();
  await expectAppUrl(page, /\/portfolios$/);

  await page.getByLabel("Portfolio name").fill(`Simulation ${Date.now()}`);
  await page.getByRole("button", { name: "Create a portfolio" }).click();
  await expect(page.getByRole("heading", { name: /^Simulation/ })).toBeVisible();
  await page.getByRole("link", { name: "Activity", exact: true }).click();
  await page.getByLabel("Amount", { exact: true }).fill("1000.00");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".success-message")).toContainText(/saved/i);

  await page.getByRole("link", { name: "Simulation", exact: true }).click();
  await expect(page.getByText("Cash balance: R$1,000.00")).toBeVisible();
  await page.getByLabel("Transaction type").selectOption("purchase");
  await page.getByLabel("Instrument").selectOption("ATLS");
  await page.getByLabel("Quantity").fill("1");
  await page.getByLabel("Fees").fill("2.00");
  await page.getByRole("button", { name: "Run simulation" }).click();
  await expect(page.getByText("The hypothetical trade passed the supported portfolio rules.")).toBeVisible({ timeout: 15000 });
  await expect(page.getByText("R$986.00")).toBeVisible();
  await expect(page.getByRole("row", { name: /ATLS/ })).toContainText("1.20240481%");

  await page.getByRole("button", { name: "Repeat with the same frozen inputs" }).click();
  await expect(page.getByText("The repeated run matches the earlier result for these frozen inputs.")).toBeVisible({ timeout: 15000 });

  await page.setViewportSize({ width: 320, height: 812 });
  await expect.poll(async () => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  const accessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(accessibility.violations).toEqual([]);

  await page.getByRole("button", { name: "Generate report" }).click();
  await expect(page).toHaveURL(/\/portfolios\/[^/]+\/reports\//);
  await expect(page.getByText("Report is ready to download.")).toBeVisible({ timeout: 15000 });
  await expect(page.getByText("simulation-v1")).toBeVisible();
  await expect(page.getByText(/Atlas fictional fixture v\d+/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Scenario report" })).not.toBeFocused();
  await page.setViewportSize({ width: 320, height: 812 });
  await expect.poll(async () => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  const reportAccessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(reportAccessibility.violations).toEqual([]);
  const [reportDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download JSON report" }).click(),
  ]);
  expect(reportDownload.suggestedFilename()).toMatch(/^atlas-scenario-report-.*\.json$/);
  const reportArtifact = JSON.parse(await readFile((await reportDownload.path())!, "utf8")) as { report_type: string; manifest: { source_simulation_id: string }; manifest_sha256: string };
  expect(reportArtifact.report_type).toBe("simulation_scenario");
  expect(reportArtifact.manifest.source_simulation_id).toBeTruthy();
  await openMobileNavigation();
  await page.getByRole("link", { name: "Simulation", exact: true }).click();
  await expect(page).toHaveURL(/\/portfolios\/[^/]+\/simulation\/[^/]+$/);
  await expect(page.getByText("Cash balance: R$1,000.00")).toBeVisible();

  await page.getByLabel("Quantity").fill("100");
  await page.getByLabel("Fees").fill("0");
  await page.getByRole("button", { name: "Run simulation" }).click();
  await expect(page.getByText("Available cash does not cover the purchase value and explicit fees.")).toBeVisible({ timeout: 15000 });
  await expect(page.getByText("insufficient_cash")).toBeVisible();

  await openMobileNavigation();
  await page.getByRole("link", { name: "Activity", exact: true }).click();
  const ledgerRows = page.getByRole("table", { name: "All portfolio activity" }).getByRole("row");
  await expect(ledgerRows).toHaveCount(2);
  await expect(ledgerRows.nth(1)).toContainText("Deposit");
  await expect(ledgerRows.nth(1)).not.toContainText("Purchase");
});
