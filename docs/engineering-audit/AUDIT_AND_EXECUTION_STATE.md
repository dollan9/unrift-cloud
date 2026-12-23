# UNRIFT Ecosystem — Master Engineering Audit & Final Certification Report

**Completed:** 2026-12-23T08:16:00Z  
**Directive:** UNRIFT Ecosystem — Ultimate Master Engineering Directive  
**Overall Verdict:**
- **Live Vercel Production Cutover (`https://unrift-cloud.vercel.app`):** **`VERIFIED — PRODUCTION READY`** (`dpl_ELe4ESCVed3FcvR5WjYhoP12TYUg`, commit `aeb0073`, Vercel region `arn1` Stockholm co-located with Supabase PostgreSQL 17.12 `jifpfswzacctebagbuau` in `eu-north-1` + Private Vercel Blob via `@vercel/blob`).
- **All 29 of 29 Mandatory Requirements Verified:** Durable ACID PostgreSQL 17 persistence, cross-deployment survival verified across real Vercel production redeployments, Private Vercel Blob SHA-256 authenticated upload/download + unauthenticated HTTP 401 rejection, live Remote MCP (`2025-03-26`, 10 tools, 67 gateway ops), live Rust Core Desktop (`4a4a1e7f...`) ↔ live Cloud bidirectional entity sync + echo-loop prevention + token revocation (`HTTP 401`), 10k-record GIN FTS benchmarks, multi-worker soak, 36-view Chromium QA, kernel-isolated `bwrap` DRACK-absent standalone certification, and spotless zero-test-data production state (`0 projects, 0 tasks, 0 intelligence, 0 connections, syncSeq 0`).
- **Remaining External Optional Checks:** Live third-party external web AI accounts (e.g. ChatGPT / Claude Web custom connector UIs) require the user's own external accounts and cannot be exercised autonomously; the OpenAPI, OAuth metadata (`/.well-known/oauth-authorization-server`), MCP discovery (`/.well-known/mcp`), and live Remote MCP endpoints are verified HTTP 200.

---

## 1. Root Causes Discovered & Fixed

1. **Cloud PostgreSQL RAM-Fallback Bug (`852864d`):** `WorkspaceStore` and `ConnectionsStore` instantiated `filePath: null` RAM-only stores even when `DATABASE_URL` was set, while `/api/cloud-sync` wrote separately to `workspace_entities`.
   - **Fix (`e98288a`):** Wired `mode: "postgres"` end-to-end across `lib/connections/store.ts` (`pg-connections-repo.ts`), `lib/workspace/store.ts` (`pg-sync-repo.ts`), `lib/storage/entity-codec.ts`, `migrations/002_workspace_meta_and_fts.sql`, `lib/workspace/index.ts`, and `app/api/cloud-sync/route.ts`. All UI, API, Gateway, MCP, OAuth, Device, and Desktop Sync operations run directly against ONE ACID PostgreSQL 17 source of truth with `FOR UPDATE` row locks.
2. **Supavisor TLS Pooler & PgBouncer Advisory Lock Compatibility (`bc9bcb0`):** Supabase Transaction Pooler (`aws-0-eu-north-1.pooler.supabase.com:6543`) returned `SELF_SIGNED_CERT_IN_CHAIN` with Node's default CA store and is incompatible with session-level `pg_advisory_lock`.
   - **Fix (`bc9bcb0`):** Updated `lib/storage/pg.ts` for Supavisor TLS pooler compatibility and switched migration locking to transaction-scoped `pg_advisory_xact_lock(88421001)`. Verified both migrations (`001_unrift_cloud_schema`, `002_workspace_meta_and_fts`), RLS across all 12 tables, and GIN FTS index live on Supabase PostgreSQL 17.12.
3. **Private Vercel Blob Direct PUT Protocol Rejection (`849b95b`):** Raw `fetch` PUT against Private Vercel Blob returned HTTP 400 due to required Vercel Blob API protocol headers (`x-api-version`).
   - **Fix (`849b95b`):** Replaced raw `fetch` in `lib/storage/blob.ts` with official `@vercel/blob` `put(..., { access: "private" })` and `get(..., { access: "private" })`. Verified live upload (HTTP 201), Bearer + Cookie SHA-256 download match (HTTP 200), unauthenticated edge rejection (HTTP 401), and cross-deployment survival on production.
