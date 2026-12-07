# Unrift Adapter Protocol · v1.0

This document is the contract between Unrift Cloud (the panel) and a Unrift
backend. The panel only ever talks to a backend through
`lib/adapter/types.ts`; the HTTP implementation lives in
`lib/adapter/http/` and the isolated synthetic implementation in
`lib/adapter/mock/`.

Protocol version: **1.0**. The panel sends `X-Unrift-Protocol: 1.0` on every
request and reports the backend-declared version from `GET /health`.

---

## 1. Transport and addressing

- HTTPS only in production. Plain HTTP is accepted by the client for local
  development.
- All routes are nested under `{UNRIFT_BASE_URL}/api/{UNRIFT_API_VERSION}`,
  with `UNRIFT_API_VERSION` defaulting to `v1`. Example:
  `https://unrift.example.com/api/v1/overview?date=2026-12-07`.
- JSON is UTF-8 with `Content-Type: application/json` on request bodies.
- Timestamps are ISO 8601 UTC strings (`2026-12-07T09:31:00.000Z`).
- Byte counts are integers. Percentages are numbers in `0…100`.
- The panel never batches endpoints together; every screen maps to one or
  more explicit calls below. The browser never receives a full storage tree:
  listing is cursor-paginated and downloads are streamed.

### Request headers (always sent)

| Header | Value | Notes |
| --- | --- | --- |
| `Authorization` | `Bearer <UNRIFT_API_TOKEN>` | Read-only scopes by default; write scopes only where listed. |
| `Accept` | `application/json` (or `text/event-stream` for `/events`) | |
| `X-Unrift-Protocol` | `1.0` | Backend may reject unknown majors with `426`/`PROTOCOL`. |
| `Idempotency-Key` | UUID v4 | Sent on every mutating `POST`/`PATCH`/`DELETE`. |
| `If-Match` | `"<version>"` | Sent on `PATCH /backup-policy`; quoted integer. |

Responses should include `Cache-Control: no-store` for authenticated data.

---

## 2. Health and capabilities

### `GET /health`

No retries on the panel side (fast handshake, 4 s timeout).

```json
{
  "status": "connected",
  "protocolVersion": "1.0",
  "capabilities": {
    "overview": true,
    "storage": true,
    "explorer": true,
    "downloads": true,
    "backups": true,
    "restore": true,
    "integrity": true,
    "pairing": true,
    "devices": true,
    "policy": true,
    "events": true
  }
}
```

- `status`: `"connected"` or `"degraded"`. Anything else (or a transport
  failure) is rendered as disconnected.
- `capabilities` is optional; missing flags default to `true`. A `false` flag
  tells the panel to hide/disable that surface for this backend.
- The panel measures latency locally and does not trust a server-provided
  latency.

---

## 3. Common error envelope

Non-2xx responses should return:

```json
{
  "error": "Human-readable message",
  "code": "CONFLICT",
  "details": { "currentVersion": 4 }
}
```

`error` is surfaced in the UI. `code` / `details` are diagnostic. The panel
maps HTTP status to its own error codes:

| Status | Adapter code | Retryable in client |
| --- | --- | --- |
| 400 / 422 | `VALIDATION` | no |
| 401 | `UNAUTHORIZED` | no |
| 403 | `FORBIDDEN` | no |
| 404 | `NOT_FOUND` | no |
| 409 | `CONFLICT` | no |
| 429 | `RATE_LIMITED` | yes, honours `Retry-After` |
| 408 / 5xx | `UNAVAILABLE` | yes |
| Other | `PROTOCOL` / `INTERNAL` | no |

Retry policy in the client: up to 2 retries by default, exponential backoff
`250 ms · 2^attempt + 0–120 ms` jitter, `Retry-After` (seconds or HTTP date)
takes precedence. `GET /health` and stream/download range requests do not use
the default retry loop.

---

## 4. Overview

### `GET /overview?date=YYYY-MM-DD`

Daily snapshot in the configured timezone (`Europe/Stockholm` in production).
`date` is the operator-selected day, not necessarily today.

