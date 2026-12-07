import { getCurrentSession } from "@/lib/auth/current";
import { originGuard, json } from "@/lib/api/respond";
import { HIDRIVE_STATE_COOKIE } from "@/lib/hidrive/config";
import { getHiDriveTokenStore } from "@/lib/hidrive/token-store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  const session = await getCurrentSession();
  if (!session) {
    return json({ error: "Authentication required", code: "UNAUTHORIZED" }, 401);
  }
  const guard = originGuard(request);
  if (guard) return guard;

  try {
    const store = getHiDriveTokenStore();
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
    response.cookies.set(HIDRIVE_STATE_COOKIE, "", {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 0,
    });
    return response;
  } catch {
    return json({ error: "The HiDrive tokens could not be cleared.", code: "TOKEN_STORE" }, 500);
  }
}
