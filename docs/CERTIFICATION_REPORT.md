# UNRIFT Cloud — Certification & Engineering Report

Date: 2026-12-23
Repositories: `dollan9/unrift-cloud`, `dollan9/unrift-adapter` (read-only audit of `dollan9/unrift`)

## 1. Feature Parity & Verification Register

| Capability | Implementation Status | Verification Status | Evidence | Known Limitations |
| --- | --- | --- | --- | --- |
| TOTP-only 6-digit login + QR setup (`/login`, `/signup`, `/settings`) | Implemented and verified | Verified live + unit tests | `tests/unit/login-route.test.ts`, `tests/unit/signup-route.test.ts`, live `200 OK` probe | `/signup` cannot mutate Vercel env vars directly (security boundary) |
| HTTP 502 / scan freeze root cause fix | Implemented | Adapter SWR verified by unit tests; **VPS deploy pending** | Live probe (22.5s cold HiDrive walk), `unrift-adapter/tests/unit/scan-swr.test.ts` | Requires deploying updated `unrift-adapter` to `adapter.79-76-40-163.sslip.io` |
| Component-level health reporting & partial Home/Today rendering | Implemented and verified | Verified by build + live HTTP smoke test | `lib/workspace/health.ts`, `app/(panel)/page.tsx`, `app/(panel)/today/page.tsx` | Granular upstream `storage`/`scan` fields activate once updated adapter is deployed |
| Persistent AppShell, collapsible sidebar, `Ctrl+K` command palette, dark/light themes | Implemented and verified | Verified by build + 28-route HTTP 200 test + Chromium visual QA | `home-dark-v2.png`, `home-light-v2.png`, `tasks-dark-v2.png`, `home-mobile.png` (`0` console errors, `0` failed requests) | Fixed wrapped `Search… ⌘K` trigger and full-width Tasks `<select>` caught in v1 screenshots |
| Projects & project workspace (context pack, milestones, checkpoints, handoffs, artifacts) | Implemented and verified | Verified by certification test + HTTP CRUD | `tests/integration/certification.test.ts` (Scenario 1) | On Vercel serverless, store is ephemeral unless `UNRIFT_WORKSPACE_DIR` or persistent backend is attached |
| Tasks & Issues (Board/List/Table/Calendar/Roadmap, lease claim/heartbeat/release, evidence gate) | Implemented and verified | Verified by certification test (Scenarios 2–4) | Fixed real mutable-reference bug in `claimTask` (`structuredClone`) | Bulk multi-select actions not yet built |
| Knowledge Docs (versioned Markdown + checksums + verify) | Implemented and verified | Verified by build + API | `components/workspace/KnowledgeClient.tsx`, `app/api/workspace/knowledge/route.ts` | Backlink auto-extraction not yet built |
| Structured Databases (Table/List/Board/Calendar/Gallery over 1 record set) | Implemented and verified | Verified by build + HTTP 200 | `components/workspace/DatabasesClient.tsx` | Formulas/rollups not yet implemented |
| Channels (project/general, structured AI kinds, pin, dedup, promote→entity) | Implemented and verified | Verified by certification test (Scenarios 6–7) | `clientEventId` dedup & provenance link verified | Real-time WS transport not used (REST refresh) |
| Cross-Assistant Continuity (Checkpoints, Handoffs, Context Bundle) | Implemented and verified | Verified by simulated restart test | `certification.test.ts` (Scenario 1) | **Simulated clients only** — real two-host CLI test (e.g. Codex → Claude Code) not executed |
| Permanent Intelligence (Memory, Rules, Skills, Software/Domain Intel, supersession) | Implemented and verified | Verified by certification test (Scenario 8) | `supersedeIntelligence` preserves prior as `superseded` | No semantic-vector search (keyword/substring ranking only) |
| AI Center (truthful states, registration, handoffs) | Implemented and verified | Verified by build + HTTP 200 | Registration stays `registered`, never fakes `running` | No autonomous remote CLI process launcher |
| Universe Relationship Graph | Implemented and verified | Verified by build + HTTP 200 | Interactive SVG graph over real entities | Radial layout; large graphs (>200 nodes) not force-simulated |
| Automations & Approvals Inbox | Implemented and verified | Verified by build + HTTP 200 | Recursion-bounded (`maxDepth: 1`) channel automations | Outgoing webhooks not yet executed |
| Unified Gateway (`unrift-gateway/1` search & execute) | Implemented and verified | Verified by certification test (Scenario 11) | 22 scoped operations in `lib/workspace/gateway.ts` | Host-specific MCP wrapper config left to client adapters |
| Sync Cursor, Offline Conflict Detection, Snapshot Export & Isolated Restore | Implemented and verified | Verified by certification test (Scenarios 5 & 10) | Tampered SHA-256 snapshot rejected (`400`) | Live continuous desktop daemon bidirectional sync not wired |
| Storage, Backups, Devices, Pairing, HiDrive OAuth | Preserved and verified | Existing test suite green (15/15 files, 113/113 tests) | `tests/integration/http-adapter.test.ts`, `hidrive-client.test.ts` | Unchanged production contracts |
| YouTube & Social Analytics | Honestly unconfigured | Verified empty state | `app/(panel)/analytics/social/page.tsx` | Zero fabricated metrics; connect authorized YouTube/social source to populate |
| Production DRACK Isolation | Verified | Untouched | Zero reads/writes to `/home/dollan/.local/share/drack` | Strict boundary maintained |

