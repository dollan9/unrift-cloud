# Unrift Cloud

Private, single-operator control panel for a Unrift instance. Built with Next.js
(App Router) and TypeScript, designed to run on Vercel Hobby with no paid add-ons.

- Production: <https://unrift-cloud.vercel.app> (login required)
- Repository: <https://github.com/dollan9/unrift-cloud>
- Protocol version: **1.0**
- Panel version: **1.0.0**

Unrift Cloud does **not** contain production data. Until a live Unrift adapter is
configured, every page renders an explicit disconnected/empty state. Synthetic
data exists only behind the isolated mock adapter (`UNRIFT_ADAPTER=mock`), which
is used for local development and the automated test suite.

## Pages

| Route       | Purpose |
| ----------- | ------- |
| `/login`    | Password + TOTP sign-in. The only public route. |
| `/`         | Daily overview: one metric row, a compact activity list and project rows, with date navigation. |
| `/storage`  | One capacity strip, a read-only hierarchical explorer, a backup table with inline integrity state, and a guarded restore flow. |
| `/settings` | Four flat sections: connections (Unrift adapter and HiDrive), devices and pairing, backup policy, and account/theme. Advanced details collapse. |

There are exactly three panel pages. `/robots.txt` is also served.

## Design system

The interface is built to read as an operator tool, not a marketing page:
information first, decoration last.

- **Type**: Inter for the interface, JetBrains Mono for identifiers and codes.
  Body text is 13 px, table and row text 12 px, micro-labels 9–10.5 px in
  uppercase with positive tracking, and all counts, sizes and percentages use
  tabular numerals. There are no display or hero headings inside the panel.
- **Surfaces**: a neutral gray ramp with 1 px hairline borders, 6 px radius and
  no card shadows. Light and dark use separate, hand-tuned tokens.
- **Density**: 4/8 px vertical rhythm, compact rows and tables. Pages use two to
  four flat sections separated by whitespace and a single hairline. There are no
  cards inside cards and no border around every block.
- **Text budget**: no explanatory paragraphs in the interface. One line carries
  one sentence of roughly eight words or fewer; setup notes, capabilities,
  sessions and policy detail live behind `<details>` expanders.
- **Icons**: a single Lucide set at 16 px with a 1.5 stroke, wrapped in one
  `Icon` component. No emoji or mixed icon libraries.
- **Motion**: 120–160 ms ease-out on hover, focus and expand transitions only;
  no decorative loops. The usage meter updates without animation.
- **States**: visible focus rings, row hover, server-side sortable columns
  (`aria-sort`), and disconnected states that centre on one short sentence, one
  primary Connect action and a setup expander instead of empty panels.

The base layer lives in `app/globals.css`; the current craft pass is in
`app/craft.css`, imported immediately after it.

### Design QA

The final simplification pass was reviewed in Chromium at 1440×900 and 390×844
in both themes across login, Home, Storage and Settings, in the connected mock
state and the disconnected production state, over four 16-image rounds. Visible
text dropped by 58–78% between the previous pass and this one (Home 408 → 91
words on desktop, Storage 392 → 162, Settings 437 → 106; login 88 → 29), and
every card panel was removed. The 16 production screenshots are captured from
the deployed build with no adapter configured; mock-mode rounds are kept
separately.

## Architecture

```
app/
  (panel)/            Protected route group (layout resolves session + health)
  login/              Public sign-in
  api/                Same-origin BFF routes used by the browser
components/
  shell/              Sidebar, topbar, theme switch, sign-out
  home/ storage/ settings/ auth/ ui/
lib/
  adapter/            Versioned adapter contract + HTTP / mock / disconnected implementations
  hidrive/            OAuth2 flow, token stores, typed API client and status
  auth/               scrypt, TOTP, signed cookie sessions, rate limiting
  client/             Browser fetch helpers and SSE hook
  format/             Timezone-aware date and number formatting
tests/                Vitest unit + integration tests against isolated mock backends
e2e/                  Playwright auth, journey and screenshot-matrix tests
docs/                 Adapter protocol details
```

