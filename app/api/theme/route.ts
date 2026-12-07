import { NextResponse } from "next/server";
import { json, originGuard, readJson } from "@/lib/api/respond";

export const runtime = "nodejs";

const THEME_COOKIE = "unrift_theme";

export async function POST(request: Request) {
  const blocked = originGuard(request);
  if (blocked) return blocked;
  const body = await readJson<{ theme?: string }>(request);
  const theme = body?.theme;
  if (!theme || !["light", "dark", "system"].includes(theme)) {
    return json({ error: "theme must be light, dark or system", code: "VALIDATION" }, 400);
  }
  const response = NextResponse.json(
    { theme },
    { headers: { "Cache-Control": "no-store" } },
  );
  response.cookies.set(THEME_COOKIE, theme, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 365 * 24 * 60 * 60,
  });
  return response;
}
