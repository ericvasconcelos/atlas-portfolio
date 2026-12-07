import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type Route } from "@playwright/test";

const portfolio = { id: "portfolio-a", name: "Demo portfolio", base_currency: "BRL", version: 1 };

function createDeferred() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => { release = resolve; });
  return { promise, release };
}

async function installApi(page: Page, authenticated = true, options: { holdSession?: boolean } = {}) {
  const session = createDeferred();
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
          price: { source: "Atlas demo", reference_date: "2026-12-04", version: 1 },
        }],
        completeness: "complete",
      } });
      return;
    }
    if (pathname === "portfolios/portfolio-a/entries" && request.method() === "GET") {
      await route.fulfill({ json: { items: [] } });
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
    if (pathname === "portfolios/portfolio-a/imports" && request.method() === "POST") {
      await route.fulfill({ status: 201, json: {
        id: "import-1",
        portfolio_id: portfolio.id,
        status: "preview",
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

    await route.fulfill({ status: 404, json: { detail: `Unexpected mock request: ${request.method()} ${pathname}` } });
  });

  return { releaseSession: session.release };
}

async function openWorkspace(page: Page) {
  await installApi(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Demo portfolio" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
}

async function expectNoAxeViolations(page: Page) {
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

test("has no axe WCAG A/AA violations on the signed-out screen", async ({ page }) => {
  await installApi(page, false);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /sign in with a local demo account/i })).toBeVisible();

  await expectNoAxeViolations(page);
});

test("keeps the skip-link target focused while the workspace loads", async ({ page }) => {
  const { releaseSession } = await installApi(page, true, { holdSession: true });
  await page.goto("/");
  await expect(page.getByRole("status")).toContainText("Loading portfolio data");

  const skipLink = page.getByRole("link", { name: "Skip to portfolio workspace" });
  await page.keyboard.press("Tab");
  await expect(skipLink).toBeFocused();
  await page.keyboard.press("Enter");
  const workspaceTarget = page.locator("#portfolio-workspace");
  await expect(workspaceTarget).toBeFocused();

  releaseSession();
  await expect(page.getByRole("heading", { name: "Demo portfolio" })).toBeVisible();
  await expect(workspaceTarget).toBeFocused();
});

test("supports the skip link and keyboard traversal across the workspace", async ({ page }) => {
  await openWorkspace(page);

  const skipLink = page.getByRole("link", { name: "Skip to portfolio workspace" });
  await page.keyboard.press("Tab");
  await expect(skipLink).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#portfolio-workspace")).toBeFocused();

  const tabStops = [
    page.getByRole("button", { name: "Sign out" }),
    page.getByLabel("Portfolio name"),
    page.getByLabel("Base currency"),
    page.getByRole("button", { name: "Create a portfolio" }),
    page.getByLabel("Choose a portfolio"),
    page.getByLabel("Transaction type"),
    page.getByLabel("Amount", { exact: true }),
    page.getByLabel("Fees"),
    page.getByRole("button", { name: "Save", exact: true }),
    page.getByRole("region", { name: "Portfolio positions and price evidence" }),
    page.getByLabel("CSV statement"),
    page.getByRole("button", { name: "Create preview" }),
    page.getByLabel("Statement balance"),
    page.getByLabel("Tolerance"),
    page.getByRole("button", { name: "Save reconciliation" }),
    page.getByRole("button", { name: "Record missing fee" }),
  ];

  for (const tabStop of tabStops) {
    await page.keyboard.press("Tab");
    await expect(tabStop).toBeFocused();
  }
});

test("has no axe WCAG A/AA violations in the workspace or CSV preview", async ({ page }) => {
  await openWorkspace(page);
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

test("reflows without page-level horizontal scrolling at 320 CSS pixels", async ({ page }) => {
  await openWorkspace(page);
  await page.setViewportSize({ width: 320, height: 900 });

  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
