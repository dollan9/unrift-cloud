import { isValidTotpSecret } from "./totp";

export interface AuthConfig {
  passwordHash: string;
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
  if (!passwordHash || !totpSecret || !sessionSecret) return null;
  if (!passwordHash.startsWith("scrypt$")) return null;
  if (!isValidTotpSecret(totpSecret)) return null;
  if (sessionSecret.length < 32) return null;
  return {
    passwordHash,
    totpSecret,
    sessionSecret,
    accountName: process.env.AUTH_ACCOUNT_NAME?.trim() || "Owner",
    accountEmail: process.env.AUTH_ACCOUNT_EMAIL?.trim() || "owner@unrift.local",
  };
}

export function appTimezone(): string {
  return process.env.UNRIFT_TIMEZONE?.trim() || "Europe/Stockholm";
}
