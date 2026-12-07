import { expect, test, type Page, type Route } from "@playwright/test";

function reportJob(id: string, status: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    portfolio_id: "portfolio-a",
    kind: "report",
    status,
    attempt_number: 1,
    input_manifest: {
      manifest: {
        portfolio_revision: 4,
        period: { type: "valuation_instant", as_of: "2026-12-05T21:00:00Z", knowledge_cutoff: "2026-12-06T12:00:00Z" },
        source_simulation_id: "simulation-source",
        calculation_version: "simulation-scenario-report-v1",
        source_calculation_version: "simulation-v1",
        sources: { prices: [{ id: "price-v2", source: "Synthetic fixture", version: 2 }], fx_observation_ids: [] },
        assumptions: ["This report describes one hypothetical trade."],
        data_gaps: [],
      },
      manifest_sha256: "a".repeat(64),
    },
    result: null,
    failure_code: null,
    artifact_sha256: null,
    expires_at: null,
    created_at: "2026-12-07T12:00:00Z",
    updated_at: "2026-12-07T12:00:00Z",
    replayed: false,
    ...overrides,
  };
}

async function installReportMocks(page: Page) {
  let retryCount = 0;
  let createCount = 0;
  await page.route("**/api/v1/**", async (route: Route) => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname.replace(/^\/api\/v1\//, "");
    const method = request.method();
    if (pathname === "auth/session") {
      await route.fulfill({ json: { authenticated: true, csrf_token: "csrf-token", user: { display_name: "Analyst" } } });
    } else if (pathname === "portfolios" && method === "GET") {
      await route.fulfill({ json: { items: [{ id: "portfolio-a", name: "Portfolio A", base_currency: "BRL", version: 4 }] } });
    } else if (pathname === "assets") {
      await route.fulfill({ json: { items: [{ symbol: "ATLS", name: "Atlas Demo", currency: "BRL", quantity_precision: 8 }] } });
    } else if (pathname === "portfolios/portfolio-a" && method === "GET") {
      await route.fulfill({ json: { id: "portfolio-a", name: "Portfolio A", base_currency: "BRL", version: 4 } });
    } else if (pathname === "portfolios/portfolio-a/reports/report-failed" && method === "GET") {
      await route.fulfill({ json: retryCount === 0 ? reportJob("report-failed", "failed", { failure_code: "report_processing_error" }) : reportJob("report-failed", "completed", {
        failure_code: null,
        artifact_sha256: "b".repeat(64),
        result: { manifest_sha256: "a".repeat(64), artifact_sha256: "b".repeat(64), content_type: "application/json", byte_length: 240 },
      }) });
    } else if (pathname === "portfolios/portfolio-a/reports/report-failed/retry" && method === "POST") {
      retryCount += 1;
      await route.fulfill({ status: 202, json: reportJob("report-failed", "queued", { attempt_number: 2 }) });
    } else if (pathname === "portfolios/portfolio-a/reports/report-expired" && method === "GET") {
      await route.fulfill({ json: reportJob("report-expired", "expired", { expires_at: "2000-01-01T00:00:00Z" }) });
    } else if (pathname === "portfolios/portfolio-a/reports" && method === "POST") {
      createCount += 1;
      expect(request.postDataJSON()).toEqual({ simulation_job_id: "simulation-source" });
      await route.fulfill({ status: 202, json: reportJob("report-new", "queued") });
    } else if (pathname === "portfolios/portfolio-a/reports/report-new" && method === "GET") {
      await route.fulfill({ json: reportJob("report-new", "completed", {
        artifact_sha256: "c".repeat(64),
        result: { manifest_sha256: "a".repeat(64), artifact_sha256: "c".repeat(64), content_type: "application/json", byte_length: 240 },
      }) });
    } else {
      await route.fulfill({ status: 404, json: { detail: `Unexpected mock request: ${method} ${pathname}` } });
    }
  });
  return { get retryCount() { return retryCount; }, get createCount() { return createCount; } };
}

test("retries a failed report from the same immutable manifest", async ({ page }) => {
  const state = await installReportMocks(page);
  await page.goto("/portfolios/portfolio-a/reports/report-failed");
  await expect(page.getByText("The report could not be prepared.")).toBeVisible();
  await expect(page.getByText("report_processing_error")).toBeVisible();
  await page.getByRole("button", { name: "Retry report" }).click();
  await expect(page.getByText("Report is ready to download.")).toBeVisible({ timeout: 5000 });
  expect(state.retryCount).toBe(1);
  await expect(page.getByRole("link", { name: "Download JSON report" })).toBeVisible();
});

test("regenerates an expired report from its original simulation", async ({ page }) => {
  const state = await installReportMocks(page);
  await page.goto("/portfolios/portfolio-a/reports/report-expired");
  await expect(page.getByText("This report has expired.")).toBeVisible();
  await page.getByRole("button", { name: "Generate a new report from the same simulation" }).click();
  await expect(page).toHaveURL(/\/portfolios\/portfolio-a\/reports\/report-new$/);
  await expect(page.getByText("Report is ready to download.")).toBeVisible({ timeout: 5000 });
  expect(state.createCount).toBe(1);
});

test("shows a recoverable error instead of a permanent preparing state for an unavailable report", async ({ page }) => {
  await installReportMocks(page);
  await page.goto("/portfolios/portfolio-a/reports/report-missing");
  await expect(page.getByText("This report status is unavailable. Check the report link and try again.")).toBeVisible();
  await expect(page.getByText("Preparing report…")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
});
