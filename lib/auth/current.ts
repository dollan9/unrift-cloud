import { cookies } from "next/headers";
import { getAuthConfig } from "./config";
import {
  SESSION_COOKIE,
  verifySession,
  type SessionPayload,
} from "./session";

export interface CurrentSession {
  payload: SessionPayload;
  sessionSecret: string;
}

/** Server-component/route helper. Middleware performs the same check at the edge. */
export async function getCurrentSession(): Promise<CurrentSession | null> {
  const config = getAuthConfig();
  if (!config) return null;
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  const payload = await verifySession(config.sessionSecret, token);
  if (!payload) return null;
  return { payload, sessionSecret: config.sessionSecret };
}
