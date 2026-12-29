# LILLY server deployment runbook

This runbook covers the production Compose stack in `deploy/`. The stack is deliberately isolated from the existing `maddrax-fanclub` and `nextcloud` Compose projects. Public HTTPS traffic is terminated by a shared Traefik reverse proxy that is operated outside this repository.

## Safety invariants

- Always pass `--project-name lilly` and the absolute LILLY Compose file.
- Never bind the LILLY stack itself to host ports 80 or 443.
- Never run a global Docker volume prune as part of deployment or backup cleanup.
- Never change the shared Traefik stack, its certificates or the labels of other Compose projects as part of a LILLY deployment.
- Never publish the LILLY host port on a public address; it is reserved for local health checks (`127.0.0.1:8091`).
- Keep `/opt/lilly/shared/.env.production` on the server only, with mode `0600`.
- Use `/opt/lilly/shared/backup-tools/restore.sh` for recovery. Keep both release
  directories referenced by `current`, `infrastructure` and `shared/backup-tools` available.

## Supported host and first installation

The production path requires Linux with systemd, Docker Engine and Docker Compose
v2 (including `config --format json` and `pull --policy missing`), Python 3.12 or
later, Bash, `flock`, `gzip`, `tar`, `sha256sum`, `curl`, and `systemd-analyze`.
The automated container acceptance uses Debian 13; the operator's actual Linux
release and systemd version must be recorded in the host commissioning checklist.
The shared Traefik instance and DNS must meet the prerequisites below.

### Host requirements

One ordinary VPS or dedicated server runs everything. Clusters, object storage, managed
databases, and other provider-specific services are not needed.

| Resource | Minimum | Recommended |
| --- | --- | --- |
| CPU | 2 cores, AMD64 (x86-64) | 4 cores |
| Memory | 4 GB | 8 GB |
| Free disk space | 40 GB | 80 GB SSD or more |
| Operating system | 64-bit Linux with systemd and the software listed above | Debian 13 |

