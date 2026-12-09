import { expect, test } from "@playwright/test";

const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3010";

test("public home, Atlas preferences, and the local Keycloak flow work together", async ({ page }, testInfo) => {
  await page.context().clearCookies();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/");

  await expect(page.getByRole("heading", { name: "Your investment decisions begin with clarity." })).toBeVisible();
  await expect(page.locator(".workspace")).toHaveCount(0);
  await expect(page.locator('meta[name="description"]')).toHaveAttribute("content", /Track portfolio value/);
  const canonicalLink = page.locator('link[rel="canonical"]');
  const canonical = await canonicalLink.count() ? await canonicalLink.getAttribute("href") : null;
  const publicOrigin = canonical ? new URL(canonical).origin : new URL(baseURL).origin;
  if (canonical) expect(new URL(canonical).pathname).toBe("/");
  await expect(page.locator('link[rel="icon"]')).toHaveAttribute("href", /icon\.svg/);
  const openGraphImage = new URL(await page.locator('meta[property="og:image"]').getAttribute("content") ?? "");
  expect(openGraphImage.origin).toBe(publicOrigin);
  await page.screenshot({ path: testInfo.outputPath("public-home-desktop.png"), fullPage: true });

  const localeControl = page.locator(".public-site-header .locale-control select");
  await localeControl.selectOption("pt-BR");
  await page.getByRole("button", { name: "Tema de cores: Claro" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "pt-BR");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "pt-BR");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page).toHaveTitle("Atlas Portfolio | Clareza para investir");

  for (const width of [1440, 768, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.screenshot({ path: testInfo.outputPath(`public-home-${width}.png`), fullPage: true });
  }

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Pular para o conteúdo principal" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#public-main")).toBeFocused();
  await expect(page.locator("#public-main")).toHaveCSS("outline-style", "solid");

  const loginNavigation = page.waitForURL((url) => url.pathname.startsWith("/realms/atlas/protocol/openid-connect/auth"));
  await page.emulateMedia({ colorScheme: "light" });
  await page.getByRole("link", { name: "Entrar" }).click();
  await loginNavigation;
  expect(new URL(page.url()).searchParams.get("ui_locales")).toBe("pt-BR");
  await expect(page.locator("#username")).toBeVisible();
  await expect(page.locator("#username")).not.toHaveAttribute("autofocus", "");
  expect(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.id)).not.toBe("username");
  await expect(page.locator("#kc-header-wrapper")).toHaveCSS("background-image", /atlas-mark-dark\.svg/);
  await page.screenshot({ path: testInfo.outputPath("keycloak-atlas-login.png"), fullPage: true });
  await page.setViewportSize({ width: 320, height: 850 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.screenshot({ path: testInfo.outputPath("keycloak-atlas-login-mobile.png"), fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });

  await page.locator("#username").fill("atlas-investor");
  await page.locator("#password").fill("atlas-investor-demo");
  await page.locator("#kc-login").click();
  await page.waitForURL((url) => url.origin === new URL(baseURL).origin && url.pathname === "/portfolios", { timeout: 30000 });
  await expect(page.locator("html")).toHaveAttribute("lang", "pt-BR");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByRole("heading", { name: "Carteiras", exact: true })).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await page.screenshot({ path: testInfo.outputPath("workspace-after-keycloak-login.png"), fullPage: true });

  await page.getByRole("button", { name: "Sair" }).click();
  await expect(page.getByRole("heading", { name: "Decisões de investimento começam com clareza." })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "pt-BR");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator(".workspace")).toHaveCount(0);
});

test("visitors and expired sessions see the public home on direct private-route access", async ({ page }) => {
  await page.context().clearCookies();
  await page.context().addCookies([{ name: "atlas_session", value: "expired-session", url: baseURL }]);
  const privatePath = "/portfolios/portfolio-a/activity";
  const returnTo = `${privatePath}?source=direct-link`;
  await page.goto(returnTo);

  await expect(page.getByRole("heading", { name: "Your investment decisions begin with clarity." })).toBeVisible();
  const publicUrl = new URL(page.url());
  expect(publicUrl.pathname).toBe("/");
  expect(publicUrl.searchParams.get("return_to")).toBe(returnTo);
  await expect(page.locator(".workspace, .workspace-sidebar, [data-testid='private-portfolio-data']")).toHaveCount(0);

  await page.getByRole("link", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname.startsWith("/realms/atlas/protocol/openid-connect/auth"));
  await page.locator("#username").fill("atlas-investor");
  await page.locator("#password").fill("atlas-investor-demo");
  await page.locator("#kc-login").click();
  await page.waitForURL((url) => url.origin === new URL(baseURL).origin && url.pathname === privatePath && url.searchParams.get("source") === "direct-link", { timeout: 30000 });
  await expect(page.locator(".workspace")).toBeVisible();
});

test("Keycloak honors a saved light theme when the system prefers dark", async ({ page }) => {
  await page.context().clearCookies();
  await page.goto("/");
  await page.getByRole("button", { name: "Color theme: Light" }).click();
  await page.getByRole("button", { name: "Color theme: Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.emulateMedia({ colorScheme: "dark" });
  await page.evaluate(() => {
    document.cookie = "atlas_theme=; Path=/; Max-Age=0; SameSite=Lax";
    document.cookie = "atlas_theme=light; Path=/portfolios; Max-Age=31536000; SameSite=Lax";
  });

  await page.getByRole("link", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname.startsWith("/realms/atlas/protocol/openid-connect/auth"));
  await expect(page.locator("html")).toHaveAttribute("data-atlas-theme", "light");
  await expect(page.locator("#keycloak-bg")).toHaveCSS("background-color", "rgb(242, 246, 247)");
  await expect(page.locator("#kc-header-wrapper")).not.toHaveCSS("background-image", /atlas-mark-dark\.svg/);

  await page.locator("#username").fill("atlas-investor");
  await page.locator("#password").fill("atlas-investor-demo");
  await page.locator("#kc-login").click();
  await page.waitForURL((url) => url.origin === new URL(baseURL).origin && url.pathname === "/portfolios", { timeout: 30000 });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});