- The browser never talks to the Unrift backend directly. Next.js route handlers
  (`app/api/*`) call the server-side adapter, keep credentials off the client and
  enforce the same signed session as the pages.
- The adapter is selected once per process in `lib/adapter/index.ts`:
  `mock`, `http` or disconnected (default). `lib/adapter/types.ts` is the frozen
  v1.0 contract; implementations are behind `UnriftAdapter`.
- Large collections are cursor-paginated server-side. The Storage explorer loads
  12 entries per request and the backup list 10 per request; the browser never
  receives the archive tree at once.
- Downloads are streamed. The adapter first issues `HEAD` for size and SHA-256,
  then streams with `Range` resume, retries with backoff and verifies the digest
  before closing the stream.
- Mutations use `Idempotency-Key`; policy updates use `If-Match` for optimistic
  concurrency and surface `409 CONFLICT` to the UI instead of overwriting.
- Live updates use Server-Sent Events (`/api/events` BFF → adapter `/events`)
  with `Last-Event-ID` resume and client auto-reconnect.

## Authentication

Exactly one operator account. No registration, no password reset, and no OAuth
for operator sign-in; HiDrive storage uses OAuth2 separately.

- Password: scrypt hash (`scrypt$N$r$p$salt$hash`).
- Second factor: RFC 6238 TOTP, SHA-1, 6 digits, 30-second step, ±1 step drift.
- Session: stateless HMAC-SHA-256 signed cookie, HTTP-only, `SameSite=Lax`,
  `Secure` in production, 12-hour TTL. Middleware protects every route except
  `/login`, the login API and static assets.
- Sign-in is rate-limited (6 attempts / 10 minutes per client) and a TOTP step
  cannot be replayed within the same process (best effort).
- Secrets are generated locally and stored only as Vercel environment variables
  and in a mode-600 operator file. They are never committed.

## Environment variables

Names only — values live in Vercel and in `/root/.unrift-cloud/production.env`
(mode 600) on the build machine.

| Variable | Purpose |
| -------- | ------- |
| `AUTH_PASSWORD_HASH` | scrypt password hash for the single operator |
| `AUTH_TOTP_SECRET` | base32 TOTP secret |
| `SESSION_SECRET` | ≥32-byte HMAC key used to sign session cookies |
| `AUTH_ACCOUNT_NAME` | Display name (defaults to `Owner`) |
| `AUTH_ACCOUNT_EMAIL` | Display email (defaults to `owner@unrift.local`) |
| `UNRIFT_TIMEZONE` | IANA zone; production uses `Europe/Stockholm` |
| `UNRIFT_ADAPTER` | `mock` for isolated local/test runs. Omit for honest disconnected mode. `http` for live. |
| `UNRIFT_BASE_URL` | Live backend origin, e.g. `https://unrift.example.com` |
| `UNRIFT_API_TOKEN` | Read-only bearer token for the live adapter |
| `UNRIFT_API_VERSION` | Defaults to `v1` (URL segment) |
| `UNRIFT_TIMEOUT_MS` | Request timeout, default `8000` |
| `HIDRIVE_CLIENT_ID` | Strato client id (server-side only) |
| `HIDRIVE_CLIENT_SECRET` | Strato client secret (server-side only) |
| `HIDRIVE_REDIRECT_URI` | Defaults to `https://unrift-cloud.vercel.app/api/hidrive/oauth/callback` |
| `HIDRIVE_TOKEN_STORE` | `file` (local/server), `cookie` (encrypted HttpOnly cookie) or `env` (read-only); auto-selects cookie on Vercel |
| `HIDRIVE_REFRESH_TOKEN` | Read-only serverless refresh token; never commit |
| `HIDRIVE_TOKEN_KEY` | 32-byte base64 or 64-char hex key for the encrypted file or cookie |
| `HIDRIVE_TOKEN_FILE` | Optional absolute token path; defaults to `.unrift/hidrive-token.enc` |
| `HIDRIVE_STATE_SECRET` | Optional OAuth state key; falls back to `SESSION_SECRET` |