The published images exist for AMD64 only. Memory limits per container are not set; other
applications on the host need their own reserve. Disk usage grows with the uploaded photos:
every daily backup is a full copy and stays for 14 days, and each deployment adds one more.
Plan at least 16 times the size of database and media, plus 15 GB for the system, images,
and logs. How the values were checked is recorded in the
[release acceptance](alpha-release-acceptance.md#59--betrieb-auf-einem-einzelnen-vps).

### What runs on the host

| Service | Task | Persistent data |
| --- | --- | --- |
| `db` | MariaDB | Volume `db_data` |
| `backend` | API and background workers: wiki imports and their schedule, account deletion, data import and export | Volumes `media_data` (covers and photos) and `transfer_data` (temporary archives), deletion ledger in `/opt/lilly/shared/erasure-ledger` |
| `frontend` | Web application | none |
| `caddy` | Internal routing and public covers | Volume `caddy_data`, reads `media_data` |

Configuration, secrets, and backups are files below `/opt/lilly`. Replacing or updating a
container therefore loses no data. All services use `restart: unless-stopped`: Docker starts
them again after a crash or a host reboot, as long as the Docker service itself is enabled
(`systemctl is-enabled docker`). The backend waits for its database through this restart
policy, so the site can be unavailable or return 404 for a short time after a reboot.

These dependencies are intentionally outside the stack:

| Dependency | Needed for | Without it |
| --- | --- | --- |
| Traefik and DNS | Public HTTPS access | Another reverse proxy with TLS in the Docker network `proxy` can take its place |
| SMTP server of your choice | Email verification, password reset, failure alerts | No registration or password reset by email |
| GitHub Actions and `ghcr.io` | Building and delivering images | Build the images from the repository on the host |
| Google and GitHub sign-in | Optional sign-in methods | Disabled |
| Fan wikis | Importing series and covers | Existing data stays available |

### First installation

Start from a checkout of the intended full commit, outside `/opt/lilly`. Run
provisioning **before** creating any other file below `/opt/lilly`; it establishes
the live erasure ledger and refuses an unsafe empty replacement on existing hosts.
The following sequence makes release scripts available before configuration or
the first deployment needs them:

```bash
LILLY_RELEASE=$(git rev-parse HEAD)
sudo deploy/scripts/provision-server.sh /path/to/lilly-deploy.pub
sudo install -d -m 0750 -o lilly-deploy -g lilly-deploy "/opt/lilly/releases/$LILLY_RELEASE"
git archive "$LILLY_RELEASE" deploy |
  sudo -u lilly-deploy tar --extract --strip-components=1 --directory "/opt/lilly/releases/$LILLY_RELEASE"

sudo install -m 0600 -o lilly-deploy -g lilly-deploy \
  deploy/.env.smtp.example /opt/lilly/shared/.smtp-input
sudoedit /opt/lilly/shared/.smtp-input
sudo python3 "/opt/lilly/releases/$LILLY_RELEASE/scripts/configure-environment.py" \
  --smtp-config /opt/lilly/shared/.smtp-input \
  --output /opt/lilly/shared/.env.production \
  --app-base-url https://lilly.maddrax-fanclub.de
sudo rm /opt/lilly/shared/.smtp-input

sudo install -m 0600 -o lilly-deploy -g lilly-deploy \
  deploy/.env.operations.example /opt/lilly/shared/.env.operations
sudoedit /opt/lilly/shared/.env.operations
sudo python3 "/opt/lilly/releases/$LILLY_RELEASE/scripts/configure-operations.py" \
  --root /opt/lilly --apply

printf 'LILLY_IMAGE_TAG=%s\nLILLY_BIND_ADDRESS=127.0.0.1\nLILLY_HOST_PORT=8091\nLILLY_RESOURCE_PREFIX=lilly\n' "$LILLY_RELEASE" |
  sudo -u lilly-deploy sh -c 'umask 077; cat > /opt/lilly/shared/.deployment.env'
sudo -u lilly-deploy "/opt/lilly/releases/$LILLY_RELEASE/scripts/deploy.sh" "$LILLY_RELEASE"
```

Before the final command, the matching backend/frontend commit-tagged images
must have been published by GitHub Actions and be readable from the host. The
first workflow may stop at deployment until this bootstrap and the production
environment secrets are ready. Existing local immutable images are reused;
missing images are pulled. Do not substitute the mutable `main` tag.

Enter actual SMTP credentials and actual operations email recipients in the
private input files. The generator supports TLS on port 465 and STARTTLS on 587,
escapes literal dollar signs for Compose, and never overwrites an existing
production file, including concurrent setup attempts. `--mail-source` remains
available for the existing club installation as described below.

After HTTPS works, register and verify the operator account through the UI, then
promote that existing account without supplying its password:

```bash
docker compose --project-name lilly \
  --env-file /opt/lilly/shared/.env.production \
  --env-file /opt/lilly/shared/.deployment.env \
  --file /opt/lilly/infrastructure/docker-compose.production.yml \
  exec -T backend ./lilly-backend admin promote --email operator@example.org
```

Sign in again to receive the updated role. Verify an ordinary collection entry
and photo, a clean stop/start and a host reboot with the same data volumes.
Complete the backup/restore checks below before enabling the daily timer.

## Collection transfer and personal data archives

The backend additionally mounts the private `transfer_data` volume at
`/data-transfer`; production names it `${LILLY_RESOURCE_PREFIX:-lilly}_transfer_data`.
The runtime image creates the mount point for UID/GID 999. Do not mount this volume
into Caddy or the frontend or expose it through static routes. Native backend
development can explicitly set `DATA_TRANSFER_PATH`.

Defaults are `DATA_IMPORT_MAX_BYTES=10485760`, `DATA_IMPORT_MAX_ROWS=10000`,
`DATA_EXPORT_MAX_BYTES=2147483648` and `DATA_TRANSFER_MAX_JOBS_PER_DAY=24`.
Allow disk space for retained archives and one active archive plus its private media
staging files. A limit failure produces a failed job rather than a truncated archive.
The supported single-backend deployment remains the reference topology.

Archives are readable for 24 hours after completion, without extension on download.
Prepared imports expire after 30 minutes. Cleanup retries failed file deletions;
operational job metadata becomes eligible for deletion after seven days. Check worker
error categories and volume write access when transfers fail; do not copy contents
into routine logs.

The private volume is excluded from database/media backup payloads. After restore,
startup reconciliation marks jobs with missing files as failed and removes orphan
directories whose database job no longer exists. Users can request a fresh export.
Account-erasure replay still runs before public startup and now also waits for
pending transfer-file cleanup.

Before rolling back to a revision without the transfer worker, stop the backend and
finish or explicitly clean private transfer jobs using the new release first.
Preserve database and original media volumes. Keep the additive migration and its
key trigger; do not apply a destructive down migration. Verify health and persistent
data before resuming public access.

The version of the privacy text belongs to the release.
There is nothing to configure: a line `PRIVACY_POLICY_VERSION=…` in an existing
production file has no effect and can be removed. Historical consent records
retain the original version. The current revision adds what administrators see of
trades with one confirmation.
See [collection transfer](collection-transfer-format.md) and
[personal export](personal-data-export.md) for data and access rules.

## Prerequisites: Traefik ingress

The LILLY `caddy` service joins the external Docker network `proxy` and announces itself to Traefik through container labels. Before the first deployment the host must provide:

- a running Traefik (v3) instance attached to the network `proxy` (`docker network create --subnet 172.30.0.0/24 proxy`),
- an entrypoint named `websecure` (TCP 443) and an ACME certificate resolver named `le`,
- a Docker provider limited to containers with `traefik.enable=true` (`exposedByDefault=false`),
- DNS `A` (and, if reachability was tested, `AAAA`) records for `lilly.maddrax-fanclub.de` pointing to the server.

`deploy.sh` fails early with a clear message when the network `proxy` does not exist. The public host name defaults to `lilly.maddrax-fanclub.de`; override it with `LILLY_PUBLIC_HOST` in `/opt/lilly/shared/.env.production` if required. Security headers (HSTS, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`) are set by a middleware defined in the container labels, so no shared Traefik file configuration is needed.

Traefik replaces `X-Forwarded-*` headers from untrusted clients by default. Do not configure `forwardedHeaders.trustedIPs` for the public entrypoint; the LILLY Caddy and backend only trust private ranges (`TRUSTED_PROXY_CIDRS=172.16.0.0/12`, which covers the `proxy` network).

## One-time GitHub configuration

Create a GitHub Environment named `production` without a required reviewer so pushes to `main` remain automatic. Add these Environment secrets:

| Secret                     | Value                                                      |
| -------------------------- | ---------------------------------------------------------- |
| `LILLY_SERVER_HOST`        | Server hostname or IP used for SSH                         |
| `LILLY_SERVER_USER`        | `lilly-deploy`                                             |
| `LILLY_SERVER_SSH_KEY`     | Dedicated Ed25519 private key                              |
| `LILLY_SERVER_KNOWN_HOSTS` | Trusted complete OpenSSH `known_hosts` line for the server |

The deploy job connects with `StrictHostKeyChecking=yes`. After reinstalling the server, either restore its previous SSH host keys or update `LILLY_SERVER_KNOWN_HOSTS` (for example from `ssh-keyscan -t ed25519 <host>`, verified out of band) before the next deployment.

After the first workflow image build, ensure both `lilly-backend` and `lilly-frontend` packages are linked to this repository and publicly readable in GHCR. The deploy job uses its ephemeral repository token for the first pull and logs out immediately afterward, so no long-lived package credential is stored on the server. Do not place application, MariaDB, JWT, SMTP, or OAuth secrets in GitHub.

### Deployment permissions and approval

| Decision | Rule |
| --- | --- |
| Who may deploy | Maintainers who may merge into `main`, because every merge deploys. Contributors without write access can only open pull requests. |
| Approval | The merge of the reviewed pull request is the approval. There is deliberately no second approval in the `production` environment. |
| Which revision | Only `main`. The workflow skips publication and deployment on every other branch, including manual runs. |
| Who can read the deployment secrets | Only jobs that use the `production` environment. |

Configure GitHub to enforce these rules:

- In **Settings → Environments → production**, limit *Deployment branches and tags* to
  `main`. Without this limit, a changed workflow on another branch could use the
  environment and its secrets.
- In the branch ruleset for `main`, require a pull request and the status check
  **CI Result**. It succeeds only if all jobs of the pull request workflow succeeded.
  Do not require the jobs of `security.yml`; that workflow runs only for dependency changes,
  and a required check that never starts blocks the merge.

To add a manual approval later, configure required reviewers for the `production`
environment. The workflow needs no change.

## One-time server provisioning

Generate a dedicated Ed25519 key, transfer only its public part with the existing administrative account, and run:

```bash
sudo deploy/scripts/provision-server.sh /path/to/lilly-deploy.pub
```

This one-time provisioning creates the empty account-erasure ledger with owner/group `999:999`
and mode `0600`. Re-running it for an existing installation whose ledger is missing fails closed;
do not create an empty replacement, because it would lose the restore protection for completed
deletions. Recover the latest surviving live ledger instead.

Generate the private environment with the supplied helper. It creates unique URL-safe MariaDB passwords and a high-entropy JWT secret, writes the file atomically, and sets mode `0600` and ownership to `lilly-deploy`:

```bash
sudo /opt/lilly/releases/<RELEASE>/scripts/configure-environment.py \
  --mail-source /root/maddrax-fanclub/.env.production \
  --output /opt/lilly/shared/.env.production \
  --app-base-url https://lilly.maddrax-fanclub.de
```

Copy only the SMTP host, port, username, password and suitable sender from the club website's server-side environment into the LILLY environment. Map an existing implicit SSL/TLS setup on port 465 to `SMTP_TLS_MODE=tls`; use `SMTP_TLS_MODE=starttls` for a submission server on port 587. Do not source the other application's file at LILLY runtime and do not copy any unrelated value. Leave OAuth values and `ADMIN_EMAIL` empty until their intended values are available.

The generated environment also sets a one-hour password-reset lifetime, the documented rate-limit
defaults and `TRUSTED_PROXY_CIDRS=172.16.0.0/12` for the private Docker bridge. Do not add public
client networks to that trust list. Traefik replaces incoming `X-Forwarded-For` values from
untrusted clients; Caddy and the backend then parse the chain from right to left. If the Docker
network changes to a non-matching subnet, update the CIDR narrowly before enabling public traffic.

The helper sets `COOKIE_SECURE=true` for `https://` URLs. Keep both values in the production environment:

```dotenv
APP_BASE_URL=https://lilly.maddrax-fanclub.de
COOKIE_SECURE=true
```

The backend refuses to start when the two values disagree: an `https://` `APP_BASE_URL` requires
`COOKIE_SECURE=true`, and `COOKIE_SECURE=true` requires an `https://` `APP_BASE_URL`. This keeps
session cookies `Secure` and every generated link and OAuth redirect URI on HTTPS. `COOKIE_SECURE`
accepts only `true` or `false`.

### Passkeys

`configure-environment.py` derives these values from `--app-base-url` for new environments. **An
existing production file is not changed by a deployment. Add the values once, then deploy again:**

```dotenv
WEBAUTHN_RP_ID=lilly.maddrax-fanclub.de
WEBAUTHN_RP_NAME=LILLY
WEBAUTHN_ALLOWED_ORIGINS=https://lilly.maddrax-fanclub.de
```

Without them the backend starts normally, logs `Passkeys are disabled`, and hides the passkey
buttons. The other sign-in methods keep working. Administrators see the missing settings under
`/admin/warnings`.

- **RP ID:** the domain without scheme, port or path. It must equal the public host or be one of its
  parent domains. Do not use an IP address. Everyone sees `WEBAUTHN_RP_NAME` in the browser prompt.
- **Allowed origins:** exact origins separated by commas. They must use HTTPS, belong to the RP ID,
  and be served by LILLY itself, so they must contain the origin of `APP_BASE_URL`. Wildcards are
  rejected. Neither value is ever read from `Host` or `X-Forwarded-*` headers.
- **Invalid values stop the backend** with a message that names the variable.
- **Moving to another domain:** passkeys are bound to the RP ID. **After a change of the RP ID no
  registered passkey works any more.** Accounts with a password, Google or GitHub are not locked out;
  passkey-only accounts must use the recovery mail. Announce the move, keep the old address
  reachable until people have added another sign-in method, and check that mail delivery works. A new
  subdomain below an unchanged RP ID keeps the passkeys valid.
- **Backup and restore:** the database backup contains the public keys and metadata, never a private
  key. Restored passkeys work again under the same RP ID and origin. A passkey that was removed after
  the backup is valid again after the restore, and one added later is missing.
- **Limits:** `RATE_LIMIT_PASSKEY_REGISTER=10/900`, `RATE_LIMIT_PASSKEY_LOGIN=60/900`,
  `RATE_LIMIT_PASSKEY_MANAGE=30/900` and `RATE_LIMIT_PASSKEY_RECOVERY=10/900` are the defaults.
- **Local tests:** `http://localhost` needs no settings. This exception does not apply to other hosts.
- **Rollback:** a release from before passkeys does not start after this migration
  (`Failed to run migrations`), because it does not know the applied version. Prefer a corrected newer
  release. Otherwise follow [Rollback](#rollback) with the pre-deployment backup; accounts and passkeys
  created after it are then missing.

Check after enabling: `curl --silent https://lilly.maddrax-fanclub.de/api/v1/auth/options` contains
`"passkeys":true`. Then register a test account with a passkey and sign in with it.

### Second factor

People with a password can protect it with an authenticator app. The feature needs no setting and is
optional for every account.

- **`JWT_SECRET` also protects the second factor.** The key that encrypts the app secrets is derived
  from it. After a change of `JWT_SECRET`, or a restore with another value, codes from the app are
  rejected and the backend logs `Second factor is unusable`. Recovery codes, passkeys, Google and
  GitHub still work. Restore the database together with the private configuration from the same backup.
  If the value has to change, ask people beforehand to turn the second factor off.
- **Lost app and lost recovery codes:** a password reset does not turn the second factor off, and there
  is no reset in the admin area or the API. The person can still sign in with a passkey, Google or
  GitHub if one was set up before. Otherwise, see
  [Reset a lost second factor](#reset-a-lost-second-factor).
- **Server clock:** codes depend on the time. LILLY accepts a difference of 30 seconds, so keep the time
  synchronisation of the host active.
- **Limit:** `RATE_LIMIT_TWO_FACTOR=10/900` per account is the default.

#### Reset a lost second factor

**Check the identity first.** After the reset the password alone opens the account, and a password reset
only needs access to the mailbox. A request from the right mailbox is therefore **not** sufficient: the
second factor exists to protect people whose mailbox was taken over.

1. Ask whether a recovery code, a passkey, Google or GitHub still works. Then no reset is needed.
2. Confirm the identity on a second channel that you knew before the request, for example in person, by
   calling a known phone number, or through another club member who knows the person. Do not use contact
   details from the request itself.
3. Knowledge about the account, such as details of a private collection, can support this check but
   never replaces it. If you cannot confirm the identity, do not reset the second factor.
4. Run the command for exactly this account:

```bash
docker compose --project-name lilly \
  --env-file /opt/lilly/shared/.env.production \
  --env-file /opt/lilly/shared/.deployment.env \
  --file /opt/lilly/infrastructure/docker-compose.production.yml \
  exec -T backend ./lilly-backend admin reset-two-factor --email user@example.org
```

The command removes the app secret, started setups, recovery codes and unfinished sign-ins, and ends all
sessions. The password, passkeys, Google and GitHub stay as they are. The member receives a mail that
also explains what to do if they did not ask for it. Recommend setting up a new second factor right
after the next sign-in.

| Exit code | Meaning |
| --- | --- |
| 0 | Reset, notice accepted by the mail server |
| 1 | Database failure, nothing was changed |
| 2 | Invalid input |
| 3 | No registered account with this address |
| 5 | The account has no second factor |
| 6 | The account is about to be deleted |
| 7 | **Reset, but the notice was not sent.** Tell the member yourself and check the SMTP settings |

The output names the account by its ID only. `security_events` keeps the entry
`two_factor_reset_by_operator` for 180 days; it differs from `two_factor_disabled`, which members do
themselves.

### Feedback

Every page offers a feedback dialog. LILLY sends each message as a separate mail to all active
administrators with a verified address, through the same SMTP access as the other mails.

- **Recipients** follow from the role `admin`; there is no list to maintain. The log line
  `Administrators without a verified email address do not receive feedback` names account IDs only.
  Without any recipient the dialog reports that feedback is not possible right now.
- **Failed mails** are repeated after 1, 5, 30, 120 and 480 minutes, also after a restart. Then, or
  after a permanent error, they appear under `/admin/warnings` and can be sent again there.
- **Retention:** LILLY deletes the text after the last successful delivery and at the latest after
  14 days, and the delivery records after 30 days. The mails stay in the mailboxes of the
  administrators, who should delete them once they are handled.
- **Limit:** `RATE_LIMIT_FEEDBACK=5/3600` per account, or per client address without a session, is the
  default.
- **Rollback:** the second factor and feedback add tables only. As with every migration, an older
  release does not start afterwards (`Failed to run migrations`). Prefer a corrected newer release.

### Reports about comments and trade ratings

Members can report comments of others and trade ratings they received. Administrators decide under
`/admin/reports`; the admin navigation shows the number of open reports. LILLY sends no mail about new
reports, so look there regularly. See the [process](community.md#meldungen-und-moderation).

- **Limit:** `RATE_LIMIT_REPORT=10/3600` per account is the default and covers both kinds.
- **Retention:** the explanation is erased with the decision, the rest of a closed report after 180 days.
  Open reports wait for a decision.
- **Rollback:** the migration adds two tables and one notification kind. As with every migration, an
  older release does not start afterwards (`Failed to run migrations`). Prefer a corrected newer release.

### Trades with one confirmation

After one member has confirmed the receipt, neither side can cancel the trade any more. If the other side
never answers, the copies of both stay reserved until an administrator cancels the trade under
`/admin/trades`. LILLY sends no mail about such trades; members ask for help with the feedback form. See
the [rules](trading.md#wenn-die-zweite-bestätigung-ausbleibt).

### Editions of a series

Every series has a main edition; the migration assigns all existing issues to it and creates one novel
for each. A second migration moves reading status, ratings, comments, and their reports from the issue to
its novel, so that every edition shows the same. It keeps all entries and comment IDs. A third migration
replaces the free text for editions in collections and trades by a reference to the issue of an edition. It
drops the existing texts without a replacement; copies, conditions, notes, and photos stay. A fourth
migration lets import results, import errors, and publication events name an edition. There is nothing to
configure.

- **Further editions:** if an import module describes them, every import creates their issues as well, but
  they stay hidden. Publish each one in the review of the latest import, and hide it again under
  `/admin/series`. Problems of a further edition never affect the main edition. The first release opens all
  existing wishes of the series to every edition. Of the two included series, John Sinclair describes
  further editions: the second to the fifth.

- **Clients of the API:** `/api/v1` addresses reading status, ratings, and comments by novel; the previous
  paths by issue are gone. `edition_label` is replaced by `edition` and `edition_specified`. Browsers load the
  matching interface with the new release and fetch their offline data once more. Changes that a browser has
  not sent yet stay; only their free text for the edition is dropped.
- **Collection files:** export and import use format version 2. Files of version 1 are rejected, so members
  need a new export. See the [format](collection-transfer-format.md).
- **Rollback:** the migrations change the table of issues, replace the tables for reading status, ratings,
  and comments, and drop columns of collections and trades. As with every migration, an older release does not start afterwards
  (`Failed to run migrations`). Prefer a corrected newer release.

### Legal notice and privacy policy

LILLY publishes an imprint at `/imprint` and a privacy policy at `/privacy`; both are public and linked from the footer of every page. The imprint is configured through the following variables in `/opt/lilly/shared/.env.production`, so no source change is needed. Use `|` to separate lines:

```dotenv
IMPRINT_OPERATOR_NAME=<name of the person or association>
IMPRINT_ADDRESS=<street and number>|<postal code and city>|<country>
IMPRINT_EMAIL=<contact address>
# Optional:
IMPRINT_PHONE=
IMPRINT_RESPONSIBLE_PERSON=
IMPRINT_ADDITIONAL=<register entry>|<VAT ID>
IMPRINT_LAST_UPDATED=2026-09-20
```

Name, address and email are required. Until all three are set, visitors read that there is no imprint yet, and administrators see the names of the variables under `/admin/warnings`. **The operator is responsible for reviewing and completing the legal content (imprint and privacy policy) for the actual installation.** The texts shipped with LILLY are a starting point, not legal advice.

Create `/opt/lilly/shared/.deployment.env`:

```dotenv
LILLY_IMAGE_TAG=<FULL_COMMIT_SHA>
LILLY_BIND_ADDRESS=127.0.0.1
LILLY_HOST_PORT=8091
LILLY_RESOURCE_PREFIX=lilly
```

The host port stays on the loopback interface and is only used for health checks by `deploy.sh` and `restore.sh`; users reach LILLY exclusively through Traefik over HTTPS. If `.deployment.env` is missing, `deploy.sh` defaults to `127.0.0.1`.

## Routine deployment

The `Main Branch` GitHub Actions workflow performs all tests, publishes both commit-tagged images, uploads the `deploy/` directory as an immutable release and invokes:

```bash
/opt/lilly/releases/<FULL_COMMIT_SHA>/scripts/deploy.sh <FULL_COMMIT_SHA>
```

The script validates the Compose model, creates a mandatory backup when a previous release exists, pulls exact image tags, waits for all healthchecks and switches `/opt/lilly/current` only after the release is healthy.

Exported caller values for `LILLY_BIND_ADDRESS`, `LILLY_HOST_PORT`,
`LILLY_RESOURCE_PREFIX` and `LILLY_IMAGE_TAG` cannot override this deployment.
Compose receives the validated deployment controls explicitly; before any backup
or container start, the fully resolved model must publish Caddy only on
`127.0.0.1` at the validated port. Application rollback uses the same validated
binding and resource prefix, with the previous release's recorded image tag.

While holding the deployment lock, it atomically installs the candidate release's
backup implementation as `/opt/lilly/shared/backup.sh`. Both the backup service
and manual backups use this stable entry point. The pre-deployment backup invokes
the same fresh helper and reuses the deployment lock inherited from `deploy.sh`.
Its configuration still comes from the previous infrastructure release, with
`current` as the bootstrap fallback before an infrastructure reference exists.

Before starting containers, it atomically points `/opt/lilly/infrastructure` at the
attempted release. This independent reference retains its Compose configuration
and recovery scripts even if the application rolls back to an older release.
`current` identifies the healthy application release; the infrastructure reference
is retained after partial failures and is recorded in the recovery information.
Do not delete any release referenced by these links or `shared/backup-tools`.

Every release goes through the same steps, in this order:

1. GitHub Actions runs all checks, builds both images and tags them with the commit SHA.
2. `deploy.sh` takes the deployment lock and validates the configuration, the network and
   the installed backup service. Nothing has changed up to this point.
3. It creates the pre-deployment backup and pulls the images.
4. It starts the containers. MariaDB must be healthy before the backend starts.
5. The backend applies pending migrations before it accepts requests. Frontend and Caddy
   wait until the backend is healthy.
6. The script checks the API and the start page over HTTP. Only then does
   `/opt/lilly/current` point to the new release.

A failure in steps 1 to 3 leaves the running application untouched. A failure from step 4
on triggers the [application rollback](#rollback) and marks the workflow run as failed.

### One-time migration of an existing backup service

An already installed service may still execute `current/scripts/backup.sh`, which
can retain older, unlocked code after an application rollback. Update the loaded
unit before the first deployment using the shared backup entry point. Provisioning
a fresh server already installs the updated unit.

Pause the timer and let any running backup finish before updating the service.
Also let manually started legacy backups finish before this migration.

```bash
sudo systemctl stop lilly-backup.timer
systemctl show --property=ActiveState lilly-backup.service
# Continue when the service is inactive or failed and no old manual backup is running.
sudo install -m 0644 /opt/lilly/releases/<NEW_RELEASE_SHA>/systemd/lilly-backup.service /etc/systemd/system/
sudo install -m 0644 /opt/lilly/releases/<NEW_RELEASE_SHA>/systemd/lilly-backup-failure.service /etc/systemd/system/
sudo systemctl daemon-reload
systemctl show --property=ExecStart lilly-backup.service
systemctl show --property=OnFailure lilly-backup.service
```

The loaded `ExecStart` must point to `/opt/lilly/shared/backup.sh`. Deployment
checks this setting and refuses an outdated unit or an unreadable service state
before starting a backup or changing the database. It also refuses to continue
while a service invocation from before the helper update is still running.
The uploaded candidate release directory remains available when this preflight
check aborts a workflow; update its unit and retry that deployment.

Before this upgrade also create the private `.env.operations` from the example,
set actual alert recipients, and run the new release's `configure-operations.py
--root /opt/lilly --apply`. The loaded `OnFailure` must be
`lilly-backup-failure.service`. Deployment refuses missing operations configuration
and incomplete unit migration before changing application data. It checks the
handler's own `LoadState=loaded` as well as the configured `OnFailure` name.
Its helper-bundle
link is published under the deployment lock and remains current after rollback.

After deployment has installed the shared helper, enable the timer again. The
helper remains updated even if application startup subsequently fails:

```bash
test -x /opt/lilly/shared/backup.sh
sudo systemctl start lilly-backup.timer
```

### MariaDB 13 upgrades

The database uses MariaDB 13.1.2, a stable rolling release. Its community support
currently ends in Q1 2027; plan the next server update according to the
[MariaDB support policy](https://mariadb.org/about/).

`MARIADB_AUTO_UPGRADE=1` lets the official image update existing system tables
before normal startup. The image retains its automatic system-database backup;
the mandatory pre-deployment backup separately protects the application database,
media and erasure ledger. The first deployment on an existing 12.3 or 13.0 volume
therefore performs a database-server upgrade. A fresh volume initializes directly on 13.1.

Manual status checks:

```bash
docker compose \
  --project-name lilly \
  --env-file /opt/lilly/shared/.env.production \
  --env-file /opt/lilly/shared/.deployment.env \
  --file /opt/lilly/infrastructure/docker-compose.production.yml \
  ps

curl --fail http://127.0.0.1:8091/api/v1/health
```

## Backups and restore

After the first successful deployment, install/refresh the unit files from the retained infrastructure release and enable the timer:

```bash
sudo install -m 0644 /opt/lilly/infrastructure/systemd/lilly-backup.service /etc/systemd/system/
sudo install -m 0644 /opt/lilly/infrastructure/systemd/lilly-backup.timer /etc/systemd/system/
sudo install -m 0644 /opt/lilly/infrastructure/systemd/lilly-backup-failure.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now lilly-backup.timer
sudo systemctl start lilly-backup.service
```

Inspect the result with:

```bash
systemctl status lilly-backup.timer
journalctl -u lilly-backup.service
find /opt/lilly/backups -maxdepth 2 -type f -name COMPLETE -print
```

For a manual backup, use the same maintained entry point as the service:

```bash
/opt/lilly/shared/backup.sh manual
```

Each backup records both the application release and the infrastructure
configuration release in `metadata.env`. Use the shared helper after a rollback;
an older release's `scripts/backup.sh` may not implement the current lock protocol.

Every complete backup contains `account-erasure.log` and its checksum. The live append-only ledger remains at `/opt/lilly/shared/erasure-ledger/account-erasure.log` and must never be replaced by an older backup copy. Its file mode is `0600`; the containing directory is owned by the deployment user and the backend container group (GID 999) with mode `0770`.

### Local retention and alerts

The selected operating policy is **local backups only**, daily at 03:30
`Europe/Berlin` with up to 15 minutes of random delay, retained for 14 days.
There is no configured offsite destination. Losing the VPS and its local storage
also loses these backups; recovery below assumes the files survived.

**NFR-OPS-003 is not fully accepted.** Recovery after complete VPS/storage loss
is explicitly outside the confirmed local-only scope (decision 1C) and remains
open under [issue #61](https://github.com/McNamara84/lilly/issues/61).
The [acceptance record](operations-acceptance.md#offene-abnahme-wiederherstellung-nach-vollständigem-hostverlust)
tracks this gap and the evidence needed to close it. A fresh-target restore from
surviving local files does not establish host-loss recovery.

`shared/.env.operations` configures `BACKUP_DIR`, `BACKUP_RETENTION_DAYS` (1–14),
`BACKUP_ON_CALENDAR`, `BACKUP_RANDOMIZED_DELAY`, `BACKUP_ALERT_EMAILS` and
`BACKUP_ALERT_TIMEOUT_SECONDS` (1–60, default 10). It is host-only, mode `0600`.
Run `configure-operations.py --root /opt/lilly --apply` after calendar changes and
inspect `systemctl list-timers lilly-backup.timer`. A custom backup directory must
be dedicated to LILLY and writable by `lilly-deploy`; existing backups are not
silently moved when changing its location.

Rotation uses UTC timestamps recorded in snapshot names, including incomplete
sets, rather than directory modification times. Failed snapshots are removed;
expired sets are also pruned on a failed run once the locks were acquired. No
unlimited oldest-backup exception extends the personal-data retention period.
The current live ledger is outside that rotation.

The backend and its background writers are paused while database, media and
ledger are captured. This briefly interrupts API requests. A failed resume,
dump, archive or rotation fails the job and is reported. Both ordinary runs and
pre-deployment backups use the same implementation and lock order.

Alerts use the existing SMTP settings directly on the host, independently of
the database, HTTP process and Docker containers. Recipients are explicit and
deduplicated. Each unsent recipient gets two bounded attempts; accepted deliveries
are recorded to suppress repeat service notifications. SMTP failures remain in
the journal; they do not turn a backup failure into success. Alert delivery state
expires after 14 days. TLS is required outside the isolated acceptance fixture.

Test the actual recipient and TLS configuration before enabling the timer:

```bash
sudo -u lilly-deploy python3 /opt/lilly/shared/backup-tools/operations.py \
  --root /opt/lilly notify --run-id commissioning-mail-test --kind manual --phase service
sudo -u lilly-deploy /opt/lilly/shared/backup.sh manual
```

Use a new run ID when intentionally sending another test; a confirmed recipient
is deduplicated for the same ID. Inspect `journalctl -u lilly-backup.service
-u lilly-backup-failure.service` for failures before the script could start.

Version 3 snapshots include a manifest, checked configuration copies, the
database-matching infrastructure configuration and a **separate current recovery
tool archive** in addition to database, media and ledger. A pre-upgrade backup
therefore retains new restore/notification code even when its infrastructure
belongs to the previous release. Tool archive contents and its manifest hash are
validated before extraction. These snapshots contain
credentials and require the same restricted access as the database dump. Before
destructive restore, the tool checks required hashes, gzip integrity and archive
paths/types; it rejects traversal, symlinks and device files. Existing snapshots
with the required ledger and hashes remain readable for an in-place restore.
Version 2 fresh-host recovery uses the current checkout's recovery tools because
that old format did not archive tools independently; archived legacy scripts are
never selected as the maintained recovery entrypoint.
On replacement hosts, keep the units installed by current provisioning; do not
replace them with legacy units from the archived infrastructure configuration.

Backups created before account-erasure support do not contain this marker and are intentionally rejected by `restore.sh`. After rolling out this version, create and verify a fresh backup before accepting deletion requests; retire all older restore sets according to the applicable retention policy.

A restore is intentionally manual and destructive:

```bash
/opt/lilly/shared/backup-tools/restore.sh \
  --backup /opt/lilly/backups/<BACKUP_DIRECTORY> \
  --confirm RESTORE_LILLY
```

The restore script refuses to proceed without the live erasure ledger. After restoring database and media, it runs `lilly-backend privacy replay-erasure-ledger` before starting any public service. The replay permanently removes every account recorded after the restored snapshot. A replay failure keeps the stack offline; investigate the ledger and database instead of bypassing this guard.

On a fresh host, restore publishes the missing `current` reference after ledger
replay and **before starting public services**, using the recovered infrastructure
configuration. The restored image tag remains unchanged. A failed symlink creation
or atomic rename aborts with public services still stopped. A directory at the
temporary link path is rejected. This gives the next deployment a rollback
configuration and ensures it takes its mandatory pre-deployment backup. In-place
recovery keeps the existing application reference.

Deployment, backups and restore all use `shared/.deploy.lock`. Backups and restore
then acquire `backups/.backup.lock`, always in that order. A standalone backup
acquires the deployment lock before reading configuration or inspecting containers.
A deployment-invoked backup verifies and reuses the inherited descriptor for that
same lock; it keeps the parent deployment locked after the backup finishes.
Standalone backups fail immediately when either lock is busy. Restore waits up to
15 minutes for each lock. Both backup and restore retain their locks through the
entire operation, including cleanup; restore also holds them through the final
health check. This prevents snapshots during deployment, upgrade or recovery.

Before stopping application services or changing data, restore requires one
running database container and compares its exact image reference, including the
digest, with the configured database image. A missing container, an inspection
failure or an image mismatch aborts recovery without changing the services or data.
This command restores application data on the existing server version; it does not
implicitly initialize or switch the database server.

Logical dumps are not physical data-directory backups. The restore policy accepts
an exact image, forward patch versions in the same pinned official MariaDB series,
and the tested **12.3 → 13.0**, **12.3 → 13.1** and **13.0 → 13.1** transitions. This permits restoring the pre-deployment
application dump after a MariaDB upgrade and failed application rollback while
keeping the upgraded server and volume. Configured and running image references
must still match exactly. Downgrades, unknown engines, unpinned cross-image changes
and other release-series transitions fail before services are stopped. For an
unsupported transition, rebuild an isolated empty volume using the snapshot's
recorded database image and the current recovery tools; verify the restored data
before moving traffic. Never start an older image against the upgraded volume.

This deliberately limited application policy follows MariaDB's description of
[logical dump portability](https://mariadb.com/docs/server/server-usage/backup-and-restore/backup-and-restore-overview):
SQL can cross server versions when its statements are compatible. The automated
acceptance actually upgrades 13.0.2 to 13.1.2 and imports the pre-upgrade dump; the
12.3.3 to 13.1.2 path was verified with the same acceptance on 25 December 2026.

If a deployment failed before the database switched images, the infrastructure
reference can identify the attempted upgrade while the older database is still
running. Verify the running image and select its matching infrastructure release
before retrying. If the database is stopped, first start the verified matching
server with its existing volume. Never choose an older image for an upgraded data
directory.

On installations predating this infrastructure reference, run the updated
deployment script to establish it before using the new recovery command. After a
failed database upgrade, do not invoke `current/scripts/restore.sh`: `current` can
still reference an older release whose restore script has no image guard.

Verify a backup in a disposable environment before relying on it for production recovery.

## DNS and HTTPS

1. Point the DNS A record for `lilly.maddrax-fanclub.de` to the server. Add an AAAA record only if IPv6 reachability was tested.
2. Make sure the Traefik prerequisites above are met. Traefik requests and renews the certificate automatically on the first request for the host name (HTTP-01 challenge on port 80). Test with the ACME staging CA first if the host name was never issued before, to avoid Let's Encrypt rate limits.
3. Verify HTTPS, the HTTP-to-HTTPS redirect, secure cookies, registration, password reset, `Retry-After`, client-IP handling (the backend must see the real client address, not a Docker gateway), API calls and media access.
4. Confirm that `<SERVER_IP>:8091` is not reachable from outside. Then repeat the baseline checks for the other domains served by Traefik.

## Rebuilding on a fresh server

1. Install Docker and the Traefik stack (see prerequisites) and create the `proxy` network.
2. Run `deploy/scripts/provision-server.sh` **on the empty host, before restoring any file below `/opt/lilly`**. It creates the deployment user and the empty account-erasure ledger; on a host where `/opt/lilly` already exists it deliberately refuses to create a replacement ledger.
3. Supply a surviving complete version 3 (or legacy version 2) backup and the latest separately retained live ledger. From the current recovery checkout run `sudo python3 deploy/scripts/operations.py --root /opt/lilly recover-files /path/to/backup --live-ledger /path/to/latest-live-ledger --owner lilly-deploy`. The helper refuses to overwrite private configuration, shared entrypoints, existing release references or a nonempty ledger. It restores the infrastructure release, publishes the current tools under `shared/recovery-tools/`, creates `shared/backup-tools` and executable `shared/backup.sh`, assigns deployment-user ownership and keeps the supplied current ledger. Copy the selected backup into the configured local backup directory. Review the restored hostname, SMTP settings and deployment bindings for the new host.
4. Using `/opt/lilly/infrastructure/docker-compose.production.yml` and both restored environment files, start **only the database** with `docker compose ... up -d --wait db`; then run `/opt/lilly/shared/backup-tools/restore.sh --backup <local-backup> --confirm RESTORE_LILLY`. By default the fresh server uses the snapshot's recorded database image. The current backend replay command runs before public services start. Do not publish restored user data before that replay succeeds.
5. Run `sudo python3 /opt/lilly/shared/backup-tools/configure-operations.py --root /opt/lilly --apply`, then execute `/opt/lilly/shared/backup.sh manual` and the explicit notification test above as `lilly-deploy`. Verify a new complete snapshot and a delivered email before re-enabling `lilly-backup.timer`. Update `LILLY_SERVER_KNOWN_HOSTS` if the host keys changed.

Recovery stages configuration, tools, entrypoints and ownership before publishing
them. A publication error removes the paths created by that attempt and restores
the provisioned empty ledger and existing directory permissions, allowing a retry
after the cause is fixed. If rollback itself reports a cleanup failure, keep the
installation offline and resolve that failure before retrying.

The database-only start and subsequent restore in step 4 use these complete commands:

```bash
docker compose --project-name lilly \
  --env-file /opt/lilly/shared/.env.production \
  --env-file /opt/lilly/shared/.deployment.env \
  --file /opt/lilly/infrastructure/docker-compose.production.yml \
  up -d --wait db
sudo -u lilly-deploy bash /opt/lilly/shared/backup-tools/restore.sh \
  --backup /opt/lilly/backups/<BACKUP_DIRECTORY> --confirm RESTORE_LILLY
```

Run a restore rehearsal at least monthly in an isolated environment, coordinated
by the configured operations recipients. Verify representative account/collection
records, a downloaded photo hash, and a post-snapshot account erasure against the
newest ledger. Record date, revision, backup ID and results without personal data.
The automated equivalent and the host commissioning boundaries are documented in
[operations acceptance](operations-acceptance.md).

## Health monitoring

`GET /api/v1/health` is readiness: HTTP 200 with
`{"status":"ok","database":true}` only when the database, media root, writable
`user-photos` and `user-photos/.tmp` directories, and live ledger are usable.
Tiny private write probes are removed before success; their blocking tasks retain
cleanup guards even if the HTTP request is cancelled or times out.
Probes run concurrently within a two-second budget,
including pool acquisition. Failure returns HTTP 503 with `status: "degraded"`;
`database` still describes only the database. No internal paths or diagnostic
secrets are returned. SMTP, OAuth and wiki availability do not gate readiness.

`GET /api/v1/health/live` returns HTTP 200 with `{"status":"ok"}` without
dependency checks. Use readiness for startup/deployment/restore and liveness for
a process check. Both endpoints are public and excluded from API rate limits.
Docker's `unhealthy` flag alone does not restart containers; the existing restart
policy handles exited processes. Restore reads the configured host port instead
of assuming 8091.

## Rollback

Application container rollback is automatic when a deployment healthcheck fails.
It restores only `backend`, `frontend` and `caddy` with `--no-deps`; the database
container and upgraded data directory remain at their current server version.
The independent `infrastructure` reference remains on the attempted release.
Recovery combines its database configuration with the maintained restore script
under `shared/backup-tools`.

For an application-only rollback, set the earlier application's commit tag in
`.deployment.env`, retain the infrastructure Compose configuration, and run:

```bash
docker compose \
  --project-name lilly \
  --env-file /opt/lilly/shared/.env.production \
  --env-file /opt/lilly/shared/.deployment.env \
  --file /opt/lilly/infrastructure/docker-compose.production.yml \
  up -d --wait --no-deps backend frontend caddy
```

After upgrading a database server, do not invoke an older release's deployment
script or restart its database image against the upgraded data directory. A
server-version rollback requires a fresh volume for the earlier server and the
pre-upgrade logical backup; the upgraded volume must not be reused for a downgrade.

Database migrations run at backend startup. If an old image is not compatible with the migrated schema, stop and use the pre-deployment backup rather than repeatedly restarting versions. A data restore requires explicit administrative approval and must never target another Compose project's volumes.

## Troubleshooting

Start with the state and the recent logs. Do not post logs publicly without checking them
for hostnames and other private details.

```bash
docker compose --project-name lilly \
  --env-file /opt/lilly/shared/.env.production \
  --env-file /opt/lilly/shared/.deployment.env \
  --file /opt/lilly/infrastructure/docker-compose.production.yml \
  ps
docker compose --project-name lilly \
  --env-file /opt/lilly/shared/.env.production \
  --env-file /opt/lilly/shared/.deployment.env \
  --file /opt/lilly/infrastructure/docker-compose.production.yml \
  logs --tail=100 backend frontend caddy
curl --include http://127.0.0.1:8091/api/v1/health
```

| Symptom | Likely cause | Action |
| --- | --- | --- |
| Deployment stops with `The external Docker network 'proxy' does not exist` | Traefik is not running | Start the Traefik stack, then repeat the workflow run |
| `Another LILLY deployment did not finish within 15 minutes` | A deployment or restore holds the lock | Wait for it or check why it hangs; do not delete the lock file |
| `Update lilly-backup.service …` | The installed backup unit is outdated | Follow the [migration steps](#one-time-migration-of-an-existing-backup-service) |
| Backend restarts and logs `… must be …` | Invalid value in `.env.production` | Correct the named variable and deploy the same revision again |
| Backend logs `Failed to run migrations` | A migration failed or its checksum differs | Keep the database unchanged, read the full error, and use the [rollback](#rollback) |
| `/api/v1/health` returns 503 with `"database":false` | MariaDB is unavailable | Check the `db` container and free disk space |
| `/api/v1/health` returns 503 with `"database":true` | Media volume or deletion ledger is not writable | Check free disk space, mounts, and file ownership `999:999` |
| Browser reports an invalid certificate or 404 from Traefik | DNS or the public host name is wrong | Check [DNS and HTTPS](#dns-and-https) and `LILLY_PUBLIC_HOST` |
| Changes in the browser fail with `CROSS_ORIGIN_REQUEST_REJECTED` | `APP_BASE_URL` differs from the address in the browser | Set the exact public origin and deploy again |
| Backend stops with `WEBAUTHN_… must …` | Relying-party values contradict each other or `APP_BASE_URL` | Correct the named variable; do not change a working RP ID |
| Backend logs `Passkey response rejected` | The `reason` names the category, for example a wrong origin or an expired ceremony | A single entry is usually a cancelled or late attempt; for every attempt check the public address and the origins |
| Backend logs `Passkey signature counter did not increase` | A copied credential or a faulty device | Ask the person to remove this passkey, add a new one and end other sessions |
| Codes from the authenticator app are always rejected | The clock of the server or the phone is wrong, or `JWT_SECRET` changed (`Second factor is unusable`) | Correct the time, or restore the previous value; see [Second factor](#second-factor) |
| `/admin/warnings` shows „Das Impressum fehlt“ | `IMPRINT_OPERATOR_NAME`, `IMPRINT_ADDRESS` or `IMPRINT_EMAIL` is not set | Follow [Legal notice and privacy policy](#legal-notice-and-privacy-policy) and deploy again |
| Passkey buttons are missing, `/admin/warnings` shows „Passkeys sind abgeschaltet“ | `WEBAUTHN_RP_ID` and `WEBAUTHN_ALLOWED_ORIGINS` are not set | Follow [Passkeys](#passkeys) and deploy again |
| `/admin/warnings` shows „`PRIVACY_POLICY_VERSION` hat keine Wirkung“ | The production file still contains this line from an earlier release | Remove the line and deploy again |
| `/admin/warnings` shows feedback that was not delivered | The mail server rejected the mail or is not configured | Correct the `SMTP_*` values, deploy, then send the mail again on that page |
| `/admin/warnings` shows an incomplete source | The wiki has a gap or changed its structure, or the import failed | Open the linked import, then see the [adapter guide](adding-import-adapter.md#5-vollständigkeit-nachweisen); existing data stays |
| Users receive no mail | SMTP access is wrong | Check the `SMTP_*` values; port 465 needs `tls`, port 587 needs `starttls` |
| No new backup or a failure mail | Backup service failed | Run `journalctl -u lilly-backup.service`, then see [Backups and restore](#backups-and-restore) |
