"""What GitHub Pages publishes: the site, not the repository.

pages.yml used to upload the whole checkout (`path: .`), so every deploy (every
~5 minutes on fight night) shipped ~43 MB: 15 MB of source art the site never
references, the test suite and its fixtures, the iOS shell, the Python, the
5.5 MB append-only odds log, the scraper's state files. The site itself is
~16 MB, nearly all of it the Lab's card art and the theme sounds.

Every top-level path in the repository is classified here, SITE or NOT_SITE,
and tests/test_site_files.py fails on one that is neither: a new page, icon or
data file has to be placed on purpose, so it can never silently go missing
from production (the failure an allow-list invites), and nothing new is
published by default either (the failure the old `path: .` had). The same test
scans what the pages, the Lab and the service worker reference and checks each
one is published.

    python3 scripts/site_files.py OUT_DIR    copy the site into OUT_DIR
"""
import json
import re
import shutil
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent

# Published. A directory ships whole: sounds/ names its files at runtime
# (sounds/season-<month>.mp3), lab/ holds the Lab's modules and card art,
# season-art/ the 2027 season badges, Hall trophy,
# sim-art/ the Fight Sim badge, landing/ the opening screen's stickers.
SITE = {
    # pages
    "index.html", "lab.html", "privacy.html", "terms.html", "support.html",
    # the app's scripts and its service worker
    "sw.js", "scoring.js", "kernel.js", "results.js", "spoiler.js",
    # data the app, the Lab or the service worker fetch from Pages
    "data.js", "fighter-stats.js", "intel.json", "odds-series.json",
    "events-extra.json", "overseer-status.json",
    # install / icons
    "manifest.json", "icon-192-v5.png", "icon-512-v5.png", "apple-touch-icon-180-v2.png", "share-card-1.jpg",
    # assets
    "fonts", "sounds", "lab", "season-art", "sim-art", "landing",
}

# Not published, each for a reason. Server functions read the committed files
# from raw.githubusercontent (CLAUDE.md), never from Pages, so nothing here is
# fetched from the site.
NOT_SITE = {
    # repository / tooling
    ".github", ".gitignore", ".gitleaks.toml", ".gitleaksignore", ".nvmrc",
    "package.json", "package-lock.json", "eslint.config.mjs", "ruff.toml", "build.mjs",
    "requirements.in", "requirements.txt", "requirements-dev.in", "requirements-dev.txt",
    "scripts", "tests",
    # docs
    "CLAUDE.md", "NOTIFICATIONS.md", "README.md", "SECURITY.md", "TODO.md", "docs",
    # source art and design references the site never loads (15 MB)
    "art", "design",
    # other runtimes: the iOS shell, the MCP server, the edge functions
    "native", "fightbot", "supabase",
    # the scraper and its own state (read from the repo, not the site)
    "scrape.py", "datafile.py", "health.py", "write_status.py", "odds_series.py",
    "intel.py", "extra.py", "official_times.py", "alert_calibration.py",
    "odds-snapshots.jsonl", "odds-state.json", "odds-alert-state.json", "odds-lines.json", "stats-state.json",
    "intel-state.json", "extra-state.json", "events-extra.candidate.json",
    "official-times.json", "rematch-cache.json", "pending-pushes.json", "health-report.json",
}


# The iPhone app's Home Screen widget (native/ios/App/CalledItWidget) reads
# this small file from Pages instead of data.js: a few upcoming cards, their
# main event by surname and their bells as UTC instants. It is built here from
# the data.js being published, so it is never committed and never stale
# against the site. No promotion name goes in it (the brand rule in
# docs/APP-STORE-PLAN.md): the widget shows the main event, not the card title.
NEXT_CARD = "next-card.json"
NEXT_CARD_MAX = 3
_ET = ZoneInfo("America/New_York")


def _surname(name):
    parts = str(name or "").split()
    return parts[-1] if parts else ""


def _et_instant(date, hhmm):
    """'2027-01-16' + '20:00' Eastern -> UTC ISO string, or None."""
    try:
        h, m = (int(x) for x in str(hhmm).split(":")[:2])
        local = datetime.strptime(date, "%Y-%m-%d").replace(hour=h, minute=m, tzinfo=_ET)
    except (TypeError, ValueError):
        return None
    return local.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _decided(f):
    return bool(f.get("winner")) or f.get("state") == "post"


