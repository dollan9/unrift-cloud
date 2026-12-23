# Private HiDrive knowledge archive

PostgreSQL remains the single live UNRIFT workspace and search index. Clients and agents continue using their existing gateway and scopes; they do not receive HiDrive tokens or direct provider access. This optional owner-operated archive is a recoverable projection of shared knowledge, not a second editable workspace or a backup of every setting, individual chat, or artifact.

## Enable and verify

1. Deploy the application. Migration 009 creates **only** private database tables. It does not contact HiDrive, enable the archive, or transfer records.
2. On the existing owner session, go to **Settings → Workspace & Policies → HiDrive → Shared knowledge archive → Enable archive**. The first-party route promotes the owner's existing encrypted HiDrive cookie into a separately encrypted database grant (same installed server token key). No first-party owner session or no cookie means no enrollment. Anonymous requests, agent sessions, and cross-origin writes are rejected.
3. Enabling checks the OAuth scope when provided, compares the provider alias if present, identifies the private home through HiDrive user/me, verifies it by ID via metadata, and creates a fixed pair of subdirectories. The dedicated destination is **<verified private home>/UNRIFT/ai-knowledge-archive-v1**. The first immutable marker must be written and read back. An unrelated or mismatched marker or payload is never adopted or overwritten. Failed attempts retain their reserved ID for safe retry.
4. The enable request processes the first bounded page; subsequent minute ticks continue until caught up. **Enabled does not mean backed up**. The owner-only `GET /api/hidrive/knowledge-archive` reports `baselineVerified`, `verifiedRecords` (record operations read back, excluding withheld revisions), `queued`, `verified` (segment indexes), `verifiedHash`, `cursor`, `cloudHead`, `caughtUp`, `withheld` (encounters, not unique rows), `lastError` and `verifiedAt`. The latter describes the last new verified receipt, not a re-audit of older files. Check enabled, baselineVerified, caughtUp, no lastError and a non-null receipt before reporting complete. A caught-up empty shared workspace is valid.
5. Disable stops future batches, invalidates the lease, and removes the database grant. Disconnect also clears the browser grant. A provider request already in flight cannot be recalled. Existing remote history is **not deleted**. Re-enable the same account to continue. Provider revocation, expired tokens, key rotation without reauthorization, quota or a mismatch can stop progress; the queue stays intact. If the stored grant is lost, reconnect through Settings.

## What is and is not copied

Fixed canonical types: projects, tasks, milestones, current documents, memory, decisions, skills, rules, lessons, mistakes, solutions, domain/software knowledge, blueprints, preferences, checkpoints, handoffs, and semantic graph records. Only named scalar fields and string lists are projected. IDs, relationships, version and tombstone operations travel with records. Document histories, raw metadata, task claims/lease tokens/comments/logs, arbitrary payloads, and graph coordinates/navigation state are not copied. Private/local/owner-only records, private project children, secret-shaped free text and unscoped personal memory are withheld. All messages and channels (including public ones), account settings, credentials, admin tables, agent sessions, raw files, databases, connector secrets, local filesystem paths and artifacts are outside this archive.

The schema cannot identify an unmarked private sentence or every possible unfamiliar secret inside an explicitly shared text field. Do not mark sensitive free text as shared. Historical bytes which were legitimately shared and verified before reclassification remain in earlier immutable segments; later tombstones remove the records from the reconstructed current state. This is not a secure purge mechanism.

A first baseline scans current nondeleted eligible rows via resumable keyset pages and records a feed frontier. It does not bulk-export old revisions. Later ticks reconcile changes after that frontier against current canonical values (intermediate offline revisions can coalesce). Re-sharing a project schedules a bounded rescan of its current children. A change journal, PostgreSQL lease, outbox, monotonic receipt head and content hashes make retries and concurrent triggers safe. A per-segment 32 MiB limit (including its JSON envelope) fails closed rather than silently skipping an oversized allowed record. The HiDrive API client only creates fixed immutable names, never overwrites, and checks downloaded bytes before acknowledging each segment and separate receipt. Payloads are structured JSON stored in the account's private HiDrive folder; this is **not** client-side encryption of knowledge contents or provider-enforced WORM storage. Grant material is encrypted at rest separately, never placed in the archive.

## VPS trigger (versioned; install separately)

The scheduler has **no HiDrive credential**. It sends an empty POST to `/api/internal/knowledge-archive` with `X-Unrift-Archive-Time` (Unix seconds), and `X-Unrift-Archive-Signature` (hex HMAC-SHA256 using the raw existing UNRIFT_API_TOKEN over the UTF-8 bytes of `unrift.archive.tick.v1\n<timestamp>`, with an actual LF). Cloud validates the fixed purpose, 90-second age and MAC; this endpoint cannot enable a grant, supply data, choose a destination or retrieve status. A replay during the short window can only trigger another bounded idempotent drain. Cloud and VPS must be configured with the same runner key. The current runner reads exactly one environment variable from the existing trusted adapter container, does not print it, rejects redirects, requires HTTP JSON ok:true, and logs status only.

