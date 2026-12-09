import { expect, test } from "@playwright/test";
import { expectAppUrl } from "./navigation";

test.beforeEach(async ({ page }) => {
  await page.context().clearCookies({ name: "atlas_session" });
});

test("reconciles a missing sale fee and keeps both runs", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/realms\/atlas\/protocol\/openid-connect\/auth/);
  await page.getByLabel(/username or email/i).fill("atlas-investor");
  await page.getByRole("textbox", { name: "Password" }).fill("atlas-investor-demo");
  await page.getByRole("button", { name: "Sign In" }).click();

  await expectAppUrl(page, /\/portfolios$/);
  const portfolioNameField = page.getByLabel("Portfolio name");
  await portfolioNameField.focus();
  await page.keyboard.press("Tab");
  await expect(page.locator("#portfolio-currency")).toBeFocused();

  const portfolioName = `Reconciliation ${Date.now()}`;
  await portfolioNameField.fill(portfolioName);
  await page.getByRole("button", { name: "Create a portfolio" }).click();
  await expect(page.getByRole("heading", { name: portfolioName })).toBeVisible();

  await page.getByRole("link", { name: "Activity", exact: true }).click();
  await page.getByLabel("Transaction type").selectOption("deposit");
  await page.getByLabel("Amount", { exact: true }).fill("200");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("table", { name: "All portfolio activity" })).toContainText("Deposit");

  await page.getByLabel("Transaction type").selectOption("purchase");
  await page.getByLabel("Instrument").selectOption("ATLS");
  await page.getByLabel("Quantity").fill("10");
  await page.getByLabel("Unit price").fill("10");
  await page.getByLabel("Fees").fill("2");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("table", { name: "All portfolio activity" })).toContainText("ATLS");

  await page.getByLabel("Transaction type").selectOption("sale");
  await page.getByLabel("Instrument").selectOption("ATLS");
  await page.getByLabel("Quantity").fill("4");
  await page.getByLabel("Unit price").fill("12");
  await page.getByLabel("Fees").fill("0");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("table", { name: "All portfolio activity" })).toContainText("ATLS");
  await page.getByRole("button", { name: "Save", exact: true }).focus();
  await page.keyboard.press("Tab");
  const activityRegion = page.getByRole("region", { name: "All portfolio activity" });
  await expect(activityRegion).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(activityRegion).toBeFocused();

  await page.getByRole("link", { name: "Reconciliation", exact: true }).click();
  await page.getByLabel("Statement balance").fill("145");
  await page.getByRole("button", { name: "Save reconciliation" }).click();
  await expect(page.locator(".reconciliation-history")).toContainText("1.00");
  await page.getByRole("button", { name: "Record missing fee" }).click();
  await expect(page.locator(".metric-grid")).toContainText("145.00");

  await page.getByLabel("Statement balance").fill("145");
  await page.getByRole("button", { name: "Save reconciliation" }).click();
  const differences = page.getByText(/Difference \(ledger minus statement\):/);
  await expect(differences).toHaveCount(2);
  await expect(page.locator(".reconciliation-history")).toContainText("0.00");
  const adjustmentLink = page.getByRole("link", { name: "View adjustment entry" });
  await expect(adjustmentLink).toBeVisible();
  await adjustmentLink.click();
  await expect(page).toHaveURL(/\/activity#entry-/);
  const adjustmentRow = page.locator("tr[id^='entry-']").filter({ hasText: "reconciliation" });
  await expect(adjustmentRow).toBeFocused();
  await page.getByRole("link", { name: "Overview", exact: true }).click();
  await expect(page.getByText(/217\.00/)).toBeVisible();
});

