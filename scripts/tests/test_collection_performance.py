"""Timing, concurrency, fail-closed reports and disposable-stack lifecycle tests."""

import copy
import io
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import re
import runpy
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import collection_performance as perf

REFERENCE = dict(page=1, per_page=50, total=0, data=[])


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *_args):
        pass

    def do_POST(self):
        self.rfile.read(int(self.headers.get("Content-Length", "0")))
        self.do_GET()

    def do_GET(self):
        with self.server.counter_lock:
            self.server.active += 1
            self.server.maximum = max(self.server.maximum, self.server.active)
            if self.server.active == self.server.expected_concurrency:
                self.server.all_started.set()
        try:
            body = b"invalid" if self.path == "/bad-json" else json.dumps(REFERENCE).encode()
            self.send_response(429 if self.path == "/limited" else 200)
            self.send_header("Content-Type", "text/plain" if self.path == "/bad-type" else "application/json")
            self.send_header("Content-Length", str(len(body)))
            if self.path == "/cookie":
                self.send_header("Set-Cookie", "access_token=test; HttpOnly")
            self.end_headers()
            self.wfile.flush()
            self.server.headers_sent.set()
            if self.server.gated:
                self.server.release.wait(timeout=10)
            if self.server.expected_concurrency > 1:
                if not self.server.all_started.wait(timeout=10):
                    raise RuntimeError("Expected parallel requests did not arrive")
            self.wfile.write(body)
            self.wfile.flush()
        finally:
            with self.server.counter_lock:
                self.server.active -= 1


class ClientTests(unittest.TestCase):
    def setUp(self):
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.server.daemon_threads = True
        self.server.counter_lock = threading.Lock()
        self.server.headers_sent = threading.Event()
        self.server.all_started = threading.Event()
        self.server.release = threading.Event()
        self.server.active = self.server.maximum = 0
        self.server.expected_concurrency = 1
        self.server.gated = False
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.server.release.set()
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=5)

    def test_client_reads_body_and_collects_login_cookie(self):
        client = perf.Client(self.server.server_port)
        try:
            result, duration = client.request("/cookie", "POST", {"test": True})
            self.assertEqual(result, REFERENCE)
            self.assertGreater(duration, 0)
            self.assertEqual(client.cookie, "access_token=test")
        finally:
            client.close()

    def test_headers_alone_cannot_complete_a_measurement(self):
        self.server.gated = True
        client = perf.Client(self.server.server_port)
        try:
            with ThreadPoolExecutor(max_workers=1) as executor:
                pending = executor.submit(client.request, "/")
                self.assertTrue(self.server.headers_sent.wait(timeout=5))
                self.assertFalse(pending.done())
                self.server.release.set()
                self.assertEqual(pending.result(timeout=5)[0], REFERENCE)
        finally:
            client.close()

    def test_http_errors_invalid_json_and_wrong_content_type_fail(self):
        for path in ("/limited", "/bad-json", "/bad-type"):
            with self.subTest(path=path):
                client = perf.Client(self.server.server_port)
                try:
                    with self.assertRaises(ValueError):
                        client.request(path)
                finally:
                    client.close()

    def test_serial_and_five_worker_runs_have_exact_request_counts(self):
        for concurrency in (1, 5):
            with self.subTest(concurrency=concurrency):
                self.server.maximum = 0
                self.server.expected_concurrency = concurrency
                self.server.all_started.clear()
                result = perf.measure(self.server.server_port, "", {}, REFERENCE, concurrency, samples=10, warmup=0)
                self.assertEqual(result["samples"], 10)
                self.assertEqual(self.server.maximum, concurrency)
                self.assertEqual(len(result["durations_ms"]), 10)

    def test_warmup_is_validated_and_not_counted(self):
        result = perf.measure(self.server.server_port, "", {}, REFERENCE, 1, samples=10, warmup=2)
        self.assertEqual(result["samples"], 10)
        with self.assertRaises(ValueError):
            perf.measure(self.server.server_port, "", {}, {**REFERENCE, "total": 1}, 1, samples=10, warmup=2)
        for concurrency, samples, warmup in [(2, 10, 0), (5, 11, 0), (5, 5, 2)]:
            with self.assertRaises(ValueError):
                perf.measure(1, "", {}, REFERENCE, concurrency, samples, warmup)


def valid_measurement(**changes):
    return dict(samples=200, errors=0, durations_ms=[1.0] * 200, p95_ms=1.0,
                p50_ms=1.0, p99_ms=1.0, concurrency=1, client_cpu_ratio=.1, **changes)


def paged_plan(candidates, params=None):
    limit = min(100, max(1, int((params or {}).get("per_page", 50))))
    return {"query_block": {"nested_loop": [
        {"table": {"table_name": "<derived2>", "r_loops": 1, "r_rows": limit,
                   "materialized": candidates}},
        {"table": {"table_name": "ce", "access_type": "eq_ref", "key": "PRIMARY",
                   "r_loops": limit, "r_rows": 1}},
    ]}}


