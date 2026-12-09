import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type Route } from "@playwright/test";

const portfolio = { id: "portfolio-a", name: "Demo portfolio", base_currency: "BRL", version: 1 };

function createDeferred() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => { release = resolve; });
  return { promise, release };
}

async function installApi(page: Page, authenticated = true, options: { holdSession?: boolean; csvValidationFailureOnce?: boolean; reconciliationValidationFailureOnce?: boolean; ledgerEntry?: boolean } = {}) {
  if (!authenticated) {
    await page.context().clearCookies({ name: "atlas_session" });
  }
  const session = createDeferred();
  let csvPosts = 0;
  let reconciliationPosts = 0;
  await page.route("**/api/auth/logout", async (route) => {
    await route.fulfill({
      json: { logged_out: true },
      headers: { "set-cookie": "atlas_session=; Path=/; Max-Age=0; SameSite=Lax" },
    });
  });
  await page.route("**/api/v1/**", async (route: Route) => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname.replace(/^\/api\/v1\//, "");

    if (pathname === "auth/session") {
      if (options.holdSession) await session.promise;
      await route.fulfill({ json: {
        authenticated,
        csrf_token: authenticated ? "csrf-token" : "",
        ...(authenticated ? { user: { display_name: "Demo investor" } } : {}),
      } });
      return;
    }
    if (pathname === "portfolios" && request.method() === "GET") {
      await route.fulfill({ json: { items: [portfolio] } });
      return;
    }
    if (pathname === "assets") {
      await route.fulfill({ json: { items: [
        { symbol: "ATLS", name: "Atlas Demo", currency: "BRL", quantity_precision: 8 },
      ] } });
      return;
    }
    if (pathname === "portfolios/portfolio-a/dashboard") {
      await route.fulfill({ json: {
        portfolio_id: portfolio.id,
        portfolio,
        currency: "BRL",
        cash: "100.00",
        portfolio_value: "124.00",
        positions: [{
          instrument: "ATLS",
          quantity: "2.00000000",
          average_cost: "10.00",
          market_value: "24.00",
          price: { source: "Atlas demo", reference_date: "2026-12-04", version: 1, quality: "fictional", freshness: "fresh" },
        }],
        completeness: "complete",
      } });
      return;
    }
    if (pathname === "portfolios/portfolio-a/entries" && request.method() === "GET") {
      await route.fulfill({ json: { items: options.ledgerEntry ? [{
        id: "entry-1",
        sequence: 1,
        kind: "deposit",
        currency: "BRL",
        cash_delta: "50.00",
        instrument: null,
        quantity: null,
        unit_price: null,
        fees: "0.00",
        realized_pnl: "0.00",
        effective_at: "2026-12-04T12:00:00Z",
        source: "manual",
      }] : [] } });
      return;
    }
    if (pathname === "portfolios/portfolio-a/reconciliations" && request.method() === "GET") {
      await route.fulfill({ json: { items: [{
        id: "reconciliation-1",
        as_of: "2026-12-04T12:00:00Z",
        currency: "BRL",
        difference: "1.00",
        tolerance: "0.01",
        adjustment_entry_id: null,
      }] } });
      return;
    }
    if (pathname === "portfolios/portfolio-a/reconciliations" && request.method() === "POST") {
      reconciliationPosts += 1;
      if (options.reconciliationValidationFailureOnce && reconciliationPosts === 1) {
        await route.fulfill({ status: 422, json: { detail: "Balance and tolerance must not be negative" } });
        return;
      }
      await route.fulfill({ status: 201, json: {
        id: "reconciliation-2",
        portfolio_id: portfolio.id,
        as_of: "2026-12-05T12:00:00Z",
        ledger_balance: "100.00",
        statement_balance: "145.00",
        difference: "-45.00",
        tolerance: "0.01",
        currency: "BRL",
        portfolio_version: 1,
        adjustment_entry_id: null,
      } });
      return;
    }
    if (pathname === "portfolios/portfolio-a/imports" && request.method() === "POST") {
      csvPosts += 1;
      if (options.csvValidationFailureOnce && csvPosts === 1) {
        await route.fulfill({ status: 422, json: { detail: "CSV is missing required columns: amount" } });
        return;
      }
      await route.fulfill({ status: 201, json: {
        id: "import-1",
        portfolio_id: portfolio.id,
        status: "preview",
        can_confirm: true,
        can_resume: false,
        row_count: 1,
        base_version: 1,
        file_hash: "a".repeat(64),
        mapping_version: "canonical-csv-v1",
        mapping_hash: "b".repeat(64),
        rows: [{
          id: "row-1",
          source_line: 2,
          external_id: "invalid-row",
          status: "invalid",
          errors: ["Amount is required"],
        }],
      } });
      return;
    }
    if (pathname === "portfolios/portfolio-a/imports" && request.method() === "GET") {
      await route.fulfill({ json: { items: [], limit: 25, offset: 0, total: 0, retention_policy: "until_portfolio_deletion" } });
      return;
    }
    if (pathname === "portfolios/portfolio-a/imports/import-1" && request.method() === "GET") {
      await route.fulfill({ json: {
        id: "import-1",
        portfolio_id: portfolio.id,
        status: "preview",
        can_confirm: true,
        can_resume: false,
        row_count: 1,
        base_version: 1,
        file_hash: "a".repeat(64),
        mapping_version: "canonical-csv-v1",
        mapping_hash: "b".repeat(64),
        rows: [{
          id: "row-1",
          source_line: 2,
          external_id: "invalid-row",
          payload: { kind: "deposit", currency: "BRL", amount: null },
          status: "rejected",
          errors: ["Amount is required"],
        }],
      } });
      return;
    }

    await route.fulfill({ status: 404, json: { detail: `Unexpected mock request: ${request.method()} ${pathname}` } });
  });

  return { releaseSession: session.release };
}