```json
{
  "date": "2026-12-07",
  "timezone": "Europe/Stockholm",
  "generatedAt": "2026-12-07T09:31:00.000Z",
  "metrics": {
    "projects": 4,
    "activeAgents": 3,
    "completed": 12,
    "dataAddedBytes": 1843200,
    "filesAdded": 37
  },
  "projects": [
    {
      "id": "prj_alpha",
      "name": "Alpha ingest",
      "status": "active",
      "verified": true,
      "updatedAt": "2026-12-07T08:12:00.000Z"
    }
  ],
  "agents": [
    {
      "id": "agt_index",
      "name": "Indexer",
      "role": "Ingest",
      "status": "active",
      "verified": true,
      "lastSeenAt": "2026-12-07T09:30:00.000Z"
    }
  ],
  "activity": {
    "verified": [
      {
        "id": "act_1",
        "title": "Nightly snapshot completed",
        "detail": "38 files, 1.8 MB",
        "kind": "work",
        "verified": true,
        "at": "2026-12-07T03:00:00.000Z",
        "actor": "Unrift"
      }
    ],
    "unverified": [
      {
        "id": "act_2",
        "title": "Agent proposed retention change",
        "detail": null,
        "kind": "change",
        "verified": false,
        "at": "2026-12-07T07:40:00.000Z",
        "actor": "Indexer"
      }
    ]
  },
  "knowledge": [
    {
      "id": "kn_1",
      "kind": "lesson",
      "title": "Verify checksums after restores",
      "summary": "Two restores in October differed from source by one object.",
      "at": "2026-12-06T18:00:00.000Z",
      "verified": true,
      "source": "runbook"
    }
  ],
  "storage": { "usedBytes": 41200000000, "totalBytes": 100000000000 },
  "health": {
    "connection": "connected",
    "backup": {
      "status": "healthy",
      "lastRunAt": "2026-12-07T03:00:00.000Z",
      "nextRunAt": "2026-12-08T03:00:00.000Z",
      "sizeBytes": 1843200,
      "integrity": "verified"
    }
  }
}
```

Rules:

- `verified: false` items are rendered separately from verified ones; never
  present unverified data as confirmed.
- Empty arrays are honest “nothing happened” states, not placeholders.
- `storage` may be `null` if the backend cannot report capacity yet.
- `health.backup.status`: `healthy | warning | critical | unknown`.
- `activity[].kind` / `knowledge[].kind`: `work | change | knowledge | lesson |
  decision`.

---

## 5. Storage

### `GET /storage/summary`

```json
{
  "usedBytes": 41200000000,
  "totalBytes": 100000000000,
  "freeBytes": 58800000000,
  "categories": [
    {
      "id": "cat_docs",
      "name": "Documents",
      "bytes": 9200000000,
      "fileCount": 4812,
      "lastModifiedAt": "2026-12-07T08:00:00.000Z",
      "verified": true
    }
  ],
  "updatedAt": "2026-12-07T09:30:00.000Z"
}
```

`freeBytes` should equal `totalBytes - usedBytes`; the panel recomputes the
ratio for display.

### `GET /storage/list?path=<path>&cursor=<opaque>&limit=<n>&search=<text>&sort=<field>&direction=<asc|desc>`

Cursor-paginated directory listing. Default limit 25 in the UI, maximum 100.
`path` is the directory to list, `/` for root. `search` is an optional filter
over names within the current path. `sort` accepts `name`, `size` or
`modified`; `direction` accepts `asc` or `desc`. Ordering is applied by the
backend before pagination, so cursor pages stay stable. Directories sort
before files when ordering by name.

```json
{
  "path": "/projects/alpha",
  "breadcrumbs": [
    { "name": "Root", "path": "/" },
    { "name": "projects", "path": "/projects" },
    { "name": "alpha", "path": "/projects/alpha" }
  ],
  "entries": [
    {
      "name": "manifest.json",
      "path": "/projects/alpha/manifest.json",
      "type": "file",
      "bytes": 18432,
      "modifiedAt": "2026-12-07T08:00:00.000Z",
      "checksum": "sha256:9f2c…",
      "verified": true
    },
    {
      "name": "archive",
      "path": "/projects/alpha/archive",
      "type": "directory",
      "bytes": null,
      "modifiedAt": "2026-12-06T21:10:00.000Z",
      "checksum": null,
      "verified": true
    }
  ],
  "total": 241,
  "nextCursor": "eyJvIjoyNX0",
  "limit": 25
}
```

- `nextCursor: null` ends pagination. Cursors are opaque to the panel.
- An invalid cursor must return `400 VALIDATION`.
- Directories have `bytes: null`.
- `checksum` is `sha256:<hex>` when known.

### `HEAD /storage/download?path=<path>`

Metadata probe, no body.

Response headers (all required):

