import { expect, test, type Page, type Route } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

type MockOptions = {
  holdPortfolioARequest?: number;
  holdImportPreview?: boolean;
  holdFirstImportPreview?: boolean;
  holdFirstImportPoll?: boolean;
  noPortfolios?: boolean;
  portfolioListFailureOnce?: boolean;
  ledgerEntries?: unknown[];
  holdEntryPost?: boolean;
  holdReconciliationPost?: boolean;
  holdAdjustmentPost?: boolean;
  reconciliationItems?: unknown[];
  largeDecimal?: boolean;
  holdImportConfirm?: boolean;
  holdImportResume?: boolean;
  failImportResume?: boolean;
  importPreviewStatus?: "preview" | "processing" | "queued";
  stalePrice?: boolean;
};

function createDeferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

async function installApi(page: Page, options: MockOptions = {}) {
  const portfolios = [
    { id: "portfolio-a", name: "Portfolio A", base_currency: "BRL", version: 1 },
    { id: "portfolio-b", name: "Portfolio B", base_currency: "USD", version: 1 },
  ];
  const counts = {
    dashboardReads: { "portfolio-a": 0, "portfolio-b": 0 },
    portfolioReads: 0,
    entryPosts: 0,
    reconciliationPosts: 0,
    adjustmentPosts: 0,
    importPosts: 0,
    importPolls: 0,
    confirmPosts: 0,
    resumePosts: 0,
  };
  const lateDashboard = createDeferred();
  const lateImportPreview = createDeferred();
  const lateImportPoll = createDeferred();
  const lateEntryPost = createDeferred();
  const lateReconciliationPost = createDeferred();
  const lateAdjustmentPost = createDeferred();
  const lateImportConfirm = createDeferred();
  const lateImportResume = createDeferred();

  await page.route("**/api/v1/**", async (route: Route) => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname.replace(/^\/api\/v1\//, "");
    const method = request.method();
    const dashboardMatch = pathname.match(/^portfolios\/(portfolio-[ab])\/dashboard$/);

    if (pathname === "auth/session") {
      await route.fulfill({ json: { authenticated: true, csrf_token: "csrf-token", user: { display_name: "Investor" } } });
      return;
    }
    if (pathname === "portfolios" && method === "GET") {
      counts.portfolioReads += 1;
      if (options.portfolioListFailureOnce && counts.portfolioReads === 1) {
        await route.fulfill({ status: 503, json: { detail: "upstream failure" } });
        return;
      }
      await route.fulfill({ json: { items: options.noPortfolios ? [] : portfolios } });
      return;
    }
    if (pathname === "assets") {
      await route.fulfill({ json: { items: [{ symbol: "ATLS", name: "Atlas Demo", currency: "BRL", quantity_precision: 8 }] } });
      return;
    }
    if (dashboardMatch) {
      const portfolioId = dashboardMatch[1] as "portfolio-a" | "portfolio-b";
      counts.dashboardReads[portfolioId] += 1;
      if (portfolioId === "portfolio-a" && counts.dashboardReads[portfolioId] === options.holdPortfolioARequest) {
        await lateDashboard.promise;
      }
      const portfolio = portfolios.find((item) => item.id === portfolioId)!;
      await route.fulfill({ json: {
        portfolio_id: portfolio.id,
        portfolio,
        currency: portfolio.base_currency,
        cash: options.largeDecimal ? "9007199254740993.25" : "100.00",
        portfolio_value: options.stalePrice ? null : options.largeDecimal ? "9007199254740993.25" : "100.00",
        position_value: options.stalePrice ? null : "0.00",
        positions: options.stalePrice ? [{
          instrument: "ATLS",
          quantity: "2.00000000",
          average_cost: "10.00000000",
          market_value: "24.00",
          unrealized_pnl: "4.00",
          price: {
            value: "12.00",
            currency: "BRL",
            source: "Atlas synthetic fixture",
            reference_date: "2000-01-03T21:00:00Z",
            version: 1,
            quality: "fictional",
            freshness: "stale",
          },
        }] : [],
        completeness: options.stalePrice ? "incomplete" : "complete",
      } });
      return;
    }
    if (/^portfolios\/portfolio-[ab]\/entries$/.test(pathname) && method === "GET") {
      await route.fulfill({ json: { items: options.ledgerEntries ?? [] } });
      return;
    }
    if (/^portfolios\/portfolio-[ab]\/entries$/.test(pathname) && method === "POST") {
      counts.entryPosts += 1;
      if (options.holdEntryPost) await lateEntryPost.promise;
      await new Promise((resolve) => setTimeout(resolve, 200));
      await route.fulfill({ status: 201, json: { id: `entry-${counts.entryPosts}` } });
      return;
    }
    if (/^portfolios\/portfolio-[ab]\/reconciliations\/reconciliation-[a-z]\/adjustments$/.test(pathname) && method === "POST") {
      counts.adjustmentPosts += 1;
      if (options.holdAdjustmentPost) await lateAdjustmentPost.promise;
      await route.fulfill({ status: 201, json: { id: "entry-adjustment" } });
      return;
    }
    if (/^portfolios\/portfolio-[ab]\/reconciliations$/.test(pathname) && method === "POST") {
      counts.reconciliationPosts += 1;
      if (options.holdReconciliationPost) await lateReconciliationPost.promise;
      await route.fulfill({ status: 201, json: { id: "reconciliation-new" } });
      return;
    }
    if (/^portfolios\/portfolio-[ab]\/reconciliations$/.test(pathname)) {
      await route.fulfill({ json: { items: options.reconciliationItems ?? [] } });
      return;
    }
    if (/^portfolios\/portfolio-[ab]\/imports$/.test(pathname) && method === "POST") {
      counts.importPosts += 1;
      const importId = `import-${counts.importPosts}`;
      if (options.holdImportPreview || (options.holdFirstImportPreview && counts.importPosts === 1)) {
        await lateImportPreview.promise;
      }
      await route.fulfill({ status: 201, json: {
        id: importId,
        portfolio_id: "portfolio-a",
        status: options.importPreviewStatus ?? "processing",
        can_confirm: (options.importPreviewStatus ?? "processing") === "preview",
        can_resume: ["queued", "processing"].includes(options.importPreviewStatus ?? "processing"),
        row_count: importId === "import-2" ? 2 : 1,
        base_version: 1,
        file_hash: "a".repeat(64),
        mapping_version: "canonical-csv-v1",
        mapping_hash: "b".repeat(64),
        rows: [],
      } });
      return;
    }
    const importActionMatch = pathname.match(/^portfolios\/(portfolio-[ab])\/imports\/import-1\/(confirm|resume)$/);
    if (importActionMatch && method === "POST") {
      const action = importActionMatch[2];
      if (action === "confirm") {
        counts.confirmPosts += 1;
        if (options.holdImportConfirm) await lateImportConfirm.promise;
      } else {
        counts.resumePosts += 1;
        if (options.holdImportResume) await lateImportResume.promise;
        if (options.failImportResume) {
          await route.fulfill({ status: 409, json: { detail: "The portfolio changed after this preview." } });
          return;
        }
      }
      await route.fulfill({ status: 200, json: { id: "import-1", status: "queued" } });
      return;
    }
    if (/^portfolios\/portfolio-[ab]\/imports$/.test(pathname) && method === "GET") {
      await route.fulfill({ json: { items: [], limit: 25, offset: 0, total: 0, retention_policy: "until_portfolio_deletion" } });
      return;
    }
    const importDetailMatch = pathname.match(/^portfolios\/(portfolio-[ab])\/imports\/(import-\d+)$/);
    if (importDetailMatch) {
      counts.importPolls += 1;
      if (options.holdFirstImportPoll && counts.importPolls === 1) await lateImportPoll.promise;
      await route.fulfill({ json: {
        id: importDetailMatch[2],
        portfolio_id: importDetailMatch[1],
        status: options.importPreviewStatus ?? "processing",
        can_confirm: (options.importPreviewStatus ?? "processing") === "preview",
        can_resume: ["queued", "processing"].includes(options.importPreviewStatus ?? "processing"),
        row_count: importDetailMatch[2] === "import-2" ? 2 : 1,
        base_version: 1,
        file_hash: "a".repeat(64),
        mapping_version: "canonical-csv-v1",
        mapping_hash: "b".repeat(64),
        rows: [],
      } });
      return;
    }
    await route.fulfill({ status: 404, json: { detail: `Unexpected mock request: ${method} ${pathname}` } });
  });

  return {
    counts,
    releaseLateDashboard: lateDashboard.resolve,
    releaseLateImportPreview: lateImportPreview.resolve,
    releaseLateImportPoll: lateImportPoll.resolve,
    releaseLateEntryPost: lateEntryPost.resolve,
    releaseLateReconciliationPost: lateReconciliationPost.resolve,
    releaseLateAdjustmentPost: lateAdjustmentPost.resolve,
    releaseLateImportConfirm: lateImportConfirm.resolve,
    releaseLateImportResume: lateImportResume.resolve,
  };
}