test("does not offer a fee adjustment for a negative cash difference", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/realms\/atlas\/protocol\/openid-connect\/auth/);
  await page.getByLabel(/username or email/i).fill("atlas-investor");
  await page.getByRole("textbox", { name: "Password" }).fill("atlas-investor-demo");
  await page.getByRole("button", { name: "Sign In" }).click();
  await expectAppUrl(page, /\/portfolios$/);

  const portfolioName = `Negative difference ${Date.now()}`;
  await page.getByLabel("Portfolio name").fill(portfolioName);
  await page.getByRole("button", { name: "Create a portfolio" }).click();
  await expect(page.getByRole("heading", { name: portfolioName })).toBeVisible();
  await page.getByRole("link", { name: "Activity", exact: true }).click();
  await page.getByLabel("Transaction type").selectOption("deposit");
  await page.getByLabel("Amount", { exact: true }).fill("50");
  await page.getByRole("button", { name: "Save", exact: true }).click();

  await page.getByRole("link", { name: "Reconciliation", exact: true }).click();
  await page.getByLabel("Statement balance").fill("60");
  await page.getByRole("button", { name: "Save reconciliation" }).click();
  await expect(page.getByText(/Difference \(ledger minus statement\): -R\$10\.00/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Record missing fee" })).toHaveCount(0);
});

test("hides a rejected adjustment until the user records a fresh comparison", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/realms\/atlas\/protocol\/openid-connect\/auth/);
  await page.getByLabel(/username or email/i).fill("atlas-investor");
  await page.getByRole("textbox", { name: "Password" }).fill("atlas-investor-demo");
  await page.getByRole("button", { name: "Sign In" }).click();
  await expectAppUrl(page, /\/portfolios$/);

  const portfolioName = `Stale adjustment ${Date.now()}`;
  await page.getByLabel("Portfolio name").fill(portfolioName);
  await page.getByRole("button", { name: "Create a portfolio" }).click();
  await expect(page.getByRole("heading", { name: portfolioName })).toBeVisible();
  await page.getByRole("link", { name: "Activity", exact: true }).click();
  await page.getByLabel("Amount", { exact: true }).fill("146");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("link", { name: "Reconciliation", exact: true }).click();
  await page.getByLabel("Statement balance").fill("145");
  await page.getByRole("button", { name: "Save reconciliation" }).click();
  await expect(page.getByRole("button", { name: "Record missing fee" })).toBeVisible();

  await page.getByRole("link", { name: "Activity", exact: true }).click();
  await page.getByLabel("Amount", { exact: true }).fill("1");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("link", { name: "Reconciliation", exact: true }).click();
  await expect(page.getByText("The portfolio changed since this comparison.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Record missing fee" })).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("The portfolio changed since this comparison.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Record missing fee" })).toHaveCount(0);

  await page.getByLabel("Statement balance").fill("146");
  await page.getByRole("button", { name: "Save reconciliation" }).click();
  await expect(page.getByRole("button", { name: "Record missing fee" })).toBeVisible();
});

test("shows stale-preview errors in English", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("lang", "en-US");
  await expect(page.locator("#locale")).toHaveCount(0);

  await page.getByRole("link", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/realms\/atlas\/protocol\/openid-connect\/auth/);
  await page.getByLabel(/username or email/i).fill("atlas-investor");
  await page.getByRole("textbox", { name: "Password" }).fill("atlas-investor-demo");
  await page.getByRole("button", { name: "Sign In" }).click();
  await expectAppUrl(page, /\/portfolios$/);

  await page.getByLabel("Portfolio name").fill(`Stale preview ${Date.now()}`);
  await page.getByRole("button", { name: "Create a portfolio" }).click();
  await expect(page.getByRole("heading", { name: /Stale preview/ })).toBeVisible();
  await page.getByRole("link", { name: "Imports", exact: true }).click();
  await page.getByLabel("CSV statement").setInputFiles({
    name: "statement.csv",
    mimeType: "text/csv",
    buffer: Buffer.from([
      "external_id,kind,currency,effective_at,amount,instrument,quantity,unit_price,fees",
      "demo-deposit,deposit,BRL,2026-12-01T12:00:00Z,50,,,,0",
    ].join("\n")),
  });
  await page.getByRole("button", { name: "Create preview" }).click();
  await expect(page.getByRole("button", { name: "Confirm import" })).toBeVisible();
  const batchUrl = page.url();

  await page.getByRole("link", { name: "Activity", exact: true }).click();
  await page.getByLabel("Transaction type").selectOption("deposit");
  await page.getByLabel("Amount", { exact: true }).fill("1");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.goto(batchUrl);
  await page.reload();
  await expect(page.getByRole("button", { name: "Confirm import" })).toBeVisible();
  await page.getByRole("button", { name: "Confirm import" }).click();
  await expect(page.locator(".error-message[role='alert']")).toContainText("The portfolio changed after this preview.");
});

