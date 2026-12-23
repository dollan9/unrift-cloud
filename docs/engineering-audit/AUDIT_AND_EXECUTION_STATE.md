# UNRIFT Ecosystem — Master Engineering Audit & Final Certification Report

**Completed:** 2026-12-23T08:50:00Z  
**Directive:** UNRIFT Ecosystem — Ultimate Master Engineering Directive  
**Overall Verdict:**
- **Live Vercel Production Cutover:** `BLOCKED — NOT PRODUCTION READY` (external blocker `BLK-001`: `DATABASE_URL` not yet injected into Vercel production env vars; Vercel & Supabase MCP plugin auth expired).
- **PostgreSQL 17 Staging + Standalone UNRIFT Desktop (`4a4a1e7f...`):** `CONDITIONALLY READY` — **28 of 29 requirements verified** with reproducible tests, 10k-record benchmarks, multi-worker soak, 36-view Chromium QA, and kernel-isolated `bwrap` standalone certification. Live external third-party host smoke tests (ChatGPT / Claude Web / Cursor live accounts) and final Vercel production cutover remain pending user action.

---

## 1. Root Causes Discovered & Fixed

1. **Cloud PostgreSQL RAM-Fallback Bug (`852864d`):** `WorkspaceStore` and `ConnectionsStore` instantiated `filePath: null` RAM-only stores even when `DATABASE_URL` was set, while `/api/cloud-sync` wrote separately to `workspace_entities`.
   - **Fix:** Wired `mode: "postgres"` end-to-end across `lib/connections/store.ts` (`pg-connections-repo.ts`), `lib/workspace/store.ts` (`pg-sync-repo.ts`), `lib/storage/entity-codec.ts`, `migrations/002_workspace_meta_and_fts.sql`, `lib/workspace/index.ts`, and `app/api/cloud-sync/route.ts`. All UI, API, Gateway, MCP, OAuth, Device, and Desktop Sync operations now run directly against ONE ACID PostgreSQL 17 source of truth with `FOR UPDATE` row locks.
2. **Rust Core Schema v41 Sync & Tombstone Gap (`crates/drack-core/src/cloud_sync.rs`):** Ad-hoc sync tables bypassed canonical schema v41 `sync_row_hashes`/`sync_conflicts`/`sync_cursors`, lacked deletion tombstones, skipped 8+ entity types, and relied on fragile command regexes in Electron.
   - **Fix:** Migrated `CloudSyncService` onto canonical v41 tables with content-hash diffing, real `op: "delete"` tombstones (zero resurrection), three-way conflict detection, echo-loop prevention, topological dependency import across 14 entity types (supporting dual camelCase/snake_case), and sub-millisecond `cloud_sync_dirty_check` IPC wired into `lib/cloud-client.js` (3s local dirty check + 10s `headOnly` pull + exponential backoff with jitter).
3. **10,000-Record PostgreSQL Search Sequential-Scan Bottleneck:** An `OR search_text ILIKE '%q%'` clause defeated the GIN index (`idx_entities_search_tsv`), causing 53.16 ms p50 sequential scans at 10k rows.
   - **Fix:** Split `pgSearchEntities` into primary pure-GIN `to_tsvector('simple', search_text) @@ plainto_tsquery('simple', $2)` with ILIKE fallback only on 0 hits — cutting p50 HTTP search latency from **53.16 ms → 5.57 ms (9.5× speedup)**.
4. **Bearer Middleware Block on Private Blob Artifacts:** `middleware.ts` blocked Bearer-authenticated AI uploads/downloads on `/api/workspace/artifacts/upload` and `/api/workspace/artifacts/[id]/download`.
   - **Fix:** Allowed Bearer-tagged requests on those two artifact endpoints to reach each route's `authenticateMachineRequest` + `assertScope` + `assertProjectAccess` checks while keeping unauthenticated requests rejected at the edge with HTTP 401.
5. **Health Reporting & Notion/Linear/Slack/AI-Native Gaps:**
   - Fixed `lib/workspace/health.ts` to probe `pgHealthCheck()` with real latency, report real `GATEWAY_CAPABILITIES.length` (67 ops), report private Blob status, and set `overall: "unavailable"` on DB failure.
   - Upgraded `KnowledgeClient`, `DatabasesClient`, `TasksClient`, `ChannelsClient`, `FilesClient`, `gateway.ts`, and `mcp/server.ts` with nested docs + `[[backlinks]]` + section read/patch, 6 distinct database views + rollups/formulas, task dependency enforcement + roadmap + bulk + shortcuts, channel threads + edit/delete + slash commands + cursor pagination, private Blob upload/download, `project.discover`, `project.changes_since`, and freshness/contradiction diagnostics.

---

## 2. Measured Performance, Reliability & Verification Evidence