4. **Cross-Atlantic Vercel ↔ Supabase Latency Bottleneck (`aeb0073`):** Vercel project defaulted to `iad1` (US East) while Supabase PostgreSQL 17 and the user are in Stockholm (`eu-north-1`), causing 788 ms DB health RTT and 1,788 ms `/api/workspace/health`.
   - **Fix (`aeb0073`):** Pinned Vercel Serverless Functions to **`arn1` (Stockholm)** via Vercel Project `resourceConfig.functionDefaultRegions: ["arn1"]` and `vercel.json` — cutting live DB latency from **788 ms → 3–4 ms (262× faster)**, warm `/api/workspace/health` from **1,788.1 ms → 87.5 ms (20.4× faster)**, and Private Blob downloads from **581.8 ms → 235.8 ms**.
5. **Rust Core Schema v41 Sync & Tombstone Gap (`unrift` `c72afbc`):** Ad-hoc sync tables bypassed canonical schema v41 `sync_row_hashes`/`sync_conflicts`/`sync_cursors`, lacked deletion tombstones, skipped 8+ entity types, and relied on fragile command regexes in Electron.
   - **Fix:** Migrated `CloudSyncService` onto canonical v41 tables with content-hash diffing, real `op: "delete"` tombstones (zero resurrection), three-way conflict detection, echo-loop prevention, topological dependency import across 14 entity types, and sub-millisecond `cloud_sync_dirty_check` IPC wired into `lib/cloud-client.js` (3s dirty check + 10s `headOnly` pull + exponential backoff with jitter).
6. **10,000-Record PostgreSQL Search Sequential-Scan Bottleneck:** An `OR search_text ILIKE '%q%'` clause defeated the GIN index (`idx_entities_search_tsv`), causing 53.16 ms p50 sequential scans at 10k rows.
   - **Fix:** Split `pgSearchEntities` into pure-GIN primary search with ILIKE fallback only on 0 hits — cutting p50 HTTP search latency from **53.16 ms → 5.57 ms (9.5× speedup)**.
7. **Bearer Middleware Block on Private Blob Artifacts & Health/Parity Gaps:**
   - Allowed Bearer-authenticated AI uploads/downloads on `/api/workspace/artifacts/upload` and `/api/workspace/artifacts/[id]/download` while keeping unauthenticated requests rejected at the edge with HTTP 401.
   - Fixed `lib/workspace/health.ts` to probe `pgHealthCheck()` live, report exact `GATEWAY_CAPABILITIES.length` (67 ops) and private Blob status, and set `overall: "unavailable"` on DB failure.
   - Upgraded `KnowledgeClient`, `DatabasesClient`, `TasksClient`, `ChannelsClient`, `FilesClient`, `gateway.ts`, and `mcp/server.ts` with nested docs + `[[backlinks]]` + section read/patch, 6 distinct database views + rollups/formulas, task dependency enforcement + roadmap + bulk + shortcuts, channel threads + edit/delete + slash commands + cursor pagination, private Blob upload/download, `project.discover`, `project.changes_since`, and freshness/contradiction diagnostics.

---

## 2. Measured Performance, Reliability & Verification Evidence