async function openWorkspace(page: Page) {
  await installApi(page);
  await page.goto("/portfolios/portfolio-a");
  await expect(page.getByRole("heading", { name: "Demo portfolio" })).toBeVisible();
}

async function expectNoAxeViolations(page: Page) {
  await expect(page).toHaveTitle(/Atlas Portfolio/);

  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();

  expect(
    results.violations.map(({ id, impact, description, nodes }) => ({
      id,
      impact,
      description,
      nodes: nodes.map(({ target, failureSummary }) => ({ target, failureSummary })),
    })),
  ).toEqual([]);
}

test("has no axe WCAG A/AA violations on the public home", async ({ page }) => {
  await installApi(page, false);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Your investment decisions begin with clarity." })).toBeVisible();

  await expectNoAxeViolations(page);
});

test("keeps the skip-link target focused while the workspace loads", async ({ page }) => {
  const { releaseSession } = await installApi(page, true, { holdSession: true });
  await page.goto("/portfolios");
  await expect(page.getByRole("region", { name: "Loading portfolios…" })).toHaveAttribute("aria-busy", "true");

  const skipLink = page.getByRole("link", { name: "Skip to portfolio workspace" });
  await page.keyboard.press("Tab");
  await expect(skipLink).toBeFocused();
  await page.keyboard.press("Enter");
  const workspaceTarget = page.locator("#portfolio-workspace");
  await expect(workspaceTarget).toBeFocused();

  releaseSession();
  const portfolioListHeading = page.getByRole("heading", { name: "Portfolios", exact: true });
  await expect(portfolioListHeading).toBeVisible();
  await expect(workspaceTarget).toBeVisible();
});

test("supports the skip link and keyboard traversal across the workspace", async ({ page }) => {
  await openWorkspace(page);

  const skipLink = page.getByRole("link", { name: "Skip to portfolio workspace" });
  await page.keyboard.press("Tab");
  await expect(skipLink).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#portfolio-workspace")).toBeFocused();

  const tabStops = [
    page.getByRole("link", { name: "Portfolios" }),
    page.getByRole("link", { name: "Overview", exact: true }),
    page.getByRole("link", { name: "Activity", exact: true }),
    page.getByRole("link", { name: "Returns", exact: true }),
    page.getByRole("link", { name: "Simulation", exact: true }),
    page.getByRole("link", { name: "Reports", exact: true }),
    page.getByRole("link", { name: "Imports", exact: true }),
    page.getByRole("link", { name: "Reconciliation", exact: true }),
    page.getByRole("button", { name: "Sign out" }),
    page.getByRole("region", { name: "Portfolio positions and price evidence" }),
    page.getByRole("link", { name: "Record transaction" }),
    page.getByRole("link", { name: "View activity" }),
  ];

  for (const tabStop of tabStops) {
    await page.keyboard.press("Tab");
    await expect(tabStop).toBeFocused();
  }

  await skipLink.focus();
  const headerTabStops = [
    page.locator(".site-header .wordmark"),
    page.getByLabel("Choose a portfolio"),
    page.getByRole("button", { name: "Hide portfolio values" }),
    page.getByLabel("Language", { exact: true }),
    page.getByRole("button", { name: /^Color theme:/ }),
  ];
  for (const tabStop of headerTabStops) {
    await page.keyboard.press("Tab");
    await expect(tabStop).toBeFocused();
  }
});