## 2. Certification Suite Results

Command: `npm test && npm run typecheck && npm run build`

- **Unit & integration tests:** `15 passed (15)`, **`113 passed (113)`** (`1.36s`)
- **TypeScript (`tsc --noEmit`):** `0 errors`
- **Next.js 15 production build:** `Compiled successfully`, 73 routes generated, shared JS `103 kB`
- **Real bug discovered & fixed during certification:** `WorkspaceStore.claimTask()` returned a mutable object reference in memory, allowing a stale-lease test caller to observe the newer lease token. Fixed by returning `structuredClone(task)`.

## 3. Performance Benchmarks (Local Production Build)

Environment: Linux `cachyos-x8664`, Node `v26.15.0`, `next start` loopback `127.0.0.1:3849`, `UNRIFT_ADAPTER=mock`, isolated temp `UNRIFT_WORKSPACE_DIR`:

- Unauthenticated API access (`GET /api/workspace/projects`): `HTTP 401`
- Authenticated route sweep (**28/28 routes** returned `HTTP 200`, `0` failures):
  - **p50 (median): `7.6 ms`**
  - **p95: `22.7 ms`**
  - **worst-case: `45.4 ms`**
- `POST /api/workspace/projects`: `HTTP 201`
- `GET /api/workspace/search?q=Bench`: `HTTP 200`, **`4.0 ms`**
- First Load JS across pages: **`103–122 kB`**

*(Loopback mock measurements; production latency depends on network RTT and upstream VPS storage adapter response times.)*

## 4. Known Limitations & Remaining Work

1. **VPS `unrift-adapter` deployment:** `src/scan.ts` SWR fix is committed locally in `unrift-adapter`, and `.gitignore` was fixed to anchor `/backups/`, `/restore/`, `/state/`. The missing `src/backups/` and `src/state/` files reside on the VPS host and must be preserved when deploying the scan fix there.
2. **Persistent serverless store:** Vercel serverless functions do not provide durable local disk across cold starts. Configure a persistent host running `UNRIFT_WORKSPACE_DIR` or wire `/api/v1/workspace/*` on the VPS adapter for durable cloud persistence.
3. **Real two-host cross-assistant test:** Scenario 1 was certified using two isolated simulated principals (`Codex (simulated)` → `Claude Code (simulated)`) across a real disk restart. A live run across two distinct AI CLI/IDE hosts requires host tokens and network access to the deployed persistent store.
4. **Production visual QA:** Headless Chromium visual QA passed against local production build (`1440×900` dark/light + `390×844` mobile, 0 console errors, 0 failed requests); live production re-check remains pending VPS adapter deploy.
