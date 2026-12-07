import { expect, test, type Route } from "@playwright/test";

test("recovers a simulation accepted after navigation and resumes polling after a temporary error", async ({ page }) => {
  let releaseSimulation!: () => void;
  const simulationHeld = new Promise<void>((resolve) => { releaseSimulation = resolve; });
  let submissionCount = 0;
  let statusReads = 0;
  const acceptedJob = {
    id: "simulation-a1",
    portfolio_id: "portfolio-a",
    kind: "simulation",
    status: "queued",
    attempt_number: 0,
    input_manifest: { valuation_id: "valuation-a1", portfolio_version: 1 },
    result: null,
    failure_code: null,
    replay_of: null,
    result_matches_replay: null,
    created_at: "2026-12-07T12:00:00Z",
    updated_at: "2026-12-07T12:00:00Z",
    replayed: false,
  };
  const completeJob = {
    ...acceptedJob,
    status: "completed",
    result: {
      outcome: "accepted",
      rule_code: null,
      explanation: "The hypothetical trade passed the supported portfolio rules.",
      currency: "BRL",
      instrument: "ATLS",
      kind: "purchase",
      quantity: "1",
      unit_price: "12.00",
      fees: "2.00",
      gross_value: "12.00",
      cash_before: "100.00",
      cash_after: "86.00",
      quantity_before: "0",
      quantity_after: "1",
      position_value_before: "0.00",
      position_value_after: "12.00",
      portfolio_value_before: "100.00",
      portfolio_value_after: "98.00",
      concentration_before: {},
      concentration_after: { ATLS: "12.24489796" },
    },
  };

  await page.route("**/api/v1/**", async (route: Route) => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname.replace(/^\/api\/v1\//, "");
    const method = request.method();
    if (pathname === "auth/session") {
      await route.fulfill({ json: { authenticated: true, csrf_token: "csrf-token", user: { display_name: "Investor" } } });
    } else if (pathname === "portfolios" && method === "GET") {
      await route.fulfill({ json: { items: [{ id: "portfolio-a", name: "Portfolio A", base_currency: "BRL", version: 1 }] } });
    } else if (pathname === "assets") {
      await route.fulfill({ json: { items: [{ symbol: "ATLS", name: "Atlas Demo", currency: "BRL", quantity_precision: 8 }] } });
    } else if (pathname === "portfolios/portfolio-a" && method === "GET") {
      await route.fulfill({ json: { id: "portfolio-a", name: "Portfolio A", base_currency: "BRL", version: 1 } });
    } else if (pathname === "portfolios/portfolio-a/dashboard") {
      await route.fulfill({ json: { portfolio: { id: "portfolio-a", name: "Portfolio A", base_currency: "BRL", version: 1 }, currency: "BRL", cash: "100.00", portfolio_value: "100.00", completeness: "complete", positions: [] } });
    } else if (pathname === "portfolios/portfolio-a/valuations" && method === "POST") {
      await route.fulfill({ status: 201, json: { id: "valuation-a1" } });
    } else if (pathname === "portfolios/portfolio-a/simulations" && method === "POST") {
      submissionCount += 1;
      await simulationHeld;
      await route.fulfill({ status: 202, json: acceptedJob });
    } else if (pathname === "portfolios/portfolio-a/simulations/simulation-a1" && method === "GET") {
      statusReads += 1;
      if (statusReads === 1) {
        await route.fulfill({ status: 503, json: { detail: "Temporary unavailable" } });
      } else {
        await route.fulfill({ json: completeJob });
      }
    } else {
      await route.fulfill({ status: 404, json: { detail: `Unexpected mock request: ${method} ${pathname}` } });
    }
  });

  await page.goto("/portfolios/portfolio-a");
  await expect(page.getByRole("heading", { name: "Portfolio A" })).toBeVisible();
  await page.getByRole("link", { name: "Simulation", exact: true }).click();
  await page.getByLabel("Quantity").fill("1");
  await page.getByRole("button", { name: "Run simulation" }).click();
  await expect.poll(() => submissionCount).toBe(1);

  await page.getByRole("link", { name: "Overview", exact: true }).click();
  await expect(page).toHaveURL("http://localhost:3000/portfolios/portfolio-a");
  releaseSimulation();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem("atlas:portfolio:portfolio-a:latest-simulation"))).toBe("simulation-a1");

  await page.getByRole("link", { name: "Simulation", exact: true }).click();
  await expect(page).toHaveURL(/\/portfolios\/portfolio-a\/simulation\/simulation-a1$/);
  await expect(page.getByText("The hypothetical trade passed the supported portfolio rules.")).toBeVisible({ timeout: 5000 });
  expect(statusReads).toBeGreaterThan(1);
});