test("announces ledger transaction kinds in the selected interface language", async ({ page }) => {
  await installApi(page, true, { ledgerEntry: true });
  await page.goto("/portfolios/portfolio-a/activity");

  const englishTable = page.getByRole("table", { name: "All portfolio activity" });
  await expect(englishTable.getByRole("row").nth(1)).toContainText("Deposit");

  await page.getByLabel("Language", { exact: true }).selectOption("pt-BR");
  await expect(page.locator("html")).toHaveAttribute("lang", "pt-BR");
  const portugueseTable = page.getByRole("table", { name: "Toda a atividade da carteira" });
  await expect(portugueseTable.getByRole("row").nth(1)).toContainText("Depósito");
});

test("signs out to the public home without moving focus automatically", async ({ page }) => {
  await openWorkspace(page);
  await page.getByRole("button", { name: "Sign out" }).click();

  const publicHeading = page.getByRole("heading", { name: "Your investment decisions begin with clarity." });
  await expect(publicHeading).toBeVisible();
  await expect(publicHeading).not.toBeFocused();
});

test("does not move focus automatically on initial or common route navigation", async ({ page }) => {
  await installApi(page);
  await page.addInitScript(() => {
    Object.defineProperty(window, "sessionStorage", {
      configurable: true,
      get() { throw new DOMException("Storage is blocked", "SecurityError"); },
    });
  });
  await page.goto("/portfolios/portfolio-a");

  const overviewHeading = page.getByRole("heading", { name: "Demo portfolio" });
  await expect(overviewHeading).not.toBeFocused();
  const activityLink = page.getByRole("link", { name: "Activity", exact: true });
  await activityLink.click();
  await expect(activityLink).toBeFocused();
  await expect(page.getByRole("heading", { name: "Activity", exact: true })).not.toBeFocused();
});