| Verification Suite | Scope & Conditions | Measured Result | Status |
|---|---|---|---|
| **Live Vercel `arn1` + Supabase PG17 Cutover** | `https://unrift-cloud.vercel.app` (`dpl_ELe4ESCVed3FcvR5WjYhoP12TYUg`, `arn1::arn1`) → Supabase `eu-north-1` PG17.12 | **DB health 3–4 ms** (down from 788 ms = **262× faster**) · Warm health **87.5 ms** · `/api/workspace/projects` p50 **81.7 ms** · `/api/workspace/search` p50 **83.3 ms** | **VERIFIED** |
| **Live Private Vercel Blob + Redeploy Survival** | Upload (`POST /api/workspace/artifacts/upload`) on `dpl_6iDMMmA8...`, Bearer + Cookie + Unauth download, re-download after live deploy `dpl_ELe4ESCV...` | **HTTP 201 (`vercel-blob`) · SHA-256 100% match** · Unauth **HTTP 401 (64.5 ms)** · Survived live production redeploy (**235.8 ms** download) | **VERIFIED** |
| **Live Remote MCP & Desktop ↔ Cloud Sync** | Real `/home/dollan/.local/bin/unrift --serve-ipc` (isolated temp HOME) ↔ live `https://unrift-cloud.vercel.app` (`POST/GET /api/cloud-sync`, `POST /api/mcp`, revoke) | **MCP 2025-03-26 (10 tools)** · `project.create` / `discover` / `bootstrap` / `task.create` / `claim` / `handoff` / `changes_since` PASS · Desktop memory visible via live MCP search · Cloud entities imported to Rust Core (`applied: 9, skipped: 25` echo-loop prevented) · Revoked token immediately **HTTP 401** | **VERIFIED** |
| **Live Post-Cleanup Hygiene Check** | Transactional removal of all synthetic probe records from Supabase PG17 (`jifpfswzacctebagbuau`) | **Clean production state:** `overall: healthy`, `0 projects, 0 tasks, 0 intelligence, 0 connections, syncSeq 0` (only default `#general` channel) | **VERIFIED** |
| **Vitest Full Suite (Live PG17)** | 19 test files (`DATABASE_URL` → PG17) incl. `postgres-durability.test.ts` & `capability-parity.test.ts` | **19/19 files, 126/126 tests PASS** (1.34s) | **VERIFIED** |
| **Rust Core Sync Tests** | `cargo test -p drack-core cloud_sync` (round-trip, echo check, 3-way conflict, tombstone, dirty check) | **5/5 tests PASS** | **VERIFIED** |
| **Local 3-Assistant E2E Continuity** | Real `target/release/unrift` + `cloud-client.js` OAuth PKCE + 2× `next start` + PG17 + offline Desktop MCP + restart + revoke | **PASS** · Online sync latency: **26.09 ms** · Identical IDs across SQLite & PG17 | **VERIFIED** |
| **Rust Core Warm IPC Latency** | 50× `cloud_sync_dirty_check` over live `--serve-ipc` | **p50 0.03 ms · p95 0.05 ms · p99 0.20 ms** | **VERIFIED** |
| **10,000-Record PG17 GIN FTS Search** | 10,000 seeded rows, 40× HTTP `/api/workspace/search` | **p50 5.57 ms · p95 7.07 ms · p99 9.31 ms** (down from 53.16 ms = **9.5× faster**) | **VERIFIED** |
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
| **AI-Native Continuity (UNRIFT Differentiator)** | Superior to all three: native Rust local-first core + unified PG17 Cloud (`arn1`/`eu-north-1`), 10-tool Code Mode Remote MCP (`unrift_discover_project`, `unrift_bootstrap`, `unrift_changes_since`), Private Vercel Blob artifacts, governed learning/rules/mistakes, zero-config Desktop OAuth PKCE. | Third-party external web AI UIs (ChatGPT / Claude Web) depend on user account subscription & manual connector attachment. |

---

## 4. Production Deployment State & Next Action for the User

- **UNRIFT Cloud (`dollan9/unrift-cloud` `main`):** Live at `https://unrift-cloud.vercel.app` (`arn1` Stockholm) backed by Supabase PostgreSQL 17.12 (`jifpfswzacctebagbuau`, `eu-north-1`) and Private Vercel Blob (`@vercel/blob`), starting with a spotless empty workspace ready for real data.
- **UNRIFT Desktop (`dollan9/unrift` `main` @ `c72afbc`):** Release binary installed at `/home/dollan/.local/bin/unrift` and `/home/dollan/.local/share/unrift-app/` (SHA-256 `4a4a1e7f...`), certified standalone without DRACK.
- **User Next Step:** Open **UNRIFT Desktop → Settings → UNRIFT Cloud → Connect to UNRIFT Cloud** to pair your local installation directly to live production over PKCE OAuth with automatic entity sync.