class EvaluationTests(unittest.TestCase):
    def test_nearest_rank_and_invalid_samples(self):
        self.assertEqual(perf.percentile(list(range(1, 201)), .95), 190)
        for values, proportion in [([], .95), ([1], 0), ([1], 2), ([float("nan")], .95),
                                    ([float("inf")], .95), ([-1], .95)]:
            with self.assertRaises(ValueError):
                perf.percentile(values, proportion)

    def test_strict_threshold_full_samples_and_generator_capacity(self):
        perf.check_measurement(valid_measurement())
        for changes in [dict(samples=199), dict(errors=1), dict(durations_ms=[1] * 199),
                        dict(p95_ms=2), dict(durations_ms=[500] * 200, p95_ms=500),
                        dict(concurrency=5, client_cpu_ratio=.95)]:
            result = valid_measurement()
            result.update(changes)
            with self.subTest(changes=changes.keys()), self.assertRaises(ValueError):
                perf.check_measurement(result)

    def test_only_a_valid_missed_limit_can_lead_to_a_comparison(self):
        slow = {**valid_measurement(), "durations_ms": [500.0] * 200, "p95_ms": 500.0, "concurrency": 5}
        with self.assertRaises(perf.LatencyLimitExceeded):
            perf.check_measurement(slow)
        # A saturated load generator is our own fault, never the runner's.
        with self.assertRaisesRegex(ValueError, "saturated") as error:
            perf.check_measurement({**slow, "client_cpu_ratio": .95})
        self.assertNotIsInstance(error.exception, perf.LatencyLimitExceeded)

    def test_streamed_plans_and_executed_collection_visits(self):
        plan = {"query_block": {"nested_loop": [{"table": {"table_name": "ce", "r_rows": 2, "r_loops": 5000,
                                                          "used_key_parts": ["user_id", "issue_id"]}}]}}
        self.assertEqual(perf.collection_reads(plan), 10000)
        self.assertEqual(perf.collection_reads(None), 0)
        self.assertEqual(perf.decode_json_stream(' {"a": 1}\n {"b": 2}\n'), [{"a": 1}, {"b": 2}])
        for table in [dict(table_name="ce"), dict(table_name="ce", r_rows=-1, r_loops=2),
                      dict(table_name="ce", r_rows=1e308, r_loops=1e308)]:
            with self.assertRaises(ValueError):
                perf.collection_reads(table)
        plans = [dict(scenario=name, kind=kind,
                      analyze=paged_plan(plan, params) if kind == "results" else plan)
                 for name, params in perf.fixture.scenarios() for kind in ("count", "results")]
        perf.check_plans(plans)
        broken = copy.deepcopy(plans)
        broken[0]["analyze"]["query_block"]["nested_loop"][0]["table"]["r_rows"] = 22
        with self.assertRaises(ValueError):
            perf.check_plans(broken)
        scoped = copy.deepcopy(plans)
        scoped[0]["analyze"]["author_source"] = {"table_name": "ce_authors", "r_rows": 110000, "r_loops": 1,
                                                 "used_key_parts": ["user_id"]}
        with self.assertRaises(ValueError):
            perf.check_plans(scoped)
        with self.assertRaises(ValueError):
            perf.check_plans([])
        self.assertEqual(perf.collection_reads({"table_name": "ce", "r_loops": 0}), 0)
        broken = copy.deepcopy(plans)
        broken[0]["analyze"] = {}
        with self.assertRaises(ValueError):
            perf.check_plans(broken)
        unsafe = copy.deepcopy(plans)
        unsafe[0]["analyze"] = {"query_block": {"table": {"table_name": "ce", "r_rows": 1, "r_loops": 1,
                                                          "used_key_parts": ["status"]}}}
        with self.assertRaises(ValueError):
            perf.check_plans(unsafe)
        page = copy.deepcopy(plans)
        page[0]["analyze"] = {"query_block": {"table": {"table_name": "ce", "r_rows": 1, "r_loops": 50,
                                                        "access_type": "eq_ref", "key": "PRIMARY"}}}
        perf.check_plans(page)
        skipped = copy.deepcopy(plans)
        skipped[0]["analyze"]["unused"] = [{"table_name": "i"}, {"table_name": "ce_authors", "r_loops": 0}]
        perf.check_plans(skipped)

    def test_missing_duplicate_scenarios_and_missing_plans_fail(self):
        matrix = [dict(phase=phase, scenario=name, **valid_measurement())
                  for phase in ("own-only", "with-foreign") for name, _ in perf.fixture.scenarios()]
        # Both concurrency modes are required; a large number of fast requests is insufficient.
        with self.assertRaises(ValueError):
            perf.report_is_complete(dict(measurements=matrix, plans={}))
        full = []
        for row in matrix:
            full += [row, {**row, "concurrency": 5}]
        with patch.object(perf, "check_plans"):
            report = dict(measurements=full, plans={"own-only": [], "with-foreign": []})
            perf.report_is_complete(report)
            report["plans"] = {}
            with self.assertRaises(ValueError):
                perf.report_is_complete(report)

    def test_partial_failure_report_is_written(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory)
            report = dict(run_id="test", status="failed", measurements=[], failure="Missing samples")
            perf.write_report(output, report)
            self.assertEqual(json.loads((output / "results.json").read_text())["status"], "failed")
            self.assertIn("Missing samples", (output / "summary.md").read_text())

    def test_command_output_propagates_nonzero_exit_codes(self):
        self.assertEqual(perf.command_output([sys.executable, "-c", "print('value')"]), "value")
        with self.assertRaises(subprocess.CalledProcessError):
            perf.command_output([sys.executable, "-c", "raise SystemExit(7)"])

    def test_cli_resolves_output_and_forwards_the_prebuilt_image_policy(self):
        with patch.object(sys, "argv", ["collection_performance.py", "--output", "performance-results/test", "--skip-build"]), \
                patch.object(perf, "run", return_value=1) as run:
            self.assertEqual(perf.main(), 1)
            run.assert_called_once_with(Path("performance-results/test").resolve(), skip_build=True,
                                        browser_check=False, profile="full", release_image=None)

    def test_help_entrypoint_never_requires_a_running_docker_engine(self):
        with patch.object(sys, "argv", ["collection_performance.py", "--help"]), \
                patch.object(sys, "stdout", new_callable=io.StringIO) as stdout:
            with self.assertRaises(SystemExit) as exit_code:
                runpy.run_path(str(Path(perf.__file__)), run_name="__main__")
            self.assertEqual(exit_code.exception.code, 0)
            self.assertIn("--browser-check", stdout.getvalue())


def profile_report(profile):
    config = perf.benchmark_profile(profile)
    plan = {"query_block": {"table": {"table_name": "ce", "r_rows": 10000, "r_loops": 1,
                                       "used_key_parts": ["user_id", "issue_id"]}}}
    return dict(profile=profile,
                measurements=[dict(phase=phase, scenario=name,
                                   **{**valid_measurement(), "concurrency": mode})
                              for phase in config["phases"] for name, _ in config["scenarios"]
                              for mode in config["concurrency"]],
                plans={phase: [dict(scenario=name, kind=kind,
                                    analyze=paged_plan(plan, params) if kind == "results" else plan)
                               for name, params in config["scenarios"] for kind in ("count", "results")]
                       for phase in config["phases"]})