async function openWorkspace(page: Page, options: MockOptions = {}) {
  const api = await installApi(page, options);
  await page.goto("/portfolios/portfolio-a");
  await expect(page.getByRole("heading", { name: "Portfolio A" })).toBeVisible();
  return api;
}

async function openActivity(page: Page) {
  await page.getByRole("link", { name: "Activity", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Activity", exact: true })).toBeVisible();
}

async function openImports(page: Page) {
  await page.getByRole("link", { name: "Imports", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Review a CSV import" })).toBeVisible();
}

test("creates one ledger entry when the form is submitted twice immediately", async ({ page }) => {
  const { counts } = await openWorkspace(page);
  await openActivity(page);
  await page.getByLabel("Amount", { exact: true }).fill("25.00");
  await page.getByRole("button", { name: "Save", exact: true }).evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });

  await expect.poll(() => counts.entryPosts).toBeGreaterThan(0);
  await page.waitForTimeout(300);
  expect(counts.entryPosts).toBe(1);
});

test("does not announce a delayed entry result after switching portfolios", async ({ page }) => {
  const { counts, releaseLateEntryPost } = await openWorkspace(page, { holdEntryPost: true });
  await openActivity(page);
  await page.getByLabel("Amount", { exact: true }).fill("25.00");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => counts.entryPosts).toBe(1);

  await page.getByLabel("Choose a portfolio").selectOption("portfolio-b");
  await expect(page.getByRole("heading", { name: "Portfolio B" })).toBeVisible();
  releaseLateEntryPost();
  await page.waitForTimeout(250);

  await expect(page.locator(".success-message")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Portfolio B" })).toBeVisible();
});

test("refreshes the current route after a delayed committed ledger write", async ({ page }) => {
  const { counts, releaseLateEntryPost } = await openWorkspace(page, { holdEntryPost: true });
  await openActivity(page);
  await page.getByLabel("Amount", { exact: true }).fill("25.00");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => counts.entryPosts).toBe(1);

  await page.getByRole("link", { name: "Overview", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Portfolio A" })).toBeVisible();
  const readsBeforeCommit = counts.dashboardReads["portfolio-a"];
  releaseLateEntryPost();
  await expect.poll(() => counts.dashboardReads["portfolio-a"]).toBeGreaterThan(readsBeforeCommit);
  await expect(page.locator(".success-message")).toHaveCount(0);
});

test("does not announce a delayed reconciliation after switching portfolios", async ({ page }) => {
  const { counts, releaseLateReconciliationPost } = await openWorkspace(page, { holdReconciliationPost: true });
  await page.getByRole("link", { name: "Reconciliation", exact: true }).click();
  await page.getByLabel("Statement balance").fill("100");
  await page.getByRole("button", { name: "Save reconciliation" }).click();
  await expect.poll(() => counts.reconciliationPosts).toBe(1);

  await page.getByLabel("Choose a portfolio").selectOption("portfolio-b");
  await expect(page.getByRole("heading", { name: "Portfolio B" })).toBeVisible();
  releaseLateReconciliationPost();
  await page.waitForTimeout(100);

  await expect(page.locator(".success-message")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Portfolio B" })).toBeVisible();
});

test("does not announce a delayed adjustment after switching portfolios", async ({ page }) => {
  const { counts, releaseLateAdjustmentPost } = await openWorkspace(page, {
    holdAdjustmentPost: true,
    reconciliationItems: [{
      id: "reconciliation-a",
      as_of: "2026-12-04T12:00:00Z",
      currency: "BRL",
      difference: "1.00",
      tolerance: "0.01",
      portfolio_version: 1,
      ledger_balance: "101.00",
      statement_balance: "100.00",
      adjustment_entry_id: null,
    }],
  });
  await page.getByRole("link", { name: "Reconciliation", exact: true }).click();
  await page.getByRole("button", { name: "Record missing fee" }).click();
  await expect.poll(() => counts.adjustmentPosts).toBe(1);

  await page.getByLabel("Choose a portfolio").selectOption("portfolio-b");
  await expect(page.getByRole("heading", { name: "Portfolio B" })).toBeVisible();
  releaseLateAdjustmentPost();
  await page.waitForTimeout(100);

  await expect(page.locator(".success-message")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Portfolio B" })).toBeVisible();
});

test("formats large decimal currency strings without binary rounding", async ({ page }) => {
  await installApi(page, { largeDecimal: true });
  await page.goto("/portfolios/portfolio-a");

  await expect(page.locator(".metric-grid strong").first()).toContainText("9,007,199,254,740,993.25");
});

test("withholds the overview total and labels a stale quote", async ({ page }) => {
  await openWorkspace(page, { stalePrice: true });

  await expect(page.getByRole("status").filter({
    hasText: "Incomplete valuation: one or more prices are missing or stale.",
  })).toBeVisible();
  await expect(page.locator(".overview-panel")).toContainText("fictional · Stale");
  const metrics = page.locator(".overview-panel .metric-grid");
  await expect(metrics.locator("div").nth(0)).toContainText("—");
  await expect(metrics.locator("div").nth(1)).toContainText("100.00");
  await expect(metrics.locator("div").nth(2)).toContainText("—");
});

test("keeps the selected portfolio visible when an older request finishes late", async ({ page }) => {
  const { counts, releaseLateDashboard } = await openWorkspace(page, { holdPortfolioARequest: 2 });
  const picker = page.getByLabel("Choose a portfolio");
  await picker.selectOption("portfolio-b");
  await expect(page).toHaveURL(/\/portfolios\/portfolio-b$/);
  await expect(page.getByRole("heading", { name: "Portfolio B" })).toBeVisible();

  await picker.selectOption("portfolio-a");
  await expect(page).toHaveURL(/\/portfolios\/portfolio-a$/);
  await expect.poll(() => counts.dashboardReads["portfolio-a"]).toBe(2);
  await picker.selectOption("portfolio-b");
  await expect(page).toHaveURL(/\/portfolios\/portfolio-b$/);
  await expect.poll(() => counts.dashboardReads["portfolio-b"]).toBe(2);
  await expect(page.getByRole("heading", { name: "Portfolio B" })).toBeVisible();

  releaseLateDashboard();
  await page.waitForTimeout(300);
  await expect(page.getByRole("heading", { name: "Portfolio B" })).toBeVisible();
});

test("does not refresh portfolio data for each import status poll", async ({ page }) => {
  const { counts } = await openWorkspace(page);
  const dashboardReads = counts.dashboardReads["portfolio-a"];
  await openImports(page);
  await page.locator("#csv-file").setInputFiles({
    name: "statement.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("external_id,kind,currency,effective_at,amount,instrument,quantity,unit_price,fees\n"),
  });
  await page.getByRole("button", { name: "Create preview" }).click();
  await expect.poll(() => counts.importPolls, { timeout: 6000 }).toBeGreaterThanOrEqual(2);
  expect(counts.dashboardReads["portfolio-a"]).toBe(dashboardReads);
});

test("supports browser locale and persisted interface preferences", async ({ browser }) => {
  const context = await browser.newContext({ locale: "pt-BR", colorScheme: "light" });
  try {
    const page = await context.newPage();
    await installApi(page);
    await page.goto("/portfolios/portfolio-a");

    const locale = page.locator(".locale-control select");
    const theme = page.locator(".theme-toggle-button");
    await expect(page.locator("html")).toHaveAttribute("lang", "pt-BR");
    await expect(locale.locator("option")).toHaveCount(3);
    await expect(page.locator("html")).not.toHaveAttribute("data-theme");
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(theme).toHaveAttribute("aria-pressed", "true");
    await page.emulateMedia({ colorScheme: "light" });
    await expect(theme).toHaveAttribute("aria-pressed", "false");

    await locale.selectOption("es");
    await expect(page.locator("html")).toHaveAttribute("lang", "es");
    await expect(page.getByRole("button", { name: "Cerrar sesión" })).toBeVisible();

    await theme.click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    const darkModeAccessibility = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(darkModeAccessibility.violations).toEqual([]);

    await page.getByRole("button", { name: "Ocultar valores de la cartera" }).click();
    await expect(page.getByText("••••••").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Mostrar valores de la cartera" })).toHaveAttribute("aria-pressed", "true");

    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("lang", "es");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(page.getByRole("button", { name: "Mostrar valores de la cartera" })).toHaveAttribute("aria-pressed", "true");
  } finally {
    await context.close();
  }
});

test("shows the create action as the empty portfolio state", async ({ page }) => {
  await installApi(page, { noPortfolios: true });
  await page.goto("/portfolios");

  await expect(page.getByRole("heading", { name: "Portfolios", exact: true })).toBeVisible();
  await expect(page.getByText("Create a portfolio to get started.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Create a portfolio" })).toBeEnabled();
  await expect(page.locator(".workspace-navigation-link.is-disabled").filter({ hasText: "Overview" })).toHaveAttribute("aria-disabled", "true");
});

test("opens the portfolio list and preserves navigation through browser history", async ({ page }) => {
  await openWorkspace(page);

  await page.getByRole("link", { name: "Activity", exact: true }).click();
  await expect(page).toHaveURL(/\/portfolios\/portfolio-a\/activity$/);
  await expect(page.getByRole("heading", { name: "Activity", exact: true })).toBeFocused();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Activity", exact: true })).toBeVisible();

  await page.getByRole("link", { name: "Portfolios" }).click();
  await expect(page).toHaveURL(/\/portfolios$/);
  await expect(page.getByRole("heading", { name: "Your portfolios" })).toBeVisible();
  await expect(page.getByRole("link", { name: /Portfolio A.*BRL/ })).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(/\/portfolios\/portfolio-a\/activity$/);
  await expect(page.getByRole("link", { name: "Activity", exact: true })).toHaveAttribute("aria-current", "page");
  await page.goForward();
  await expect(page).toHaveURL(/\/portfolios$/);
});

test("shows the complete ledger in chronological activity table", async ({ page }) => {
  const entries = Array.from({ length: 10 }, (_, index) => {
    const day = String(index + 1).padStart(2, "0");
    return {
      id: `entry-${index + 1}`,
      sequence: index + 1,
      kind: index === 8 ? "sale" : "purchase",
      currency: "BRL",
      cash_delta: "-10.00",
      instrument: "ATLS",
      quantity: "1.00000000",
      unit_price: "10.00",
      fees: "0.00",
      cost_basis: "10.00",
      realized_pnl: index === 8 ? "6.20" : "0.00",
      effective_at: `2026-12-${day}T12:00:00Z`,
      source: index === 8 ? "csv-import" : "manual",
      external_key: null,
    };
  });
  await installApi(page, { ledgerEntries: entries });
  await page.goto("/portfolios/portfolio-a/activity");

  await expect(page.getByRole("heading", { name: "Activity", exact: true })).toBeVisible();
  const activityTable = page.getByRole("table", { name: "All portfolio activity" });
  await expect(activityTable).toBeVisible();
  await expect(activityTable.getByRole("row")).toHaveCount(11);
  await expect(activityTable.getByRole("columnheader")).toHaveText([
    "Effective date",
    "Transaction type",
    "Instrument",
    "Quantity",
    "Cash movement",
    "Fees",
    "Realized result",
    "Source",
  ]);
  await expect(activityTable.getByRole("row").nth(1)).toContainText("Dec 1, 2026");
  await expect(activityTable).toContainText("6.20");
  await expect(activityTable).toContainText("csv-import");
});

test("does not load or reveal details for an unavailable portfolio URL", async ({ page }) => {
  const { counts } = await openWorkspace(page);
  await page.goto("/portfolios/private-portfolio-id");

  await expect(page.getByRole("heading", { name: "This portfolio is unavailable." })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Portfolio A", exact: true })).toHaveCount(0);
  expect(counts.dashboardReads["portfolio-a"]).toBe(1);
  expect(counts.dashboardReads["portfolio-b"]).toBe(0);
});

test("retries a failed portfolio list without labeling it inaccessible", async ({ page }) => {
  const { counts } = await installApi(page, { portfolioListFailureOnce: true });
  await page.goto("/portfolios/portfolio-a");

  await expect(page.getByText("This portfolio is unavailable.", { exact: true })).toHaveCount(0);
  await expect(page.locator(".error-message[role='alert']")).toContainText("The service is temporarily unavailable.");
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByRole("heading", { name: "Portfolio A", exact: true })).toBeVisible();
  expect(counts.portfolioReads).toBe(2);
});

test("ignores a preview response after switching portfolios", async ({ page }) => {
  const { counts, releaseLateImportPreview } = await openWorkspace(page, { holdImportPreview: true });
  await openImports(page);
  await page.locator("#csv-file").setInputFiles({
    name: "statement.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("external_id,kind,currency,effective_at,amount,instrument,quantity,unit_price,fees\n"),
  });
  const previewResponse = page.waitForResponse((response) =>
    response.request().method() === "POST" && response.url().includes("/portfolios/portfolio-a/imports"),
  );
  await page.getByRole("button", { name: "Create preview" }).click();
  await expect.poll(() => counts.importPosts).toBe(1);
  await page.getByLabel("Choose a portfolio").selectOption("portfolio-b");
  await expect(page.getByRole("heading", { name: "Portfolio B" })).toBeVisible();

  releaseLateImportPreview();
  await previewResponse;
  await page.waitForTimeout(100);
  await expect(page.locator(".import-review")).toHaveCount(0);
});

test("ignores a late confirmation response after switching portfolios", async ({ page }) => {
  const { counts, releaseLateImportConfirm } = await openWorkspace(page, {
    holdImportConfirm: true,
    importPreviewStatus: "preview",
  });
  await openImports(page);
  await page.locator("#csv-file").setInputFiles({
    name: "statement.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("external_id,kind,currency,effective_at,amount,instrument,quantity,unit_price,fees\n"),
  });
  await page.getByRole("button", { name: "Create preview" }).click();
  await page.getByRole("button", { name: "Confirm import" }).waitFor();

  const confirmationResponse = page.waitForResponse((response) =>
    response.request().method() === "POST" && response.url().includes("/imports/import-1/confirm"),
  );
  await page.getByRole("button", { name: "Confirm import" }).click();
  await expect.poll(() => counts.confirmPosts).toBe(1);
  await page.getByLabel("Choose a portfolio").selectOption("portfolio-b");
  await expect(page.getByRole("heading", { name: "Portfolio B" })).toBeVisible();

  releaseLateImportConfirm();
  await confirmationResponse;
  await expect(page.locator(".import-review")).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "Saved successfully." })).toHaveCount(0);
});

test("ignores a superseded preview response for the same portfolio", async ({ page }) => {
  const { counts, releaseLateImportPreview } = await openWorkspace(page, {
    holdFirstImportPreview: true,
    importPreviewStatus: "preview",
  });
  await openImports(page);
  await page.locator("#csv-file").setInputFiles({
    name: "statement.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("external_id,kind,currency,effective_at,amount,instrument,quantity,unit_price,fees\n"),
  });

  await page.getByRole("button", { name: "Create preview" }).click();
  await expect.poll(() => counts.importPosts).toBe(1);
  await page.getByRole("button", { name: "Create preview" }).click();
  await expect.poll(() => counts.importPosts).toBe(2);
  await expect(page).toHaveURL(/\/imports\/import-2$/);
  await expect(page.getByRole("heading", { name: "Import details" })).toBeVisible();

  const latePreviewResponse = page.waitForResponse((response) =>
    response.request().method() === "POST" && response.url().includes("/portfolios/portfolio-a/imports"),
  );
  releaseLateImportPreview();
  await latePreviewResponse;

  await expect(page).toHaveURL(/\/imports\/import-2$/);
  await expect(page.locator(".import-state")).toContainText("2 rows");
});

test("ignores a preview response after the CSV file changes", async ({ page }) => {
  const { counts, releaseLateImportPreview } = await openWorkspace(page, {
    holdImportPreview: true,
    importPreviewStatus: "preview",
  });
  await openImports(page);

  const csvInput = page.locator("#csv-file");
  const csvFile = (name: string) => ({
    name,
    mimeType: "text/csv",
    buffer: Buffer.from("external_id,kind,currency,effective_at,amount,instrument,quantity,unit_price,fees\n"),
  });
  await csvInput.setInputFiles(csvFile("original.csv"));
  await page.getByRole("button", { name: "Create preview" }).click();
  await expect.poll(() => counts.importPosts).toBe(1);

  await csvInput.setInputFiles(csvFile("corrected.csv"));
  const latePreviewResponse = page.waitForResponse((response) =>
    response.request().method() === "POST" && response.url().includes("/portfolios/portfolio-a/imports"),
  );
  releaseLateImportPreview();
  const response = await latePreviewResponse;

  expect(response.status()).toBe(201);
  await expect(page).toHaveURL(/\/imports$/);
  await expect(csvInput).toHaveValue(/corrected\.csv$/);
});

test("ignores a late resume error after switching portfolios", async ({ page }) => {
  const { counts, releaseLateImportResume } = await openWorkspace(page, {
    holdImportResume: true,
    failImportResume: true,
    importPreviewStatus: "queued",
  });
  await openImports(page);
  await page.locator("#csv-file").setInputFiles({
    name: "statement.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("external_id,kind,currency,effective_at,amount,instrument,quantity,unit_price,fees\n"),
  });
  await page.getByRole("button", { name: "Create preview" }).click();
  await page.getByRole("button", { name: "Resume import" }).waitFor();

  const resumeResponse = page.waitForResponse((response) =>
    response.request().method() === "POST" && response.url().includes("/imports/import-1/resume"),
  );
  await page.getByRole("button", { name: "Resume import" }).click();
  await expect.poll(() => counts.resumePosts).toBe(1);
  await page.getByLabel("Choose a portfolio").selectOption("portfolio-b");
  await expect(page.getByRole("heading", { name: "Portfolio B" })).toBeVisible();

  releaseLateImportResume();
  await resumeResponse;
  await expect(page.locator(".import-review")).toHaveCount(0);
  await expect(page.locator(".error-message[role='alert']")).toHaveCount(0);
});

test("ignores a status poll response after switching portfolios", async ({ page }) => {
  const { counts, releaseLateImportPoll } = await openWorkspace(page, { holdFirstImportPoll: true });
  await openImports(page);
  await page.locator("#csv-file").setInputFiles({
    name: "statement.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("external_id,kind,currency,effective_at,amount,instrument,quantity,unit_price,fees\n"),
  });
  await page.getByRole("button", { name: "Create preview" }).click();
  await expect.poll(() => counts.importPolls, { timeout: 6000 }).toBe(1);
  const pollResponse = page.waitForResponse((response) =>
    response.request().method() === "GET" && response.url().includes("/portfolios/portfolio-a/imports/import-1"),
  );
  await page.getByLabel("Choose a portfolio").selectOption("portfolio-b");
  await expect(page.getByRole("heading", { name: "Portfolio B" })).toBeVisible();

  releaseLateImportPoll();
  await pollResponse;
  await page.waitForTimeout(100);
  await expect(page.locator(".import-review")).toHaveCount(0);
});