test("reopens a reconciled portfolio with its history and balance", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/realms\/atlas\/protocol\/openid-connect\/auth/);
  await page.getByLabel(/username or email/i).fill("atlas-investor");
  await page.getByRole("textbox", { name: "Password" }).fill("atlas-investor-demo");
  await page.getByRole("button", { name: "Sign In" }).click();
  await expectAppUrl(page, /\/portfolios$/);

  const portfolioPicker = page.getByLabel("Choose a portfolio");
  await expect(portfolioPicker).toBeVisible();
  const names = await portfolioPicker.locator("option").allTextContents();
  const targetName = names.filter((name) => name.startsWith("Reconciliation ")).at(-1);
  expect(targetName).toBeTruthy();
  await portfolioPicker.selectOption({ label: targetName! });
  await expect(page.getByRole("heading", { name: targetName! })).toBeVisible();
  await expect(page.locator(".metric-grid")).toContainText("145.00");
  await expect(page.locator(".metric-grid")).toContainText("217.00");
  await page.getByRole("link", { name: "Reconciliation", exact: true }).click();
  await expect(page.getByText(/Difference \(ledger minus statement\):/)).toHaveCount(2);
});

test("creates a persistent BRL 200 deposit", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/realms\/atlas\/protocol\/openid-connect\/auth/);
  await page.getByLabel(/username or email/i).fill("atlas-investor");
  await page.getByRole("textbox", { name: "Password" }).fill("atlas-investor-demo");
  await page.getByRole("button", { name: "Sign In" }).click();
  await expectAppUrl(page, /\/portfolios$/);

  const portfolioName = "Persistent deposit " + Date.now();
  await page.getByLabel("Portfolio name").fill(portfolioName);
  await page.getByRole("button", { name: "Create a portfolio" }).click();
  await expect(page.getByRole("heading", { name: portfolioName })).toBeVisible();
  await page.getByRole("link", { name: "Activity", exact: true }).click();
  await page.getByLabel("Transaction type").selectOption("deposit");
  await page.getByLabel("Amount", { exact: true }).fill("200");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("table", { name: "All portfolio activity" })).toContainText("200.00");
});

test("reopens a persistent BRL 200 deposit", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/realms\/atlas\/protocol\/openid-connect\/auth/);
  await page.getByLabel(/username or email/i).fill("atlas-investor");
  await page.getByRole("textbox", { name: "Password" }).fill("atlas-investor-demo");
  await page.getByRole("button", { name: "Sign In" }).click();
  await expectAppUrl(page, /\/portfolios$/);

  const portfolioPicker = page.getByLabel("Choose a portfolio");
  await expect(portfolioPicker).toBeVisible();
  const names = await portfolioPicker.locator("option").allTextContents();
  const targetName = names.filter((name) => name.startsWith("Persistent deposit ")).at(-1);
  expect(targetName).toBeTruthy();
  await portfolioPicker.selectOption({ label: targetName! });
  await expect(page.getByRole("heading", { name: targetName! })).toBeVisible();
  await expect(page.locator(".metric-grid")).toContainText("200.00");
});
