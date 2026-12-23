# UNRIFT Cloud human interface system

The existing routes, shell, backend, persistence, authentication and permissions remain the product. No duplicate frontend or simulated integration is introduced.

`app/premium.css` is the final shared presentation layer. The earlier global/craft/workspace layers retain established layouts and semantic components; the premium layer centralizes the surface hierarchy, light/dark palette, typography, radius, elevation, accessible native controls with custom visual styling, navigation, cards, tables, dialogs, command palette, notification/empty/loading surfaces, responsive grids and reduced-motion behavior.

## Interaction changes

- Marketplace: focused search, quick categories, compact optional filters, app-first cards, recognizable existing provider icons, verified status and Connect/Manage affordances. Existing discovery, connected accounts, sharing, custom connector, activity and administration flows remain.
- Connection detail: provider-specific supported methods selected from actual catalog metadata and configured backend state. Managed Composio/Nango options are preferred only when configured. API/PAT/existing access-token options require the corresponding secret; the actual OAuth flow is never simulated. Credential-generation docs are linked where known. Endpoint, account, permission, method, diagnostics and tool schemas remain in progressive disclosure. Disconnect requires confirmation. New direct account access starts read-only unless deliberately changed.
- Connection truthfulness: saving without a live probe is no longer marked connected, and a missing parameter-free provider probe cannot report success. A real successful provider action records live contact, without reviving a revoked/disabled/expired account. Existing server-side permission checks and credential custody remain unchanged.
- Agents: team-first directory, recognizable existing provider/avatar, simpler cards, optional filters, access/connection and assignment state. Onboarding retains provider-specific primary connection, alternatives are disclosed separately, and keyboard focus is constrained to the open modal.
- Home: existing system health diagnostics remain, but the default card communicates health at a glance and expands for component internals.

## Verification

A separate loopback-only synthetic UNRIFT fixture was used, without production database or service credentials. Before/after screenshots were captured for Home, Projects, Integrations, Agents and Settings; after snapshots rendered all 31 established workspace routes, including analytics and infrastructure. Every route returned HTTP 200. No production authorization or credentials were used. Fonts were locally mocked for offline build/test; production retains its existing font loader.

Checked actual local project creation, invitation creation/cancellation with a read-only agent grant, marketplace search/filter, provider-specific PAT form and managed-provider prerequisite state, default read-only permission, advanced options, keyboard modal and command palette dismissal, both themes, and 390px mobile Home/Integrations/Agents/Settings/Tasks/Knowledge/Calendar without document horizontal overflow. No browser page errors in the mobile run.

TypeScript, single-worker build and the full enabled test suite passed (142 tests; 9 tests skipped by default). Existing provider tests use isolated synthetic HTTP/MCP endpoints. The live external provider auth flows cannot be certified without an owner-authorized and configured provider account; they deliberately show genuine prerequisites instead of fake authorization. Local browser test screenshots contain synthetic data only.
