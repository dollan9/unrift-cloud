import { expect, test } from "@playwright/test";
import { AUTH_STATE } from "./helpers";

test.use({ storageState: AUTH_STATE });

test.describe("daily overview", () => {
  test("shows verified and unverified work and supports date navigation", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Today");
    await expect(page.getByText("Test environment").first()).toBeVisible();
    await expect(page.getByRole("heading", { name: "Verified work" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Unverified" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Knowledge & decisions" })).toBeVisible();
    await expect(page.getByText("Backup health")).toBeVisible();

    await page.getByRole("button", { name: "Previous day" }).click();
    await expect(page).toHaveURL(/\?date=\d{4}-\d{2}-\d{2}/);
    await expect(page.getByRole("button", { name: "Today" })).toBeVisible();
    await page.getByRole("button", { name: "Today" }).click();
    await expect(page).toHaveURL(/\/(\?date=\d{4}-\d{2}-\d{2})?$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Today");
  });
});

test.describe("storage", () => {
  test("explores folders, paginates, downloads, checks integrity and restores", async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto("/storage");
    await expect(page.getByRole("heading", { name: "Capacity" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Explorer" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Backups" })).toBeVisible();

    // Navigate the read-only hierarchy.
    await page.getByRole("button", { name: "Media", exact: true }).first().click();
    await expect(page.locator(".breadcrumbs")).toContainText("Media");
    await page.getByRole("button", { name: "Images", exact: true }).click();
    await expect(page.locator(".breadcrumbs")).toContainText("Images");

    // Cursor pagination keeps the browser payload bounded.
    await expect(page.getByText(/Showing 1–12 of 15/)).toBeVisible();
    await page.getByRole("button", { name: "Next page" }).click();
    await expect(page.getByText(/Showing 13–15 of 15/)).toBeVisible();
    await page.getByRole("button", { name: "Previous page" }).click();
    await expect(page.getByText(/Showing 1–12 of 15/)).toBeVisible();

    // A streamed download is available as a real file.
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("link", { name: "Download plate-01.png" }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe("plate-01.png");
    const downloadPath = await download.path();
    expect(downloadPath).toBeTruthy();

    // Integrity check runs through the adapter job protocol.
    await page.getByRole("button", { name: "Run integrity check" }).click();
    await expect(page.getByText("1 mismatches")).toBeVisible({ timeout: 30_000 });

    // Restore requires a preview, then confirms conflict replacement.
    await page.getByRole("button", { name: "Preview" }).first().click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Restore from backup")).toBeVisible();
    await expect(dialog.getByText("Contents", { exact: true })).toBeVisible();
    const ack = dialog.getByRole("checkbox");
    if (await ack.isVisible()) await ack.check();
    await dialog.getByRole("button", { name: "Restore backup" }).click();
    await expect(page.getByText("Restore completed")).toBeVisible({ timeout: 30_000 });
    await expect(dialog.getByText(/Restored \d+ objects/)).toBeVisible();
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(dialog).toBeHidden();
  });
});

test.describe("settings", () => {
  test("switches theme, saves policy, pairs a device and shows live health", async ({ page }) => {
    test.setTimeout(90_000);
    await page.goto("/settings");
    await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
    await expect(page.getByText("Event stream active")).toBeVisible();
    await expect(page.getByText("Studio Mac")).toBeVisible();

    // Theme preference is persisted and applied immediately.
    await page.getByRole("button", { name: "Dark", exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.getByRole("button", { name: "Light", exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

    // Policy update uses optimistic concurrency (version + If-Match).
    const retention = page.getByLabel("Retention days");
    const current = Number(await retention.inputValue());
    const next = current === 45 ? 47 : 45;
    await retention.fill(String(next));
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Backup policy saved")).toBeVisible();
    await expect(retention).toHaveValue(String(next));
    await expect(page.getByText(/^v\d+$/).first()).toBeVisible();

    // Pairing issues a one-time code and late-claims a mock device.
    await page.getByRole("button", { name: "Generate pairing code" }).click();
    const code = page.locator(".pairing-code strong");
    await expect(code).toHaveText(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    await expect(page.getByText("Device paired").first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("Unrift Desktop").first()).toBeVisible();
  });
});

test.describe("storage sorting", () => {
  test("reorders backup history from a column header", async ({ page }) => {
    await page.goto("/storage");
    const header = page.locator(".backups-table thead th").first();
    await expect(header).toHaveAttribute("aria-sort", "descending");
    const firstId = page.locator(".backups-table tbody tr").first().locator(".cell-mono");
    await expect(firstId).toBeVisible();
    const newest = await firstId.innerText();

    await header.getByRole("button", { name: "Created" }).click();
    await expect(header).toHaveAttribute("aria-sort", "ascending");
    await expect(page.locator(".backups-table tbody tr").first().locator(".cell-mono")).not.toHaveText(newest);
  });
});