Production intentionally has no `UNRIFT_ADAPTER`, `UNRIFT_BASE_URL` or
`UNRIFT_API_TOKEN`, so the deployed panel stays disconnected until the operator
connects it. It also has no HiDrive credentials yet, so `/api/hidrive/*` returns
honest `not_configured` states and never calls a live HiDrive endpoint.

## HiDrive storage (OAuth2)

The HiDrive integration is built but **not connected**. No client credentials
are configured, and the app makes no HiDrive API calls until they arrive.

### Register at Strato

Open <https://developer.hidrive.com/get-api-key/> and submit the application
form with these values:

| Field | Value |
| ----- | ----- |
| Your name | Operator name |
| Your email address | Address that should receive the credentials |
| Preferred developer username | 4–30 characters, lowercase `a–z` and `0–9` |
| Developer password | Your choice; not used by Unrift |
| Project name | e.g. `Unrift Cloud` (max 60 characters; may not contain “HiDrive” or “STRATO”) |
| Project homepage | `https://unrift-cloud.vercel.app` |
| Project's app type | `server` |
| Redirect URL for token callback | `https://unrift-cloud.vercel.app/api/hidrive/oauth/callback` |
| Application description | Short description of the private panel |

Accept the terms and submit. Strato reviews the application and emails the
`client_id` and `client_secret` within 72 hours. The app requests the scope
`admin,rw` at runtime; the user may approve a narrower scope, which is then
stored and shown in Settings.

### Flow and API driver

- `GET /api/hidrive/oauth/start` requires the operator session, creates a
  signed CSRF state bound to an HttpOnly `SameSite=Lax` cookie, and redirects to
  `https://my.hidrive.com/client/authorize` with `response_type=code`,
  `scope=admin,rw` and the exact redirect URI.
- `GET /api/hidrive/oauth/callback` compares `state` with the cookie, verifies
  its HMAC and 10-minute expiry, then exchanges the code at
  `https://my.hidrive.com/oauth2/token` (form-encoded `client_id`,
  `client_secret`, `grant_type=authorization_code`, `code`). Errors are reduced
  to short codes such as `access_denied`, `code_expired` or `credentials`; no
  token or client secret is written to the URL or logs.
- The driver talks to `https://api.hidrive.strato.com/2.1/` with a Bearer token:
  `GET /dir` (list), `GET /meta` (metadata), `GET /file` (download with a single
  `Range`), `POST`/`PUT /file` (upload/overwrite), `DELETE /file` and
  `DELETE /dir`. HiDrive errors (`{"msg","code"}`) become typed errors.
- Deletes require a literal `confirm: true` **and** `kind: "file" | "dir"`;
  the driver refuses the call before any network request otherwise.
- Access tokens refresh automatically before expiry and once after a `401`.

### Token storage

Three `TokenStore` implementations:

| Mode | Use | Behaviour |
| ---- | --- | --------- |
| `file` | Local/server | AES-256-GCM encrypted file at `.unrift/hidrive-token.enc` (or `HIDRIVE_TOKEN_FILE`), written mode 0600. Key from `HIDRIVE_TOKEN_KEY`, falling back to `SESSION_SECRET`. |
| `cookie` | Vercel/serverless | AES-256-GCM encrypted, `HttpOnly`, `SameSite=Lax` cookie. Key from `HIDRIVE_TOKEN_KEY` or `SESSION_SECRET`. No disk or database. |
| `env` | Read-only fallback | Reads `HIDRIVE_REFRESH_TOKEN`; writes and Disconnect are refused. |

