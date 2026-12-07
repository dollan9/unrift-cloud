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
| `/settings` | Four flat sections: connection (Connect/Recheck), devices and pairing, backup policy, and account/theme. Advanced details collapse. |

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
  auth/               scrypt, TOTP, signed cookie sessions, rate limiting
  client/             Browser fetch helpers and SSE hook
  format/             Timezone-aware date and number formatting
tests/                Vitest unit + integration tests against an isolated mock backend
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

Exactly one operator account. No registration, no password reset, no OAuth.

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

Production intentionally has no `UNRIFT_ADAPTER`, `UNRIFT_BASE_URL` or
`UNRIFT_API_TOKEN`, so the deployed panel stays disconnected until the operator
connects it.

## Local development

```bash
npm install
node scripts/generate-secrets.mjs   # writes .env.local if missing
npm run dev                          # http://localhost:3000
```

`.env.local` must set `UNRIFT_ADAPTER=mock` to see the isolated synthetic
workspace. Credentials are written to `/root/.unrift-cloud/credentials.txt`
(mode 600) on this machine; the delivery copy is in
`/data/shared/unrift-cloud-delivery/credentials.txt`.

> Note: Next.js expands `$VAR` in `.env.local`. The scrypt hash contains `$`
> separators, so they must be escaped (`\$`) in that file. Vercel environment
> values are stored verbatim and need no escaping.

## Tests

Run:

```bash
npm test            # Vitest: 56 tests, 7 files
npm run typecheck
npx playwright test # needs a running server on E2E_BASE_URL / :3002
```

Verified on 2026-12-07:

- **Vitest**: 56/56 passed in ~1.0 s. Covers TOTP RFC vectors, scrypt/session
  signing and tampering, formatting/timezone helpers, rate limiting and replay,
  mock adapter pagination/checksum/integrity/restore/idempotency/pairing/policy
  and server-side sorting, HTTP client retries/backoff/`Retry-After`/timeouts,
  and the HTTP adapter against a local mock backend (resumable downloads, SSE,
  conflicts, sort query parameters).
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
