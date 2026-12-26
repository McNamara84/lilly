"""Keep documentation links, documented commands, and the delivery pipeline consistent."""

import json
from pathlib import Path
import re
import subprocess
import unittest
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[2]
WORKFLOWS = ROOT / ".github/workflows"
FENCE = re.compile(r"^(```|~~~).*?^\1", re.MULTILINE | re.DOTALL)


def read(path):
    return path.read_text(encoding="utf-8")


def documents():
    listed = subprocess.run(
        ["git", "ls-files", "--cached", "--others", "--exclude-standard", "*.md"],
        cwd=ROOT, stdout=subprocess.PIPE, check=True,
    ).stdout.decode("utf-8")
    return [ROOT / name for name in listed.splitlines() if (ROOT / name).is_file()]


def anchors(markdown):
    """Return GitHub's heading anchors, including the suffixes of repeated headings."""
    found = set()
    for heading in re.findall(r"^#{1,6}\s+(.+?)\s*#*$", FENCE.sub("", markdown), re.MULTILINE):
        text = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", heading).lower()
        slug = re.sub(r"[^\w\- ]", "", text).replace(" ", "-")
        unique, count = slug, 0
        while unique in found:
            count += 1
            unique = f"{slug}-{count}"
        found.add(unique)
    return found


def broken_links(document):
    markdown = read(document)
    prose = re.sub(r"`[^`\n]*`", "", FENCE.sub("", markdown))
    for target in re.findall(r"\]\(<?([^)\s>]+)>?\)", prose):
        if re.match(r"[a-z][a-z0-9+.-]*:", target):
            continue
        name, _, anchor = target.partition("#")
        linked = (document.parent / unquote(name)).resolve() if name else document
        if not linked.exists():
            yield target
        elif anchor and linked.suffix == ".md" and unquote(anchor) not in anchors(read(linked)):
            yield target


def jobs(workflow):
    """Map each job name to its indented block; sufficient for our workflow style."""
    body = read(WORKFLOWS / workflow).split("\njobs:\n", 1)[1]
    parts = re.split(r"^  ([a-z0-9-]+):\n", body, flags=re.MULTILINE)
    return dict(zip(parts[1::2], parts[2::2]))


def needs(job):
    block = re.search(r"^    needs:(.*)\n((?:      - .+\n)*)", job, re.MULTILINE)
    if not block:
        return set()
    return set(re.findall(r"[a-z0-9-]+", block[1])) | set(re.findall(r"- ([a-z0-9-]+)", block[2]))


class DocumentationTests(unittest.TestCase):
    def test_relative_links_and_anchors_exist(self):
        for document in documents():
            with self.subTest(document=document.relative_to(ROOT).as_posix()):
                self.assertEqual(list(broken_links(document)), [])

    def test_anchors_follow_github_rules(self):
        markdown = "# CI/CD\n## Größe & Form\n## Same\n## Same\n```\n# code\n```\n## [Link](x.md) `a_b`\n"
        self.assertEqual(anchors(markdown), {"cicd", "größe--form", "same", "same-1", "link-a_b"})

    def test_documented_npm_scripts_and_python_scripts_exist(self):
        scripts = json.loads(read(ROOT / "frontend/package.json"))["scripts"]
        for document in documents():
            markdown = read(document)
            with self.subTest(document=document.relative_to(ROOT).as_posix()):
                self.assertEqual(set(re.findall(r"\bnpm run ([\w:-]+)", markdown)) - set(scripts), set())
                missing = [name for name in re.findall(r"\bpython3? (scripts/[\w./-]+\.py)", markdown)
                           if not (ROOT / name).is_file()]
                self.assertEqual(missing, [])


class PipelineTests(unittest.TestCase):
    def test_single_status_check_covers_every_pull_request_job(self):
        pipeline = jobs("ci.yml")
        result = pipeline.pop("ci-result")
        self.assertEqual(needs(result), set(pipeline))
        self.assertIn("if: always()", result)

    def test_publication_and_deployment_wait_for_all_checks_on_main(self):
        pipeline = jobs("main.yml")
        build, deploy = pipeline.pop("build-images"), pipeline.pop("deploy")
        self.assertEqual(needs(build), set(pipeline))
        self.assertEqual(needs(deploy), {"build-images"})
        for job in (build, deploy):
            self.assertIn("    if: github.ref == 'refs/heads/main'\n", job)

    def test_pull_requests_and_main_run_the_same_checks(self):
        shared = set(jobs("ci.yml")) - {"ci-result"}
        self.assertEqual(shared, set(jobs("main.yml")) - {"build-images", "deploy"})
        for name in ("frontend-lint", "frontend-test", "frontend-build", "backend-lint", "backend-test"):
            with self.subTest(job=name):
                self.assertEqual(jobs("ci.yml")[name].rstrip(), jobs("main.yml")[name].rstrip())

    def test_coverage_floors_are_enforced(self):
        self.assertIn("--fail-under-lines 70", read(ROOT / ".cargo/config.toml"))
        self.assertRegex(read(ROOT / "frontend/vitest.config.ts"),
                         r"thresholds: \{ statements: 70, branches: 70, functions: 70, lines: 70 \}")
        self.assertIn("cargo coverage", jobs("ci.yml")["backend-test"])
        self.assertIn("npm run test:coverage", jobs("ci.yml")["frontend-test"])

    def test_actions_are_pinned_to_commits(self):
        for workflow in sorted(WORKFLOWS.glob("*.yml")):
            with self.subTest(workflow=workflow.name):
                actions = re.findall(r"uses: ([^\s#]+)", read(workflow))
                unpinned = [action for action in actions
                            if not action.startswith("./") and not re.search(r"@[0-9a-f]{40}$", action)]
                self.assertEqual(unpinned, [])


if __name__ == "__main__":
    unittest.main()