class ProfileTests(unittest.TestCase):
    def test_full_rows_are_fetched_only_for_the_selected_page_in_both_datasets(self):
        perf.report_is_complete(profile_report("full"))
        for phase in ("own-only", "with-foreign"):
            report = profile_report("full")
            plan = next(p for p in report["plans"][phase]
                        if p["scenario"] == "author-last-page" and p["kind"] == "results")
            # Reproduce the CI plan: 7,001 issue probes read all 10,000 copies
            # before joining to the 50 IDs selected by LIMIT/OFFSET.
            table = plan["analyze"]["query_block"]["nested_loop"][1]["table"]
            table.update(access_type="ref", key="issue_id", r_loops=7001, r_rows=10000 / 7001,
                         used_key_parts=["issue_id"])
            with self.subTest(phase=phase), self.assertRaisesRegex(ValueError, "before pagination"):
                perf.report_is_complete(report)

    def test_page_fetch_limit_uses_the_normalized_requested_size(self):
        candidates = {"query_block": {"table": {"table_name": "ce", "r_rows": 10000,
                                                "r_loops": 1, "used_key_parts": ["user_id"]}}}
        for requested, limit in (("0", 1), ("1", 1), ("50", 50), ("500", 100)):
            scenarios = [("page", {"per_page": requested})]
            plans = [dict(scenario="page", kind=kind,
                          analyze=paged_plan(candidates, scenarios[0][1]) if kind == "results" else candidates)
                     for kind in ("count", "results")]
            perf.check_plans(plans, scenarios=scenarios, enforce_user_scope=False)
            table = plans[1]["analyze"]["query_block"]["nested_loop"][1]["table"]
            self.assertEqual(table["r_loops"], limit)
            table["r_loops"] = limit + 1
            with self.subTest(requested=requested), self.assertRaisesRegex(ValueError, "before pagination"):
                perf.check_plans(plans, scenarios=scenarios, enforce_user_scope=False)

    def test_missing_issue_queries_keep_their_catalogue_anti_join(self):
        plan = {"query_block": {"table": {"table_name": "ce", "r_rows": 1, "r_loops": 7000,
                                          "used_key_parts": ["user_id", "issue_id"]}}}
        plans = [dict(scenario="missing", kind=kind, analyze=plan) for kind in ("count", "results")]
        perf.check_plans(plans, scenarios=[("missing", {"status": "missing"})])

    def test_full_report_requires_complete_structured_plans_in_every_phase(self):
        valid = profile_report("full")
        for phase in ("own-only", "with-foreign"):
            for replacement in ([], None, {}, [None] * 126, valid["plans"][phase][:-1],
                                [*valid["plans"][phase][1:], valid["plans"][phase][1]]):
                report = copy.deepcopy(valid)
                report["plans"][phase] = replacement
                with self.subTest(phase=phase, replacement=type(replacement).__name__), self.assertRaises(ValueError):
                    perf.report_is_complete(report)
            for broken in ({}, {"scenario": [], "kind": "count"},
                           {"scenario": "all", "kind": []}, {"analyze": None},
                           {"analyze": {"query_block": None}}, {"analyze": {"query_block": []}},
                           {"analyze": {"query_block": {}}},
                           {"analyze": {"query_block": {"table": {"table_name": "ce", "r_loops": 1}}}}):
                report = copy.deepcopy(valid)
                report["plans"][phase][0].update(broken)
                if not broken:
                    report["plans"][phase][0] = {}
                with self.subTest(phase=phase, broken=broken), self.assertRaises(ValueError):
                    perf.report_is_complete(report)

    def test_only_foreign_plans_enforce_user_indexes_and_scan_limits(self):
        report = profile_report("full")
        table = {"table_name": "ce", "access_type": "ALL", "r_loops": 2, "r_rows": 10000}
        report["plans"]["own-only"][0]["analyze"] = {"query_block": {"table": table}}
        perf.report_is_complete(report)
        report["plans"]["with-foreign"][0]["analyze"] = {"query_block": {"table": table}}
        with self.assertRaises(ValueError):
            perf.report_is_complete(report)
        table["used_key_parts"] = ["user_id"]
        with self.assertRaises(ValueError):
            perf.report_is_complete(report)

    def test_invalid_execution_metrics_are_rejected_even_without_foreign_limits(self):
        for field in ("r_rows", "r_loops"):
            for value in (None, True, "1", -1, float("nan"), float("inf")):
                report = profile_report("full")
                plan = report["plans"]["own-only"][0]
                # Each synthetic report shares one immutable plan until this test changes it.
                plan["analyze"] = copy.deepcopy(plan["analyze"])
                plan["analyze"]["query_block"]["table"][field] = value
                with self.subTest(field=field, value=value), self.assertRaises(ValueError):
                    perf.report_is_complete(report)

    def test_smoke_has_thirteen_cases_including_those_that_once_failed(self):
        full = dict(perf.benchmark_profile("full")["scenarios"])
        config = perf.benchmark_profile("smoke")
        self.assertEqual(len(config["scenarios"]), 13)
        self.assertEqual(len(dict(config["scenarios"])), 13)
        self.assertEqual(config["phases"], ("with-foreign",))
        self.assertEqual(config["concurrency"], (5,))
        self.assertIn("author-0", dict(config["scenarios"]))
        self.assertIn("sort-author-asc", dict(config["scenarios"]))
        self.assertIn("author-last-page", dict(config["scenarios"]))
        self.assertIn("missing-sort-author-asc", dict(config["scenarios"]))
        for name, params in config["scenarios"]:
            self.assertEqual(params, full[name])
        self.assertEqual((perf.SAMPLES, perf.WARMUP, perf.LIMIT_MS), (200, 20, 500))

    def test_unknown_profiles_and_missing_smoke_cases_fail(self):
        with self.assertRaises(ValueError):
            perf.benchmark_profile("quick-but-incomplete")
        with patch.object(perf.fixture, "scenarios", return_value=[]):
            with self.assertRaises(ValueError):
                perf.benchmark_profile("smoke")

    def test_smoke_is_never_accepted_as_a_complete_full_run(self):
        full = profile_report("full")
        smoke = profile_report("smoke")
        self.assertEqual(len(full["measurements"]), 260)
        self.assertEqual(len(smoke["measurements"]), 13)
        perf.report_is_complete(full)
        perf.report_is_complete(smoke)
        with self.assertRaises(ValueError):
            perf.report_is_complete({**smoke, "profile": "full"})
        for extra in ([], [smoke["measurements"][0]],
                      [{**smoke["measurements"][0], "concurrency": 1}],
                      [{**smoke["measurements"][0], "phase": "own-only"}]):
            broken = copy.deepcopy(smoke)
            if extra:
                broken["measurements"] += extra
            else:
                broken["measurements"].pop()
            with self.assertRaises(ValueError):
                perf.report_is_complete(broken)
        broken = copy.deepcopy(smoke)
        broken["plans"]["with-foreign"].pop()
        with self.assertRaises(ValueError):
            perf.report_is_complete(broken)

    def test_cli_forwards_smoke_and_rejects_unknown_profiles(self):
        with patch.object(sys, "argv", ["collection_performance.py", "--profile", "smoke"]), \
                patch.object(perf, "run", return_value=0) as run:
            self.assertEqual(perf.main(), 0)
            run.assert_called_once_with(perf.ROOT / "performance-results" / "collection",
                                        skip_build=False, browser_check=False, profile="smoke",
                                        release_image=None)
        with patch.object(sys, "argv", ["collection_performance.py", "--release-image", "released"]), \
                patch.object(perf, "run", return_value=75) as run:
            self.assertEqual(perf.main(), 75)
            self.assertEqual(run.call_args.kwargs["release_image"], "released")
        with patch.object(sys, "argv", ["collection_performance.py", "--profile", "invalid"]), \
                patch.object(perf, "run") as run, patch.object(sys, "stderr", new_callable=io.StringIO):
            with self.assertRaises(SystemExit) as error:
                perf.main()
            self.assertEqual(error.exception.code, 2)
            run.assert_not_called()

    def test_smoke_seeds_foreign_data_and_measures_only_five_workers_without_browsers(self):
        self.run_smoke()

    def test_smoke_keeps_the_strict_threshold_and_retains_the_failed_measurement(self):
        self.run_smoke(failing=True)

    def run_smoke(self, failing=False):
        reference = profile_report("smoke")
        def measurement(*args):
            result = {**valid_measurement(), "concurrency": args[4]}
            if failing and args[2] == {"sort": "author", "sort_dir": "asc"}:
                result.update(durations_ms=[500.0] * 200, p95_ms=500.0)
            return result
        with tempfile.TemporaryDirectory() as directory, patch.object(perf, "Stack") as create, \
                patch.object(perf, "command_output", side_effect=["sha", ""]), \
                patch.object(perf, "measure", side_effect=measurement) as measure:
            stack = create.return_value
            stack.plans.return_value = reference["plans"]["with-foreign"]
            stack.metadata.return_value = {}
            output = Path(directory)
            self.assertEqual(perf.run(output, profile="smoke"), int(failing))
            report = json.loads((output / "results.json").read_text())
            self.assertEqual(report["profile"], "smoke")
            self.assertEqual(report["contract"]["concurrency"], [5])
            self.assertEqual(report["contract"]["phases"], ["with-foreign"])
            self.assertTrue(all(call.args[4] == 5 for call in measure.call_args_list))
            stack.validate_counts.assert_called_once_with(100000)
            stack.login.assert_called_once()
            stack.close.assert_called_once()
            stack.browser_check.assert_not_called()
            self.assertIn("does not establish full acceptance", (output / "summary.md").read_text())
            if failing:
                self.assertEqual(report["status"], "failed")
                self.assertEqual(report["measurements"][-1]["scenario"], "sort-author-asc")
                self.assertIn("strictly below 500", report["failure"])
            else:
                self.assertEqual(report["status"], "passed")
                self.assertEqual(len(report["measurements"]), 13)
                self.assertEqual(sum(r["samples"] for r in report["measurements"]), 2600)