After deployment and owner authorization, on the intended Linux VPS (review URLs, service and container name first):

    sudo install -m 0755 scripts/knowledge-archive-runner/unrift-knowledge-archive-tick.py /usr/local/libexec/unrift-knowledge-archive-tick.py
    sudo install -m 0644 scripts/knowledge-archive-runner/unrift-knowledge-archive.{service,timer} /etc/systemd/system/
    sudo systemctl daemon-reload
    sudo systemctl enable --now unrift-knowledge-archive.timer
    sudo systemctl start unrift-knowledge-archive.service

The existing adapter's local ext4 path is **not** a HiDrive archive. No adapter code changes are required.

## Disaster recovery

Normal desktop reinstall uses the existing live Cloud recovery path; there is no user file import. These operator tools are for recovery of the **Cloud index itself** from an authorized copy of the dedicated HiDrive folder:

    node scripts/restore-knowledge-archive.mjs <archive-folder> <new-0600-output.json> <verified-index> <verified-sha256>

The tool verifies the workspace identity, fixed file names, consecutive indexes, downloaded-byte digests and receipts, previous-hash chain, completed baseline, version order, and trusted final receipt. It refuses to overwrite an existing output. With no trusted external head the last complete receipt can be read, but truncation of an otherwise valid tail or wholesale replacement by someone with write access **cannot** be detected without the separately trusted head. No production database is touched.

To rebuild a canonical searchable index, create a **brand-new empty local PostgreSQL database** named `unrift_archive_restore_<suffix>`, install the repository's development dependencies, and set DATABASE_URL to that **loopback staging database only**. Never reuse your live database credentials. Then:

    node scripts/restore-knowledge-staging.mjs <archive-folder> <verified-index> <verified-sha256>

This verifies the archive first, refuses nonempty databases, installs normal migrations, and imports into the ordinary canonical codec, row store, search index and change feed. All record data is committed in one transaction. Duplicate runs are rejected. Validate the rebuilt workspace, re-enroll authorized agents separately, and plan any actual cutover as a distinct owner-approved operation. Credentials, personal accounts and protected settings are deliberately not recoverable from this archive.

## Verification

    bash scripts/test-recovery-pg.sh tests/integration/knowledge-archive-pg.test.ts

This uses a temporary loopback PostgreSQL container with synthetic shared/private records and a strict mock of the actual HiDrive HTTP contract. It tests owner/agent and origin checks, HMAC limits, independent archive marker/receipt retry, paging, redaction/withholding, no overwrite, delta replay, a real fresh staging database rebuild, corruption rejection, disable/disconnect, and wrong-account refusal. Live provider connectivity and live readback must separately be verified in the owner's session.

Provider references: [HiDrive Developer API](https://developer.hidrive.com/), [HiDrive JavaScript SDK](https://github.com/HiDrive/hidrive-js-sdk), [OAuth lifecycle](https://developer.hidrive.com/oauth2-endpoints/).

### PostgreSQL Unicode fidelity

PostgreSQL JSONB and text reject NUL and cannot represent isolated UTF-16 surrogate escapes. Migration 010 stores an authoritative textual JSON sidecar only for canonical payloads containing such code units, alongside index-safe JSONB/search projections. Desktop pull, gateway entity reads, conflict resolution, snapshots, archive projection, and staging recovery prefer the exact representation. The typed JSON sidecar is returned as JSON, never cast to JSONB. Valid Unicode, including astral characters, remains unchanged. Invalid identifier characters are rejected with a field name rather than silently changing identity. Existing unaffected rows require no rewrite. Roll forward with the matching readers/writers; older binaries cannot expose exact values in affected records.

### Oversized desktop documents

Cloud sync protocol v4 advertises transport limits on the existing authenticated head response under `transport`. v3 requests and responses remain ordinary JSON unless explicitly negotiated. A client may gzip its **unchanged original push JSON** and POST `{"encoding":"gzip-base64","data":"<base64 gzip>"}`. The outer JSON is capped at 4 MiB and the expanded bytes at 32 MiB. Check the actual encoded size locally, split large batches at record boundaries, and do not acknowledge any local changes before the server confirms the transaction. An individual push too large even after compression returns an explicit error and stays pending; multipart upload is not part of this protocol.

For a pull, specify `encoding=gzip-base64`. Normally the response is one such envelope around the ordinary sync result. The server may shrink the page: use its returned `nextSeq` and `hasMore`, not the head. If one record cannot fit in a compressed response, the server splits the gzip bytes of that single **immutable change record** into 2 MiB pieces. Part zero returns `encoding:"gzip-base64-chunk"`, `seq,part,parts,sha256,compressedBytes,uncompressedBytes,data,meta`. Its `meta` contains the response with an empty changes list and the correct candidate next cursor. Request further parts with the **original** `since`, `limit=1`, `encoding=gzip-base64`, `chunkSeq`, `chunkPart` and `chunkHash`. Check lengths, offsets, sequence, and the digest of all compressed bytes; expand within the advertised limit, validate the change identity, then replace `meta.sync.changes` with that single change. Never apply or acknowledge a partial result. A changing workspace head does not change the pinned record bytes.

HiDrive is not subject to the Cloud function inbound payload limit: large projected knowledge writes are streamed back for exact verification with the same 32 MiB segment cap in the online and offline readers. Busy baseline and delta scans yield after a large document. The actual provider, capacity and live receipts must still be verified. Synthetic tests cover a 10,931,673-byte native document with enough entropy to force a multi-part pull and an over-16-MiB archive record restored to a new PostgreSQL index.
