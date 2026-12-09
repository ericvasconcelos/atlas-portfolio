import { expect, test, type Page } from "@playwright/test";

const portfolio = { id: "portfolio-a", name: "Routing portfolio", base_currency: "BRL", version: 1 };
const portfolioPath = `/portfolios/${portfolio.id}`;

async function mockWorkspace(
  page: Page,
  options: { authenticated?: boolean; holdList?: boolean; holdEntry?: boolean } = {},
) {
  if (options.authenticated === false) {
    await page.context().clearCookies({ name: "atlas_session" });
  }
  const portfolioList = Promise.withResolvers<void>();
  const entryPost = Promise.withResolvers<void>();
  const requests: string[] = [];
  const authenticated = options.authenticated !== false;
  let cash = "100.00";

  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname;
    const path = pathname.slice("/api/v1".length);
    const operation = `${request.method()} ${path}`;
    requests.push(operation);

    switch (operation) {
      case "GET /auth/session":
        await route.fulfill({ json: {
          authenticated,
          csrf_token: "csrf-token",
          ...(authenticated && { user: { display_name: "Demo investor" } }),
        } });
        return;
      case "GET /portfolios":
        if (options.holdList) await portfolioList.promise;
        await route.fulfill({ json: { items: [portfolio] } });
        return;
      case `GET ${portfolioPath}/dashboard`:
        await route.fulfill({ json: {
          portfolio,
          portfolio_id: portfolio.id,
          portfolio_version: portfolio.version,
          currency: portfolio.base_currency,
          cash,
          portfolio_value: cash,
          position_value: "0.00",
          positions: [],
          completeness: "complete",
        } });
        return;
      case `GET ${portfolioPath}/entries`:
      case `GET ${portfolioPath}/reconciliations`:
      case "GET /assets":
        await route.fulfill({ json: { items: [] } });
        return;
      case `POST ${portfolioPath}/entries`:
        if (options.holdEntry) await entryPost.promise;
        cash = "125.00";
        await route.fulfill({ status: 201, json: { id: "new-entry" } });
        return;
      case `GET ${portfolioPath}/imports/batch-a`:
        await route.fulfill({ json: {
          id: "batch-a",
          portfolio_id: portfolio.id,
          status: "preview",
          can_confirm: false,
          can_resume: false,
          row_count: 0,
          base_version: 1,
          file_hash: "a".repeat(64),
          mapping_version: "canonical-csv-v1",
          mapping_hash: "b".repeat(64),
          rows: [],
        } });
        return;
      default:
        await route.fulfill({ status: 404, json: { detail: `Unexpected request ${operation}` } });
    }
  });

  return { requests, releaseList: portfolioList.resolve, releaseEntry: entryPost.resolve };
}

test("redirects an unknown section after the authenticated portfolio list resolves", async ({ page }) => {
  const { requests, releaseList } = await mockWorkspace(page, { holdList: true });
  const unknownPath = `${portfolioPath}/unknown-section/legacy-tail`;

  try {
    await page.goto(unknownPath);
    await expect.poll(() => requests.includes("GET /portfolios")).toBe(true);
    await expect(page).toHaveURL(unknownPath);
    expect(requests).not.toContain(`GET ${portfolioPath}/dashboard`);
  } finally {
    releaseList();
  }

  await expect(page).toHaveURL(portfolioPath);
  await expect(page.getByRole("heading", { name: portfolio.name })).toBeVisible();
});

test("renders the public home for a visitor opening a private deep link", async ({ page }) => {
  const { requests } = await mockWorkspace(page, { authenticated: false });
  const unknownPath = `${portfolioPath}/unknown-section`;

  await page.goto(unknownPath);

  await expect(page.getByRole("heading", { name: "Your investment decisions begin with clarity." })).toBeVisible();
  const publicUrl = new URL(page.url());
  expect(publicUrl.pathname).toBe("/");
  expect(publicUrl.searchParams.get("return_to")).toBe(unknownPath);
  await expect(page.locator(".workspace")).toHaveCount(0);
  expect(requests).toEqual([]);
});

test("keeps the first section and detail ID on legacy links with extra segments", async ({ page }) => {
  const { requests } = await mockWorkspace(page);
  const activityTail = `${portfolioPath}/activity/legacy-tail`;
  const batchTail = `${portfolioPath}/imports/batch-a/legacy-tail`;

  await page.goto(activityTail);
  await expect(page.getByRole("heading", { name: "Activity", exact: true })).toBeVisible();
  await expect(page).toHaveURL(activityTail);

  await page.goto(batchTail);
  await expect(page.getByRole("heading", { name: "Import details" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Import results" })).toBeVisible();
  await expect.poll(() => requests.includes(`GET ${portfolioPath}/imports/batch-a`)).toBe(true);
  await expect(page).toHaveURL(batchTail);
});

test("restores focus to the mobile menu trigger after Escape and navigation", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await mockWorkspace(page);
  await page.goto(portfolioPath);
  const heading = page.getByRole("heading", { name: portfolio.name });
  await expect(heading).toBeVisible();

  const trigger = page.getByRole("button", { name: "Open navigation menu" });
  const drawer = page.getByRole("dialog", { name: "Portfolio navigation" });
  const close = drawer.getByRole("button", { name: "Close navigation menu" });
  await trigger.press("Enter");
  await expect(close).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  await expect(trigger).toBeFocused();

  await trigger.press("Enter");
  await expect(close).toBeFocused();
  await drawer.getByRole("link", { name: "Activity", exact: true }).press("Enter");
  await expect(trigger).toBeFocused();
  await expect(drawer).toHaveCount(0);

  await trigger.press("Enter");
  await expect(close).toBeFocused();
  await drawer.getByRole("link", { name: "Overview", exact: true }).press("Enter");
  await expect(trigger).toBeFocused();
  await expect(drawer).toHaveCount(0);
});

test("refreshes cash on Reconciliation when an Activity write commits after navigation", async ({ page }) => {
  const { requests, releaseEntry } = await mockWorkspace(page, { holdEntry: true });
  const cash = page.locator(".reconciliation-metrics strong");

  try {
    await page.goto(`${portfolioPath}/activity`);
    await page.getByLabel("Amount", { exact: true }).fill("25.00");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect.poll(() => requests.includes(`POST ${portfolioPath}/entries`)).toBe(true);

    await page.getByRole("link", { name: "Reconciliation", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Reconcile cash" })).toBeVisible();
    await expect(cash).toContainText("100.00");
  } finally {
    releaseEntry();
  }

  await expect(cash).toContainText("125.00");
  await expect(page.locator(".success-message")).toHaveCount(0);
});
