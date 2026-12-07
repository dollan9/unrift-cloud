import fs from "node:fs";
import { createHmac } from "node:crypto";

export interface Credentials {
  password: string;
  totpSecret: string;
}

export const AUTH_STATE =
  process.env.E2E_AUTH_STATE || "test-results/auth-state.json";

export function readCredentials(): Credentials {
  const file = process.env.E2E_CREDENTIALS_FILE || "/root/.unrift-cloud/credentials.txt";
  const content = fs.readFileSync(file, "utf8");
  const password = /^Password:\s*(.+)$/m.exec(content)?.[1]?.trim();
  const totpSecret = /^TOTP secret \(base32\):\s*(.+)$/m.exec(content)?.[1]?.trim();
  if (!password || !totpSecret) {
    throw new Error(`Could not parse credentials from ${file}`);
  }
  return { password, totpSecret };
}

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function decodeBase32(input: string): Buffer {
  const clean = input.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of clean) {
    const index = ALPHABET.indexOf(char);
    if (index === -1) continue;
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function totp(secret: string, at = Date.now()): { code: string; step: number } {
  const step = Math.floor(at / 1000 / 30);
  const counter = Buffer.alloc(8);
  counter.writeUInt32BE(Math.floor(step / 2 ** 32), 0);
  counter.writeUInt32BE(step % 2 ** 32, 4);
  const digest = createHmac("sha1", decodeBase32(secret)).update(counter).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const binary =
    ((digest[offset]! & 0x7f) << 24) |
    ((digest[offset + 1]! & 0xff) << 16) |
    ((digest[offset + 2]! & 0xff) << 8) |
    (digest[offset + 3]! & 0xff);
  return { code: String(binary % 1_000_000).padStart(6, "0"), step };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForFreshStep(secret: string) {
  const { step } = totp(secret);
  const stepEnds = (step + 1) * 30_000;
  const remaining = stepEnds - Date.now();
  if (remaining < 8_000) await sleep(remaining + 1_500);
}

export async function login(page: import("@playwright/test").Page) {
  const credentials = readCredentials();
  await page.goto("/login");
  await page.waitForLoadState("networkidle");
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await waitForFreshStep(credentials.totpSecret);
    await page.getByLabel("Password").fill(credentials.password);
    await page.getByLabel("Authentication code").fill(totp(credentials.totpSecret).code);
    await page.getByRole("button", { name: "Sign in" }).click();
    try {
      await page.waitForURL((url) => url.pathname === "/", { timeout: 8_000 });
      return;
    } catch {
      if (!(await page.locator(".form-error").isVisible().catch(() => false))) throw new Error("Login did not redirect");
      await sleep(30_000);
    }
  }
  throw new Error("Login failed after retries");
}

export function screenshotDir(): string {
  return process.env.E2E_SCREENSHOT_DIR || "test-results/screenshots";
}
