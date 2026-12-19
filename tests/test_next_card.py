"""next-card.json: the iPhone widget's feed, built from data.js at deploy time
(scripts/site_files.py). It lists the next unfinished cards with their main
event by surname and their bells in UTC, names no promotion, and a data.js it
can't read never fails the deploy."""
import importlib.util
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("site_files", ROOT / "scripts" / "site_files.py")
site_files = importlib.util.module_from_spec(spec)
spec.loader.exec_module(site_files)


def bout(a, b, label="", winner="", state="pre", title=False):
    return {"label": label, "title": title, "winner": winner, "state": state,
            "f1": {"name": a}, "f2": {"name": b}}


def card(date, fights, time="22:00", prelim=None, early=None, name="UFC Fight Night: X vs. Y"):
    ev = {"name": name, "date": date, "time": time, "fights": fights}
    if prelim:
        ev["prelimTime"] = prelim
    if early:
        ev["earlyPrelimTime"] = early
    return ev


NOW = datetime(2027, 1, 10, 12, tzinfo=timezone.utc)


def test_lists_unfinished_cards_soonest_first_with_utc_bells():
    doc = {"EVENTS": [
        card("2027-01-23", [bout("Tom Brady", "Gabriel Bonfim", "Main Event")], time="20:00", prelim="17:00"),
        card("2027-01-16", [bout("Yair Rodríguez", "Steve Garcia", "Main Event"), bout("A B", "C D")], time="20:00", prelim="17:00"),
        card("2027-01-30", [bout("Jim Kape", "Joshua Van", "Main Event", title=True)], time="21:00", prelim="19:00", early="17:00"),
        card("2027-02-06", [bout("E F", "G H", "Main Event")]),
    ]}
    got = site_files.next_cards(doc, NOW)
    assert [c["date"] for c in got] == ["2027-01-16", "2027-01-23", "2027-01-30"]  # capped at 3
    assert got[0]["main"] == "Rodríguez vs. Garcia" and got[0]["bouts"] == 2
    assert got[0]["mainCard"] == "2027-01-17T01:00:00Z" and got[0]["first"] == "2027-01-16T22:00:00Z"
    assert got[2]["title"] is True and got[2]["first"] == "2027-01-30T22:00:00Z"


def test_eastern_offset_follows_the_cards_date():
    doc = {"EVENTS": [card("2027-07-10", [bout("A B", "C D", "Main Event")], time="22:00")]}
    assert site_files.next_cards(doc, NOW)[0]["mainCard"] == "2027-07-11T02:00:00Z"  # EDT, -4


def test_skips_finished_and_long_past_cards_keeps_tonights():
    done = card("2027-01-09", [bout("A B", "C D", "Main Event", winner="A B")])
    nc = card("2027-01-09", [bout("E F", "G H", "Main Event", state="post")])
    tonight = card("2027-01-09", [bout("I J", "K L", "Main Event"), bout("M N", "O P", winner="M N")], time="22:00")
    old = card("2027-01-02", [bout("Q R", "S T", "Main Event")])
    mid_card = datetime(2027, 1, 10, 4, tzinfo=timezone.utc)  # 23:00 ET on the 9th
    got = site_files.next_cards({"EVENTS": [done, nc, tonight, old]}, mid_card)
    assert [c["main"] for c in got] == ["J vs. L"]
    # Eight hours after its main card it drops off.
    got = site_files.next_cards({"EVENTS": [tonight]}, datetime(2027, 1, 10, 11, 30, tzinfo=timezone.utc))
    assert got == []


def test_names_no_promotion():
    doc = {"EVENTS": [card("2027-01-16", [bout("Yair Rodriguez", "Steve Garcia", "Main Event")], name="UFC 400: Rodriguez vs. Garcia")]}
    text = json.dumps(site_files.next_cards(doc, NOW))
    assert "UFC" not in text and "name" not in json.loads(text)[0]


def test_unreadable_data_never_fails_the_build(tmp_path, capsys):
    (tmp_path / "data.js").write_text("this is not data.js", encoding="utf-8")
    out = tmp_path / "site"
    out.mkdir()
    assert site_files.write_next_card(out, root=tmp_path, now=NOW) is None
    assert not (out / site_files.NEXT_CARD).exists()
    assert "not built" in capsys.readouterr().err


def test_built_from_the_real_data_js(tmp_path):
    out = tmp_path / "site"
    out.mkdir()
    path = site_files.write_next_card(out, now=NOW)
    data = json.loads(path.read_text(encoding="utf-8"))
    assert data["v"] == 1 and isinstance(data["cards"], list)
    for c in data["cards"]:
        assert set(c) == {"date", "main", "title", "bouts", "first", "mainCard"}
        assert c["first"] <= c["mainCard"]


def test_the_build_script_writes_it():
    assert "write_next_card(out)" in (ROOT / "scripts" / "site_files.py").read_text(encoding="utf-8")


if __name__ == "__main__":
    sys.exit(__import__("pytest").main([__file__, "-q"]))