Selection: `HIDRIVE_REFRESH_TOKEN` selects `env`; an explicit
`HIDRIVE_TOKEN_STORE` wins; otherwise Vercel (`VERCEL=1`) selects `cookie` and
other hosts select `file`.

Set production tokens without putting them in Git:

1. Add `HIDRIVE_CLIENT_ID` and `HIDRIVE_CLIENT_SECRET` in Vercel → Project →
   Settings → Environment Variables, scope **Production**.
2. Leave `HIDRIVE_TOKEN_STORE` unset on Vercel (or set `cookie`). On a host with
   a persistent disk, `file` is also available.
3. Complete **Connect HiDrive** once. The cookie store needs no token
   provisioning: the refresh token is encrypted with `SESSION_SECRET` and lives
   only in this browser's `HttpOnly` cookie. The file store writes outside Git;
   `.unrift/` is ignored.
4. `env` remains available for deployments that cannot set cookies: add
   `HIDRIVE_REFRESH_TOKEN` as a **Sensitive** Production variable with a refresh
   token obtained from an initial consent, then redeploy. Writes are refused and
   **Connect HiDrive** stays disabled.
5. Never paste tokens into the repository, build logs, screenshots or chat.
   `Disconnect` clears the local file or cookie; it never revokes or deletes
   anything at HiDrive.

The cookie is scoped to this site, encrypted and unreadable from JavaScript.
Connect separately in each browser you use. Rotating `SESSION_SECRET` invalidates
stored cookies and sessions together.

## Local development

```bash
npm install
node scripts/generate-secrets.mjs   # writes .env.local if missing
npm run dev                          # http://localhost:3000
```

`.env.local` must set `UNRIFT_ADAPTER=mock` to see the isolated synthetic
workspace. The generator prints the password, TOTP secret and `otpauth://` URI
once; store them in a password manager. The operator delivery copy for this
machine is in `/data/shared/unrift-cloud-delivery/credentials.txt` (mode 600).

> Note: Next.js expands `$VAR` in `.env.local`. The scrypt hash contains `$`
> separators, so they must be escaped (`\$`) in that file. Vercel environment
> values are stored verbatim and need no escaping.

## Tests

Run:

```bash
npm test            # Vitest: 82 tests, 10 files
npm run typecheck
npx playwright test # needs a running server on E2E_BASE_URL / :3002
```

Verified on 2026-12-07:

- **Vitest**: 99/99 passed in ~1.6 s. Covers TOTP RFC vectors, scrypt/session
  signing and tampering, formatting/timezone helpers, rate limiting and replay,
  mock adapter pagination/checksum/integrity/restore/idempotency/pairing/policy
  and server-side sorting, HTTP client retries/backoff/`Retry-After`/timeouts,
  the HTTP adapter against a local mock backend (resumable downloads, SSE,
  conflicts, sort query parameters), HiDrive OAuth state/token exchange,
  encrypted file and cookie stores, the env store, and the HiDrive driver against
  a local mock API (listing, metadata, Range download, upload, confirmed deletes,
  401 refresh). The download BFF route is covered for HEAD, bounded/open/suffix
  ranges and 416 responses, plus redirect, limit and policy validation, HTTPS
  enforcement for the live adapter, and HiDrive path traversal rejection.
- **Playwright**: 8/8 passed against the production build, including auth
  redirects and 401s, wrong-password handling, sign-out, date navigation,
  folder pagination, download, integrity, restore, theme persistence, policy
  versioning, device pairing, backup sorting and the 16-image screenshot matrix
  (desktop/mobile × light/dark × login/home/storage/settings).
- **Lighthouse** (deployed production, mobile, throttled): performance 99–100,
  accessibility 100, best practices 100 on login/home/storage/settings. CLS 0,
  LCP 0.77–0.91 s. The single non-100 performance score is runtime variance, not a
  layout or payload regression.