test("has no axe WCAG A/AA violations across workspace destinations and CSV preview", async ({ page }) => {
  await openWorkspace(page);
  await expectNoAxeViolations(page);

  await page.getByRole("link", { name: "Activity", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Activity", exact: true })).toBeVisible();
  await expectNoAxeViolations(page);

  await page.getByRole("link", { name: "Reconciliation", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Reconcile cash", exact: true })).toBeVisible();
  await expectNoAxeViolations(page);

  await page.getByRole("link", { name: "Imports", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Review a CSV import" })).toBeVisible();
  await expectNoAxeViolations(page);
  await page.getByLabel("CSV statement").setInputFiles({
    name: "statement.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("external_id,kind,currency,effective_at,amount,instrument,quantity,unit_price,fees\n"),
  });
  await page.getByRole("button", { name: "Create preview" }).click();
  await expect(page.getByText("Amount is required")).toBeVisible();

  await expectNoAxeViolations(page);
});

test("associates CSV validation details with the file field and allows correction", async ({ page }) => {
  await installApi(page, true, { csvValidationFailureOnce: true });
  await page.goto("/portfolios/portfolio-a/imports");
  await expect(page.getByRole("heading", { name: "Review a CSV import" })).toBeVisible();

  const csvInput = page.locator("#csv-file");
  await csvInput.setInputFiles({
    name: "missing-amount.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("external_id,kind,currency,effective_at\ndemo-deposit,deposit,BRL,2026-12-04T12:00:00Z\n"),
  });
  await page.getByRole("button", { name: "Create preview" }).click();

  await expect(csvInput).toBeFocused();
  await expect(csvInput).toHaveAttribute("aria-invalid", "true");
  await expect(csvInput).toHaveAttribute("aria-describedby", "csv-file-error");
  await expect(page.locator("#csv-file-error")).toHaveText("CSV is missing required columns: amount");
  const globalAlertText = (await page.getByRole("alert").allTextContents()).join("").trim();
  expect(globalAlertText).toBe("");

  await csvInput.setInputFiles({
    name: "corrected.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("external_id,kind,currency,effective_at,amount,instrument,quantity,unit_price,fees\ndemo-deposit,deposit,BRL,2026-12-04T12:00:00Z,10,,,,0\n"),
  });
  await page.getByRole("button", { name: "Create preview" }).click();
  await expect(page.getByRole("button", { name: "Confirm import" })).toBeVisible();
});

test("associates reconciliation validation details with both fields and allows correction", async ({ page }) => {
  await installApi(page, true, { reconciliationValidationFailureOnce: true });
  await page.goto("/portfolios/portfolio-a/reconciliation");
  await expect(page.getByRole("heading", { name: "Reconcile cash" })).toBeVisible();

  const statementBalance = page.locator("#statement-balance");
  const tolerance = page.locator("#reconciliation-tolerance");
  await statementBalance.fill("145");
  await tolerance.fill("0.01");
  await page.getByRole("button", { name: "Save reconciliation" }).click();

  const validationDetail = "Balance and tolerance must not be negative";
  await expect(statementBalance).toBeFocused();
  await expect(statementBalance).toHaveAttribute("aria-invalid", "true");
  await expect(statementBalance).toHaveAttribute("aria-describedby", "statement-balance-error");
  await expect(page.locator("#statement-balance-error")).toHaveText(validationDetail);
  await expect(tolerance).toHaveAttribute("aria-invalid", "true");
  await expect(tolerance).toHaveAttribute("aria-describedby", "reconciliation-tolerance-error");
  await expect(page.locator("#reconciliation-tolerance-error")).toHaveText(validationDetail);
  const globalAlertText = (await page.getByRole("alert").allTextContents()).join("").trim();
  expect(globalAlertText).toBe("");

  await statementBalance.fill("145.01");
  await tolerance.fill("0.02");
  await expect(statementBalance).not.toHaveAttribute("aria-invalid", "true");
  await expect(tolerance).not.toHaveAttribute("aria-invalid", "true");
  await expect(page.locator("#statement-balance-error")).toHaveCount(0);
  await expect(page.locator("#reconciliation-tolerance-error")).toHaveCount(0);

  const successfulSubmission = page.waitForResponse((response) =>
    response.request().method() === "POST" && response.url().includes("/portfolios/portfolio-a/reconciliations"),
  );
  await page.getByRole("button", { name: "Save reconciliation" }).click();
  const successfulResponse = await successfulSubmission;
  expect(successfulResponse.request().postDataJSON()).toMatchObject({
    statement_balance: "145.01",
    tolerance: "0.02",
  });
  await expect(page.locator("#statement-balance")).toHaveValue("");
});

test("reflows every workspace destination without page-level horizontal scrolling at 320 CSS pixels", async ({ page }) => {
  await openWorkspace(page);
  await page.setViewportSize({ width: 320, height: 900 });
  const expectNoPageOverflow = async () => {
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  };
  const openMobileNavigation = async () => {
    await page.getByRole("button", { name: "Open navigation menu" }).click();
    await expect(page.getByRole("dialog", { name: "Portfolio navigation" })).toBeVisible();
  };

  await expectNoPageOverflow();
  await openMobileNavigation();
  await page.getByRole("link", { name: "Activity", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Activity", exact: true })).toBeVisible();
  await expectNoPageOverflow();
  await openMobileNavigation();
  await page.getByRole("link", { name: "Imports", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Review a CSV import" })).toBeVisible();
  await expectNoPageOverflow();
  await page.locator("#csv-file").setInputFiles({
    name: "statement.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("external_id,kind,currency,effective_at,amount,instrument,quantity,unit_price,fees\n"),
  });
  await page.getByRole("button", { name: "Create preview" }).click();
  await expect(page.getByRole("heading", { name: "Import details" })).toBeVisible();
  await expectNoPageOverflow();
  await openMobileNavigation();
  await page.getByRole("link", { name: "Reconciliation", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Reconcile cash", exact: true })).toBeVisible();
  await expectNoPageOverflow();
});