def next_cards(doc, now=None):
    """The next unfinished cards in `doc` (data.js read by datafile), soonest first."""
    now = now or datetime.now(timezone.utc)
    out = []
    for ev in sorted(doc.get("EVENTS") or [], key=lambda e: e.get("date") or ""):
        fights = ev.get("fights") or []
        if not fights or all(_decided(f) for f in fights):
            continue
        main = _et_instant(ev.get("date"), ev.get("time") or "22:00")
        if not main:
            continue
        clocks = [c for c in (ev.get("earlyPrelimTime"), ev.get("prelimTime"), ev.get("time")) if c]
        firsts = [t for t in (_et_instant(ev["date"], c) for c in clocks) if t]
        first = min(firsts) if firsts else main
        # A card stays listed through its own night: until 8 hours after its main card.
        if datetime.strptime(main, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc) + timedelta(hours=8) < now:
            continue
        top = next((f for f in fights if f.get("label") == "Main Event"), fights[0])
        a, b = _surname((top.get("f1") or {}).get("name")), _surname((top.get("f2") or {}).get("name"))
        if not a or not b:
            continue
        out.append({
            "date": ev["date"],
            "main": f"{a} vs. {b}",
            "title": bool(top.get("title")),
            "bouts": len(fights),
            "first": first,
            "mainCard": main,
        })
        if len(out) >= NEXT_CARD_MAX:
            break
    return out


def write_next_card(out, root=ROOT, now=None):
    """Write NEXT_CARD into the built site. A data.js it can't read leaves the
    file out (the widget then says it has nothing yet) and never fails the deploy."""
    try:
        sys.path.insert(0, str(root))
        import datafile
        doc = datafile.loads((Path(root) / "data.js").read_text(encoding="utf-8"))
        cards = next_cards(doc, now)
    except Exception as e:  # noqa: BLE001 - the widget's feed never blocks a deploy
        print(f"::warning::site: {NEXT_CARD} not built: {e}", file=sys.stderr)
        return None
    path = Path(out) / NEXT_CARD
    path.write_text(json.dumps({"v": 1, "cards": cards}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    return path


# The pages carry their reasoning in comments: a third of what a phone downloads
# to open the app, on every open after a deploy. The published copy leaves them
# out. Nothing is renamed, joined or reordered, and every line keeps its number,
# so an error report still points at the right line of the committed file.
SLIM = ("index.html", "lab.html", "scoring.js", "kernel.js", "results.js", "spoiler.js", "sw.js")


def _slim_js(js):
    """Drop whole-line // comments and indentation. A template literal (or a
    string continued with a backslash) that spans lines could hold either as
    text, so a script with one is left exactly as it is."""
    lines = js.split("\n")
    code = [ln for ln in lines if not ln.lstrip().startswith("//")]
    if any(ln.count("`") % 2 or ln.rstrip().endswith("\\") for ln in code):
        return js
    # A comment line that opens or closes a /* */ block is not ours to judge.
    return "\n".join("" if ln.lstrip().startswith("//") and "/*" not in ln and "*/" not in ln else ln.strip(" \t") if ln else ln
                     for ln in lines)


def _slim_css(css):
    return css if re.search(r"""["'][^"'\n]*/\*""", css) else re.sub(r"/\*.*?\*/", lambda m: "\n" * m[0].count("\n"), css, flags=re.S)


def _slim_html(html):
    return re.sub(r"<!--.*?-->", lambda m: "\n" * m[0].count("\n"), html, flags=re.S)


def slim(name, text):
    if name.endswith(".js"):
        return _slim_js(text)
    parts = re.split(r"(<script\b[^>]*>.*?</script>|<style\b[^>]*>.*?</style>)", text, flags=re.S)
    for i, part in enumerate(parts):
        if i % 2 == 0:
            parts[i] = _slim_html(part)
            continue
        head, body, tail = re.fullmatch(r"(<[^>]*>)(.*)(</\w+>)", part, flags=re.S).groups()
        parts[i] = head + (_slim_css if part.startswith("<style") else _slim_js)(body) + tail
    return "".join(parts)


def copy_site(out):
    out = Path(out)
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)
    for name in sorted(SITE):
        src = ROOT / name
        if not src.exists():
            # A data file can be absent on a fresh checkout; a page or script cannot.
            if name.endswith((".json", ".js")) and name not in {"sw.js", "scoring.js", "kernel.js", "results.js", "spoiler.js"}:
                print(f"site: {name} absent, skipped", file=sys.stderr)
                continue
            raise SystemExit(f"site: required {name} is missing")
        if src.is_dir():
            shutil.copytree(src, out / name, ignore=shutil.ignore_patterns("__pycache__", ".DS_Store"))
        else:
            shutil.copy2(src, out / name)
    for name in SLIM:
        path = out / name
        path.write_text(slim(name, path.read_text(encoding="utf-8")), encoding="utf-8")
    return out


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("usage: site_files.py OUT_DIR")
    out = copy_site(sys.argv[1])
    write_next_card(out)
    total = sum(p.stat().st_size for p in out.rglob("*") if p.is_file())
    print(f"site: {sum(1 for p in out.rglob('*') if p.is_file())} files, {total / 1e6:.1f} MB -> {out}")
