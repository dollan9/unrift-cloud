import { NextResponse } from "next/server";
import { AdapterError } from "@/lib/adapter/types";
import { isSameOrigin } from "@/lib/auth/http";

export function json<T>(data: T, status = 200) {
  return NextResponse.json(data, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export function errorResponse(error: unknown) {
  if (error instanceof AdapterError) {
    return NextResponse.json(
      { error: error.message, code: error.code, details: error.details ?? null },
      { status: error.status, headers: { "Cache-Control": "no-store" } },
    );
  }
  return NextResponse.json(
    { error: "Unexpected server error", code: "INTERNAL" },
    { status: 500, headers: { "Cache-Control": "no-store" } },
  );
}

export function originGuard(request: Request): Response | null {
  if (!isSameOrigin(request)) {
    return NextResponse.json(
      { error: "Invalid origin", code: "FORBIDDEN" },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }
  return null;
}

export async function readJson<T>(request: Request): Promise<T | null> {
  const type = request.headers.get("content-type") || "";
  if (!type.includes("application/json")) return null;
  try {
    return (await request.json()) as T;
  } catch {
    return null;
  }
}

export function searchParams(request: Request): URLSearchParams {
  return new URL(request.url).searchParams;
}
