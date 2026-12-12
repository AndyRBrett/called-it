"""adopt_linked_stats: a renamed card fighter keeps the stats cached under his
other name (UFC 335, Roque Conceicao / Roque Conceicao Jr.)."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import scrape  # noqa: E402

JR = {"rec": "12-3-0", "ht": "5' 5\"", "rch": "68\"", "stn": "Orthodox", "dob": "Oct 27, 1999",
      "form": [{"m": "Sub", "r": "W"}], "opp": ["Alexander Chavez"], "slpm": 4.81, "acc": 50,
      "url": "http://www.ufcstats.com/fighter-details/x", "fetch_failed": "2026-12-12T07:10:38+00:00",
      "fail_src": "wikipedia", "fetched_at": "2026-11-24T20:05:37+00:00"}
FAILED = {"fetch_failed": "2026-12-12T15:20:19+00:00", "fail_src": "wikipedia"}


def test_same_espn_id_fills_the_empty_card_name():
    cache = {"Roque Conceicao": dict(FAILED), "Roque Conceicao Jr.": dict(JR)}
    ids = {"Roque Conceicao": "5310567", "Roque Conceicao Jr.": "5310567"}
    got = scrape.adopt_linked_stats(cache, ["Roque Conceicao", "Nilson Rojas"], ids, {})
    assert got == [("Roque Conceicao", "Roque Conceicao Jr.")]
    e = cache["Roque Conceicao"]
    assert e["rec"] == "12-3-0" and e["rch"] == "68\"" and e["form"] and e["slpm"] == 4.81
    # His own failure stamp stays, not the other name's.
    assert e["fetch_failed"] == FAILED["fetch_failed"]
    # A copy, not the same object.
    e["form"].append({"m": "Dec", "r": "W"})
    assert len(cache["Roque Conceicao Jr."]["form"]) == 1


def test_a_missing_entry_is_filled_too():
    cache = {"Roque Conceicao Jr.": dict(JR)}
    ids = {"Roque Conceicao": "1", "Roque Conceicao Jr.": "1"}
    scrape.adopt_linked_stats(cache, ["Roque Conceicao"], ids, {})
    assert cache["Roque Conceicao"]["rec"] == "12-3-0"
    assert "fetch_failed" not in cache["Roque Conceicao"]


def test_an_alias_links_the_names():
    cache = {"Nicolle Caliari": {}, "Nicole Caliari": {"rec": "9-4-0", "form": []}}
    got = scrape.adopt_linked_stats(cache, ["Nicolle Caliari"], {}, {"Nicole Caliari": "Nicolle Caliari"})
    assert got and cache["Nicolle Caliari"]["rec"] == "9-4-0"


def test_names_alike_but_different_espn_ids_stay_apart():
    # A father and son, or two namesakes: shared tokens alone never link them.
    cache = {"Roque Conceicao": dict(FAILED), "Roque Conceicao Jr.": dict(JR)}
    ids = {"Roque Conceicao": "1", "Roque Conceicao Jr.": "2"}
    assert scrape.adopt_linked_stats(cache, ["Roque Conceicao"], ids, {}) == []
    assert "rec" not in cache["Roque Conceicao"]


def test_no_espn_id_means_no_link():
    cache = {"Roque Conceicao": dict(FAILED), "Roque Conceicao Jr.": dict(JR)}
    assert scrape.adopt_linked_stats(cache, ["Roque Conceicao"], {"Roque Conceicao Jr.": "1"}, {}) == []


def test_an_entry_with_its_own_data_is_never_replaced():
    mine = {"rec": "9-1-0", "form": [{"m": "TKO", "r": "L"}]}
    cache = {"A B": dict(mine), "A B Jr.": dict(JR)}
    assert scrape.adopt_linked_stats(cache, ["A B"], {"A B": "1", "A B Jr.": "1"}, {}) == []
    assert cache["A B"] == mine


def test_an_empty_source_gives_nothing():
    cache = {"A B": {}, "A B Jr.": dict(FAILED)}
    assert scrape.adopt_linked_stats(cache, ["A B"], {"A B": "1", "A B Jr.": "1"}, {}) == []