```text
x-unrift-object-size: 18432
x-checksum-sha256: 9f2c…           # lowercase hex, no prefix
```

Missing either header is treated as `PROTOCOL` (502) and the download is
refused.

### `GET /storage/download?path=<path>` with `Range: bytes=<offset>-`

Streams the object. The panel downloads in resumable chunks: it starts at
`offset=0`, and on interruption re-requests from the current byte offset until
the declared size is reached. Requirements:

- Honour the `Range` header and reply `206 Partial Content` for `offset > 0`.
  A `200` after a non-zero offset aborts the transfer (the backend ignored
  Range).
- The client hashes the streamed bytes with SHA-256 and compares against
  `x-checksum-sha256`. A mismatch surfaces as a failed download; partial files
  are never offered as complete.
- Up to 4 failed range attempts per download, then `UNAVAILABLE`.

The panel proxies the stream; it does not write objects to disk.

---

## 6. Backups, integrity, restore

### `GET /backups?cursor=<opaque>&limit=<n>&sort=<field>&direction=<asc|desc>`

Default page size 10, maximum 100. `sort` accepts `created`, `size`, `files`,
`status` or `integrity`; `direction` accepts `asc` or `desc`. Ordering is
server-side and applies across the whole history, not only the current page.

```json
{
  "items": [
    {
      "id": "bkp_2026_12_07",
      "createdAt": "2026-12-07T03:00:00.000Z",
      "type": "scheduled",
      "bytes": 1843200,
      "fileCount": 38,
      "status": "completed",
      "integrity": "verified",
      "checksum": "sha256:4ab1…"
    }
  ],
  "total": 29,
  "nextCursor": null
}
```

`type`: `scheduled | manual | pre-restore`; `status`: `completed | failed |
running`; `integrity`: `verified | unverified | unknown`.

### `POST /integrity-checks`

Body `{}`. Returns an async job immediately (`202` or `200`):

```json
{
  "id": "job_int_1",
  "kind": "integrity",
  "status": "queued",
  "progress": 0,
  "startedAt": "2026-12-07T09:32:00.000Z",
  "updatedAt": "2026-12-07T09:32:00.000Z",
  "error": null,
  "result": null
}
```

### `GET /jobs/<id>`

Poll until `status` is `completed` or `failed`. Completed integrity job:

```json
{
  "id": "job_int_1",
  "kind": "integrity",
  "status": "completed",
  "progress": 100,
  "startedAt": "2026-12-07T09:32:00.000Z",
  "updatedAt": "2026-12-07T09:32:20.000Z",
  "error": null,
  "result": {
    "scanned": 4812,
    "mismatches": 0,
    "bytesChecked": 41200000000,
    "findings": []
  }
}
```

### `POST /restores/preview`

Body `{ "backupId": "bkp_2026_12_07" }`.

```json
{
  "backupId": "bkp_2026_12_07",
  "createdAt": "2026-12-07T03:00:00.000Z",
  "bytes": 1843200,
  "fileCount": 38,
  "sample": [{ "path": "/projects/alpha/manifest.json", "bytes": 18432 }],
  "conflicts": ["/projects/alpha/manifest.json"]
}
```

`conflicts` lists paths that would overwrite a newer local object. A non-empty
list must be shown before the operator confirms.

### `POST /restores`

Body `{ "backupId": "bkp_2026_12_07" }`, header `Idempotency-Key`.
Returns a job (`kind: "restore"`). A repeated key with the **same** backup must
return the original job; the same key with a different backup returns
`409 CONFLICT`. One restore at a time: a second start while one is running
returns `409`. Terminal result:

```json
{
  "id": "job_res_1",
  "kind": "restore",
  "status": "completed",
  "progress": 100,
  "startedAt": "2026-12-07T09:35:00.000Z",
  "updatedAt": "2026-12-07T09:36:10.000Z",
  "error": null,
  "result": {
    "backupId": "bkp_2026_12_07",
    "restoredFiles": 38,
    "bytes": 1843200,
    "completedAt": "2026-12-07T09:36:10.000Z",
    "verified": true
  }
}
```

---

## 7. Backup policy

### `GET /backup-policy`

```json
{
  "frequency": "daily",
  "retentionDays": 30,
  "keepLast": 14,
  "alertThresholdPct": 85,
  "updatedAt": "2026-12-01T10:00:00.000Z",
  "version": 3
}
```

### `PATCH /backup-policy`

