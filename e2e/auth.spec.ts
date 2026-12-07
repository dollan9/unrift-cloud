import { expect, test } from "@playwright/test";
import { AUTH_STATE } from "./helpers";

test.describe("unauthenticated access", () => {
  test("redirects pages to login and rejects API calls", async ({ page }) => {
    const response = await page.request.get("/api/overview");
    expect(response.status()).toBe(401);

    await page.goto("/");
    await expect(page).toHaveURL(/\/login\?next=%2F/);
    await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();

    await page.goto("/storage");
    await expect(page).toHaveURL(/\/login\?next=%2Fstorage/);

    await page.goto("/settings");
    await expect(page).toHaveURL(/\/login\?next=%2Fsettings/);
  });

  test("rejects a wrong password without revealing which factor failed", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("Password").fill("definitely-the-wrong-password");
    await page.getByLabel("Authentication code").fill("000000");
    await page.getByRole("button", { name: "Sign in" }).click();
    const error = page.locator(".form-error");
    await expect(error).toBeVisible();
    await expect(error).toContainText("Invalid password or authentication code");
    await expect(page).toHaveURL(/\/login/);
  });
});

test.describe("session lifecycle", () => {
  test.use({ storageState: AUTH_STATE });

  test("signs out and clears the session cookie", async ({ page }) => {
    await page.goto("/settings");
    await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Sign out" }).first().click();
    await expect(page).toHaveURL(/\/login/);

    const guarded = await page.request.get("/api/storage/summary");
    expect(guarded.status()).toBe(401);

    await page.goto("/");
    await expect(page).toHaveURL(/\/login/);
  });
});
