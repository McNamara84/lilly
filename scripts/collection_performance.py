#!/usr/bin/env python3
"""Verify collection-search correctness and p95 latency in a disposable Docker stack."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from http.client import HTTPConnection
from http.cookies import SimpleCookie
import json
import math
import os
from pathlib import Path
import platform
import re
import secrets
import statistics
import subprocess
import sys
import tempfile
import threading
import time
from urllib.parse import urlencode
import uuid

import collection_fixture as fixture

ROOT = Path(__file__).resolve().parent.parent
SAMPLES = 200
WARMUP = 20
LIMIT_MS = 500
MODES = (1, 5)
BACKEND_IMAGE = "lilly-backend:collection-performance"
# Comparison with the released version after a missed limit: alternating blocks on
# the same machine. Single blocks of identical code scatter by up to 15 %, so the
# decision uses the total CPU time of ten blocks.
COMPARISON_BLOCKS = 10
BLOCK_SAMPLES = 40
CPU_TOLERANCE = 1.15
DATABASE = "lilly_performance"
# Receives the schema of the released version, without any data.
RELEASE_DATABASE = "lilly_release"
# Every table the collection search reads; the query capture enforces this in each run.
# Keep a table until no released version reads it any more. The session check also reads
# one row of users by its primary key, which is too cheap to matter.
SEARCH_TABLES = ("series", "editions", "issues", "novels", "issue_novels", "persons", "issue_persons",
                 "collection_entries")
# EX_TEMPFAIL: the runner was too slow to judge the change. This is never a success.
EXIT_CODES = {"passed": 0, "inconclusive": 75}
SMOKE_SCENARIOS = (
    "all", "full-page", "status-owned", "condition-range", "author-0", "q-0",
    "sort-title-asc", "sort-title-desc", "sort-author-asc", "sort-author-desc",
    "search-sort-author", "author-last-page", "missing-sort-author-asc",
)
SQL_CLIENT = ('MYSQL_PWD="$MARIADB_ROOT_PASSWORD" exec mariadb --default-character-set=utf8mb4 '
              '--batch --raw --skip-column-names "$MARIADB_DATABASE"')


class LatencyLimitExceeded(ValueError):
    """A complete, valid measurement missed the strict p95 limit."""


class RunnerTooSlow(ValueError):
    """The released version misses the limit on this machine as well."""


def benchmark_profile(name):
    if name not in ("full", "smoke"):
        raise ValueError("Unknown benchmark profile")
    scenarios = fixture.scenarios()
    if name == "smoke":
        by_name = dict(scenarios)
        if not set(SMOKE_SCENARIOS).issubset(by_name):
            raise ValueError("Missing smoke scenario in the full fixture")
        scenarios = [(name, by_name[name]) for name in SMOKE_SCENARIOS]
    return dict(scenarios=scenarios,
                phases=("own-only", "with-foreign") if name == "full" else ("with-foreign",),
                concurrency=MODES if name == "full" else (5,))


def percentile(values, proportion):
    if not values or not 0 < proportion <= 1 or any(not math.isfinite(v) or v < 0 for v in values):
        raise ValueError("Invalid latency sample or percentile")
    return sorted(values)[math.ceil(proportion * len(values)) - 1]


class Client:
    def __init__(self, port, cookie="", timeout=10):
        self.connection = HTTPConnection("127.0.0.1", port, timeout=timeout)
        self.cookie = cookie

    def close(self):
        self.connection.close()

    def request(self, path, method="GET", body=None):
        headers = {"Cookie": self.cookie, "Accept": "application/json"}
        encoded = None if body is None else json.dumps(body).encode()
        if encoded is not None:
            headers["Content-Type"] = "application/json"
        start = time.perf_counter_ns()
        self.connection.request(method, path, body=encoded, headers=headers)
        response = self.connection.getresponse()
        data = response.read()
        elapsed_ms = (time.perf_counter_ns() - start) / 1_000_000
        if response.status not in (200, 201):
            raise ValueError(f"HTTP {response.status} for {path.split('?')[0]}")
        cookies = SimpleCookie()
        for key, value in response.getheaders():
            if key.lower() == "set-cookie":
                cookies.load(value)
        if "access_token" in cookies:
            self.cookie = f"access_token={cookies['access_token'].value}"
        if response.getheader("Content-Type", "").split(";")[0].strip() != "application/json":
            raise ValueError("API response is not JSON")
        return json.loads(data), elapsed_ms


def measure(port, cookie, params, reference, concurrency, samples=SAMPLES, warmup=WARMUP):
    if concurrency not in MODES or samples < concurrency or samples % concurrency or warmup < 0 or warmup % concurrency:
        raise ValueError("Sample counts must be divisible by the supported concurrency")
    path = "/api/v1/me/collection?" + urlencode(params)
    clocks = []
    barrier = threading.Barrier(concurrency, timeout=30,
                                action=lambda: clocks.extend((time.perf_counter(), time.process_time())))

    def worker():
        client = Client(port, cookie)
        try:
            for _ in range(warmup // concurrency):
                payload, _ = client.request(path)
                fixture.validate_response(payload, reference)
            barrier.wait()
            durations = []
            for _ in range(samples // concurrency):
                payload, duration = client.request(path)
                fixture.validate_response(payload, reference)
                durations.append(duration)
            return durations
        except BaseException:
            barrier.abort()
            raise
        finally:
            client.close()

    with ThreadPoolExecutor(max_workers=concurrency) as executor:
        futures = [executor.submit(worker) for _ in range(concurrency)]
        durations = [duration for future in futures for duration in future.result()]
    wall = time.perf_counter() - clocks[0]
    cpu_ratio = (time.process_time() - clocks[1]) / max(wall, 0.000001)
    return dict(concurrency=concurrency, samples=len(durations), errors=0,
                p50_ms=percentile(durations, .5), p95_ms=percentile(durations, .95),
                p99_ms=percentile(durations, .99), max_ms=max(durations),
                client_cpu_ratio=cpu_ratio, elapsed_seconds=wall, requests_per_second=samples / wall,
                durations_ms=durations)


def check_measurement(result):
    if result.get("samples") != SAMPLES or result.get("errors") != 0:
        raise ValueError("Incomplete or failed measurement")
    durations = result.get("durations_ms", [])
    if len(durations) != SAMPLES or result.get("p95_ms") != percentile(durations, .95):
        raise ValueError("Missing or inconsistent raw samples")
    # Python saturating a core can throttle a five-worker generator through the GIL.
    # Checked first: an invalid measurement must not be blamed on the runner.
    if result["concurrency"] == 5 and result["client_cpu_ratio"] >= .9:
        raise ValueError("Load generator is CPU saturated; measurement is invalid")
    if result["p95_ms"] >= LIMIT_MS:
        raise LatencyLimitExceeded("p95 must be strictly below 500 ms")


def decode_json_stream(value):
    decoder = json.JSONDecoder()
    result = []
    rest = value.strip()
    while rest:
        parsed, end = decoder.raw_decode(rest)
        result.append(parsed)
        rest = rest[end:].lstrip()
    return result


def collection_reads(plan, table_name="ce"):
    """Count executed collection row visits, including nested-loop repetitions."""
    if isinstance(plan, dict):
        own = 0
        if plan.get("table_name") == table_name:
            loops = plan.get("r_loops")
            if type(loops) not in (int, float) or not math.isfinite(loops) or loops < 0:
                raise ValueError("Executed collection plan lacks valid loop metrics")
            if loops == 0:
                return 0
            rows = plan.get("r_rows")
            if type(rows) not in (int, float) or not math.isfinite(rows) or rows < 0:
                raise ValueError("Executed collection plan lacks valid row metrics")
            own = float(rows) * float(loops)
            if not math.isfinite(own) or own < 0:
                raise ValueError("Invalid executed row metrics")
        return own + sum(collection_reads(value, table_name) for value in plan.values()
                         if isinstance(value, (dict, list)))
    if isinstance(plan, list):
        return sum(collection_reads(value, table_name) for value in plan)
    return 0


def plan_tables(value, include_materialized=True):
    if isinstance(value, dict):
        if "table_name" in value:
            yield value
        for key, child in value.items():
            if include_materialized or key != "materialized":
                yield from plan_tables(child, include_materialized)
    elif isinstance(value, list):
        for child in value:
            yield from plan_tables(child, include_materialized)


def check_plans(plans, scenarios=None, enforce_user_scope=True):
    scenarios = fixture.scenarios() if scenarios is None else scenarios
    parameters = dict(scenarios)
    required = {(name, kind) for name, _ in scenarios for kind in ("count", "results")}
    if (not isinstance(plans, list) or len(plans) != len(required)
            or any(not isinstance(p, dict) or not isinstance(p.get("scenario"), str)
                   or not isinstance(p.get("kind"), str) for p in plans)
            or {(p.get("scenario"), p.get("kind")) for p in plans} != required):
        raise ValueError("Incomplete SQL plan matrix")
    for plan in plans:
        if (not isinstance(plan.get("analyze"), dict)
                or not isinstance(plan["analyze"].get("query_block"), dict)
                or not plan["analyze"]["query_block"]):
            raise ValueError("Missing executed query plan")
        reads = {alias: collection_reads(plan["analyze"], alias) for alias in ("ce", "ce_authors")}
        params = parameters[plan["scenario"]]
        if plan["kind"] == "results" and params.get("status") != "missing":
            # Candidate scans inside the materialized page are separate from
            # fetching full rows. The latter must stay bounded in both datasets.
            page_reads = sum(table["r_loops"] * table["r_rows"]
                             for table in plan_tables(plan["analyze"], include_materialized=False)
                             if table["table_name"] == "ce" and table.get("r_loops") != 0)
            page_limit = min(100, max(1, int(params.get("per_page", 50))))
            if page_reads > page_limit + .01:
                raise ValueError(f"Query fetches collection rows before pagination: {plan['scenario']}")
        if not enforce_user_scope:
            continue
        for table in plan_tables(plan["analyze"]):
            if table["table_name"] not in ("ce", "ce_authors") or table.get("r_loops") == 0:
                continue
            user_key = "user_id" in table.get("used_key_parts", [])
            page_lookup = (table["table_name"] == "ce" and table.get("access_type") == "eq_ref"
                           and table.get("key") == "PRIMARY")
            if not user_key and not page_lookup:
                raise ValueError(f"Collection access does not use user scope: {plan['scenario']} / {plan['kind']}")
        # Rounding in MariaDB's per-loop averages warrants a small, documented margin.
        for alias in ("ce", "ce_authors"):
            if reads[alias] > fixture.OWN_ENTRIES * 1.05 + 100:
                raise ValueError(f"Query scans unrelated collections: {plan['scenario']} / {plan['kind']} / {alias}")


class Stack:
    def __init__(self, release_image=BACKEND_IMAGE):
        self.project = "lilly-collection-perf-" + uuid.uuid4().hex[:12]
        self.directory = tempfile.TemporaryDirectory(prefix="lilly-collection-perf-")
        self.env_file = Path(self.directory.name) / ".env"
        values = {"PERF_DB_ROOT_PASSWORD": secrets.token_hex(24),
                  "PERF_DB_PASSWORD": secrets.token_hex(24), "PERF_JWT_SECRET": secrets.token_hex(48)}
        self.secret_values = set(values.values())
        values["PERF_RELEASE_IMAGE"] = release_image
        self.environment = {**os.environ, **values}
        self.env_file.write_text("".join(f"{k}={v}\n" for k, v in values.items()), encoding="utf-8")
        self.env_file.chmod(0o600)
        self.command = ["docker", "compose", "--project-name", self.project,
                        "--env-file", str(self.env_file), "--file", str(ROOT / "docker-compose.performance.yml")]
        self.port = None

    def compose(self, *args, input_text=None, timeout=180):
        return subprocess.run([*self.command, *args], cwd=ROOT, input=input_text,
                              env=self.environment,
                              text=True, encoding="utf-8", errors="strict",
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                              timeout=timeout, check=True).stdout

    def sql(self, statements):
        value = statements if isinstance(statements, str) else "\n".join(statements)
        return self.compose("exec", "-T", "db", "sh", "-c", SQL_CLIENT,
                            input_text=value, timeout=180)

    def start(self, skip_build=False):
        print("Building release backend and starting isolated reference stack...", flush=True)
        if skip_build:
            revision = command_output(["docker", "image", "inspect", "--format",
                                       '{{index .Config.Labels "org.opencontainers.image.revision"}}',
                                       BACKEND_IMAGE])
            if revision != command_output(["git", "rev-parse", "HEAD"]) or command_output(
                    ["git", "status", "--porcelain"]):
                raise ValueError("Prebuilt image requires a clean checkout and matching commit label")
        else:
            self.compose("build", "backend", timeout=1800)
        self.compose("up", "--detach", "--no-build", "--wait", "--wait-timeout", "180", timeout=240)
        self.refresh_backend_port()
        if self.sql("SELECT COUNT(*) FROM users;").strip() != "0":
            raise ValueError("Refusing to seed a nonempty database")

    def table_definitions(self, database):
        """Complete definitions of the search tables that exist in one of the two databases."""
        existing = self.sql("SELECT table_name FROM information_schema.tables "
                            f"WHERE table_schema='{database}';").split()
        # The counter depends on the inserted rows, not on the schema.
        return {table: re.sub(r" AUTO_INCREMENT=\d+", "", self.sql(f"SHOW CREATE TABLE {database}.{table};"))
                for table in SEARCH_TABLES if table in existing}

    def admit_release(self):
        """Let the released version start on the shared database despite newer migrations.

        It refuses to start only because it does not know their records. Removing these
        records is safe here: the comparison ends the run and the database is discarded.
        The released version is a fair baseline only if it finds the tables it searches
        exactly as released, because a migration that slows them down would slow down both
        versions and look like a slow machine. Its own schema therefore comes from a start
        on an empty database. Returns the versions of the newer migrations.
        """
        self.sql(f"CREATE DATABASE {RELEASE_DATABASE}; "
                 f"GRANT ALL PRIVILEGES ON {RELEASE_DATABASE}.* TO '{DATABASE}'@'%';")
        self.start_release(RELEASE_DATABASE)
        released, shared = (self.table_definitions(name) for name in (RELEASE_DATABASE, DATABASE))
        changed = [table for table in SEARCH_TABLES if table in released and released[table] != shared.get(table)]
        if changed or not released:
            raise ValueError("the released version is no fair baseline because migrations changed tables of the "
                             "collection search: " + (", ".join(changed) or "all"))
        unknown = (f"FROM {DATABASE}._sqlx_migrations WHERE version NOT IN "
                   f"(SELECT version FROM {RELEASE_DATABASE}._sqlx_migrations)")
        versions = [int(version) for version in self.sql(f"SELECT version {unknown} ORDER BY version;").split()]
        self.sql(f"DELETE {unknown};")
        return versions

    def start_release(self, database=DATABASE):
        # Pulls the image if necessary. The running database and backend stay untouched.
        # Another database replaces the container, so only one released backend ever runs.
        self.environment["PERF_RELEASE_DATABASE"] = database
        try:
            self.compose("--profile", "release", "up", "--detach", "--no-build", "--wait",
                         "--wait-timeout", "180", "release", timeout=600)
        except subprocess.CalledProcessError as error:
            failure = ValueError(f"the released version did not start on the database {database}")
            failure.stderr = (error.stderr or "") + self.compose(
                "--profile", "release", "logs", "--no-color", "--tail", "20", "release")
            raise failure from error
        return self.service_port("release")

    def service_port(self, service):
        address = self.compose("--profile", "release", "port", service, "8080").strip()
        if not address.startswith("127.0.0.1:"):
            raise ValueError("Backend must be bound to loopback")
        return int(address.rsplit(":", 1)[1])

    def refresh_backend_port(self):
        self.port = self.service_port("backend")

    def login(self, password, port=None):
        client = Client(port or self.port)
        try:
            client.request("/api/v1/auth/login", "POST",
                           {"email": "performance@example.test", "password": password})
            if not client.cookie:
                raise ValueError("Login did not issue an access cookie")
            return client.cookie
        finally:
            client.close()

    def seed(self, catalogue, collection, password):
        self.secret_values.add(password)
        client = Client(self.port)
        try:
            options, _ = client.request("/api/v1/auth/options")
            client.request("/api/v1/auth/register", "POST",
                           dict(email="performance@example.test", display_name="Performance fixture",
                                password=password, password_confirmation=password, privacy_consent=True,
                                privacy_policy_version=options["privacy_policy"]["version"]))
        finally:
            client.close()
        self.sql("UPDATE users SET email_verified=TRUE, verification_token=NULL, "
                 "verification_token_expires_at=NULL WHERE id=1;")
        self.sql(fixture.fixture_sql(catalogue, collection))
        self.validate_counts(0)

    def validate_counts(self, foreign):
        actual = self.sql("SELECT COUNT(*), SUM(user_id=1), SUM(user_id<>1) FROM collection_entries;").strip()
        if actual != f"{fixture.OWN_ENTRIES + foreign}\t{fixture.OWN_ENTRIES}\t{foreign}":
            raise ValueError("Fixture row counts do not match the reference profile")
        self.sql(f"ANALYZE TABLE users, {', '.join(SEARCH_TABLES)};")

    def plans(self, cookie, references, scenarios=None):
        scenarios = fixture.scenarios() if scenarios is None else scenarios
        self.sql("SET GLOBAL general_log=OFF; SET GLOBAL log_output='TABLE'; "
                 "TRUNCATE TABLE mysql.general_log; SET GLOBAL general_log=ON;")
        client = None
        try:
            # MariaDB can leave parameters unexpanded for statements prepared while
            # logging was disabled. Recreate only the backend connection pool with
            # logging already enabled, outside all latency measurements.
            self.compose("restart", "backend")
            self.compose("up", "--detach", "--no-build", "--wait", "--wait-timeout", "180", "backend", timeout=240)
            # Docker may assign a new ephemeral host port when restarting.
            self.refresh_backend_port()
            client = Client(self.port, cookie)
            for name, params in scenarios:
                payload, _ = client.request("/api/v1/me/collection?" + urlencode(params))
                fixture.validate_response(payload, references[name])
        finally:
            if client is not None:
                client.close()
            self.sql("SET GLOBAL general_log=OFF;")
        queries = json.loads(self.sql(
            "SET SESSION group_concat_max_len=4194304; "
            "SELECT JSON_ARRAYAGG(argument ORDER BY event_time) FROM mysql.general_log "
            "WHERE command_type IN ('Execute','Query') AND argument LIKE 'SELECT%' "
            "AND (argument LIKE '%FROM collection_entries ce%' "
            "OR argument LIKE '%JOIN collection_entries ce%');"))
        if not isinstance(queries, list) or len(queries) != 2 * len(scenarios):
            raise ValueError("Could not capture the complete production SQL matrix")
        statements = []
        for query in queries:
            if not query.lstrip().upper().startswith("SELECT ") or ";" in query:
                raise ValueError("Unexpected SQL in read-only query capture")
            # \b skips STRAIGHT_JOIN, which is followed by the selected columns.
            unlisted = set(re.findall(r"\b(?:FROM|JOIN)\s+`?(\w+)", query, re.IGNORECASE)) - set(SEARCH_TABLES)
            if unlisted:
                raise ValueError("The collection search reads tables missing from SEARCH_TABLES: "
                                 + ", ".join(sorted(unlisted)))
            statements += [f"EXPLAIN FORMAT=JSON {query};", f"ANALYZE FORMAT=JSON {query};"]
        values = decode_json_stream(self.sql(statements))
        if len(values) != len(queries) * 2:
            raise ValueError("Missing EXPLAIN/ANALYZE output")
        return [dict(scenario=scenarios[i // 2][0], kind="count" if i % 2 == 0 else "results",
                     sql=query, explain=values[2 * i], analyze=values[2 * i + 1])
                for i, query in enumerate(queries)]

    def cpu_ms(self, service):
        """CPU time consumed so far by the database and one of the two backends."""
        total = 0
        for container in ("db", service):
            counters = dict(line.split() for line in self.compose(
                "--profile", "release", "exec", "-T", container, "cat", "/sys/fs/cgroup/cpu.stat").splitlines())
            total += int(counters["usage_usec"])
        return total / 1000

    def metadata(self):
        result = dict(host_os=platform.platform(), host_cpu=platform.processor(),
                      host_logical_cpus=os.cpu_count(), python=platform.python_version())
        for service in ("db", "backend"):
            container = self.compose("ps", "--quiet", service).strip()
            template = ('{"image_id":{{json .Image}},"cpu_limit":{{json .HostConfig.NanoCpus}},'
                        '"memory_limit_bytes":{{json .HostConfig.Memory}}}')
            result[service] = json.loads(command_output(["docker", "inspect", "--format", template, container]))
        result["database"] = self.sql("SELECT VERSION(), @@innodb_buffer_pool_size;").strip()
        if (result["backend"]["cpu_limit"] != 1_000_000_000
                or result["backend"]["memory_limit_bytes"] != 512 * 1024 * 1024
                or result["db"]["cpu_limit"] != 1_000_000_000
                or result["db"]["memory_limit_bytes"] != 1024 * 1024 * 1024
                or result["database"].split("\t")[-1] != str(256 * 1024 * 1024)):
            raise ValueError("Reference resource limits were not applied")
        result["docker_host"] = json.loads(command_output([
            "docker", "info", "--format", '{"cpus":{{json .NCPU}},"memory_bytes":{{json .MemTotal}},'
            '"os":{{json .OperatingSystem}},"kernel":{{json .KernelVersion}}}']))
        cpuinfo = self.compose("exec", "-T", "db", "cat", "/proc/cpuinfo")
        result["cpu_model"] = next((line.split(":", 1)[1].strip() for line in cpuinfo.splitlines()
                                    if line.startswith("model name")), platform.machine())
        result["docker"] = json.loads(command_output(["docker", "version", "--format", "{{json .}}" ]))
        result["backend_rust"] = (ROOT / "rust-toolchain.toml").read_text(encoding="utf-8")
        return result

    def close(self):
        try:
            # Explicit file/project limits cleanup to resources created by this instance.
            self.compose("--profile", "browser", "--profile", "release", "down", "--volumes", "--remove-orphans",
                         timeout=120)
        finally:
            self.directory.cleanup()

    def browser_check(self, password):
        # Build and run browsers after the HTTP benchmark to keep its timing isolated.
        self.compose("--profile", "browser", "build", "frontend", timeout=1800)
        self.compose("--profile", "browser", "up", "--detach", "--no-build", "--wait",
                     "--wait-timeout", "180", "caddy", timeout=240)
        address = self.compose("--profile", "browser", "port", "caddy", "80").strip()
        if not address.startswith("127.0.0.1:"):
            raise ValueError("Browser reference stack must be bound to loopback")
        env = {**os.environ, "PLAYWRIGHT_BASE_URL": "http://" + address,
               "PLAYWRIGHT_LOGIN_EMAIL": "performance@example.test",
               "PLAYWRIGHT_LOGIN_PASSWORD": password,
               "PLAYWRIGHT_COLLECTION_TOTAL": str(fixture.OWN_ENTRIES), "PLAYWRIGHT_WORKERS": "1"}
        command = ["node", "node_modules/@playwright/test/cli.js", "test", "e2e/collection.spec.ts",
                   "--grep", "keeps filters usable and shows the latest query",
                   "--project=chromium", "--project=firefox", "--project=webkit", "--retries=0", "--reporter=line"]
        subprocess.run(command, cwd=ROOT / "frontend", env=env, check=True, timeout=300,
                       stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding="utf-8")
        return dict(status="passed", collection_entries=fixture.OWN_ENTRIES,
                    browsers=["chromium", "firefox", "webkit"])


def failure_details(error, secret_values):
    captured = [getattr(error, name, None) for name in ("stdout", "stderr")]
    details = "\n".join(value.decode("utf-8", errors="replace") if isinstance(value, bytes) else value
                        for value in captured if value)
    for value in secret_values:
        details = details.replace(value, "[redacted]")
    return details[-8000:]


def alternating_blocks(stack, sides, params, reference, concurrency):
    """Measure both versions in short alternating blocks so that machine noise affects them equally."""
    for port, cookie in sides.values():
        measure(port, cookie, params, reference, concurrency, samples=WARMUP, warmup=WARMUP)
    durations = {service: [] for service in sides}
    cpu = {service: [] for service in sides}
    for block in range(COMPARISON_BLOCKS):
        for service in (list(sides) if block % 2 == 0 else list(reversed(sides))):
            port, cookie = sides[service]
            before = stack.cpu_ms(service)
            result = measure(port, cookie, params, reference, concurrency, samples=BLOCK_SAMPLES, warmup=0)
            cpu[service].append((stack.cpu_ms(service) - before) / BLOCK_SAMPLES)
            durations[service] += result["durations_ms"]
    return {service: dict(p95_ms=percentile(durations[service], .95),
                          cpu_ms_per_request=statistics.mean(cpu[service]),
                          cpu_ms_blocks=cpu[service], durations_ms=durations[service]) for service in sides}


def compare_with_release(stack, password, params, reference, concurrency):
    """Measure one missed scenario against the released version on the same machine and database.

    A second database would not do: separately loaded copies of the same data differ
    enough in CPU time to hide a slower change. If new migrations change the tables of the
    search, there is no fair baseline; the missed limit then counts like any other failure.
    """
    try:
        new_migrations = stack.admit_release()
        port = stack.start_release()
        sides = {"backend": (stack.port, stack.login(password)), "release": (port, stack.login(password, port))}
        result = alternating_blocks(stack, sides, params, reference, concurrency)
        result["cpu_ratio"] = result["backend"]["cpu_ms_per_request"] / result["release"]["cpu_ms_per_request"]
        result["runner_too_slow"] = runner_is_too_slow(result)
        result["new_migrations"] = new_migrations
        return result
    except Exception as error:
        details = failure_details(error, stack.secret_values)
        return dict(runner_too_slow=False, error=str(error) if isinstance(error, ValueError) else type(error).__name__,
                    **({"error_details": details} if details else {}))


def runner_is_too_slow(comparison):
    """Blame the machine only if the released version misses the limit too and the change needs no extra CPU time."""
    return comparison["release"]["p95_ms"] >= LIMIT_MS and comparison["cpu_ratio"] <= CPU_TOLERANCE


def command_output(command):
    return subprocess.run(command, cwd=ROOT, text=True, encoding="utf-8",
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                          check=True, timeout=30).stdout.strip()


def report_is_complete(report):
    config = benchmark_profile(report.get("profile", "full"))
    required = {(phase, name, mode) for phase in config["phases"]
                for name, _ in config["scenarios"] for mode in config["concurrency"]}
    actual = [(r["phase"], r["scenario"], r["concurrency"]) for r in report["measurements"]]
    if len(actual) != len(required) or set(actual) != required:
        raise ValueError("Incomplete or duplicated benchmark matrix")
    for result in report["measurements"]:
        check_measurement(result)
    if set(report["plans"]) != set(config["phases"]):
        raise ValueError("Missing SQL evidence for the benchmark profile")
    for phase in config["phases"]:
        check_plans(report["plans"][phase], scenarios=config["scenarios"],
                    enforce_user_scope=phase == "with-foreign")


def write_report(output, report):
    output.mkdir(parents=True, exist_ok=True)
    (output / "results.json").write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    lines = ["# Collection search performance", "", f"Status: **{report['status']}**", "",
             f"Run: `{report['run_id']}`; commit: `{report.get('commit', 'unknown')}`", "",
             f"Profile: **{report.get('profile', 'full')}**", "",
             ("Selected regression scenarios; this smoke check does not establish full acceptance or scaling."
              if report.get("profile") == "smoke" else "Complete acceptance matrix with a scaling comparison."), "",
             "| Dataset | Scenario | Parallel | Samples | p50 ms | p95 ms | p99 ms |",
             "| --- | --- | ---: | ---: | ---: | ---: | ---: |"]
    for row in report["measurements"]:
        lines.append(f"| {row['phase']} | {row['scenario']} | {row['concurrency']} | {row['samples']} | "
                     f"{row['p50_ms']:.3f} | {row['p95_ms']:.3f} | {row['p99_ms']:.3f} |")
    comparison = report.get("comparison")
    if comparison:
        lines += ["", f"## Comparison with the released version: {comparison['scenario']}", ""]
        if "error" in comparison:
            lines.append("The comparison failed, so the missed limit counts: " + comparison["error"])
        else:
            lines += ["| Version | p95 ms | CPU ms per request |", "| --- | ---: | ---: |",
                      *(f"| {label} | {comparison[name]['p95_ms']:.3f} | {comparison[name]['cpu_ms_per_request']:.1f} |"
                        for name, label in (("backend", "This change"), ("release", "Released version"))),
                      "", f"CPU time ratio: {comparison['cpu_ratio']:.2f} (tolerance {CPU_TOLERANCE:.2f})"]
            if comparison.get("new_migrations"):
                lines += ["", "New migrations, none of which changes a table of the search: "
                          + ", ".join(map(str, comparison["new_migrations"]))]
    if report.get("failure"):
        lines += ["", "Failure: " + report["failure"]]
    (output / "summary.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


def run(output, skip_build=False, browser_check=False, profile="full", release_image=None):
    report = dict(run_id=uuid.uuid4().hex, profile=profile, status="failed", measurements=[], plans={},
                  started_at_utc=datetime.now(timezone.utc).isoformat(),
                  contract=dict(p95_limit_ms=LIMIT_MS, samples=SAMPLES, warmup=WARMUP, concurrency=MODES,
                                browser_check_required=browser_check))
    stack = None
    try:
        config = benchmark_profile(profile)
        scenarios = config["scenarios"]
        report["contract"].update(concurrency=config["concurrency"], phases=config["phases"],
                                  scenarios=[name for name, _ in scenarios])
        report["commit"] = command_output(["git", "rev-parse", "HEAD"])
        report["working_tree_dirty"] = bool(command_output(["git", "status", "--porcelain"]))
        catalogue = fixture.issues()
        collection = fixture.entries(catalogue)
        report["fixture"] = fixture.manifest(catalogue, collection)
        write_report(output, report)
        references = {name: fixture.expected(catalogue, collection, params) for name, params in scenarios}
        stack = Stack(release_image or BACKEND_IMAGE)
        stack.start(skip_build=skip_build)
        password = secrets.token_urlsafe(32)
        stack.seed(catalogue, collection, password)
        report["environment"] = stack.metadata()
        for phase in config["phases"]:
            if phase == "with-foreign":
                stack.sql(fixture.foreign_sql())
                stack.validate_counts(fixture.FOREIGN_ENTRIES)
            cookie = stack.login(password)
            report["plans"][phase] = stack.plans(cookie, references, scenarios=scenarios)
            write_report(output, report)
            check_plans(report["plans"][phase], scenarios=scenarios,
                        enforce_user_scope=phase == "with-foreign")
            # Refresh only between scenarios, never retry an individual measured request.
            login_at = time.monotonic()
            for name, params in scenarios:
                if time.monotonic() - login_at > 1800:
                    cookie = stack.login(password)
                    login_at = time.monotonic()
                for mode in config["concurrency"]:
                    report["active"] = dict(phase=phase, scenario=name, concurrency=mode)
                    write_report(output, report)
                    result = dict(phase=phase, scenario=name, params=params,
                                  **measure(stack.port, cookie, params, references[name], mode))
                    report["measurements"].append(result)
                    write_report(output, report)
                    print(f"{phase} {name} c={mode}: p95={result['p95_ms']:.3f} ms", flush=True)
                    try:
                        check_measurement(result)
                    except LatencyLimitExceeded:
                        if release_image is None:
                            raise
                        print(f"Limit missed; comparing with {release_image} on this machine...", flush=True)
                        report["comparison"] = dict(
                            phase=phase, scenario=name, concurrency=mode, release_image=release_image,
                            cpu_tolerance=CPU_TOLERANCE,
                            **compare_with_release(stack, password, params, references[name], mode))
                        if report["comparison"]["runner_too_slow"]:
                            raise RunnerTooSlow("Runner too slow to judge the change: the released version "
                                                "misses the 500 ms limit here as well") from None
                        raise
        report_is_complete(report)
        if browser_check:
            report["active"] = dict(phase="browser", browsers=["chromium", "firefox", "webkit"])
            write_report(output, report)
            report["browser_check"] = stack.browser_check(password)
        report.pop("active", None)
        report["status"] = "passed"
    except (Exception, KeyboardInterrupt) as error:
        # Subprocess exceptions can include arguments; print only the category and safe detail.
        report["failure"] = (str(error) if isinstance(error, ValueError) else type(error).__name__)
        if isinstance(error, RunnerTooSlow):
            report["status"] = "inconclusive"
        details = failure_details(error, stack.secret_values) if stack is not None else ""
        if details:
            report["failure_details"] = details
        print(f"Benchmark {report['status']}: {report['failure']}", file=sys.stderr, flush=True)
    finally:
        if stack is not None:
            try:
                stack.close()
            except Exception as error:
                report["status"] = "failed"
                report["failure"] = "Cleanup failed: " + type(error).__name__
        report["finished_at_utc"] = datetime.now(timezone.utc).isoformat()
        write_report(output, report)
    return EXIT_CODES.get(report["status"], 1)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "performance-results" / "collection")
    parser.add_argument("--skip-build", action="store_true", help="Use a revision-labelled image from a clean CI checkout")
    parser.add_argument("--profile", choices=("full", "smoke"), default="full",
                        help="Full acceptance (default) or 13 five-worker regression scenarios with foreign data")
    parser.add_argument("--browser-check", action="store_true", help="Also verify the large collection in all three Playwright browsers")
    parser.add_argument("--release-image", help="Released backend image to compare with on this machine if a scenario "
                        "misses the limit; exit code 75 means the machine is too slow for a verdict")
    args = parser.parse_args()
    return run(args.output.resolve(), skip_build=args.skip_build, browser_check=args.browser_check, profile=args.profile,
               release_image=args.release_image)


if __name__ == "__main__":
    sys.exit(main())
