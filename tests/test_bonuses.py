"""Bonus Pick: the night's bonus winners, read off the event page.

The page samples keep the wording and markup of real 2026 pages; the fighters
are made up.
"""
import copy
from datetime import datetime, timedelta, timezone

import pytest

import datafile
import scrape

DATE = "2027-01-16"
NIGHT = datetime(2027, 1, 17, 6, 0, tzinfo=timezone.utc)
CARD = [("Ann Alpha", "Bea Bravo"), ("Carl Díaz-Cruz", "Dan Rodriguez"), ("Eli Rodriguez", "Finn O'Fox")]


def _page(*lines, heading="== Bonus awards =="):
    return "\n".join([
        "Intro.", "==Results==", "* '''Not a bonus: Ann Alpha'''", heading,
        "The following fighters received $100,000 bonuses. The other finishes received $25,000 additional bonuses."
        "<ref>{{Cite web|url=https://example.com/x|title=Bonuses: Bea Bravo, Finn O'Fox}}</ref>",
        *lines, "", "== See also ==", "*'''Performance of the Night: Bea Bravo'''"])


def _doc(date=DATE, fotn=None):
    side = lambda n: '{n:"%s",r:"1-0-0",rk:"",s:null}' % scrape.asc(n)
    bouts = ",\n".join(
        '      {lbl:"Main Card",wc:"Lightweight",title:false,rematch:false,odds:null,winner:"%s",'
        'method:"Decision",round:3,state:"post",f1:%s,f2:%s}' % (scrape.asc(a), side(a), side(b)) for a, b in CARD)
    line = f"    fotn:{fotn},\n" if fotn else ""
    return datafile.loads(
        'var GENERATED_AT="x";\nvar RESULTS_ARCHIVE={};\nvar EVENTS=[\n  {\n    name:"UFC 999: Alpha vs. Bravo",\n'
        f'    date:"{date}",\n    venue:"Hall",\n    loc:"Town",\n{line}    fights:[\n{bouts}\n    ]\n  }}\n];\n')


def _run(monkeypatch, doc, page, now=NIGHT):
    monkeypatch.setattr(scrape, "fetch_event_wikitext", lambda *a, **k: page)
    monkeypatch.setattr(scrape, "_espn_scoreboard", lambda *a, **k: None)
    monkeypatch.setattr(scrape, "parse_espn_results", lambda *a, **k: [])
    monkeypatch.setattr(scrape.time, "sleep", lambda *_: None)
    changed, results = scrape.step_inject_results(doc, now)
    assert results == []          # never a result push
    return changed, doc["EVENTS"][0].get("fotn")


def test_parse_bonuses_reads_both_lines_however_they_are_bolded():
    p = scrape.parse_bonuses
    assert p(_page("*'''Fight of the Night: Ann Alpha vs. Bea Bravo'''",
                   "*'''Performance of the Night: Dan Rodriguez''' and '''Finn O'Fox'''")) == \
        ["Ann Alpha", "Bea Bravo", "Dan Rodriguez", "Finn O'Fox"]
    assert p(_page("*'''Fight of the Night:''' No bonus awarded.",
                   "*'''Performance of the Night: Ann Alpha''', '''\tCarl Díaz-Cruz''', '''[[Eli Rodriguez (fighter)|Eli Rodriguez]]''', and '''Finn O'Fox'''",
                   heading="==Bonus awards==")) == ["Ann Alpha", "Carl Diaz-Cruz", "Eli Rodriguez", "Finn O'Fox"]
    # A name on both lines counts once; a sponsor's one-off award doesn't count.
    assert p(_page("* '''Fight of the Night:''' '''Ann Alpha vs. Bea Bravo'''", "* '''Performance of the Night:''' '''Ann Alpha'''",
                   "* '''\"One-off Bonus\": Finn O'Fox'''")) == ["Ann Alpha", "Bea Bravo"]


def test_parse_bonuses_finds_nothing_before_they_are_posted():
    assert scrape.parse_bonuses("") == []
    assert scrape.parse_bonuses("== Results ==\n*'''Performance of the Night: Ann Alpha'''\n") == []
    assert scrape.parse_bonuses(_page()) == []
    assert scrape.parse_bonuses(_page("*'''Fight of the Night:'''", "*'''Performance of the Night:'''")) == []


def test_winners_arrive_late_then_stay(monkeypatch):
    doc = _doc()
    assert _run(monkeypatch, doc, _page()) == (0, None)
    late = _page("*'''Fight of the Night: Ann Alpha vs. Bea Bravo'''", "*'''Performance of the Night: Carl Díaz-Cruz'''")
    # Ten days on, past the results window, a card with none is still asked.
    assert _run(monkeypatch, doc, late, NIGHT + timedelta(days=10)) == (1, ["Ann Alpha", "Bea Bravo", "Carl Diaz-Cruz"])
    # Survives the file, then nothing more to do, and an emptied page clears nothing.
    doc = datafile.loads(datafile.dumps(doc))
    assert _run(monkeypatch, doc, late)[0] == 0
    assert _run(monkeypatch, doc, _page())[1] == ["Ann Alpha", "Bea Bravo", "Carl Diaz-Cruz"]
    # A correction on the page replaces them.
    assert _run(monkeypatch, doc, _page("*'''Performance of the Night: Finn O'Fox'''")) == (1, ["Finn O'Fox"])


def test_no_page_is_asked_after_two_weeks(monkeypatch):
    def boom(*a, **k):
        raise AssertionError("fetched")
    monkeypatch.setattr(scrape, "fetch_event_wikitext", boom)
    assert scrape.step_inject_results(_doc(), NIGHT + timedelta(days=15)) == (0, [])


def test_a_card_before_the_pick_paid_is_never_filled(monkeypatch):
    page = _page("*'''Performance of the Night: Ann Alpha'''")
    now = datetime(2027, 1, 10, 6, 0, tzinfo=timezone.utc)
    assert _run(monkeypatch, _doc("2027-01-09"), page, now) == (0, None)


def test_a_shared_surname_needs_the_full_name(capsys):
    ev = _doc()["EVENTS"][0]
    assert scrape.inject_bonuses(ev, ["Rodriguez", "Nobody Here"]) == 0 and "fotn" not in ev
    err = capsys.readouterr().err
    assert "more than one fighter" in err and "not on" in err
    # In full it is certain, and a longer form of one name still finds its fighter.
    assert scrape.inject_bonuses(ev, ["Eli Rodriguez", "Ann Marie Alpha", "Nobody Here"]) == 1
    assert ev["fotn"] == ["Eli Rodriguez", "Ann Alpha"]
    assert scrape.inject_bonuses(ev, [f"Name {i}" for i in range(9)]) == 0


def test_the_archive_keeps_them():
    doc = _doc(fotn='["Ann Alpha"]')
    scrape.update_results_archive(doc, NIGHT + timedelta(days=2))
    assert doc["RESULTS_ARCHIVE"][DATE]["fotn"] == ["Ann Alpha"]
    plain = _doc()
    scrape.update_results_archive(plain, NIGHT + timedelta(days=2))
    assert "fotn" not in plain["RESULTS_ARCHIVE"][DATE]


def test_data_js_refuses_anything_but_a_list_of_names():
    for bad in (["Ann Alpha", 3], [""], "Ann Alpha"):
        doc = copy.deepcopy(_doc())
        doc["EVENTS"][0]["fotn"] = bad
        with pytest.raises(datafile.DataError):
            datafile.checked_dump_files(doc)
