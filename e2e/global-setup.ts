import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { chromium } from "@playwright/test";
import { AUTH_STATE, login, screenshotDir } from "./helpers";

export default async function globalSetup() {
  const baseURL = process.env.E2E_BASE_URL || "http://127.0.0.1:3002";
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome",
  });
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  await login(page);
  mkdirSync(dirname(AUTH_STATE), { recursive: true });
  await context.storageState({ path: AUTH_STATE });
  mkdirSync(screenshotDir(), { recursive: true });
  await browser.close();
}
