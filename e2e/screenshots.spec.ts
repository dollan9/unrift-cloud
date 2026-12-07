import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE, screenshotDir } from "./helpers";

const baseURL = process.env.E2E_BASE_URL || "http://127.0.0.1:3002";
const round = process.env.E2E_ROUND || "round1";
const themes = ["light", "dark"] as const;

async function prepare(page: import("@playwright/test").Page) {
  await page.addStyleTag({ content: "*, *::before, *::after { animation: none !important; transition: none !important; }" });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(900);
}

async function capture(
  page: import("@playwright/test").Page,
  name: string,
) {
  await prepare(page);
  mkdirSync(path.dirname(path.join(screenshotDir(), round, name)), { recursive: true });
  await page.screenshot({
    path: path.join(screenshotDir(), round, name),
    fullPage: true,
    animations: "disabled",
  });
}

test("captures the responsive, dual-theme screenshot matrix", async ({ browser }) => {
  test.setTimeout(240_000);
  for (const viewport of [
    { name: "desktop", width: 1440, height: 900, isMobile: false },
    { name: "mobile", width: 390, height: 844, isMobile: true },
  ]) {
    for (const theme of themes) {
      const common = {
        baseURL,
        viewport: { width: viewport.width, height: viewport.height },
        isMobile: viewport.isMobile,
        hasTouch: viewport.isMobile,
        deviceScaleFactor: viewport.isMobile ? 2 : 1,
      };

      const anonymous = await browser.newContext({ ...common, storageState: { cookies: [], origins: [] } });
      await anonymous.addCookies([
        { name: "unrift_theme", value: theme, url: baseURL, sameSite: "Lax" },
      ]);
      const loginPage = await anonymous.newPage();
      await loginPage.goto("/login");
      await expect(loginPage.getByRole("button", { name: "Sign in" })).toBeVisible();
      await capture(loginPage, `${round}-${viewport.name}-${theme}-login.png`);
      await anonymous.close();

      const context = await browser.newContext({ ...common, storageState: AUTH_STATE });
      await context.addCookies([
        { name: "unrift_theme", value: theme, url: baseURL, sameSite: "Lax" },
      ]);
      const page = await context.newPage();

      await page.goto("/");
      await expect(page.getByRole("heading", { level: 1 })).toContainText(/Today|Not connected/);
      await capture(page, `${round}-${viewport.name}-${theme}-home.png`);

      await page.goto("/storage");
      await expect(
        page.getByRole("heading", { name: /^(Capacity|Surface readiness)$/ }),
      ).toBeVisible();
      await capture(page, `${round}-${viewport.name}-${theme}-storage.png`);

      await page.goto("/settings");
      await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Connection" })).toBeVisible();
      await capture(page, `${round}-${viewport.name}-${theme}-settings.png`);

      await context.close();
    }
  }
});
