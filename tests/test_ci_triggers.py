"""One run per push: a branch with an open PR must not run the checks twice."""
import json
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


def test_every_npm_script_name_is_used_once():
    """JSON keeps the last of two keys with one name, so the first never runs:
    the card recap's test was skipped that way once the room recap took its name."""
    names = []
    json.loads((WF.parent.parent / "package.json").read_text(),
               object_pairs_hook=lambda pairs: names.append([k for k, _ in pairs]) or dict(pairs))
    for keys in names:
        assert len(keys) == len(set(keys)), [k for k in keys if keys.count(k) > 1]
