# Contributing to LILLY

This is the developer handbook: how the repository is organised, how to work on it, and
what a change needs before it can be merged. For running LILLY, start with the
[README](README.md); for operating it on a server, use the
[server runbook](docs/server-deployment.md).

- [Repository structure](#repository-structure)
- [Development environment](#development-environment)
- [Coding conventions](#coding-conventions)
- [Testing](#testing)
- [Coverage policy](#coverage-policy)
- [Database changes](#database-changes)
- [API changes](#api-changes)
- [Import adapters](#import-adapters)
- [Security and privacy](#security-and-privacy)
- [CI/CD](#cicd)
- [Release changelog](#release-changelog)
- [Contribution workflow](#contribution-workflow)
- [Definition of done](#definition-of-done)

## Repository structure

| Path | Contents |
| --- | --- |
| `frontend/` | SvelteKit PWA: routes in `src/routes/`, API clients in `src/lib/api/`, components in `src/lib/components/`, offline storage in `src/lib/offline/`, unit tests in `tests/`, browser tests in `e2e/` |
| `backend/` | Axum REST API: handlers in `src/routes/`, business logic in `src/services/`, SQL in `src/db/`, DTOs in `src/models/`, migrations in `migrations/` |
| `importer-core/` | Source-independent adapter contract, validation, and shared contract tests |
| `importer-adapters/` | Built-in adapters for Maddraxikon and Gruselroman-Wiki with offline fixtures |
| `importer/` | Command that audits whether a source lists a series completely; imports run inside the backend |
| `deploy/` | Production Compose stack, deployment, backup, and restore scripts |
| `scripts/` | Repository tools (OpenAPI export, performance and operations acceptance) and their tests |
| `docs/` | Requirements, architecture, and guides |

The [architecture document](docs/architecture.md) explains the request flow, the database
schema, and the design decisions. The [requirements](docs/requirements.md) define the
product scope.

**Language:** code, comments, commit messages, and this handbook are in English. Most
documents in `docs/` and all user-facing texts are in German.

## Development environment

You need Git, Docker with Docker Compose, Python 3.12 or later, Node.js and npm in the
versions given in the [README](README.md#development), and [rustup](https://rustup.rs/).
`rust-toolchain.toml` selects the Rust version. On Windows, also run
`python -m pip install -r scripts/requirements.txt`.

The quickest way to a running application is the Docker stack from the
[quick start](README.md#quick-start). It serves the frontend and the API from one origin,
which the PWA expects: the Vite development server has no API proxy.

Backend tests need their own empty MariaDB database. Never point them at a database whose
contents you want to keep. This container uses the test credentials from CI:

```bash
docker run --rm -d --name lilly-test-db -p 127.0.0.1:3307:3306 -e MARIADB_ROOT_PASSWORD=test_root -e MARIADB_DATABASE=lilly_test -e MARIADB_USER=lilly_test -e MARIADB_PASSWORD=lilly_test mariadb:13.1.2
```

Then set these variables in the shell that runs the tests:

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | `mysql://lilly_test:lilly_test@127.0.0.1:3307/lilly_test` |
| `JWT_SECRET` | any test value, for example `test-jwt-secret` |
| `SQLX_OFFLINE` | `true` |

## Coding conventions

**Backend**

- Handlers parse and authorise the request, services hold the business rules, and `db`
  modules contain the SQL.
- Bind every value as a query parameter. Most queries use the SQLx runtime API and are
  verified by tests against MariaDB. If you add a `query!` macro, update `backend/.sqlx/`
  with `cargo sqlx prepare`.
- Put changes that belong together into one transaction. Requests that clients may repeat
  must be idempotent.
- Return errors through `AppError`. Never expose internal details to clients.

**Frontend**

- Use Svelte 5 runes and TypeScript. Do not add legacy stores or `$:` statements.
- Call the API only through the typed clients in `src/lib/api/`.
- Read API timestamps with `parseApiTimestamp`, because most of them are UTC without an
  offset. Show calendar dates such as `published_at` with `timeZone: 'UTC'`.
- Handle the loading, empty, error, and offline state of every view.
- Meet WCAG 2.1 AA: semantic HTML, labelled inputs, keyboard access, and sufficient
  contrast in both themes.
- Add `data-testid` attributes for elements that browser tests need.

Formatting and linting are not up for discussion in reviews; the tools decide:

```bash
cargo fmt --check --all
cargo clippy --locked --workspace --all-targets -- -D warnings

cd frontend
npm run format:check
npm run lint
npm run check
```

## Testing

| Level | Location | Command |
| --- | --- | --- |
| Backend unit and integration | `#[cfg(test)]` modules next to the code | `cargo test --locked --workspace` |
| Importer contract and fixtures | `importer-core/`, `importer-adapters/`, `importer/` | `cargo test --locked -p lilly-importer-core -p lilly-importer-adapters -p lilly-importer` |
| Frontend unit and component | `frontend/tests/` | `npm run test` |
| Browser, all layers | `frontend/e2e/` | see the [README](README.md#frontend-e2e-tests-playwright) |
| Repository, deployment, and documentation | `scripts/tests/` | `python -m unittest discover -s scripts/tests -p "test_*.py"` |

- Tests must pass in any order and must not contact live services. Wikis, OAuth providers,
  and mail are replaced by fixtures and local servers.
- Most database tests skip themselves when `DATABASE_URL` is missing, so a green run
  without it proves little. The transfer tests fail in that case, which keeps CI from
  passing without a database.
- The deployment and restore tests need Linux. Several of them fail on Windows, so rely on
  the *Operations acceptance* job there.
- Test error paths and permissions, not only the successful case.

## Coverage policy

CI fails when the **line coverage** of the Rust workspace or the statement, branch,
function, or line coverage of the frontend falls below **70 %**. The deployment tooling
has a stricter floor of 90 %. These floors are a safety net. New and changed code should
reach at least 80 %.

| Component | Measured code | Floor defined in | Command |
| --- | --- | --- | --- |
| Rust workspace | All workspace crates. Unit tests live in the same files and count as lines. | `.cargo/config.toml` | `cargo coverage` |
| Frontend | `src/**/*.{ts,svelte}` and `test-support/**/*.ts` | `frontend/vitest.config.ts` | `npm run test:coverage` |
| Deployment tooling | `deploy/scripts/*.py`, `scripts/operations_acceptance.py` | `.github/workflows/operations.yml` | see [operations acceptance](docs/operations-acceptance.md) |

Excluded are the SQL migrations, dependencies, and generated files such as
`docs/openapi.json`, because they contain no code of ours that a coverage tool could
measure. In the frontend, test files and `src/app.html` are excluded too. Shell scripts are
covered by the restore and deployment tests but not measured.

`cargo coverage` needs `cargo-llvm-cov` and the LLVM tools:

```bash
rustup component add llvm-tools-preview
cargo install cargo-llvm-cov --version 0.9.1 --locked
```

Run it in the repository root; the report is written to `target/backend.lcov`. Measure on
Linux, because native Windows runs do not record backend coverage reliably.

Lowering a floor or adding an exclusion changes the quality policy. Do it in its own commit,
give the reason in the pull request, and update this section.

### Critical paths

A sufficient percentage does not replace tests for the paths that would hurt users most.
Changes to them always need tests, and these existing ones must stay:

| Path | Tests |
| --- | --- |
| Sessions, password reset, OAuth | `backend/src/routes/auth.rs`, `backend/src/routes/oauth.rs`, `frontend/e2e/password-reset.spec.ts` |
| Passkeys | `backend/src/services/webauthn.rs`, `backend/src/services/passkey_tests.rs`, `frontend/tests/account-security-page.test.ts`, `frontend/e2e/passkeys.spec.ts` |
| Second factor | `backend/src/auth/totp.rs`, `backend/src/services/two_factor_tests.rs`, `frontend/tests/two-factor-settings.test.ts`, `frontend/e2e/two-factor.spec.ts` |
| Feedback delivery | `backend/src/services/feedback_tests.rs`, `frontend/tests/feedback-dialog.test.ts`, `frontend/e2e/feedback.spec.ts` |
| Complete series | `importer-core/src/completeness.rs`, `every_adapter_has_a_passed_audit` in `importer-adapters/src/lib.rs`, `incomplete_sources_block_a_new_series_and_warn_about_a_published_one` in `backend/src/services/import.rs` |
| Roles and admin operations | `every_registered_admin_operation_enforces_roles_and_documented_errors` in `backend/src/openapi.rs` |
| Cross-origin requests and headers | `backend/src/services/browser_security.rs` |
| Private photos and visibility | `photo_routes_enforce_ownership_privacy_limits_and_cleanup` in `backend/src/routes/media.rs`, `profile_avatar_and_public_statistics_work_end_to_end` in `backend/src/routes/profiles.rs` |
| Account deletion | `backend/src/services/account_erasure.rs`, `backend/src/routes/account_erasure.rs` |
| Personal data export | `backend/src/services/transfer_tests.rs`, `frontend/e2e/data-export.spec.ts` |
| Public list links | `backend/src/routes/list_shares.rs`, `frontend/e2e/shared-lists.spec.ts` |
| Public collections and statistics | `backend/src/services/community.rs`, `frontend/e2e/explore.spec.ts` |
| Comments and novel ratings | `backend/src/services/novel_reviews.rs`, `frontend/tests/novel-reviews.test.ts`, `frontend/e2e/novel-reviews.spec.ts` |
| Trade ratings | `backend/src/services/trade_ratings.rs`, `frontend/tests/trade-detail-page.test.ts` |
| Reports and moderation | `backend/src/services/reports_tests.rs`, `frontend/tests/report-dialog.test.ts`, `frontend/tests/admin-reports-page.test.ts`, `frontend/e2e/novel-reviews.spec.ts`, `frontend/e2e/trades.spec.ts` |
| Own origin only, no tracking | `scripts/tests/test_outbound_connections.py`, `frontend/e2e/own-origin.spec.ts` |
| No prices or payments | `scripts/tests/test_trade_only.py`, `monetary_fields_are_ignored_along_the_whole_trade_workflow` in `backend/src/routes/trades.rs` |
| Trade completion | `matching_trade_and_messaging_lifecycle_works_against_mariadb`, `parallel_confirmations_transfer_the_copies_exactly_once`, `failed_completion_leaves_the_accepted_trade_recoverable`, `confirmed_receipt_blocks_cancelling_for_both_sides`, `cancelling_and_confirming_at_once_leaves_one_outcome`, and `admin_ends_a_one_sided_trade_and_frees_the_copies` in `backend/src/db/trade_matching.rs`, `frontend/tests/admin-trades-page.test.ts`, `frontend/e2e/trades.spec.ts` |
| Backup, restore, and rollback | `scripts/tests/test_restore.py`, `scripts/tests/test_deploy_rollback.py`, `scripts/operations_acceptance.py` |

## Database changes

- Add a new file `backend/migrations/<YYYYMMDD><NNNNNN>_<description>.sql`. Migrations run
  automatically when the backend starts.
- Never edit a migration that has been merged. SQLx compares checksums and refuses to start.
- Add new migrations to `.gitattributes` with `text eol=lf`, so that checksums are the same
  on Windows and Linux.
- A deployment rollback restores the previous application but keeps the migrated database.
  Prefer additive changes that the previous release can still work with, and state it in the
  pull request if that is impossible.
- Tables or files with personal data also need an entry in the
  [privacy data inventory](docs/privacy-data-inventory.md), handling in account deletion,
  and a decision about the [personal data export](docs/personal-data-export.md).

## API changes

The OpenAPI contract is generated from the handlers and DTOs. Export it after every change
and commit the result; CI rejects a stale file:

```bash
python scripts/openapi.py
python scripts/openapi.py --check
```

The [API guide](docs/api.md) covers authentication, errors, pagination, and the
compatibility rules under `/api/v1`.

## Import adapters

A new source is a module in `importer-adapters/` that implements the `WikiAdapter` trait.
The [adapter guide](docs/adding-import-adapter.md) describes the steps, the required
fixtures, and the shared contract test, and `importer-adapters/src/adapters/example.rs` is a
working template. Backend, `importer-core`, and frontend must not name a supported series;
`scripts/tests/test_import_modules.py` checks this. Covers need a
[documented publisher permission](docs/media-permissions.md) first.

Every adapter needs a passed completeness audit in `docs/import-audits/`; a test enforces it.
[Prove completeness](docs/adding-import-adapter.md#5-vollständigkeit-nachweisen) describes the
command and the criteria.

The MVP contains only Maddrax and John Sinclair. Please open an issue before you start on
another series.

## Security and privacy

- Report vulnerabilities privately to the maintainer, not in a public issue.
- Never commit credentials, production configuration, or real user data. Use invented data
  in tests, examples, and screenshots.
- Validate all input on the server and check ownership and visibility in the backend. The
  interface is not a security boundary.
- Hidden and missing resources return the same response.
- Do not log email addresses, tokens, message texts, or storage keys.
- The text at `/privacy` and `PRIVACY_POLICY_VERSION` in `backend/src/config.rs` change together.
  `scripts/tests/test_privacy_policy.py` fails until you have decided whether members must agree
  to the new text. If so, raise the version; a corrected typo keeps it.
- The browser may only contact LILLY itself. Do not add external fonts, scripts, analytics,
  or directly loaded wiki images.

## CI/CD

| Workflow | Runs on | Purpose |
| --- | --- | --- |
| `ci.yml` | Pull requests to `main` | Linting, builds, tests with coverage floors, performance smoke test, operations acceptance, and browser tests. *CI Result* passes only if every job succeeded. |
| `main.yml` | Pushes to `main` | The same checks with the full performance profile, then image publication and the **production deployment** |
| `security.yml` | Dependency changes and weekly | `npm audit` and `cargo audit` |

**Merging into `main` deploys to production.** A failed check stops the workflow before any
image is published. Images carry the full commit SHA, and the server only runs that exact
version. A manual run of `main.yml` on another branch executes the checks but neither
publishes nor deploys.

Test results, coverage reports, and browser diagnostics are kept as workflow artifacts for a
limited time. The [server runbook](docs/server-deployment.md#routine-deployment) describes
the deployment order, permissions, and rollback.

## Release changelog

The login page and the dashboard show the releases from `frontend/src/lib/changelog.json`, the
only place that holds them. Add an entry with `version`, `title`, `date` (`YYYY-MM-DD`), and
`summary` for every release, and optionally `notes` for details that stay collapsed. Write for
users and in German. Entries are sorted by date, unusable ones are ignored, and a release counts
as planned until its date. If a release is postponed, correct the date.

Before a feature release, repeat the completeness audit of every supported series and commit the
reports. If a series no longer passes, clarify the cause first:

```bash
cargo run --locked --release -p lilly-importer -- audit maddrax
cargo run --locked --release -p lilly-importer -- audit john-sinclair
```

## Contribution workflow

1. Pick or open an issue and agree on the scope before larger changes.
2. Create a branch from `main`, for example `feature/issue-53` or `fix/short-description`.
3. Make the change together with its tests and documentation.
4. Run the checks that apply to your change locally.
5. Open a pull request against `main`. Describe what changes for users and operators, name
   migrations and configuration changes, and link the issue with `Closes #…`.
6. Answer review comments. Check whether a suggestion is right before applying it, and
   explain why if you do not.

Commit messages and pull request titles start with `Feature:`, `Fix:`, `Refactor:`, or
`Chore:`, followed by a short imperative sentence.

Contributions are published under the [GNU General Public License v3.0](LICENSE).

## Definition of done

- [ ] The acceptance criteria of the issue are met or open points are named.
- [ ] New behaviour, error paths, and permissions are tested, and CI is green.
- [ ] Documentation is updated in the same pull request whenever a feature, an API
      operation, a configuration option, or an operational step changes.
- [ ] New configuration options are in `.env.example`, the Compose files, and, if relevant
      for production, the server runbook.
- [ ] Migrations, personal data, and compatibility have been considered as described above.
- [ ] No credentials or personal data are part of the change.
