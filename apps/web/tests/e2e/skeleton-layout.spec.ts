import { expect, test } from "@playwright/test";

test("keeps page skeletons within their container and shows the title at desktop and mobile widths", async ({ page }, testInfo) => {
  let releaseSessionRequest!: () => void;
  let markSessionRequestStarted!: () => void;
  const sessionRequestGate = new Promise<void>((resolve) => { releaseSessionRequest = resolve; });
  const sessionRequestStarted = new Promise<void>((resolve) => { markSessionRequestStarted = resolve; });

  await page.route("**/api/v1/auth/session", async (route) => {
    markSessionRequestStarted();
    await sessionRequestGate;
    await route.continue();
  });

  try {
    await page.setViewportSize({ width: 1920, height: 900 });
    await page.goto("/portfolios/portfolio-a/simulation");
    await sessionRequestStarted;

    const skeleton = page.locator(".loading-layout .page-skeleton");
    const titleLines = skeleton.locator(".page-skeleton-heading-title > b");
    await expect(skeleton).toBeVisible();
    await expect(skeleton).toHaveAttribute("data-skeleton-page", "simulation");
    await expect(titleLines.first()).toBeVisible();
    await expect(titleLines.nth(1)).toBeHidden();
    await page.screenshot({ path: testInfo.outputPath("workspace-skeleton-desktop.png"), fullPage: true });

    const desktopContainerWidth = (await page.locator(".loading-content").boundingBox())?.width ?? 0;
    const desktopSkeletonWidth = (await skeleton.boundingBox())?.width ?? 0;
    expect(desktopContainerWidth).toBe(1200);
    expect(desktopSkeletonWidth).toBeLessThanOrEqual(desktopContainerWidth);

    await page.setViewportSize({ width: 320, height: 850 });
    await expect(titleLines.nth(1)).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("workspace-skeleton-mobile.png"), fullPage: true });
    const mobileContainerWidth = (await page.locator(".loading-content").boundingBox())?.width ?? 0;
    const mobileSkeletonWidth = (await skeleton.boundingBox())?.width ?? 0;
    expect(mobileSkeletonWidth).toBeLessThanOrEqual(mobileContainerWidth);
  } finally {
    releaseSessionRequest();
  }
});
