# UNRIFT Cloud — Architecture & Operations

## 1. Ecosystem Architecture

UNRIFT operates as one coherent ecosystem:

- **`dollan9/unrift` (Rust Core + Desktop)** — Local-first intelligence OS (`drack-*` crates, SQLite + FTS5 schema v30, Electron shell, MCP server, REST API). **Production DRACK data is never modified by UNRIFT Cloud.**
- **`dollan9/unrift-adapter` (Storage & Sync Backend)** — Node.js TypeScript service exposing Unrift Adapter Protocol v1.0 over HiDrive or local storage (`adapter.79-76-40-163.sslip.io`).
- **`dollan9/unrift-cloud` (Cloud Workspace & Execution Control Plane)** — Next.js 15 / React 19 / TypeScript platform providing persistent projects, tasks, structured databases, knowledge, channels, AI Center, cross-assistant continuity, global search, sync cursor/conflicts, audit log, component-level health, and TOTP-only authentication.

## 2. Root Cause & Fix: Live HTTP 502 on Today / Overview

Measured directly against `https://adapter.79-76-40-163.sslip.io` on `2026-12-23`:

| Endpoint | HTTP Status | Latency | Observation |
| --- | --- | --- | --- |
| `GET /healthz` | `200` | `0.099s` | Process alive |
| `GET /api/v1/health` | `200` | `0.086s` | Reported `"connected"` (checked only root listing) |
| `GET /api/v1/overview?date=2026-12-23` | `000` (timeout) | `>15.0s` | Blocked on cold sequential HiDrive tree walk (12,508 files) |
| `GET /api/v1/storage/summary` | `200` | `7.49s` | Completed only after `/overview` warmed 15s of shared `inflight` scan (~22.5s total) |
| `GET /api/v1/devices` | `200` | `0.288s` | Fast |

**Fixes applied:**
1. **`unrift-adapter/src/scan.ts`**: Replaced sequential cold BFS with **bounded parallel directory traversal (`concurrency = 6`)**, **disk-persisted scan snapshot (`STATE_DIR/scan-cache.json`)**, and **stale-while-revalidate** (`maxWaitMs: 2500` on `/overview` and `/storage/summary`).
2. **`unrift-adapter/src/routes.ts`**: Upgraded `GET /api/v1/health` to return granular `components` (`adapter`, `storage`, `scan`, `backups`).
3. **`unrift-adapter/.gitignore`**: Anchored `/backups/`, `/restore/`, `/state/` so `src/backups/` and `src/state/` are not accidentally excluded by Git.
4. **`unrift-cloud/lib/workspace/health.ts` & `app/(panel)/page.tsx` & `app/(panel)/today/page.tsx`**: Implemented honest component-level health reporting and `Promise.allSettled` partial rendering with a `3.5s` upstream budget so one slow/failing storage overview never kills Home or Today.

## 3. Workspace Persistence Modes

`lib/workspace/index.ts` selects the store explicitly and reports its mode in Component Health:

- **`UNRIFT_WORKSPACE_DIR=/abs/path`** — Durable atomic file-backed store (`tmp` + `rename` with serialized write queue, SHA-256 snapshot export & isolated restore).
- **`UNRIFT_ADAPTER=mock`** — Isolated in-memory fixture (labeled `Mock`).
- **Vercel serverless without `UNRIFT_WORKSPACE_DIR`** — Ephemeral `/tmp/unrift-workspace/workspace.json` explicitly surfaced as `degraded` (`ephemeral`) in Component Health until a persistent backend/volume is configured.

## 4. Security & Privacy

- **TOTP-only authentication** (`AUTH_TOTP_SECRET`, `SESSION_SECRET`) with single-use time-step replay protection and rate limiting; `/settings` displays the QR code server-side behind auth; `/signup` uses 15-minute HMAC-signed setup tokens and never exposes or overwrites server env secrets.
- **Same-origin CSRF guard** (`originGuard`) on all mutations.
- **Middleware auth gate** returns `401` on unauthenticated `/api/*` requests and redirects pages to `/login`.
- **Cross-project authorization** (`assertProjectAccess`) returns `403 FORBIDDEN` when a scoped principal requests another project.
- **Secret redaction** (`redactSecrets`) strips bearer tokens, GitHub/API keys, and `AUTH_TOTP_SECRET=` values before storing handoffs, channel messages, or audit entries.
- **Path traversal protection** (`sanitizePathOrUrl`) rejects `..` and NUL bytes.
- **No unverified AI completion**: Tasks with acceptance criteria reject assistant transitions to `verified`/`done` without passing verification evidence (`422 VALIDATION`).

## 5. Deployment & Rollback

1. **UNRIFT Cloud (`unrift-cloud`)**: Deployed via Vercel Git integration on `main`. Required env vars: `AUTH_TOTP_SECRET`, `SESSION_SECRET`, optional `AUTH_ACCOUNT_NAME`, `AUTH_ACCOUNT_EMAIL`, `UNRIFT_ADAPTER`, `UNRIFT_BASE_URL`, `UNRIFT_API_TOKEN`, `UNRIFT_WORKSPACE_DIR`. Rollback via Vercel dashboard (`Promote previous READY deployment`).
2. **UNRIFT Adapter (`unrift-adapter`)**: Deploy updated `src/scan.ts`, `src/overview.ts`, `src/storage-service.ts`, `src/app.ts`, `src/routes.ts`, and `.gitignore` to the VPS, rebuild (`npm run build`), and restart the service. Keep the previous `dist/` directory for instant rollback.
