import { isValidTotpSecret } from "./totp";

export interface AuthConfig {
  passwordHash?: string;
  totpSecret: string;
  sessionSecret: string;
  accountName: string;
  accountEmail: string;
}

/**
 * Reads the single-operator credentials from the environment. Returns null when
 * the deployment is not configured — callers must fail closed.
 */
export function getAuthConfig(): AuthConfig | null {
  const passwordHash = process.env.AUTH_PASSWORD_HASH?.trim();
  const totpSecret = process.env.AUTH_TOTP_SECRET?.trim();
  const sessionSecret = process.env.SESSION_SECRET?.trim();
  if (!totpSecret || !sessionSecret) return null;
  if (passwordHash && !passwordHash.startsWith("scrypt$")) return null;
  if (!isValidTotpSecret(totpSecret)) return null;
  if (sessionSecret.length < 32) return null;
  return {
    ...(passwordHash ? { passwordHash } : {}),
    totpSecret,
    sessionSecret,
    accountName: process.env.AUTH_ACCOUNT_NAME?.trim() || "Owner",
    accountEmail: process.env.AUTH_ACCOUNT_EMAIL?.trim() || "owner@unrift.local",
  };
}

let timezoneCache: string | null = null;

export function appTimezone(): string {
  if (timezoneCache) return timezoneCache;
  const configured = process.env.UNRIFT_TIMEZONE?.trim() || "Europe/Stockholm";
  try {
    new Intl.DateTimeFormat("en", { timeZone: configured });
    timezoneCache = configured;
  } catch {
    timezoneCache = "Europe/Stockholm";
  }
  return timezoneCache;
}