Headers: `If-Match: "<version>"`, `Idempotency-Key: <uuid>`.
Body: any subset of `frequency`, `retentionDays`, `keepLast`,
`alertThresholdPct`.

- Version mismatch → `409 CONFLICT` with `details.currentVersion`; the panel
  asks the operator to reload rather than overwrite.
- Validation: `retentionDays` 1–365, `keepLast` 1–365,
  `alertThresholdPct` 50–99, `frequency` in `hourly | daily | weekly`.
- Success returns the full updated policy with `version` incremented by one.
- The panel sends only changed fields plus the current version.

---

## 8. Devices and pairing

### `GET /devices`

Array of:

```json
{
  "id": "dev_1",
  "name": "Studio Mac",
  "kind": "desktop",
  "status": "online",
  "platform": "macOS 15.2",
  "version": "1.4.2",
  "createdAt": "2026-10-02T12:00:00.000Z",
  "lastSeenAt": "2026-12-07T09:31:00.000Z"
}
```

`kind`: `desktop | server | agent | mobile`; `status`: `online | idle |
offline | revoked`.

### `POST /devices/<id>/revoke`

Body `{}`. Returns the device with `status: "revoked"`. Revocation is
idempotent. The panel never deletes device history.

### `POST /pairing`

Creates a short-lived one-time pairing session (10 minutes in the reference
mock). Body `{}`.

```json
{
  "id": "pair_1",
  "code": "7K2Q-9M4X",
  "createdAt": "2026-12-07T09:40:00.000Z",
  "expiresAt": "2026-12-07T09:50:00.000Z",
  "status": "waiting",
  "device": null
}
```

The code is single-use and must never be logged by the backend or panel.
Expiry must be enforced server-side.

### `GET /pairing/<id>`

Poll while the operator completes pairing on the Unrift device. `status`:
`waiting | claimed | expired | cancelled`. When `claimed`, `device` contains
the newly registered device.

### `DELETE /pairing/<id>`

Cancels a waiting session. Returns the session with `status: "cancelled"`.
Cancelling an already claimed/expired session should be a no-op or
`409 CONFLICT`; the panel displays the returned state.

---

## 9. Server-sent events

### `GET /events`

`Accept: text/event-stream`, long-lived. Optional `Last-Event-ID` header to
resume after a disconnect. Frames follow the SSE spec:

```text
id: evt_1042
data: {"id":"evt_1042","type":"backup.completed","at":"2026-12-07T09:45:00.000Z","payload":{"backupId":"bkp_2026_12_07"}}

```

- `id` and `data` are required. `data` is one JSON `UnriftEvent`.
- Event `type`: `heartbeat | connection | backup.completed |
  integrity.completed | restore.completed | device.paired`.
- Send a `heartbeat` at least every 20–30 s so intermediaries keep the stream
  open.
- On reconnect the panel sends the last seen event id; replay events after it
  or start from now. The panel backfills screen data via the REST endpoints
  and treats SSE as a change signal, so a small replay window is acceptable.
- The panel retries up to 4 times with exponential backoff (0.5 s · 2^n) and
  then shows SSE as disconnected until the next page load.

---

## 10. Security expectations

- The panel stores only `UNRIFT_BASE_URL`, `UNRIFT_API_TOKEN` and the API
  version as server-side environment variables. No token reaches the browser
  or the repository.
- Recommended token scopes: `overview:read`, `storage:read`,
  `downloads:read`, `backups:read`, `integrity:write`, `restore:write`,
  `policy:read`, `policy:write`, `devices:read`, `devices:revoke`,
  `pairing:write`, `events:read`.
- Require TLS, reject unknown protocol majors, honour `Retry-After`, and
  rate-limit per token. The panel itself rate-limits login attempts
  independently.
- Pairing codes expire in ≤10 minutes and are single-use.
- Do not return stack traces or secrets in the error envelope.

---

## 11. Reference mock

`UNRIFT_ADAPTER=mock` selects `MockAdapter`, which implements exactly this
contract in memory with synthetic data (`lib/adapter/mock/`). Tests in
`tests/` exercise the adapter boundary against it; it must remain an isolated
test fixture, never the production data source. Switching to the live backend
is a configuration change only:

```bash
UNRIFT_ADAPTER=http
UNRIFT_BASE_URL=https://<unrift-host>
UNRIFT_API_TOKEN=<read-only token>
UNRIFT_API_VERSION=v1
```

No application code changes are required if the backend implements this
document.