def comparison(release_p95=600.0, ratio=1.0, **changes):
    return {"backend": dict(p95_ms=600.0, cpu_ms_per_request=50 * ratio),
            "release": dict(p95_ms=release_p95, cpu_ms_per_request=50.0), "cpu_ratio": ratio, **changes}


class ComparisonTests(unittest.TestCase):
    def test_runner_is_blamed_only_if_the_release_is_slow_and_the_change_is_not_slower(self):
        for release_p95, ratio, too_slow in [(600, 1.0, True), (500, 1.15, True), (600, .7, True),
                                             (499.9, 1.0, False), (600, 1.151, False), (400, 1.3, False)]:
            with self.subTest(release_p95=release_p95, ratio=ratio):
                self.assertIs(perf.runner_is_too_slow(comparison(release_p95, ratio)), too_slow)

    def test_blocks_alternate_and_attribute_cpu_time_to_each_version(self):
        stack = MagicMock()
        clock = {"backend": iter(()), "release": iter(())}
        # 40 requests per block: 3,000 and 2,000 ms are 75 and 50 ms per request.
        # Every block counts: one that costs 4,000 ms more raises the mean by 10 ms.
        for service, step in (("backend", 3000), ("release", 2000)):
            clock[service] = iter([value for block in range(10) for value in (
                block * 9000, block * 9000 + step + (4000 if service == "backend" and block == 9 else 0))])
        stack.cpu_ms.side_effect = lambda service: next(clock[service])
        calls = []
        def measurement(port, cookie, params, reference, concurrency, samples, warmup):
            calls.append((port, cookie, samples, warmup))
            return dict(durations_ms=[600.0 if port == 1 else 550.0] * samples)
        with patch.object(perf, "measure", side_effect=measurement):
            result = perf.alternating_blocks(stack, {"backend": (1, "a"), "release": (2, "b")}, {}, REFERENCE, 5)
        self.assertEqual(calls[:2], [(1, "a", 20, 20), (2, "b", 20, 20)])
        self.assertEqual([port for port, *_ in calls[2:]], [1, 2, 2, 1] * 5)
        self.assertTrue(all(call[2:] == (40, 0) for call in calls[2:]))
        self.assertEqual((result["backend"]["cpu_ms_per_request"], result["release"]["cpu_ms_per_request"]), (85, 50))
        self.assertEqual((result["backend"]["p95_ms"], result["release"]["p95_ms"]), (600, 550))
        self.assertEqual(len(result["release"]["durations_ms"]), 400)

    def compare(self, blocks=None, **stack_changes):
        stack = MagicMock(port=1, secret_values={"private-password"})
        stack.admit_release.return_value = []
        stack.start_release.return_value = 2
        stack.login.side_effect = lambda password, port=None: f"cookie-{port}"
        stack.configure_mock(**stack_changes)
        with patch.object(perf, "alternating_blocks", return_value=blocks or comparison()) as measure:
            return perf.compare_with_release(stack, "private-password", {}, REFERENCE, 5), stack, measure

    def test_both_versions_are_measured_on_the_same_stack(self):
        result, stack, measure = self.compare()
        self.assertTrue(result["runner_too_slow"])
        self.assertIs(measure.call_args.args[0], stack)
        self.assertEqual(measure.call_args.args[1], {"backend": (1, "cookie-None"), "release": (2, "cookie-2")})
        # The shared database must not be loaded again.
        stack.seed.assert_not_called()
        # The released version may join it only after its schema was checked.
        self.assertEqual([call[0] for call in stack.method_calls[:2]], ["admit_release", "start_release"])
        result, _, _ = self.compare(blocks=comparison(ratio=1.3))
        self.assertFalse(result["runner_too_slow"])
        self.assertAlmostEqual(result["cpu_ratio"], 1.3)

    def test_new_migrations_keep_both_verdicts_possible(self):
        for blocks, too_slow in [(comparison(), True), (comparison(ratio=1.3), False),
                                 (comparison(release_p95=400), False)]:
            with self.subTest(too_slow=too_slow, blocks=blocks):
                result, _, measure = self.compare(blocks=blocks, **{"admit_release.return_value": [20261226000006]})
                measure.assert_called_once()
                self.assertIs(result["runner_too_slow"], too_slow)
                self.assertEqual(result["new_migrations"], [20261226000006])

    def test_changed_search_tables_are_never_blamed_on_the_runner(self):
        error = ValueError("migrations changed tables of the collection search: issues")
        result, stack, measure = self.compare(**{"admit_release.side_effect": error})
        self.assertFalse(result["runner_too_slow"])
        self.assertEqual(result["error"], str(error))
        stack.start_release.assert_not_called()
        measure.assert_not_called()

    def test_failed_comparison_never_excuses_the_missed_limit(self):
        for error, message in [
                (ValueError("HTTP 401 for /api/v1/auth/login"), "HTTP 401 for /api/v1/auth/login"),
                (subprocess.CalledProcessError(1, "secret-command", stderr="error: private-password"), "CalledProcessError")]:
            with self.subTest(message=message):
                result, _, measure = self.compare(**{"start_release.side_effect": error})
                self.assertFalse(result["runner_too_slow"])
                self.assertEqual(result["error"], message)
                self.assertNotIn("private-password", json.dumps(result))
                self.assertNotIn("secret-command", json.dumps(result))
                measure.assert_not_called()
        self.assertEqual(result["error_details"], "error: [redacted]")

    def run_with_missed_limit(self, outcome, release_image="released"):
        reference = profile_report("smoke")
        def measurement(*args):
            slow = args[2] == {"sort": "author", "sort_dir": "asc"}
            return {**valid_measurement(), "concurrency": args[4],
                    **(dict(durations_ms=[500.0] * 200, p95_ms=500.0) if slow else {})}
        with tempfile.TemporaryDirectory() as directory, patch.object(perf, "Stack") as create, \
                patch.object(perf, "command_output", side_effect=["sha", ""]), \
                patch.object(perf, "measure", side_effect=measurement), \
                patch.object(perf.fixture, "expected", return_value=REFERENCE), \
                patch.object(perf, "compare_with_release", return_value=outcome) as compare:
            stack = create.return_value
            stack.secret_values = set()
            stack.plans.return_value = reference["plans"]["with-foreign"]
            stack.metadata.return_value = {}
            code = perf.run(Path(directory), profile="smoke", release_image=release_image)
            stack.close.assert_called_once()
            create.assert_called_once_with(release_image or perf.BACKEND_IMAGE)
            return (code, json.loads((Path(directory) / "results.json").read_text()),
                    (Path(directory) / "summary.md").read_text(), compare)

    def test_slow_runner_is_inconclusive_but_never_successful(self):
        code, report, summary, compare = self.run_with_missed_limit(comparison(runner_too_slow=True))
        self.assertEqual((code, report["status"]), (75, "inconclusive"))
        self.assertIn("released version misses", report["failure"])
        self.assertEqual(report["comparison"]["scenario"], "sort-author-asc")
        # The run stops at the missed limit and can therefore never pass as complete.
        self.assertEqual(report["measurements"][-1]["scenario"], "sort-author-asc")
        self.assertIn("| Released version | 600.000 | 50.0 |", summary)
        self.assertNotIn("New migrations", summary)
        self.assertEqual(compare.call_args.args[2:], (report["measurements"][-1]["params"], REFERENCE, 5))

    def test_slow_runner_is_recognised_for_a_change_with_new_migrations(self):
        code, report, summary, _ = self.run_with_missed_limit(
            comparison(runner_too_slow=True, new_migrations=[20261226000006, 20261226000007]))
        self.assertEqual((code, report["status"]), (75, "inconclusive"))
        self.assertEqual(report["comparison"]["new_migrations"], [20261226000006, 20261226000007])
        self.assertIn("none of which changes a table of the search: 20261226000006, 20261226000007", summary)

    def test_slower_change_and_failed_comparison_keep_the_original_failure(self):
        for outcome, text in [(comparison(ratio=1.3, runner_too_slow=False), "CPU time ratio: 1.30"),
                              (comparison(ratio=1.3, runner_too_slow=False, new_migrations=[20261226000006]),
                               "CPU time ratio: 1.30"),
                              (dict(error="TimeoutExpired", runner_too_slow=False), "missed limit counts: TimeoutExpired")]:
            code, report, summary, _ = self.run_with_missed_limit(outcome)
            with self.subTest(text=text):
                self.assertEqual((code, report["status"]), (1, "failed"))
                self.assertEqual(report["failure"], "p95 must be strictly below 500 ms")
                self.assertIn(text, summary)

    def test_without_a_released_image_a_missed_limit_fails_at_once(self):
        code, report, summary, compare = self.run_with_missed_limit(None, release_image=None)
        self.assertEqual((code, report["status"]), (1, "failed"))
        self.assertNotIn("comparison", report)
        self.assertNotIn("Comparison", summary)
        compare.assert_not_called()

    def test_released_backend_joins_the_running_stack(self):
        stack = perf.Stack("released")
        try:
            self.assertEqual(stack.environment["PERF_RELEASE_IMAGE"], "released")
            self.assertIn("PERF_RELEASE_IMAGE=released", stack.env_file.read_text())
            self.assertNotIn("released", stack.secret_values)
            with patch.object(stack, "compose", side_effect=["", "127.0.0.1:1234"]) as compose:
                self.assertEqual(stack.start_release(), 1234)
            self.assertEqual(stack.environment["PERF_RELEASE_DATABASE"], perf.DATABASE)
            self.assertIsNone(stack.port)
            refused = subprocess.CalledProcessError(1, "secret-command", stderr="exited (101)\n")
            with patch.object(stack, "compose", side_effect=[refused, "migration was previously applied"]), \
                    self.assertRaisesRegex(ValueError, "did not start on the database lilly_release") as failure:
                stack.start_release(perf.RELEASE_DATABASE)
            self.assertEqual(stack.environment["PERF_RELEASE_DATABASE"], perf.RELEASE_DATABASE)
            self.assertEqual(failure.exception.stderr, "exited (101)\nmigration was previously applied")
            self.assertIn("--no-build", compose.call_args_list[0].args)
            self.assertEqual(compose.call_args_list[0].args[-1], "release")
            with patch.object(perf, "Client") as client:
                client.return_value.cookie = "access_token=test"
                stack.login("password", 1234)
                client.assert_called_once_with(1234)
        finally:
            stack.directory.cleanup()
        with patch.dict(perf.os.environ, {"PERF_RELEASE_IMAGE": "ambient"}):
            stack = perf.Stack()
        self.assertEqual(stack.environment["PERF_RELEASE_IMAGE"], perf.BACKEND_IMAGE)
        stack.directory.cleanup()

    def admit(self, released, shared, unknown=""):
        """Run the schema check against two fake databases, given as {table: definition}."""
        databases = {perf.RELEASE_DATABASE: released, perf.DATABASE: shared}
        self.statements = statements = []
        def sql(statement):
            statements.append(statement)
            if statement.startswith("SELECT table_name"):
                return "\n".join(databases[re.search(r"table_schema='(\w+)'", statement)[1]])
            if statement.startswith("SHOW CREATE TABLE"):
                database, table = re.fullmatch(r"SHOW CREATE TABLE (\w+)\.(\w+);", statement).groups()
                return databases[database][table]
            return unknown if statement.startswith("SELECT version") else ""
        stack = perf.Stack("released")
        try:
            with patch.object(stack, "sql", side_effect=sql), patch.object(stack, "start_release") as start:
                try:
                    return stack.admit_release()
                finally:
                    start.assert_called_once_with(perf.RELEASE_DATABASE)
                    self.assertIn("CREATE DATABASE lilly_release", statements[0])
        finally:
            stack.directory.cleanup()

    def test_unknown_migrations_are_hidden_if_the_search_tables_are_unchanged(self):
        released = {table: f"{table}\tCREATE TABLE `{table}` (id INT) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"
                    for table in (*perf.SEARCH_TABLES, "users")}
        # The shared database holds rows, a new table and a changed table outside the search.
        shared = {table: text.replace("InnoDB", "InnoDB AUTO_INCREMENT=10001") for table, text in released.items()}
        shared |= {"two_factor_setups": "new", "users": "changed"}
        self.assertEqual(self.admit(released, shared, "20261226000006\n20261226000007\n"),
                         [20261226000006, 20261226000007])
        self.assertEqual(self.statements[-1], "DELETE FROM lilly_performance._sqlx_migrations WHERE version NOT IN "
                                              "(SELECT version FROM lilly_release._sqlx_migrations);")
        # Without new migrations nothing is unknown, and the comparison works as before.
        self.assertEqual(self.admit(released, released), [])
        # A search table that the released version does not know yet cannot distort its result.
        newer = dict(released)
        del newer["persons"]
        self.assertEqual(self.admit(newer, released), [])

    def test_changed_search_tables_leave_the_migration_records_untouched(self):
        released = {table: f"CREATE TABLE `{table}` (id INT, KEY k (id))" for table in perf.SEARCH_TABLES}
        for table in perf.SEARCH_TABLES:
            without_index = {**released, table: f"CREATE TABLE `{table}` (id INT)"}
            dropped = {name: text for name, text in released.items() if name != table}
            for shared in (without_index, dropped):
                with self.subTest(table=table, shared=shared):
                    with self.assertRaisesRegex(ValueError, f"tables of the collection search: {table}$"):
                        self.admit(released, shared)
                    self.assertFalse([text for text in self.statements if "_sqlx_migrations" in text])
        with self.assertRaisesRegex(ValueError, "collection search: all"):
            self.admit({}, released)

    def test_compose_starts_the_release_on_the_selected_database_only(self):
        text = (perf.ROOT / "docker-compose.performance.yml").read_text(encoding="utf-8")
        self.assertEqual(text.count("@db:3306/lilly_performance #"), 1)
        self.assertEqual(text.count("@db:3306/${PERF_RELEASE_DATABASE:-lilly_performance} #"), 1)

    def test_cpu_time_covers_the_database_and_only_the_measured_backend(self):
        stack = perf.Stack()
        try:
            with patch.object(stack, "compose", side_effect=["usage_usec 2000\nuser_usec 1\n", "usage_usec 500\n"]) as compose:
                self.assertEqual(stack.cpu_ms("release"), 2.5)
                self.assertEqual([call.args[4] for call in compose.call_args_list], ["db", "release"])
        finally:
            stack.directory.cleanup()