- **Visual review**: four 16-image desktop/mobile, light/dark rounds in a real
  Chromium browser, each critiqued as "would a senior designer cut something
  here?" before the next fix. This pass removed the activation checklists,
  capability chips, restore-policy panel, duplicate status labels, backup type
  and ID metadata, and the settings side navigation; rebuilt Home as a metric
  row plus activity and project lists; rebuilt Storage as capacity + explorer +
  backups; collapsed settings detail into expanders; and reworked the
  disconnected states into a centred single action.

Screenshots (final): the 16-image production matrix is in
`/data/shared/unrift-cloud-delivery/screenshots/production-simplified/`
(deployed disconnected state); mock and disconnected QA rounds are in
`/data/shared/unrift-cloud-delivery/screenshots/sim-*`. They are delivered
separately with file IDs.

## Live connection

1. Set `UNRIFT_ADAPTER=http`, `UNRIFT_BASE_URL=https://<unrift-host>`,
   `UNRIFT_API_TOKEN=<read-only token>` and optionally `UNRIFT_API_VERSION=v1`
   in Vercel (Production), then redeploy.
2. The backend must expose Unrift protocol v1 under `/api/v1` (see
   `docs/adapter-protocol.md`) over HTTPS, with a valid certificate.
3. The token needs read access to overview, storage, backups, devices and policy;
   pairing/restore/policy writes require the operator scope described in the
   protocol document.
4. Open **Settings → Connection** and press **Recheck**. The handshake must
   return `protocolVersion: "1.0"` and the capability flags the panel should use;
   unsupported capabilities are hidden rather than faked.
5. Pair devices from Settings. Codes are short-lived, one-time and can be
   cancelled; revocation takes effect on the Unrift side.

No paid Vercel add-ons or external analytics are used. The panel does not write
to Unrift storage except when the operator explicitly requests a restore or a
policy change.

## Hosting migration

- Everything is standard Next.js 15 App Router; `npm run build` + `npm start`
  runs on any Node 20+ host. Vercel-specific pieces are environment variables and
  the Git integration, which is configured: `dollan9/unrift-cloud` is connected
  to the Vercel project with `main` as the production branch.
- Keep the same environment variable names. If the host cannot provide Vercel's
  edge middleware, the root `middleware.ts` still runs on Node-compatible Next
  runtimes; alternatively enforce the same session check in the panel layout.
- Timezone, theme and account settings are server/cookie-based, so no database
  migration is needed. The only persistent state lives in Unrift.
- To move the domain, update the Vercel project domain and re-run the Playwright
  `E2E_BASE_URL` suite against the new origin.

## Known limitations

- No live Unrift backend exists in this environment; the HTTP adapter is verified
  against an isolated mock that follows the documented contract, not against the
  real Unrift service.
- The HiDrive OAuth connection, token stores and driver exist, but the storage
  panels still use the Unrift adapter. Connecting HiDrive does not yet populate
  the explorer, backups or restore views; that adapter wiring is the remaining
  live-connection step.
- Pairing/restore/policy updates are implemented against the contract; the real
  backend must implement them with the same semantics.
- Rate limiting and TOTP replay protection are in-process best effort. On
  serverless they apply per instance, not globally.
- Session revocation is stateless: signing out clears this browser; rotating
  `SESSION_SECRET` invalidates all sessions.
- Restore requests are guarded by a preview and a conflict acknowledgement, but
  the actual write is performed by Unrift and cannot be undone by this panel.
- Lighthouse insights still flag framework-level legacy JS, render-blocking CSS
  and missing bfcache; they do not affect the measured scores.
- The mock adapter resets when the server process restarts; it is not storage.

## Repository layout notes

- `docs/adapter-protocol.md` — exact endpoints, payloads, headers, errors, SSE.
- `.env.example` — variable names only.
- `scripts/generate-secrets.mjs` — local secret/password generator.
- Test artifacts (`test-results/`, `playwright-report/`, `.next/`, `.vercel/`)
  are gitignored. No secrets are committed.