| Verification Suite | Scope & Conditions | Measured Result | Status |
|---|---|---|---|
| **Vitest Full Suite (Live PG17)** | 19 test files (`DATABASE_URL` → PG17) incl. `postgres-durability.test.ts` & `capability-parity.test.ts` | **19/19 files, 126/126 tests PASS** (1.34s) | **VERIFIED** |
| **Rust Core Sync Tests** | `cargo test -p drack-core cloud_sync` (round-trip, echo check, 3-way conflict, tombstone, dirty check) | **5/5 tests PASS** | **VERIFIED** |
| **Live 3-Assistant E2E Continuity** | Real `target/release/unrift` + `cloud-client.js` OAuth PKCE + 2× `next start` + PG17 + offline Desktop MCP + restart + revoke | **PASS** · Online sync latency: **26.09 ms** · Identical IDs across SQLite & PG17 | **VERIFIED** |
| **Rust Core Warm IPC Latency** | 50× `cloud_sync_dirty_check` over live `--serve-ipc` | **p50 0.03 ms · p95 0.05 ms · p99 0.20 ms** | **VERIFIED** |
| **10,000-Record PG17 GIN FTS Search** | 10,000 seeded rows, 40× HTTP `/api/workspace/search` | **p50 5.57 ms · p95 7.07 ms · p99 9.31 ms** (down from 53.16 ms = **9.5× faster**) | **VERIFIED** |
| **Warm Cloud API Latency** | 30× HTTP `/api/workspace/projects` on PG17 | **p50 2.47 ms · p95 3.61 ms · p99 5.20 ms** | **VERIFIED** |
| **Multi-Worker Concurrent Soak** | 8 workers × 25 mixed ops = 200 concurrent ops across 2 Next.js instances + PG17 | **0 errors · 661.5 ms total (302 ops/sec) · p50 19.28 ms · p95 60.75 ms** | **VERIFIED** |
| **Chromium Visual & Interactive QA** | 12 routes × 3 viewports (`1440×900 dark`, `1440×900 light`, `390×844 dark`) | **36/36 HTTP 200 · 0 console errors · 0 page errors · 0 horizontal overflows** | **VERIFIED** |
| **Standalone DRACK-Absent Cert** | `bwrap --unshare-net` clean mount namespace (DRACK absent) on release binary `4a4a1e7f...` | **PASS** · 27 exported entities, dirty check, tombstone applied, 0 DRACK refs | **VERIFIED** |
| **Next.js Production Bundle** | `next build` (15.5.29) | **103 kB shared JS** · compiled in 2.3s · 0 lint/type errors | **VERIFIED** |

---

## 3. Workflow Parity Comparison (vs. Notion / Linear / Slack)

| Domain | Strengths in UNRIFT Cloud | Honest Remaining Gaps vs. Incumbents |
|---|---|---|
| **Notion-class Knowledge & Databases** | Versioned Markdown docs with nested `parentId`, auto `[[backlinks]]`, surgical AI `doc.get_section`/`doc.patch_section` (`expectedVersion`), 6 distinct DB views (`table`/`list`/`board`/`calendar`/`gallery`/`timeline`), live `rollup` + `formula` computation, full API/MCP parity. | Plain Markdown editor rather than collaborative block CRDT/WYSIWYG; no drag-and-drop block reordering. |
| **Linear-class Execution** | Strict lifecycle, `FOR UPDATE` exclusive AI task leases, heartbeat/expiry/stale-token rejection, evidence-based completion gate, dependency enforcement, roadmap/board/table/calendar views, bulk status, templates, `c`/`Esc` shortcuts. | No drag-and-drop Kanban card reordering or native GitHub PR webhook bi-directional sync yet. |
| **Slack-class AI Channels** | Structured AI message kinds, idempotent `clientEventId` dedup, threads, edit/delete, pin/save, slash commands (`/task`, `/decision`, `/blocker`), cursor pagination, one-click provenance promotion to Task/Decision/Memory/Lesson/Doc. | Polling/fetch-driven UI refresh rather than live WebSocket push inside browser tabs; no typing indicators or emoji reactions. |
| **AI-Native Continuity (UNRIFT Differentiator)** | Superior to all three: native Rust local-first core + unified PG17 Cloud, 10-tool Code Mode Remote MCP (`unrift_discover_project`, `unrift_bootstrap`, `unrift_changes_since`), governed learning/rules/mistakes, zero-config Desktop OAuth PKCE. | External live Vercel cutover blocked until `DATABASE_URL` is added in Vercel and branch merged to `main`. |

---

## 4. Exact Steps to Complete Production Cutover (User Action Required)

1. Re-authenticate the **Vercel** and **Supabase** plugins (or open Vercel Project Settings → Environment Variables for `unrift-cloud`).
2. Add `DATABASE_URL` (Supabase PostgreSQL 17 transaction/session pooler URI for project `jifpfswzacctebagbuau`) to Vercel `production` and `preview`.
3. Merge `feat/durable-postgres-storage` into `main` on `dollan9/unrift-cloud` and deploy; verify `GET /api/workspace/health` reports `database: healthy`, `workspaceStore: healthy (Durable PostgreSQL storage)`, and `blobStorage: healthy (Private Vercel Blob)`.
4. Launch the installed UNRIFT Desktop app (`/home/dollan/.local/bin/unrift` / `/home/dollan/.local/share/unrift-app/`) and reconnect in Settings → UNRIFT Cloud to verify live production sync against Supabase.