class StackTests(unittest.TestCase):
    def test_browser_check_is_sequential_and_checks_all_browsers_without_retries(self):
        stack = perf.Stack()
        try:
            with patch.object(stack, "compose", side_effect=["", "", "127.0.0.1:1234"]), \
                    patch.object(perf.subprocess, "run") as run:
                result = stack.browser_check("private-password")
                self.assertEqual(result["browsers"], ["chromium", "firefox", "webkit"])
                self.assertEqual(run.call_args.kwargs["env"]["PLAYWRIGHT_COLLECTION_TOTAL"], "10000")
                self.assertIn("--retries=0", run.call_args.args[0])
            with patch.object(stack, "compose", side_effect=["", "", "0.0.0.0:1234"]):
                with self.assertRaises(ValueError):
                    stack.browser_check("private-password")
        finally:
            stack.directory.cleanup()
    def test_start_checks_the_bound_address_and_empty_database(self):
        for address, count, valid in [("127.0.0.1:1234", "0", True),
                                      ("0.0.0.0:1234", "0", False), ("127.0.0.1:1234", "1", False)]:
            with self.subTest(address=address, count=count):
                stack = perf.Stack()
                try:
                    with patch.object(stack, "compose", side_effect=["", "", address]) as compose, \
                            patch.object(stack, "sql", return_value=count):
                        if valid:
                            stack.start()
                            self.assertEqual(stack.port, 1234)
                            self.assertIn("build", compose.call_args_list[0].args)
                        else:
                            with self.assertRaises(ValueError):
                                stack.start()
                finally:
                    stack.directory.cleanup()

    def test_revision_matched_prebuilt_image_skips_build_and_dirty_checkout_fails(self):
        for dirty, valid in [("", True), (" M source", False)]:
            stack = perf.Stack()
            try:
                with patch.object(perf, "command_output", side_effect=["sha", "sha", dirty]), \
                        patch.object(stack, "compose", side_effect=["", "127.0.0.1:1234"]) as compose, \
                        patch.object(stack, "sql", return_value="0"):
                    if valid:
                        stack.start(skip_build=True)
                        self.assertNotIn("build", compose.call_args_list[0].args)
                    else:
                        with self.assertRaises(ValueError):
                            stack.start(skip_build=True)
            finally:
                stack.directory.cleanup()

    def test_login_requires_a_cookie_and_closes_the_client(self):
        stack = perf.Stack()
        try:
            with patch.object(perf, "Client") as create:
                client = create.return_value
                client.cookie = "access_token=test"
                self.assertEqual(stack.login("password"), "access_token=test")
                client.request.assert_called_once()
                client.close.assert_called_once()
                client.cookie = ""
                with self.assertRaises(ValueError):
                    stack.login("password")
                self.assertEqual(client.close.call_count, 2)
        finally:
            stack.directory.cleanup()

    def test_seed_verifies_the_created_account_before_inserting_data(self):
        stack = perf.Stack()
        try:
            with patch.object(perf, "Client") as client, patch.object(stack, "sql") as sql, \
                    patch.object(stack, "validate_counts") as counts:
                request = client.return_value.request
                request.side_effect = [({"privacy_policy": {"version": "policy-of-the-release"}}, 1), ({}, 1)]
                stack.seed([], [], "password")
                self.assertEqual([call.args[0] for call in request.call_args_list],
                                 ["/api/v1/auth/options", "/api/v1/auth/register"])
                self.assertEqual(request.call_args.args[2]["privacy_policy_version"], "policy-of-the-release")
                self.assertIn("verification_token_expires_at=NULL", sql.call_args_list[0].args[0])
                counts.assert_called_once_with(0)
                client.return_value.close.assert_called_once()
        finally:
            stack.directory.cleanup()

    def test_query_capture_uses_the_executed_production_selects(self):
        query = "SELECT COUNT(*) FROM collection_entries ce WHERE ce.user_id=1"
        executed = json.dumps({"query_block": {"table": {"table_name": "ce", "r_rows": 1, "r_loops": 1}}})
        for queries, plans, valid in [([query, query], "\n".join([executed] * 4), True),
                                     ([], "", False), ([query + "; DROP TABLE t", query], "", False),
                                     (["UPDATE t SET x=1", query], "", False), ([query, query], "{}", False),
                                     # A table missing from SEARCH_TABLES would escape the schema comparison.
                                     ([query, "SELECT STRAIGHT_JOIN ce.id FROM collection_entries ce\n"
                                              "LEFT JOIN novel_ratings r ON r.novel_id=ce.issue_id"],
                                      "\n".join([executed] * 4), False),
                                     ([query, "SELECT STRAIGHT_JOIN ce.id FROM (SELECT 1) x JOIN collection_entries ce"],
                                      "\n".join([executed] * 4), True)]:
            with self.subTest(queries=queries, valid=valid):
                stack = perf.Stack()
                try:
                    with patch.object(perf.fixture, "scenarios", return_value=[("all", {})]), \
                            patch.object(perf, "Client") as client, \
                            patch.object(stack, "compose", side_effect=["", "", "127.0.0.1:1234"]) as compose, \
                            patch.object(stack, "sql", side_effect=["", "", json.dumps(queries), plans]):
                        client.return_value.request.return_value = (REFERENCE, 1)
                        if valid:
                            result = stack.plans("cookie", {"all": REFERENCE})
                            self.assertEqual([p["kind"] for p in result], ["count", "results"])
                            self.assertEqual(result[0]["sql"], query)
                            self.assertEqual(stack.port, 1234)
                            self.assertEqual(compose.call_args_list[0].args, ("restart", "backend"))
                            self.assertIn("--wait", compose.call_args_list[1].args)
                            client.assert_called_once_with(1234, "cookie")
                        else:
                            with self.assertRaises(ValueError):
                                stack.plans("cookie", {"all": REFERENCE})
                        client.return_value.close.assert_called_once()
                finally:
                    stack.directory.cleanup()

    def test_query_capture_stops_logging_when_backend_restart_fails(self):
        stack = perf.Stack()
        try:
            with patch.object(stack, "sql") as sql, patch.object(perf, "Client") as client, \
                    patch.object(stack, "compose", side_effect=subprocess.CalledProcessError(1, "restart")):
                with self.assertRaises(subprocess.CalledProcessError):
                    stack.plans("cookie", {})
                client.assert_not_called()
                self.assertIn("SET GLOBAL general_log=ON", sql.call_args_list[0].args[0])
                sql.assert_called_with("SET GLOBAL general_log=OFF;")
        finally:
            stack.directory.cleanup()

    def test_metadata_validates_resource_limits_and_records_actual_versions(self):
        for memory, valid in [(512 * 1024 * 1024, True), (1, False)]:
            stack = perf.Stack()
            try:
                values = [json.dumps(dict(image_id="db", cpu_limit=10**9, memory_limit_bytes=1024**3)),
                          json.dumps(dict(image_id="backend", cpu_limit=10**9, memory_limit_bytes=memory)),
                          '{"cpus":4}', '{"Server":{"Version":"test"}}']
                with patch.object(perf, "command_output", side_effect=values), \
                        patch.object(stack, "sql", return_value=f"MariaDB\t{256 * 1024**2}"), \
                        patch.object(stack, "compose", side_effect=["db-id", "backend-id", "model name : CPU fixture"]):
                    if valid:
                        result = stack.metadata()
                        self.assertEqual(result["cpu_model"], "CPU fixture")
                        self.assertEqual(result["docker_host"], {"cpus": 4})
                    else:
                        with self.assertRaises(ValueError):
                            stack.metadata()
            finally:
                stack.directory.cleanup()

    def test_stack_scopes_commands_and_cleanup_to_its_own_project(self):
        with patch.dict(perf.os.environ, {"PERF_DB_PASSWORD": "ambient-password"}):
            stack = perf.Stack()
        self.assertNotEqual(stack.environment["PERF_DB_PASSWORD"], "ambient-password")
        name = stack.directory.name
        try:
            self.assertTrue(stack.project.startswith("lilly-collection-perf-"))
            self.assertNotIn("--profile", stack.command)
            self.assertIn(str(perf.ROOT / "docker-compose.performance.yml"), stack.command)
            with patch.object(perf.subprocess, "run", return_value=MagicMock(stdout="ok")) as run:
                self.assertEqual(stack.sql("SELECT 1;"), "ok")
                self.assertEqual(run.call_args.kwargs["input"], "SELECT 1;")
                self.assertEqual(run.call_args.kwargs["env"], stack.environment)
                self.assertIn(stack.project, run.call_args.args[0])
                stack.close()
                self.assertIn("--volumes", run.call_args.args[0])
                self.assertEqual(run.call_args.args[0][len(stack.command):],
                                 ["--profile", "browser", "--profile", "release", "down", "--volumes", "--remove-orphans"])
        finally:
            stack.directory.cleanup()
        self.assertFalse(Path(name).exists())

    def test_counts_and_prebuilt_image_guards(self):
        stack = perf.Stack()
        try:
            with patch.object(stack, "sql", side_effect=["10000\t10000\t0\n", ""]) as sql:
                stack.validate_counts(0)
                self.assertIn("ANALYZE TABLE", sql.call_args.args[0])
            with patch.object(stack, "sql", return_value="110000\t10000\t0"):
                with self.assertRaises(ValueError):
                    stack.validate_counts(100000)
            with patch.object(perf, "command_output", side_effect=["old", "new"]):
                with self.assertRaises(ValueError):
                    stack.start(skip_build=True)
        finally:
            stack.directory.cleanup()

    def test_orchestration_failure_cleans_up_and_writes_safe_failure(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(perf, "Stack") as create, \
                patch.object(perf, "command_output", side_effect=["commit", "dirty"]):
            stack = create.return_value
            stack.start.side_effect = subprocess.TimeoutExpired("secret-command", 30)
            self.assertEqual(perf.run(Path(directory)), 1)
            stack.close.assert_called_once()
            report = json.loads((Path(directory) / "results.json").read_text())
            self.assertEqual(report["failure"], "TimeoutExpired")
            self.assertNotIn("secret-command", json.dumps(report))

    def test_complete_orchestration_checks_both_datasets_and_both_modes(self):
        plan = {"query_block": {"table": {"table_name": "ce", "r_rows": 10000, "r_loops": 1,
                                           "used_key_parts": ["user_id", "issue_id"]}}}
        plans = [dict(scenario="all", kind=kind,
                      analyze=paged_plan(plan) if kind == "results" else plan)
                 for kind in ("count", "results")]
        for browser_check in (False, True):
            with self.subTest(browser_check=browser_check), tempfile.TemporaryDirectory() as directory, \
                    patch.object(perf, "Stack") as create, \
                    patch.object(perf, "command_output", side_effect=["sha", ""]), \
                    patch.object(perf.fixture, "scenarios", return_value=[("all", {})]), \
                    patch.object(perf.time, "monotonic", side_effect=[0, 2001, 2002, 2003, 2004]), \
                    patch.object(perf, "measure", side_effect=lambda *args: {**valid_measurement(), "concurrency": args[4]}):
                stack = create.return_value
                stack.plans.return_value = plans
                stack.metadata.return_value = {}
                stack.browser_check.return_value = dict(status="passed")
                self.assertEqual(perf.run(Path(directory), browser_check=browser_check), 0)
                if browser_check:
                    stack.browser_check.assert_called_once()
                else:
                    stack.browser_check.assert_not_called()
                stack.validate_counts.assert_called_once_with(100000)
                self.assertEqual(stack.login.call_count, 3)
                stack.close.assert_called_once()
                report = json.loads((Path(directory) / "results.json").read_text())
                self.assertEqual(report["status"], "passed")
                self.assertTrue(report["started_at_utc"].endswith("+00:00"))
                self.assertGreaterEqual(report["finished_at_utc"], report["started_at_utc"])
                self.assertEqual(len(report["measurements"]), 4)
                self.assertNotIn("access_token", json.dumps(report))

    def test_cleanup_error_cannot_produce_success(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(perf, "Stack") as create, \
                patch.object(perf, "command_output", side_effect=["sha", ""]):
            stack = create.return_value
            stack.start.side_effect = ValueError("Startup failed")
            stack.close.side_effect = RuntimeError("cleanup failed")
            self.assertEqual(perf.run(Path(directory)), 1)
            report = json.loads((Path(directory) / "results.json").read_text())
            self.assertIn("Cleanup failed", report["failure"])

    def test_failure_before_stack_creation_still_has_a_report(self):
        with tempfile.TemporaryDirectory() as directory, \
                patch.object(perf, "command_output", side_effect=ValueError("Revision unavailable")):
            self.assertEqual(perf.run(Path(directory)), 1)
            report = json.loads((Path(directory) / "results.json").read_text())
            self.assertEqual(report["failure"], "Revision unavailable")

    def test_subprocess_diagnostics_redact_generated_credentials(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(perf, "Stack") as create, \
                patch.object(perf, "command_output", side_effect=["sha", ""]):
            stack = create.return_value
            stack.secret_values = {"private-password"}
            stack.start.side_effect = subprocess.CalledProcessError(1, "compose", stderr="error: private-password")
            self.assertEqual(perf.run(Path(directory)), 1)
            report = json.loads((Path(directory) / "results.json").read_text())
            self.assertEqual(report["failure_details"], "error: [redacted]")


if __name__ == "__main__":
    unittest.main()
