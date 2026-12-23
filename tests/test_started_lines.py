"""Once a bout's segment has begun, its stored odds are the closing line.

Bookmakers price a bout while it is being fought. On 2026-12-12 a mid-card pull
replaced Angela Hill's +238 with -3478, which would have cost anyone who called
that upset their underdog points.
"""
from datetime import datetime
from zoneinfo import ZoneInfo

import scrape

ET = ZoneInfo("America/New_York")
DATE = "2026-12-12"


def _bout(label, a, b, odds):
    return {"label": label, "odds": odds, "f1": {"name": a}, "f2": {"name": b}}


def _card():
    return [_bout("Main Event", "Diego Lopes", "Charles Oliveira", {"f1": 132, "f2": -160}),
            _bout("Prelim", "Ethyn Ewing", "Kyler Phillips", {"f1": -269, "f2": 215}),
            _bout("Early Prelim", "Angela Hill", "Shanelle Dyer", {"f1": -3478, "f2": 1067})]


def _was(*rows):
    return {frozenset([scrape.last_name(a), scrape.last_name(b)]):
            {"f1_name": a, "f2_name": b, "f1_odds": x, "f2_odds": y} for a, b, x, y in rows}


WAS = _was(("Diego Lopes", "Charles Oliveira", 128, -155), ("Ethyn Ewing", "Kyler Phillips", -275, 220),
           ("Angela Hill", "Shanelle Dyer", 238, -301))


def _hold(card, hh, mm, was=WAS, early="17:00", date=DATE):
    return scrape.hold_started_lines(card, was, date, "21:00", "19:00", early,
                                     datetime(2026, 12, 12, hh, mm, tzinfo=ET))


def test_only_the_segment_that_has_begun_is_held():
    card = _card()
    assert _hold(card, 18, 15) == 1
    assert card[2]["odds"] == {"f1": 238, "f2": -301}
    assert card[1]["odds"] == {"f1": -269, "f2": 215}, "prelims start at 7 PM: still taking the new line"
    assert card[0]["odds"] == {"f1": 132, "f2": -160}


def test_before_the_first_bell_every_new_line_is_taken():
    card = _card()
    assert _hold(card, 16, 59) == 0
    assert card[2]["odds"]["f1"] == -3478


def test_a_started_bout_with_no_line_stays_unpriced():
    card = _card()[2:]
    assert _hold(card, 17, 0, was={}) == 1
    assert card[0]["odds"] is None


def test_corners_flipped_since_the_last_run_keep_each_fighters_own_price():
    card = [_bout("Early Prelim", "Shanelle Dyer", "Angela Hill", {"f1": 1067, "f2": -3478})]
    _hold(card, 18, 15)
    assert card[0]["odds"] == {"f1": -301, "f2": 238}


def test_missing_clocks_fall_back_and_never_raise():
    card = _card()
    assert _hold(card, 20, 0, early="") == 2      # early prelims fall back to the 7 PM prelim clock
    assert scrape.hold_started_lines(_card(), WAS, DATE, "", "", "", datetime(2026, 12, 12, 23, tzinfo=ET)) == 0


def test_the_build_loop_calls_it_after_the_clocks_are_final():
    src = open(scrape.__file__, encoding="utf-8").read()
    build = src[src.index('print("Building events from Wikipedia...'):]
    assert build.index("apply_official_times(") < build.index("hold_started_lines(") < build.index("new_events.append(")


# --- two fighters, one surname ------------------------------------------------

def _feed(h, a, x, y):
    return {tuple(sorted([h.lower(), a.lower()])): {"f1_name": h, "f2_name": a, "f1_odds": x, "f2_odds": y, "source": "t"}}


def test_same_surname_odds_follow_the_fighter_whichever_side_the_feed_lists():
    for feed in (_feed("Yana Santos", "Luana Santos", 228, -290), _feed("Luana Santos", "Yana Santos", -290, 228)):
        assert scrape.get_odds(feed, "Yana Santos", "Luana Santos") == {"f1": 228, "f2": -290}
        assert scrape.get_odds(feed, "Luana Santos", "Yana Santos") == {"f1": -290, "f2": 228}


def test_same_surname_kept_line_follows_the_fighter_when_corners_flip():
    was = _was(("Yana Santos", "Luana Santos", 228, -290))
    assert scrape.get_odds_with_fallback({}, was, "Luana Santos", "Yana Santos") == {"f1": -290, "f2": 228}
    assert scrape.get_odds_with_fallback({}, was, "Yana Santos", "Luana Santos") == {"f1": 228, "f2": -290}
