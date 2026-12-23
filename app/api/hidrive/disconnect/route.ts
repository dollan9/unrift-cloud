import { disableArchive } from "@/lib/knowledge-archive/engine";
import { isPostgresConfigured } from "@/lib/storage/pg";
import { cookies } from "next/headers";
import { getCurrentSession } from "@/lib/auth/current";
import { originGuard, json } from "@/lib/api/respond";
import { clearCachedHiDriveToken } from "@/lib/hidrive/auth";
import {
  HIDRIVE_STATE_COOKIE,
  HIDRIVE_TOKEN_COOKIE,
  tokenCookieOptions,
} from "@/lib/hidrive/config";
import { getHiDriveTokenStore } from "@/lib/hidrive/token-store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  const session = await getCurrentSession();
  if (!session) {
    return json({ error: "Authentication required", code: "UNAUTHORIZED" }, 401);
  }
  if (!request.headers.get("origin")) return json({error:"Origin required"},403);
  const guard = originGuard(request);
  if (guard) return guard;

  try {
    const cookieStore = await cookies();
    const store = getHiDriveTokenStore(process.env, {
      cookieValue: cookieStore.get(HIDRIVE_TOKEN_COOKIE)?.value,
    });
    if (isPostgresConfigured()) await disableArchive();
    const cleared = await store.clear();
    if (!cleared) {
      return json(
        {
          error: "Tokens are managed by the environment.",
          code: "TOKEN_STORE_READ_ONLY",
        },
        409,
      );
    }
    const response = json({ ok: true });
    clearCachedHiDriveToken();
    response.cookies.set(HIDRIVE_STATE_COOKIE, "", {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 0,
    });
    response.cookies.set(HIDRIVE_TOKEN_COOKIE, "", {
      ...tokenCookieOptions(process.env.NODE_ENV === "production"),
      maxAge: 0,
    });
    return response;
  } catch {
    return json({ error: "The HiDrive tokens could not be cleared.", code: "TOKEN_STORE" }, 500);
  }
}
