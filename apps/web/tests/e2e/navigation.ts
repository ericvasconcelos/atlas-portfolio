import { expect, type Page } from "@playwright/test";

export async function expectAppUrl(page: Page, pathname: RegExp) {
  const appOrigin = new URL(process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000").origin;
  await expect(page).toHaveURL((url) => url.origin === appOrigin && pathname.test(url.pathname));
}
