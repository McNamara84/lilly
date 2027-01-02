# LILLY – Listing Inventory for Lovely Little Yellowbacks

[![CI](https://github.com/McNamara84/lilly/actions/workflows/ci.yml/badge.svg)](https://github.com/McNamara84/lilly/actions/workflows/ci.yml)
[![codecov](https://codecov.io/gh/McNamara84/lilly/branch/main/graph/badge.svg)](https://codecov.io/gh/McNamara84/lilly)
[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](https://www.gnu.org/licenses/gpl-3.0)

![Svelte](https://img.shields.io/badge/Svelte_5-FF3E00?logo=svelte&logoColor=white)
![SvelteKit](https://img.shields.io/badge/SvelteKit-FF3E00?logo=svelte&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS_4-06B6D4?logo=tailwindcss&logoColor=white)
![Rust](https://img.shields.io/badge/Rust-000000?logo=rust&logoColor=white)
![Axum](https://img.shields.io/badge/Axum-000000?logo=rust&logoColor=white)
![MariaDB](https://img.shields.io/badge/MariaDB_13.1-003545?logo=mariadb&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-2496ED?logo=docker&logoColor=white)
![Caddy](https://img.shields.io/badge/Caddy_v2-1F88C0?logo=caddy&logoColor=white)

LILLY is an open-source web application (PWA) for managing and trading paperback novel collections in German-speaking countries. It is built for collectors of German _Heftromane_ (also known as _Groschenromane_ or _Groschenhefte_ – serialized pulp fiction novellas) and provides a central platform for cataloging, showcasing, and trading issues.

> **Status:** Under active development – Login, collection management with multiple copies and editions, reciprocal trade matching, proposals, notifications, trade-scoped messaging, two-party trade completion, and revocable GDPR account erasure are functional.

---

## Quick Start

### Prerequisites

- [Docker](https://docs.docker.com/get-docker/) and [Docker Compose](https://docs.docker.com/compose/install/)

### Run with Docker

```bash
# 1. Clone the repository
git clone https://github.com/McNamara84/lilly.git
cd lilly

# 2. Create environment file
cp .env.example .env

# 3. Start the application
docker compose up -d --build

# 4. Open in browser
# http://localhost
```

### Demo Credentials (Development Only)

> **Warning:** These credentials are publicly known. Never use `ENABLE_DEMO_SEED=true` in production.
> Before exposing the service publicly, ensure demo seeding is disabled and remove any demo accounts.

| Field    | Value            |
| -------- | ---------------- |
| Email    | `demo@lilly.app` |
| Password | `demo1234`       |

The demo user and a minimal deterministic catalogue fixture are only created when
`ENABLE_DEMO_SEED=true` is set (disabled by default). This fixture keeps local demos and E2E tests
independent from live wiki availability.

---

## Motivation

While generic book managers and general-purpose collector software exist, there is no specialized solution for the needs of _Heftroman_ collectors. They have unique requirements around condition grading, series-based management, and the absence of ISBN numbers. LILLY fills this gap as a community project – no commercial business model, no ads, no commissions.

---

## Features

### Member area

- After sign-in, `/` shows reading and series progress, up to six recently added issues and an open trade or a matching suggestion. The collection remains available offline.
- Switch between light, dark and system colours in the header. On phones the five main destinations are in the bottom bar.
- Select a series to filter the shelf or open its gaps from `/collection/add`. The issue editor explains the selected condition grade. The full Z0–Z4 guide is also available on the profile and trade pages.
- A conversation links to its trade and the issues on both sides. The message list response includes the associated `trade_id` for participants. If the preview cannot load, the conversation still works.

### Collection Management

- Pick a series from compact cards with its logo and add issues to your personal collection
- Condition grading using the established collector scale (Z0–Z4)
- Mark issues as _Owned_, _Duplicate/Tradeable_, or _Wanted_
- Track multiple physical copies of the same issue independently, and choose their edition where a series has several
- Collection progress per series as progress bar and percentage
- Private reading status per issue, independent of ownership, with reading progress per series
- Grid view of all issues in a series with color-coded ownership status
- Browse series with several editions one edition at a time, with missing issues, wishes, and progress for each
- Filter and sort by series, issue number, condition, title, and author
- Import/export collection data (CSV, JSON)
- Preview additive imports, preserve existing entries on conflicts, and recognise repeated files and removed copies through stable copy keys

### Trading System

- Offer duplicate issues for trade
- Maintain a private wishlist from missing issues, including idempotent bulk selection
- Keep offers and wishes synchronized automatically with collection status changes
- Share the wanted list and the trade list independently through a public link, with optional edition and condition
- Receive reciprocal matches when both collectors can fulfil each other's wishes
- Select items, propose or accept a trade, and coordinate it in a private message thread
- Confirm receipt from both sides to transfer the agreed copies atomically between collections
- Review completed and cancelled trades without losing their private message threads
- Rate the reliability and stated condition of a trade partner after completion, optionally and only once per trade
- See deduplicated match, proposal, acceptance, completion, cancellation, and message notifications
- Deliberately **no** buy/sell system – LILLY is a pure trading platform

### Community

- Browse the collections of members who made both their profile and collection public
- See popular series, frequently wanted issues, and active traders with a [documented rule](docs/community.md) for each ranking

### Shared application API

All implemented business routes share an OpenAPI 3.1 contract generated from the Rust handlers and DTOs. Run `python scripts/openapi.py` to export it, or add `--check` to detect drift without database access. Set `API_DOCS_ENABLED=true` for self-hosted Swagger UI at `/api/v1/docs/`; it is disabled by default. See the [API guide](docs/api.md) and [generated specification](docs/openapi.json).

### Series Data and Import

- The public home page at `/` and the `/alpha` overview explain that v1.0.0a supports collecting and trading the two main series only. Spin-offs and miniseries are excluded. Signed-in members see their dashboard at the same home address.
- Initial series: **Maddrax – Die dunkle Zukunft der Erde** and **Geisterjäger John Sinclair**, the latter with its second to fifth editions ([evidence](docs/john-sinclair-editions.md))
- Master data (issue number, title, author, source identity, optional validated publication date) imported from fan wikis ([Maddraxikon](https://de.maddraxikon.com), [Gruselroman-Wiki](https://gruselroman-wiki.de))
- Complete, idempotent synchronization via the timezone-aware backend scheduler to capture new issues and improved wiki metadata
- Series metadata (publisher, genre, frequency, status, total) refreshed by each synchronization; an unknown total stays unknown
- Persistent progress with created/updated/unchanged/skipped/failed counters, cancellation and linked recovery runs
- Modular import system – additional series can be added with new adapters
- Reference covers only for series covered by a [documented publisher permission](docs/media-permissions.md)

Publication dates may be unknown and are backfilled by later imports. Invalid supplied dates are reported instead of silently treated as missing. See the [isolated live-import acceptance guide](docs/mvp-import-acceptance.md).

### Community

- Editable collector profiles with privacy-aware avatars, locations, and per-series statistics
- Upload your own photos per issue (condition documentation, special features)
- Rate issues with one to five stars and comment on them; names appear only with a public profile
- Report comments and unfair trade ratings; admins review the reports and remove content where needed

### User Management

- Registration via email/password, passkey, or OAuth Authorization Code + PKCE (Google, GitHub)
- Passkey management with several passkeys per account, email recovery, and an option to end other sessions
- Optional two-factor authentication for password sign-ins, with codes from an authenticator app and single-use recovery codes
- Explicit, versioned privacy consent stored atomically with every new account
- Secure account linking: matching provider emails never link or sign in automatically
- Editable profile with display name, validated avatar upload, and optional coarse location
- Profile visibility (public/private) configurable
- GDPR-compliant: full account and data deletion supported
- Request a complete private ZIP disclosure, including visible conversations and original stored uploads, with recent authentication and a 24-hour download window

---

## Condition Grading Scale

The following scale is the established standard in the German _Heftroman_ collector community:

| Grade  | Label           | Description                                                                |
| ------ | --------------- | -------------------------------------------------------------------------- |
| **Z0** | Mint            | Freshly printed, no defects, white interior pages                          |
| **Z1** | Near Mint       | Minimal signs of use, no tears or cover markings                           |
| **Z2** | Good            | Normal signs of use, small edge tears or a light reading roll              |
| **Z3** | Damaged         | Larger tears, strong reading roll, darkened or stained pages               |
| **Z4** | Heavily damaged | Torn or marked cover, tattered appearance, possibly loose or missing pages |

---

## Tech Stack

| Component            | Technology                                        |
| -------------------- | ------------------------------------------------- |
| **Frontend**         | Svelte 5 / SvelteKit (PWA)                        |
| **UI**               | Skeleton UI + Tailwind CSS (Glassmorphism design) |
| **Backend**          | Rust + Axum                                       |
| **Database**         | MariaDB 13.1 (stable rolling release)              |
| **DB Access**        | SQLx (parameterized queries, tested on MariaDB)   |
| **Auth**             | JWT + argon2id, OAuth2 (Google, GitHub), passkeys, optional TOTP |
| **API**              | REST, documented via OpenAPI 3.1 / Swagger        |
| **Reverse Proxy**    | Caddy v2 + Traefik (production HTTPS)              |
| **Wiki Importer**    | Rust adapters run by the backend scheduler        |
| **Containerization** | Docker + Docker Compose                           |
| **i18n**             | German UI; Paraglide.js planned for English       |

---

## Architecture

```
┌──────────────────────────────────────────────────────────────┐
│                      Docker Host (VPS)                       │
│                                                              │
│  ┌────────────┐    ┌────────────┐    ┌──────────────┐        │
│  │   Caddy    │    │  SvelteKit │    │  Rust / Axum │        │
│  │  (Reverse  │────│  (Frontend │    │   (Backend)  │        │
│  │   Proxy)   │    │   SSR/PWA) │────│  REST API    │        │
│  └────────────┘    └────────────┘    └──────┬───────┘        │
│       │                                     │                │
│       │  Static Files          ┌────────────┘─┐              │
│       └────────────────────────┤   MariaDB    │              │
│  ┌────────────┐                │   13.1       │              │
│  │   /media   │                └──────────────┘              │
│  │  (Volume)  │                                              │
│  └────────────┘  ┌────────────────────────┐                  │
│                  │   Wiki-Importer (Cron) │                  │
│                  │   Rust CLI → MariaDB   │                  │
│                  └────────────────────────┘                  │
└──────────────────────────────────────────────────────────────┘
```

The application is designed for **self-hosting** on your own server or VPS. All components run in Docker containers, orchestrated via Docker Compose. Production HTTPS is terminated by the shared Traefik proxy; Caddy routes internal web/API traffic and public reference covers.

For production deployment and recovery, see the [server runbook](docs/server-deployment.md).
The deployment keeps an independent `/opt/lilly/infrastructure` reference for the
database configuration. Current recovery scripts remain under `shared/backup-tools`.
After an application rollback, use
`/opt/lilly/shared/backup-tools/restore.sh` to restore data with the retained
database version.

Manual and scheduled backups use `/opt/lilly/shared/backup.sh`, which deployment
updates independently of application rollback. Existing backup services need the
one-time unit migration described in the server runbook before upgrading.

Host-only backup settings live in `/opt/lilly/shared/.env.operations`: daily at
03:30 Europe/Berlin (up to 15 minutes of jitter), 14-day local retention and
failure emails to explicit operations recipients using the existing SMTP server.
**NFR-OPS-003 remains partially open:** recovery after loss of the VPS and its
storage is outside the confirmed local-only scope. There is no off-host copy;
see the [tracked acceptance gap](docs/operations-acceptance.md#offene-abnahme-wiederherstellung-nach-vollständigem-hostverlust).
Versioned snapshots include database, media, recovery configuration, a separate
current recovery-tool bundle and the erasure ledger. Fresh-host recovery also
reinstalls the shared backup/notification entrypoints. The documented logical
restore policy supports the tested MariaDB upgrades from 12.3 and 13.0 to 13.1 without switching
the running server image. Readiness at `/api/v1/health` checks mandatory dependencies,
including writable photo and staging directories, within two
seconds; `/api/v1/health/live` checks the HTTP process independently.

Run `python scripts/operations_acceptance.py --build` for an isolated production-
container installation, registration, photo, backup and fresh-target restore check.
On Windows the command uses a disposable Linux controller and state volume.
See [operations acceptance](docs/operations-acceptance.md) for coverage commands,
commissioning checks and the monthly restore rehearsal.

The installable PWA is **offline-capable**: its service worker caches only the app shell, series logos and shared reference covers, while user-scoped IndexedDB stores the catalogue, personal collection, durable mutation queue, and explicit conflicts. Offline creates and edits are committed atomically, sent in batches of at most 100, and synchronized idempotently after reconnect. An attempted mutation keeps its original payload; later edits are queued as dependent changes. Tabs coordinate synchronization through an expiring IndexedDB lease. Logout warns about unsent changes, removes that user's private local data across tabs, and blocks stale session responses. Photos, messaging, and live trade matching remain online-only. The UI follows a **mobile-first** approach and is fully usable on all screen sizes.

---

## Project Structure

```
lilly/
├── frontend/              # SvelteKit PWA (Svelte 5, Skeleton UI, Tailwind CSS v4)
├── backend/               # Rust / Axum REST API
├── importer-core/         # Source-independent adapter contract and validation
├── importer-adapters/     # Built-in source parsers and deterministic fixtures
├── importer/              # Command line audit of the wiki sources
├── deploy/                # Production stack, deployment, backup and restore scripts
├── scripts/               # OpenAPI export, acceptance runners and their tests
├── docs/                  # Requirements, architecture and guides (mostly German)
├── docker-compose.yml     # Full stack orchestration
├── Caddyfile              # Reverse proxy configuration
├── CONTRIBUTING.md        # Developer handbook
└── .env.example           # Environment template
```

---

## Development

The [developer handbook](CONTRIBUTING.md) covers the test database, conventions, coverage
policy, migrations, and the contribution workflow.

### Frontend

Use Node.js **26.15.1 LTS** (see `.nvmrc`) and npm **12.2.3**.

Type checks run with the native **TypeScript 7.1.2** compiler. TypeScript **6.0.3**
remains installed for the compiler API used by SvelteKit and ESLint. `npm run check`
checks both Svelte code and the service worker; use `npm run check:watch` for watch mode.

```bash
cd frontend
npm ci
npm run dev          # Start dev server on http://localhost:5173
```

### Backend

Requires [rustup](https://rustup.rs/) and a running MariaDB instance. The repository's
`rust-toolchain.toml` selects Rust **1.100.1**, including Clippy and rustfmt.

```bash
cd backend
cargo run            # Start API server on http://localhost:8080
```

### Collection search performance

The collection-search benchmark uses an isolated Docker Compose project, a release
backend, and synthetic data: 10,000 personal entries and 100,000 entries belonging to
other users. It checks complete authenticated HTTP responses against an independent
result oracle. Every scenario must achieve **p95 < 500 ms** with one and five concurrent
requests, using 20 warm-up requests and 200 measured responses per scenario and mode.

Requires Docker Compose and Python 3.12 or later:

```bash
python scripts/collection_performance.py
```

Pull requests use a shorter regression profile: 13 fixed critical scenarios with the
complete dataset, five concurrent requests, and the same 20 warm-up/200 measured
responses and strict 500 ms threshold. This profile measures 2,600 responses and
does not establish full acceptance or compare dataset scaling:

```bash
python scripts/collection_performance.py --profile smoke
```

To also check delayed searches with the full collection in Chromium, Firefox, and
WebKit, install the frontend dependencies with `npm ci` and the browsers with
`npx playwright install --with-deps chromium firefox webkit` from `frontend/`, then
run `python scripts/collection_performance.py --browser-check` from the repository
root. Browser builds and checks start after all API measurements have finished.

The runner creates and removes its own containers and volumes. Reports, raw timings,
executed SQL plans, versions, and resource limits are saved in
`performance-results/collection/`, with the selected profile clearly recorded.
Pull requests run the smoke profile without additional browser installation or
checks in that job. On `main`, the complete profile and large-collection browser
checks must pass before release image publication and deployment. Manual workflow
runs default to the full profile; both profiles are available in the Actions UI.

GitHub assigns runners with very different CPUs. If a scenario misses the limit in CI,
the runner also measures the last released backend on the same machine, alternating
between both versions. The check fails at once if the release stays below the limit
there or if the change needs more than 15 % more CPU time per request. Otherwise the
machine is too slow for a verdict, and the benchmark is repeated on a new runner, at most
twice. Success always requires one complete run below 500 ms. Both versions share one
database. A change with new migrations is compared as well, unless they change a table that
the collection search reads: the released version would then be slowed down too, so the
missed limit counts as a failure. To use the comparison locally, name a
released image; exit code 75 then means that the machine is too slow. A Windows checkout
with CRLF line endings changes the migration checksums, so published images cannot be
compared there:

```bash
python scripts/collection_performance.py --release-image ghcr.io/mcnamara84/lilly-backend:main
```

See the [collection performance acceptance report](docs/collection-performance-acceptance.md)
for the scenario matrix, measurement definition, and validation evidence.

### OAuth and privacy consent

OAuth providers are optional and are enabled only when both values for that provider are set.
Register these exact callback URLs at the providers, using the public `APP_BASE_URL` of the
deployment:

- `${APP_BASE_URL}/api/v1/auth/oauth/google/callback`
- `${APP_BASE_URL}/api/v1/auth/oauth/github/callback`

```dotenv
APP_BASE_URL=https://lilly.example
COOKIE_SECURE=true
GOOGLE_OAUTH_CLIENT_ID=
GOOGLE_OAUTH_CLIENT_SECRET=
GITHUB_OAUTH_CLIENT_ID=
GITHUB_OAUTH_CLIENT_SECRET=
```

Google uses `openid email profile`; GitHub uses `read:user user:email`. LILLY accepts only a
verified provider email, never persists provider access tokens, and derives callbacks only from the
validated application origin. Production deployments require HTTPS and `COOKIE_SECURE=true`.

The version of the privacy policy belongs to the release and needs no setting. After a new version,
registrations that were started with the old text are rejected and ask for fresh consent. See
[Security and privacy](CONTRIBUTING.md#security-and-privacy) before you change the text.

If a new provider identity returns an email already used by LILLY, the application creates only a
ten-minute linking request. The person must first authenticate the matching existing account and
then explicitly confirm the link; email equality alone never creates a session or links accounts.

### Passkeys

Passkeys work without configuration on `http://localhost`. Every other installation needs HTTPS, a
domain name, and these settings; until then only passkeys are disabled:

```dotenv
WEBAUTHN_RP_ID=lilly.example
WEBAUTHN_RP_NAME=LILLY
WEBAUTHN_ALLOWED_ORIGINS=https://lilly.example
```

`WEBAUTHN_RP_ID` is the domain without scheme and port. **Changing it later makes every registered
passkey unusable.** The backend refuses to start with contradictory values, wildcards, IP
addresses, or origins without HTTPS. See the
[deployment runbook](docs/server-deployment.md#passkeys) for operation and the
[architecture document](docs/architecture.md#541-passkeys) for the security rules.

### Two-factor authentication

People with a password can add an authenticator app under `/account/security`. No setting is needed.
**The app secrets are encrypted with a key derived from `JWT_SECRET`**, so codes stop working when that
value changes; recovery codes stay valid. A password reset does not turn the second factor off. Only
operators with access to the server can reset it, after checking the identity of the member. See the
[deployment runbook](docs/server-deployment.md#reset-a-lost-second-factor) and the
[architecture document](docs/architecture.md#542-zweiter-faktor).

### Feedback

Every page has a feedback dialog. Messages are mailed to all active administrators with a verified
address, so a working `SMTP_*` configuration and at least one such administrator are required. Mails
that could not be delivered appear under `/admin/warnings`. See the
[deployment runbook](docs/server-deployment.md#feedback).

### Password recovery and rate limiting

Verified password accounts can request a reset from `/forgot-password`. LILLY always returns the
same public response for existing, unknown, unverified and OAuth-only addresses. Accounts that have
passkeys but no password receive a restricted recovery link instead. Reset links are
single-use, expire after one hour by default and are stored only as SHA-256 hashes. Completing a
reset ends all sessions at once, including access tokens that were already issued. Passkeys stay
valid.

The backend applies a central in-memory sliding-window limiter to public and authenticated API
traffic, with tighter policies for registration, login, verification mail, OAuth, passkeys, the second
factor, refresh, feedback and both password-reset steps. A rejected request returns HTTP 429, a `Retry-After` header and a matching
`retry_after_seconds` JSON value. Configure limits as `MAX_REQUESTS/WINDOW_SECONDS` and trust
forwarding headers only from explicit proxy networks:

```dotenv
PASSWORD_RESET_TTL_SECONDS=3600
TRUSTED_PROXY_CIDRS=172.16.0.0/12
RATE_LIMIT_PASSWORD_RESET_REQUEST=5/900
RATE_LIMIT_PASSWORD_RESET_CONFIRM=10/900
RATE_LIMIT_PASSKEY_REGISTER=10/900
RATE_LIMIT_PASSKEY_LOGIN=60/900
RATE_LIMIT_PASSKEY_MANAGE=30/900
RATE_LIMIT_PASSKEY_RECOVERY=10/900
RATE_LIMIT_TWO_FACTOR=10/900
RATE_LIMIT_FEEDBACK=5/3600
RATE_LIMIT_REPORT=10/3600
RATE_LIMIT_PUBLIC_API=120/60
RATE_LIMIT_AUTHENTICATED_API=600/60
```

The limiter is intentionally process-local for the single-backend MVP deployment. A future
multi-instance deployment must replace it with a shared store.

The bootstrap account configured through `ADMIN_EMAIL` must already exist. Its address is
trimmed, lowercased and validated; a real promotion is written atomically with a retained
role-change audit event. Additional existing users can be promoted without supplying or
handling their password:

```bash
cd backend
cargo run -- admin promote --email user@example.org
```

The command is idempotent. Its exit codes are 0 for a promotion, 4 when the account already
is an admin, 2 for invalid input, 3 for an unknown account and 1 for database failures.
Existing access tokens keep their embedded role until expiry;
refreshing a session loads the current role from MariaDB and issues an updated access token.

`cargo run -- admin reset-two-factor --email user@example.org` resets a lost second factor. Check the
identity of the member first; the [deployment runbook](docs/server-deployment.md#reset-a-lost-second-factor)
describes how and lists the exit codes.

### Automatic wiki imports

The backend can synchronize the MVP series through the same import service used by the admin UI. Scheduled imports are disabled by default so that the initial full imports can be reviewed before automation is enabled.

```dotenv
IMPORT_SCHEDULER_ENABLED=true
IMPORT_SCHEDULE=0 10 6 * * Sat *
IMPORT_TIMEZONE=Europe/Berlin
IMPORT_SCHEDULED_ADAPTERS=maddrax,john-sinclair
```

An empty `IMPORT_SCHEDULED_ADAPTERS` selects every built-in adapter. Unknown names are logged and skipped, so a removed adapter never affects the other series.

With these settings, Maddrax and John Sinclair, including the four further editions derived from its first one, are fully compared with their authoritative wiki every Saturday at 06:10 local German time. Each source issue is classified as created, updated, unchanged, skipped or failed; existing local covers are not downloaded again, while missing local covers are recovered even when the bibliographic metadata is unchanged. The IANA timezone keeps the local execution time stable across daylight-saving changes. After a restart, the backend reserves at most the latest missed weekly slot; `(adapter, scheduled_for)` is unique, so repeated starts cannot create the same scheduled job twice. Scheduler state and the next run are visible to administrators on the import page.

The start request returns a persistent job with HTTP 202 before wiki access begins. Administrators can cancel active jobs; the first cancelling administrator and timestamp are stored atomically with the job. Jobs interrupted by a backend restart remain visible and can be retried as linked, idempotent full scans. The detail page polls MariaDB-backed progress every three seconds and exposes record-level error context.

For production rollout, first leave `IMPORT_SCHEDULER_ENABLED=false`, run both initial imports manually, review their complete job-specific result lists and pinned reference samples, acknowledge non-blocking warnings where appropriate, and publish each series from that import review. Activation and later deactivation are audited with the acting administrator; blocking or incomplete results cannot be published. Run an unchanged second synchronization before enabling the scheduler. See [Import sources and mapping contract](docs/import-sources.md) for source identities, mappings and recovery behavior. The source-independent contract is isolated from built-in implementations; see [Adding an import adapter](docs/adding-import-adapter.md) for the required offline contract and persistence tests.

### Personal issue photos

Personal collection photos use the persistent `media_data` volume but are not exposed as static
files. Caddy serves only imported reference covers below `/media/covers/`; personal photos pass
through the backend's ownership and collection-privacy checks. JPEG, PNG and WebP inputs are
decoded, orientation-corrected, stripped of metadata and stored as normalised JPEG derivatives.
The production defaults can be restricted through these settings:

```dotenv
PHOTO_MAX_UPLOAD_BYTES=5242880
PHOTO_MAX_COUNT=4
PHOTO_MAX_EDGE=2048
PHOTO_MAX_SOURCE_DIMENSION=10000
PHOTO_MAX_SOURCE_PIXELS=40000000
PHOTO_JPEG_QUALITY=85
```

`PHOTO_MAX_COUNT` remains fixed at four for the MVP schema. Failed file deletions are persisted and
retried during storage reconciliation after a backend restart.

---

## Testing

### Frontend Unit Tests (Vitest + Testing Library)

```bash
cd frontend
npm run test             # Run once
npm run test:watch       # Watch mode
npm run test:coverage    # With coverage report; fails below 70 %
```

### Frontend E2E Tests (Playwright)

Run `npx playwright install` again after updating dependencies to install the
matching browsers. CI installs them on every run.

```bash
# From the repository root, start the isolated E2E stack:
docker compose -f docker-compose.yml -f docker-compose.e2e.yml up -d --build --wait

cd frontend
npx playwright install   # Install browsers (first time)
npm run test:e2e         # Chromium only (requires Docker stack running)
npm run test:e2e:all     # Chromium, Firefox, and WebKit
npm run test:e2e:mobile  # Mobile Chrome emulation
npm run test:e2e:ui      # Chromium in interactive UI mode
npm run test:lighthouse  # Five cold mobile runs each for anonymous / and authenticated /collection

# From the repository root after the tests:
cd ..
docker compose -f docker-compose.yml -f docker-compose.e2e.yml down
```

### PWA updates and cold performance measurements

With the isolated E2E Compose stack running, execute from `frontend/`:

```bash
npm run test:pwa:update
npx playwright test --project=mobile-chrome e2e/pwa-offline.spec.ts e2e/pwa-resilience.spec.ts
npm run test:lighthouse
```

The update runner builds A and B, serves them behind one temporary loopback origin, and tests Chromium, Firefox and WebKit with the same browser storage across the update. It checks queued changes, an open tab with unsaved inputs, cache retirement, and a failed update followed by a retry. These tests run through the dedicated command; ordinary E2E runs skip them because a single build cannot provide this evidence.

The performance runner uses Playwright's installed Chromium Headless Shell, a fresh Lighthouse process and exactly one browser tab for each measurement. Install it with `npx playwright install chromium`; `CHROME_PATH` can explicitly override the executable. Invalid reports are retained and fail the series.

Lighthouse measures the public landing page at `/` and authenticated `/collection` five times each. Every run starts a separate browser process with empty storage; authenticated runs only import cookies from an API login. The E2E seed supplies a private account with 200 entries, two series, all conditions/statuses and 200 local JPEG covers. Both routes must independently reach median FCP ≤ 3,000 ms and performance ≥ 90. Invalid routes, missing content, browser errors or missing measurements fail the run. JSON/HTML reports and `summary.json` are written to `frontend/.lighthouseci/`, with authentication cookie values redacted.

Set `PLAYWRIGHT_BASE_URL`, `LIGHTHOUSE_BASE_URL`, and `MAILPIT_API_URL` for a stack on alternate ports. Run performance measurements without concurrent builds or test suites. The mobile profile and acceptance results are documented in [PWA and performance acceptance](docs/pwa-performance-acceptance.md). Automated WebKit checks do not replace real Safari installation/offline-launch checks; Android and iOS device checks remain deferred.

### Backend Tests (Rust)

```bash
cargo test --locked --workspace   # Run all tests
cargo coverage                    # Same tests; fails below 70 % line coverage
```

Database tests need an isolated MariaDB database in `DATABASE_URL`; most of them skip
themselves without it. See the handbook for the
[test database](CONTRIBUTING.md#development-environment) and the
[coverage tool](CONTRIBUTING.md#coverage-policy).

### Repository and Documentation Tests (Python)

```bash
python -m unittest discover -s scripts/tests -p "test_*.py"
```

These include checks for broken links and outdated commands in the documentation. The
deployment and restore tests require Linux.

---

## Linting & Formatting

### Frontend

```bash
cd frontend
npm run lint             # ESLint check
npm run lint:fix         # ESLint auto-fix
npm run format:check     # Prettier check
npm run format           # Prettier auto-format
npm run check            # Svelte type check
```

### Backend

```bash
cd backend
cargo fmt --check        # rustfmt check
cargo clippy -- -D warnings  # Clippy lint
```

---

## CI/CD

GitHub Actions workflows run automatically:

- **On Pull Requests** (`.github/workflows/ci.yml`):
  - Frontend: lint, format check, type check, unit tests with coverage floor, build
  - Backend: rustfmt, clippy, OpenAPI contract, tests with coverage floor (with MariaDB service)
  - Performance smoke test and operations acceptance (installation, backup and restore)
  - E2E: full Docker stack + Chromium, Firefox, and WebKit Playwright tests; mobile Chromium PWA and navigation checks; real A/B production update tests; independent five-run cold Lighthouse gates

- **On Push to Main** (`.github/workflows/main.yml`):
  - All PR checks, with the full performance profile
  - Publication of backend and frontend images tagged with the commit SHA
  - Automatic production deployment with backup, health checks, and application rollback

- **Weekly and on dependency changes** (`.github/workflows/security.yml`):
  - `npm audit` and `cargo audit`

A failed check prevents publication and deployment. Deployment order, permissions, and
recovery are described in the [server runbook](docs/server-deployment.md#routine-deployment).

---

## Roadmap

### Phase 1 – MVP

- Collection management for Maddrax and John Sinclair
- Data import from Maddraxikon and Gruselroman-Wiki
- Condition grading (Z0–Z4)
- User registration (email, OAuth, passkeys)
- Trade matching and messaging system
- Public profiles and statistics
- Photo upload
- PWA with offline basics

### Phase 2 – Expansion

- Additional series (e.g. Perry Rhodan, Professor Zamorra, Ren Dhark)
- Rating system for trade partners
- Aggregated community statistics
- Push notifications
- English UI

### Phase 3 – Vision

- Ring trade algorithm (A→B→C→A)
- Barcode/cover scan for quick cataloging
- International pulp fiction series
- Collector events and trade fair calendar

---

## Documentation

Collection migration uses the [versioned CSV/JSON format](docs/collection-transfer-format.md).
The [personal-data export guide](docs/personal-data-export.md) describes archive contents,
authentication, expiry and privacy boundaries. Both features need an online connection;
personal archives are served only by authenticated backend routes from the private
`transfer_data` volume, which is excluded from long-lived media backups.
The [acceptance report](docs/collection-transfer-acceptance.md) maps the three issues
to implementation and automated verification.

Detailed planning documents are located in the [`docs/`](docs/) folder:

| Document                                                    | Contents                                                                               |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| [CONTRIBUTING.md](CONTRIBUTING.md)                          | Developer handbook: environment, conventions, tests, coverage, CI/CD, and contribution workflow |
| [server-deployment.md](docs/server-deployment.md)           | Server runbook: installation, configuration, deployment, backup, restore, monitoring, and troubleshooting |
| [requirements.md](docs/requirements.md)                     | Requirements catalog with all functional and non-functional requirements               |
| [architecture.md](docs/architecture.md)                     | Architecture and design document (tech stack, database schema, API design, deployment) |
| [api.md](docs/api.md)                                       | Shared REST API, generated OpenAPI contract, authentication, and compatibility rules |
| [import-sources.md](docs/import-sources.md)                 | Wiki sources, field mapping, synchronisation, and recovery                             |
| [adding-import-adapter.md](docs/adding-import-adapter.md)   | How to add an import adapter with fixtures and contract tests                          |
| [media-permissions.md](docs/media-permissions.md)           | Permitted reference covers and series logos, and how to add a logo                     |
| [mvp-import-acceptance.md](docs/mvp-import-acceptance.md)     | Reproducible live import acceptance in an isolated local Docker environment |
| [mvp-acceptance.md](docs/mvp-acceptance.md)                   | Implementation evidence, test coverage, and live acceptance results for issues #44, #19, and #74 |
| [pwa-performance-acceptance.md](docs/pwa-performance-acceptance.md) | PWA resilience, browser coverage, cold performance gates, and deferred device checks for #111, #56, and #58 |
| [photo-upload-acceptance.md](docs/photo-upload-acceptance.md) | Checklist for photo uploads on real Android and iOS devices (#204), results pending |
| [operations-acceptance.md](docs/operations-acceptance.md)   | Verified installation, backup, and restore, and open operational points                |
| [quality-acceptance.md](docs/quality-acceptance.md)         | Evidence for test coverage, CI/CD, and documentation (#75, #76, #77)                   |
| [alpha-release-acceptance.md](docs/alpha-release-acceptance.md) | Evidence for single-host operation, import modules, and the changelog (#59, #73, #124) |
| [uxdesign.md](docs/uxdesign.md)                             | UI/UX concept (design philosophy, components, screens, responsive strategy)            |
| [design-tokens.json](docs/design-tokens.json)               | Machine-readable design tokens (colors, typography, spacing, animations)               |
| [components.json](docs/components.json)                     | Machine-readable component specifications                                              |
| [screens.json](docs/screens.json)                           | Machine-readable page structure and routing                                            |
| [trading.md](docs/trading.md)                               | Reciprocal matching, trade workflow, privacy, notifications, and message retention     |
| [community.md](docs/community.md)                           | Public collections, community statistics, and trade ratings: rules and visibility      |
| [outbound-connections.md](docs/outbound-connections.md)     | Every connection to other servers, the data it transmits, and all public views         |
| [privacy-data-inventory.md](docs/privacy-data-inventory.md) | Personal-data inventory, erasure/anonymisation rules, backups, and verification        |
| [dependency-updates.md](docs/dependency-updates.md) | Updated versions, compatibility decisions, security checks, and remaining upstream findings |

---

## License

This project is licensed under the [GNU General Public License v3.0](LICENSE).

---

## Author

**Holger Ehrmann** – Initiator and lead developer
