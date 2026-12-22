"""One run per push: a branch with an open PR must not run the checks twice."""
import re
from pathlib import Path

WF = Path(__file__).resolve().parent.parent / ".github" / "workflows"


def _on(name: str) -> str:
    """The workflow's `on:` block, without comments."""
    text = re.sub(r"(?m)^\s*#.*\n", "", (WF / name).read_text())
    return re.search(r"(?m)^on:\n((?:[ \t]+.*\n|\n)+)", text).group(1)


def test_ci_runs_on_pull_requests_and_on_main_only():
    on = _on("ci.yml")
    assert re.search(r"(?m)^  pull_request:\s*$", on), "every PR must run the full suite"
    # main keeps its push run: deploy_scope.base_passed looks it up by commit.
    assert re.search(r"(?m)^  push:\n    branches: \[main\]\s*$", on), (
        "push on every branch runs a PR's checks twice and emails each failure twice")


def test_secret_scan_covers_every_push_and_forks_once():
    text = (WF / "secret-scan.yml").read_text()
    on = _on("secret-scan.yml")
    assert re.search(r"(?m)^  push:\n(?!    )", on), "every branch is public, so every push is scanned"
    assert re.search(r"(?m)^  pull_request:", on), "a fork's commits are only seen through its PR"
    assert ("if: github.event_name == 'push' || "
            "github.event.pull_request.head.repo.full_name != github.repository") in text
