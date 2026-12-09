import { chromium, expect } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const storageStatePath = join(process.cwd(), "test-results", "authenticated-storage-state.json");

export default async function globalSetup() {
  const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3010";
  const browser = await chromium.launch();
  const context = await browser.newContext();

  try {
    const page = await context.newPage();
    await page.goto(baseURL);
    await page.getByRole("link", { name: "Sign in" }).click();
    await page.waitForURL((url) => url.pathname.startsWith("/realms/atlas/protocol/openid-connect/auth"));
    await page.locator("#username").fill("atlas-investor");
    await page.locator("#password").fill("atlas-investor-demo");
    await page.locator("#kc-login").click();
    await page.waitForURL((url) => url.origin === new URL(baseURL).origin && url.pathname.startsWith("/portfolios"), { timeout: 30000 });
    await expect(page.locator(".workspace")).toBeVisible();

    const state = await context.storageState();
    const appCookies = state.cookies.filter((cookie) => cookie.name === "atlas_session" || cookie.name === "atlas_csrf");
    if (!appCookies.some((cookie) => cookie.name === "atlas_session")) {
      throw new Error("The local Keycloak flow did not create an Atlas session cookie.");
    }

    await mkdir(join(process.cwd(), "test-results"), { recursive: true });
    await writeFile(storageStatePath, JSON.stringify({ cookies: appCookies, origins: [] }));
  } finally {
    await browser.close();
  }
}
