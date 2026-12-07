import { expect, test } from "@playwright/test";

test("reconciles a missing sale fee and keeps both runs", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/localhost:8080/);
  await page.getByLabel(/username or email/i).fill("atlas-investor");
  await page.getByRole("textbox", { name: "Password" }).fill("atlas-investor-demo");
  await page.getByRole("button", { name: "Sign In" }).click();

  await expect(page).toHaveURL("http://localhost:3000/");
  const portfolioNameField = page.getByLabel("Portfolio name");
  await portfolioNameField.focus();
  await page.keyboard.press("Tab");
  await expect(page.locator("#portfolio-currency")).toBeFocused();

  const portfolioName = `Reconciliation ${Date.now()}`;
  await portfolioNameField.fill(portfolioName);
  await page.getByRole("button", { name: "Create a portfolio" }).click();
  await expect(page.getByRole("heading", { name: portfolioName })).toBeVisible();

  await page.getByLabel("Transaction type").selectOption("deposit");
  await page.getByLabel("Amount", { exact: true }).fill("200");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".entry-list")).toContainText("deposit");

  await page.getByLabel("Transaction type").selectOption("purchase");
  await page.getByLabel("Instrument").selectOption("ATLS");
  await page.getByLabel("Quantity").fill("10");
  await page.getByLabel("Unit price").fill("10");
  await page.getByLabel("Fees").fill("2");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".entry-list")).toContainText("purchase ATLS");

  await page.getByLabel("Transaction type").selectOption("sale");
  await page.getByLabel("Instrument").selectOption("ATLS");
  await page.getByLabel("Quantity").fill("4");
  await page.getByLabel("Unit price").fill("12");
  await page.getByLabel("Fees").fill("0");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".entry-list")).toContainText("sale ATLS");
  const positionsRegion = page.getByRole("region", { name: "Portfolio positions and price evidence" });
  await page.getByRole("button", { name: "Save", exact: true }).focus();
  await page.keyboard.press("Tab");
  await expect(positionsRegion).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(positionsRegion).toBeFocused();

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
  await expect(page.getByText(/217\.00/)).toBeVisible();
});

test("shows stale-preview errors in English", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("lang", "en-US");
  await expect(page.locator("#locale")).toHaveCount(0);

  await page.getByRole("link", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/localhost:8080/);
  await page.getByLabel(/username or email/i).fill("atlas-investor");
  await page.getByRole("textbox", { name: "Password" }).fill("atlas-investor-demo");
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page).toHaveURL("http://localhost:3000/");

  await page.getByLabel("Portfolio name").fill(`Stale preview ${Date.now()}`);
  await page.getByRole("button", { name: "Create a portfolio" }).click();
  await expect(page.getByRole("status").filter({ hasText: /Portfolio data loaded: Stale preview/ })).toBeVisible();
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

  await page.getByLabel("Transaction type").selectOption("deposit");
  await page.getByLabel("Amount", { exact: true }).fill("1");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("button", { name: "Confirm import" }).click();
  await expect(page.locator(".error-message[role='alert']")).toContainText("The portfolio changed after this preview.");
});

test("reopens a reconciled portfolio with its history and balance", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/localhost:8080/);
  await page.getByLabel(/username or email/i).fill("atlas-investor");
  await page.getByRole("textbox", { name: "Password" }).fill("atlas-investor-demo");
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page).toHaveURL("http://localhost:3000/");

  const portfolioPicker = page.getByLabel("Choose a portfolio");
  await expect(portfolioPicker).toBeVisible();
  const names = await portfolioPicker.locator("option").allTextContents();
  const targetName = names.filter((name) => name.startsWith("Reconciliation ")).at(-1);
  expect(targetName).toBeTruthy();
  await portfolioPicker.selectOption({ label: targetName! });
  await expect(page.getByRole("heading", { name: targetName! })).toBeVisible();
  await expect(
    page.getByRole("status").filter({ hasText: `Portfolio data loaded: ${targetName!}` }),
  ).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(".metric-grid")).toContainText("145.00");
  await expect(page.locator(".metric-grid")).toContainText("217.00");
  await expect(page.getByText(/Difference \(ledger minus statement\):/)).toHaveCount(2);
});

test("creates a persistent BRL 200 deposit", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/localhost:8080/);
  await page.getByLabel(/username or email/i).fill("atlas-investor");
  await page.getByRole("textbox", { name: "Password" }).fill("atlas-investor-demo");
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page).toHaveURL("http://localhost:3000/");

  const portfolioName = "Persistent deposit " + Date.now();
  await page.getByLabel("Portfolio name").fill(portfolioName);
  await page.getByRole("button", { name: "Create a portfolio" }).click();
  await expect(page.getByRole("heading", { name: portfolioName })).toBeVisible();
  await page.getByLabel("Transaction type").selectOption("deposit");
  await page.getByLabel("Amount", { exact: true }).fill("200");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".metric-grid")).toContainText("200.00");
});

test("reopens a persistent BRL 200 deposit", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/localhost:8080/);
  await page.getByLabel(/username or email/i).fill("atlas-investor");
  await page.getByRole("textbox", { name: "Password" }).fill("atlas-investor-demo");
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page).toHaveURL("http://localhost:3000/");

  const portfolioPicker = page.getByLabel("Choose a portfolio");
  await expect(portfolioPicker).toBeVisible();
  const names = await portfolioPicker.locator("option").allTextContents();
  const targetName = names.filter((name) => name.startsWith("Persistent deposit ")).at(-1);
  expect(targetName).toBeTruthy();
  await portfolioPicker.selectOption({ label: targetName! });
  await expect(page.getByRole("heading", { name: targetName! })).toBeVisible();
  await expect(page.locator(".metric-grid")).toContainText("200.00");
});
