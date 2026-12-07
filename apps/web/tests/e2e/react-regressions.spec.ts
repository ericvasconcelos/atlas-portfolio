import { expect, test, type Page, type Route } from "@playwright/test";

type MockOptions = {
  holdPortfolioARequest?: number;
  holdImportPreview?: boolean;
  holdFirstImportPoll?: boolean;
  holdImportConfirm?: boolean;
  holdImportResume?: boolean;
  failImportResume?: boolean;
  importPreviewStatus?: "preview" | "processing" | "queued";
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
    entryPosts: 0,
    importPosts: 0,
    importPolls: 0,
    confirmPosts: 0,
    resumePosts: 0,
  };
  const lateDashboard = createDeferred();
  const lateImportPreview = createDeferred();
  const lateImportPoll = createDeferred();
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
      await route.fulfill({ json: { items: portfolios } });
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
        cash: "100.00",
        portfolio_value: "100.00",
        positions: [],
        completeness: "complete",
      } });
      return;
    }
    if (/^portfolios\/portfolio-[ab]\/entries$/.test(pathname) && method === "GET") {
      await route.fulfill({ json: { items: [] } });
      return;
    }
    if (/^portfolios\/portfolio-[ab]\/entries$/.test(pathname) && method === "POST") {
      counts.entryPosts += 1;
      await new Promise((resolve) => setTimeout(resolve, 200));
      await route.fulfill({ status: 201, json: { id: `entry-${counts.entryPosts}` } });
      return;
    }
    if (/^portfolios\/portfolio-[ab]\/reconciliations$/.test(pathname)) {
      await route.fulfill({ json: { items: [] } });
      return;
    }
    if (/^portfolios\/portfolio-[ab]\/imports$/.test(pathname) && method === "POST") {
      counts.importPosts += 1;
      if (options.holdImportPreview) await lateImportPreview.promise;
      await route.fulfill({ status: 201, json: {
        id: "import-1",
        portfolio_id: "portfolio-a",
        status: options.importPreviewStatus ?? "processing",
        row_count: 1,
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
    if (/^portfolios\/portfolio-[ab]\/imports\/import-1$/.test(pathname)) {
      counts.importPolls += 1;
      if (options.holdFirstImportPoll && counts.importPolls === 1) await lateImportPoll.promise;
      await route.fulfill({ json: {
        id: "import-1",
        portfolio_id: "portfolio-a",
        status: "processing",
        row_count: 1,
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
    releaseLateImportConfirm: lateImportConfirm.resolve,
    releaseLateImportResume: lateImportResume.resolve,
  };
}

async function openWorkspace(page: Page, options: MockOptions = {}) {
  const api = await installApi(page, options);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Portfolio A" })).toBeVisible();
  return api;
}

test("creates one ledger entry when the form is submitted twice immediately", async ({ page }) => {
  const { counts } = await openWorkspace(page);
  await page.getByLabel("Amount", { exact: true }).fill("25.00");
  await page.getByRole("button", { name: "Save", exact: true }).evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });

  await expect.poll(() => counts.entryPosts).toBeGreaterThan(0);
  await page.waitForTimeout(300);
  expect(counts.entryPosts).toBe(1);
});

test("keeps the selected portfolio visible when an older request finishes late", async ({ page }) => {
  const { counts, releaseLateDashboard } = await openWorkspace(page, { holdPortfolioARequest: 2 });
  const picker = page.getByLabel("Choose a portfolio");
  await picker.selectOption("portfolio-b");
  await expect(page.getByRole("heading", { name: "Portfolio B" })).toBeVisible();

  await picker.selectOption("portfolio-a");
  await expect.poll(() => counts.dashboardReads["portfolio-a"]).toBe(2);
  await picker.selectOption("portfolio-b");
  await expect.poll(() => counts.dashboardReads["portfolio-b"]).toBe(2);
  await expect(page.getByRole("heading", { name: "Portfolio B" })).toBeVisible();

  releaseLateDashboard();
  await page.waitForTimeout(300);
  await expect(page.getByRole("heading", { name: "Portfolio B" })).toBeVisible();
});

test("does not refresh portfolio data for each import status poll", async ({ page }) => {
  const { counts } = await openWorkspace(page);
  const dashboardReads = counts.dashboardReads["portfolio-a"];
  await page.locator("#csv-file").setInputFiles({
    name: "statement.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("external_id,kind,currency,effective_at,amount,instrument,quantity,unit_price,fees\n"),
  });
  await page.getByRole("button", { name: "Create preview" }).click();
  await expect.poll(() => counts.importPolls, { timeout: 6000 }).toBeGreaterThanOrEqual(2);
  expect(counts.dashboardReads["portfolio-a"]).toBe(dashboardReads);
});

test("offers only the en-US interface", async ({ page }) => {
  await installApi(page);
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("lang", "en-US");
  await expect(page.locator("#locale")).toHaveCount(0);
});

test("ignores a preview response after switching portfolios", async ({ page }) => {
  const { counts, releaseLateImportPreview } = await openWorkspace(page, { holdImportPreview: true });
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

test("ignores a late resume error after switching portfolios", async ({ page }) => {
  const { counts, releaseLateImportResume } = await openWorkspace(page, {
    holdImportResume: true,
    failImportResume: true,
    importPreviewStatus: "queued",
  });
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
