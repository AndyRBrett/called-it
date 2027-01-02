"""extra.py — non-UFC cards for the Hub, built from Wikipedia in shadow mode.

The fixtures are shaped like the UFC wikitext scrape.py already parses (the
same {{MMAevent bout}} template and events-list table), since PFL articles use
the same templates. What these tests hold is the part that must be right
regardless of layout details: the window, the refusal to publish a stub, never
dropping a card on a failed fetch, the cadence gate, and shadow mode leaving
the live file alone.
"""
import json
from datetime import datetime, timedelta, timezone


import extra

NOW = datetime(2026, 9, 24, 12, 0, tzinfo=timezone.utc)

LIST = """
== Scheduled events ==
{| class="wikitable"
! Event !! Date !! Venue !! Location
|-
| [[PFL Chicago|PFL Chicago: Carmouche vs. Bishop]] || {{dts|2026|10|16}} || Wintrust Arena || Chicago, Illinois, U.S.
|-
| PFL Africa: Morocco || {{dts|2026|10|10}} || Salle Mohammed V || Casablanca, Morocco
|-
| [[PFL Far Future]] || {{dts|2027|6|1}} || TBD || TBD
|}

== Past events ==
{| class="wikitable"
|-
| [[PFL Old Card]] || {{dts|2026|8|1}} || Somewhere || Someplace
|}
"""

CHICAGO = """
==Fight card==
{{MMAevent bout
|Women's Flyweight
|Liz Carmouche (c)
|vs.
|Jena Bishop
}}
{{MMAevent bout
|Featherweight
|Timur Khizriev
|vs.
|Gabriel Braga
}}
{{MMAevent bout
|Bantamweight
|Some Fighter
|vs.
|TBD
}}
"""

YEAR = """
== PFL Africa: Morocco ==
{{MMAevent bout
|Lightweight
|Fighter Alpha
|vs.
|Fighter Bravo
}}
{{MMAevent bout
|Welterweight
|Fighter Charlie
|vs.
|Fighter Delta
}}
== Some Other Event ==
{{MMAevent bout
|Heavyweight
|Wrong Card
|vs.
|Not This One
}}
"""


def fetcher(pages):
    calls = []
    def fetch(slug, follow_redirects=False):
        calls.append(slug)
        return pages.get(slug, "")
    fetch.calls = calls
    return fetch


def test_discovers_upcoming_in_window_only():
    evs = extra.discover(extra.PROMOTIONS[0], LIST, NOW)
    names = [e["name"] for e in evs]
    assert names == ["PFL Africa: Morocco", "PFL Chicago: Carmouche vs. Bishop"]   # soonest first
    assert "PFL Far Future" not in names and "PFL Old Card" not in names
    chi = evs[1]
    assert chi["slug"] == "PFL_Chicago" and chi["date"] == "2026-10-16"
    assert evs[0]["slug"] is None          # an unlinked card has no article


def test_card_parses_bouts_and_drops_tbd():
    bouts = extra.card_from_wikitext(CHICAGO)
    assert [(b["a"], b["b"]) for b in bouts] == [("Liz Carmouche", "Jena Bishop"), ("Timur Khizriev", "Gabriel Braga")]
    assert bouts[0]["label"] == "Main Event" and bouts[1]["label"] == ""
    assert bouts[0]["title"] is True and bouts[0]["winner"] == ""


def test_card_without_article_comes_from_its_own_year_page_section():
    feed, report = extra.build(fetcher({extra.PROMOTIONS[0]["list_page"]: LIST, "PFL_Chicago": CHICAGO,
                                        "2026_in_Professional_Fighters_League": YEAR}), NOW)
    mor = next(e for e in feed["events"] if e["name"] == "PFL Africa: Morocco")
    assert [(b["a"], b["b"]) for b in mor["bouts"]] == [("Fighter Alpha", "Fighter Bravo"), ("Fighter Charlie", "Fighter Delta")]
    assert any(r.get("source") == "year page" for r in report)


def test_a_stub_is_never_published():
    stub = "{{MMAevent bout\n|Lightweight\n|Only One\n|vs.\n|Fighter\n}}"
    feed, report = extra.build(fetcher({extra.PROMOTIONS[0]["list_page"]: LIST, "PFL_Chicago": stub}), NOW)
    assert all(e["name"] != "PFL Chicago: Carmouche vs. Bishop" for e in feed["events"])
    assert any("only 1 bout" in (r.get("problem") or "") for r in report)


def test_a_failed_fetch_keeps_the_previous_card():
    prev, _ = extra.build(fetcher({extra.PROMOTIONS[0]["list_page"]: LIST, "PFL_Chicago": CHICAGO}), NOW)
    assert any(e["name"].startswith("PFL Chicago") for e in prev["events"])
    # The whole list fails: keep every in-window event we had.
    feed, report = extra.build(fetcher({}), NOW, prev)
    assert [e["name"] for e in feed["events"]] == [e["name"] for e in prev["events"]]
    assert any(r.get("problem") == "events list unavailable" for r in report)
    # One article fails: keep that card's previous version.
    feed2, report2 = extra.build(fetcher({extra.PROMOTIONS[0]["list_page"]: LIST}), NOW, prev)
    chi = next(e for e in feed2["events"] if e["name"].startswith("PFL Chicago"))
    assert len(chi["bouts"]) == 2
    assert any(r.get("kept_previous") for r in report2)


def test_a_called_off_fight_leaves_the_card_however_it_got_there(monkeypatch):
    pages = {extra.PROMOTIONS[0]["list_page"]: LIST, "PFL_Chicago": CHICAGO.replace("|Timur Khizriev", "|Alan Third\n|vs.\n|Bob Fourth\n}}\n{{MMAevent bout\n|Featherweight\n|Timur Khizriev", 1)}
    card = lambda feed: next(e for e in feed["events"] if e["name"].startswith("PFL Chicago"))["bouts"]
    prev, _ = extra.build(fetcher(pages), NOW)
    assert len(card(prev)) == 3
    off = [{"promotion": "pfl", "date": "2026-10-16", "a": "Jena Bishop", "b": "Liz Carmouche"}]
    monkeypatch.setattr(extra, "PULLED", off)
    feed, report = extra.build(fetcher(pages), NOW)
    assert [b["a"] for b in card(feed)] == ["Alan Third", "Timur Khizriev"]
    assert [b["label"] for b in card(feed)] == ["Main Event", ""]                 # the next fight down leads the card
    assert any(r.get("main_event") == "Alan Third vs Bob Fourth" for r in report)
    kept, _ = extra.build(fetcher({}), NOW, prev)                                 # a failed fetch keeps the old card, not the dead fight
    assert len(card(kept)) == 2 and card(kept)[0]["label"] == "Main Event"
    for x in ({"date": "2026-10-17"}, {"promotion": "rizin"}, {"a": "Somebody Else"}):
        monkeypatch.setattr(extra, "PULLED", [dict(off[0], **x)])                 # that pair, that night, that promotion
        assert len(card(extra.build(fetcher(pages), NOW)[0])) == 3
    b = {"a": "Liz Carmouche", "b": "Jena Bishop", "label": "Main Event", "winner": "Liz Carmouche"}
    monkeypatch.setattr(extra, "PULLED", off)
    assert extra.without_pulled("pfl", "2026-10-16", [b]) == [b]                  # it happened after all


def test_results_are_attached_to_the_right_bout():
    done = CHICAGO.replace("|Liz Carmouche (c)\n|vs.\n|Jena Bishop", "|Jena Bishop\n|def.\n|Liz Carmouche (c)\n|Decision (unanimous)\n|5\n|5:00")
    bouts = extra.card_from_wikitext(done)
    b = next(x for x in bouts if {x["a"], x["b"]} == {"Jena Bishop", "Liz Carmouche"})
    assert b["winner"] == "Jena Bishop" and b["method"] and b["round"] == 5


def test_output_matches_the_engine_feed_format():
    feed, _ = extra.build(fetcher({extra.PROMOTIONS[0]["list_page"]: LIST, "PFL_Chicago": CHICAGO,
                                   "2026_in_Professional_Fighters_League": YEAR}), NOW)
    assert feed["promotions"] == [{"id": p["id"], "name": p["name"], "sport": p["sport"]} for p in extra.PROMOTIONS]
    assert feed["promotions"][0] == {"id": "pfl", "name": "PFL", "sport": "mma"}
    for e in feed["events"]:
        assert e["promotion"] == "pfl" and len(e["date"]) == 10 and e["name"] and e["bouts"]
        for b in e["bouts"]:
            assert b["a"] != b["b"] and set(b) >= {"a", "b", "label", "division", "title", "odds", "winner", "method", "round"}


def test_cadence_gate(monkeypatch):
    monkeypatch.delenv("EXTRA_FORCE", raising=False)
    assert extra.should_fetch({}, {}, NOW)[0]
    recent = {"last_fetch": "2026-09-24T06:00:00Z"}
    assert not extra.should_fetch(recent, {}, NOW)[0]                       # 6h < 12h
    assert extra.should_fetch({"last_fetch": "2026-09-23T23:00:00Z"}, {}, NOW)[0]   # 13h
    soon = {"events": [{"date": "2026-09-27"}]}
    assert extra.should_fetch(recent, soon, NOW)[0]                          # fight week: 4h
    monkeypatch.setenv("EXTRA_FORCE", "1")
    assert extra.should_fetch({"last_fetch": "2026-09-24T11:59:00Z"}, {}, NOW)[0]


def test_a_kept_line_follows_the_fighters_when_the_order_flips():
    # DWCS 94: the results table listed winners first, so Diop (+294, won)
    # came back as `a` and inherited Sabanov's -368.
    prev = [{"a": "Zaurbek Sabanov", "b": "Adama Diop", "odds": {"a": -368, "b": 294}, "winner": ""}]
    bouts = [{"a": "Adama Diop", "b": "Zaurbek Sabanov", "winner": "Adama Diop"}]
    night = datetime(2026, 9, 30, 2, 0, tzinfo=timezone.utc)
    assert extra.apply_odds(bouts, "2026-09-29", [], prev, night)[0]["odds"] == {"a": 294, "b": -368}
    same = [{"a": "Zaurbek Sabanov", "b": "Adama Diop", "winner": ""}]
    assert extra.apply_odds(same, "2026-09-29", [], prev, night)[0]["odds"] == {"a": -368, "b": 294}


def test_fight_mode_pulls_every_run_while_a_card_is_live(monkeypatch):
    # DWCS 94 (2026-09-29, 8pm ET = 00:00 UTC on the 30th): the 4h fight-week
    # interval left its results unpulled for hours after the last bout.
    monkeypatch.delenv("EXTRA_FORCE", raising=False)
    card = lambda date, winners: {"events": [{"name": "DWCS 94", "date": date, "bouts": [
        {"a": "A", "b": "B", "winner": winners[0]}, {"a": "C", "b": "D", "winner": winners[1]}]}]}
    night = datetime(2026, 9, 30, 1, 0, tzinfo=timezone.utc)
    five_min = {"last_fetch": "2026-09-30T00:55:00Z"}
    # yesterday's date is tonight's card across UTC midnight, and today's counts too
    assert extra.should_fetch(five_min, card("2026-09-29", ["A", ""]), night) == (True, "live: DWCS 94")
    assert extra.should_fetch(five_min, card("2026-09-30", ["", ""]), night)[0]
    # not twice inside the live interval (two runs racing)
    assert not extra.should_fetch({"last_fetch": "2026-09-30T00:58:00Z"}, card("2026-09-29", ["", ""]), night)[0]
    # every bout decided: back to the 4h fight-week interval
    assert not extra.should_fetch(five_min, card("2026-09-29", ["A", "D"]), night)[0]
    # two days on, an undecided bout no longer holds the card live
    later = datetime(2026, 10, 1, 1, 0, tzinfo=timezone.utc)
    assert not extra.should_fetch({"last_fetch": "2026-10-01T00:55:00Z"}, card("2026-09-29", ["", ""]), later)[0]
    # a card later this week is fight week, not live
    assert not extra.should_fetch(five_min, card("2026-10-02", ["", ""]), night)[0]


def test_shadow_mode_never_touches_the_live_file(tmp_path, monkeypatch):
    live, cand, state = tmp_path / "events-extra.json", tmp_path / "cand.json", tmp_path / "state.json"
    live.write_text('{"promotions": [], "events": []}\n')
    monkeypatch.setattr(extra, "LIVE_JSON", live)
    monkeypatch.setattr(extra, "CANDIDATE_JSON", cand)
    monkeypatch.setattr(extra, "STATE_JSON", state)
    monkeypatch.setattr(extra.scrape, "fetch_wikitext", fetcher({extra.PROMOTIONS[0]["list_page"]: LIST, "PFL_Chicago": CHICAGO}))
    monkeypatch.delenv("EXTRA_PUBLISH", raising=False)
    monkeypatch.setenv("EXTRA_FORCE", "1")
    assert extra.main(NOW) == 0
    assert live.read_text() == '{"promotions": [], "events": []}\n'
    assert json.loads(cand.read_text())["events"]
    assert json.loads(state.read_text())["publish"] is False
    monkeypatch.setenv("EXTRA_PUBLISH", "1")
    assert extra.main(NOW) == 0
    assert json.loads(live.read_text())["events"]


def test_a_just_finished_card_in_the_past_table_is_kept():
    listing = LIST.replace("| [[PFL Old Card]] || {{dts|2026|8|1}}",
                           "| [[PFL Last Night]] || {{dts|2026|9|23}} || Arena || City\n|-\n| [[PFL Old Card]] || {{dts|2026|8|1}}")
    names = [e["name"] for e in extra.discover(extra.PROMOTIONS[0], listing, NOW)]
    assert "PFL Last Night" in names and "PFL Old Card" not in names


YEARS = """
== PFL World Tournament 1 ==
{{MMAevent bout
|Lightweight
|One A
|vs.
|One B
}}
{{MMAevent bout
|Lightweight
|One C
|vs.
|One D
}}
== PFL World Tournament 5 ==
{{MMAevent bout
|Welterweight
|Five A
|vs.
|Five B
}}
== PFL 10 ==
{{MMAevent bout
|Heavyweight
|Ten A
|vs.
|Ten B
}}
== PFL 1 ==
{{MMAevent bout
|Heavyweight
|Uno A
|vs.
|Uno B
}}
"""


def test_year_page_sections_are_told_apart_by_their_numbers():
    first = lambda name: extra.card_from_wikitext(extra.section_for_event(YEARS, name))[0]["a"]
    assert first("PFL World Tournament 5") == "Five A"      # not Tournament 1's card
    assert first("PFL World Tournament 1") == "One A"
    assert first("PFL 1") == "Uno A"                         # not PFL 10's
    assert first("PFL 10") == "Ten A"
    assert extra.section_for_event(YEARS, "PFL World Tournament 7") == ""


def test_switching_on_publish_is_due_immediately(monkeypatch):
    monkeypatch.delenv("EXTRA_FORCE", raising=False)
    recent = {"last_fetch": "2026-09-24T11:00:00Z", "publish": False}
    assert not extra.should_fetch(recent, {}, NOW, publish=False)[0]
    assert extra.should_fetch(recent, {}, NOW, publish=True) == (True, "publish mode changed")


def test_an_inaugural_title_is_a_title_fight_and_eliminators_are_not():
    wt = """
{{MMAevent bout
|Women's Flyweight
|Liz Carmouche
|vs.
|Jena Bishop
|For the inaugural PFL Women's Flyweight World Championship.
}}
{{MMAevent bout
|Featherweight
|Timur Khizriev
|vs.
|Gabriel Braga
|Winner earns a championship shot (title eliminator).
}}
{{MMAevent bout
|Welteweight
|Patrick Habirora
|vs.
|Omar El Dafrawy
}}
"""
    bouts = extra.card_from_wikitext(wt)
    by = {b["a"]: b for b in bouts}
    assert by["Liz Carmouche"]["title"] is True
    assert by["Timur Khizriev"]["title"] is False
    assert by["Patrick Habirora"]["title"] is False
    assert by["Patrick Habirora"]["division"] == "Welterweight"


# The real 2026-09-27 shape (checked against Wikipedia via the Diagnose
# workflow): the events list names two new cards as plain text, while the year
# page's events table links their articles, one with a disambiguating year.
# Both cards used to be dropped as "only 0 bout(s) parsed".
PLAIN_LIST = """
==Scheduled events==
{| class="sortable wikitable succession-box"
! Event !! Date !! Venue !! Location
|-
|PFL Africa 3
|{{dts|2026|October|10}}
|[[Salle Mohammed V|Mohammed V Sports Complex]]
|[[Casablanca]], Morocco
|-
|PFL MENA 11
|{{dts|2026|October|02}}
|[[Boulevard City]]
|[[Riyadh]], Saudi Arabia
|}
"""

YEAR_TABLE = """
==Events list==
{| class="wikitable"
|-
|19
|[[PFL MENA 11|PFL MENA 11: Last Man Standing]]
|{{dts|2026|Oct|2}}
|[[Boulevard City]]
|[[Riyadh]], Saudi Arabia
|
|-
|20
|[[PFL Africa 3 (2026)|PFL Africa 3: Morocco]]
|{{dts|2026|Oct|10}}
|[[Salle Mohammed V|Mohammed V Sports Complex]]
|[[Casablanca]], Morocco
|
|}
"""

MENA_11 = """==Fight card==
{{MMAevent}}
{{MMAevent card|Main card (YouTube / Vice TV)}}
{{MMAevent bout
|Light Heavyweight
|Mostafa Rashed Neda
|vs.
|Osama Elsaidy
|
|
|
|
}}
{{MMAevent bout
|Welterweight
|Badreddine Diani
|vs.
|Hazem Kayyali
|
|
|
|[[2026 in Professional Fighters League#2026 PFL MENA Welterweight Tournament|2026 PFL MENA Welterweight Tournament]] Semifinal.
}}
{{MMAevent end|notes=yes}}
"""

AFRICA_3 = MENA_11.replace("Mostafa Rashed Neda", "Abdoulaye Kane").replace("Osama Elsaidy", "Badr Medkouri") \
                  .replace("Badreddine Diani", "Karim Henniène").replace("Hazem Kayyali", "Raphael Uchegbu")


def test_an_unlinked_list_row_finds_its_article_through_the_year_page():
    fetch = fetcher({"List_of_Professional_Fighters_League_events": PLAIN_LIST,
                     "2026_in_Professional_Fighters_League": YEAR_TABLE,
                     "PFL_MENA_11": MENA_11, "PFL_Africa_3_(2026)": AFRICA_3})
    feed, report = extra.build(fetch, NOW)
    got = {e["name"]: e for e in feed["events"]}
    assert set(got) == {"PFL MENA 11", "PFL Africa 3"}
    assert got["PFL MENA 11"]["bouts"][0]["a"] == "Mostafa Rashed Neda"
    assert got["PFL Africa 3"]["bouts"][0]["a"] == "Abdoulaye Kane"
    assert all(r.get("source") == "article" for r in report if r["promotion"] == "pfl")
    assert fetch.calls.count("2026_in_Professional_Fighters_League") == 1   # one year-page fetch per year


def test_the_year_page_link_needs_the_same_numbers_and_a_close_date():
    link = extra.link_from_year_page
    assert link(YEAR_TABLE, "PFL MENA 11", "2026-10-02") == "PFL_MENA_11"
    # The year page and the list drift by a day or so (PFL Chicago: Oct 16 vs 17).
    assert link(YEAR_TABLE, "PFL Africa 3", "2026-10-11") == "PFL_Africa_3_(2026)"
    # "PFL Africa 3" was also a 2025 card; a name alone is not an identity.
    assert link(YEAR_TABLE, "PFL Africa 3", "2025-10-18") is None
    # A different number is a different card, however close the date.
    assert link(YEAR_TABLE, "PFL MENA 1", "2026-10-02") is None
    assert link(YEAR_TABLE, "PFL MENA 11", "not a date") is None


# ---------------------------------------------------------------- RIZIN --
# Trimmed from the real 2026 page (2026-09-28): the year page IS the events
# list (rows link to in-page anchors) and every card is a section of it, below
# a tournament section and a past card whose infobox carries its own date.
RIZIN_YEAR = """
== List of events ==
{| class="sortable wikitable succession-box"
|-
! # !! Event !! Date !! Venue !! Location !! Atten.
|-
| align=center| 7
| [[#Super Rizin 5|Super Rizin 5]]
| {{dts|2026|Sep|10}}
| [[Kyocera Dome Osaka]]
| [[Osaka]], Japan
| 48,968
|-
| align=center| 8
| [[#Rizin Landmark 16|Rizin Landmark 16]]
| {{dts|2026|Oct|3}}
| Happiness Arena
| [[Nagasaki]], Japan
|
|-
| align=center| 9
| [[#Rizin 55|Rizin 55]]
| {{dts|2026|Nov|8}}
| LaLa Arena Tokyo-Bay
| [[Funabashi]], Japan
|
|-
| align=center| 10
| Rizin: New Year's Eve Event
| {{dts|2026|Dec|31}}
| [[Vantelin Dome Nagoya]]
| [[Nagoya]], Japan
|
|-
|}

==Rizin Japan Heavyweight Grand Prix==
A Rizin tournament whose final was on {{dts|2026|10|1}}.

==Rizin Landmark 16==
{{Infobox MMA event
| name= Rizin Landmark 16 in Nagasaki
|date= {{dts|2026|10|03}}
}}
===Fight card===
{{MMAevent}}
{{MMAevent card|Main card (Rizin.tv)}}
{{MMAevent bout
|Lightweight
|Yoshinori Horie
|vs.
|Sho Patrick Usami
|
|
|
|
}}
{{MMAevent bout
|Women's Super Atomweight
|Kate Oyama
|vs.
|Noeru Narita
|
|
|
|
}}
{{MMAevent end|notes=yes}}

==Rizin 55==
===Fight card===
{{MMAevent bout
|Flyweight
|[[Makoto Takahashi (fighter)|Makoto Takahashi]] (c)
|vs.
|Tony Laramie
|
|
|
|For the [[Rizin Fighting Federation#Flyweight Championship|Rizin Flyweight Championship]].
}}
{{MMAevent bout
|Bantamweight
|Ryuya Fukuda
|vs.
|[[Soo Chul Kim|Kim Soo-chul]]
|
|
|
|
}}
{{MMAevent end|notes=yes}}

==See also==
"""

RIZIN = next(p for p in extra.PROMOTIONS if p["id"] == "rizin")
DWCS = next(p for p in extra.PROMOTIONS if p["id"] == "dwcs")


def test_rizin_cards_come_from_the_sections_of_its_year_page():
    feed, report = extra.build(fetcher({"2026_in_Rizin_Fighting_Federation": RIZIN_YEAR}), NOW)
    got = {e["name"]: e for e in feed["events"] if e["promotion"] == "rizin"}
    # Super Rizin 5 is past the window, New Year's Eve beyond it, and nothing
    # outside the events table (the tournament's date) is read as a card.
    assert set(got) == {"Rizin Landmark 16", "Rizin 55"}
    lm = got["Rizin Landmark 16"]
    assert lm["date"] == "2026-10-03" and lm["venue"] == "Happiness Arena"
    assert [(b["a"], b["b"]) for b in lm["bouts"]] == [("Yoshinori Horie", "Sho Patrick Usami"), ("Kate Oyama", "Noeru Narita")]
    assert lm["bouts"][1]["division"] == "Women's Super Atomweight"      # not the lighter atomweight
    r55 = got["Rizin 55"]["bouts"]
    assert r55[0]["a"] == "Makoto Takahashi" and r55[0]["title"] is True and r55[1]["b"] == "Kim Soo-chul"
    assert all(r["source"] == "year page" for r in report if r["promotion"] == "rizin")


def test_rizin_reads_next_years_page_once_the_window_reaches_it():
    late = datetime(2026, 12, 20, 12, 0, tzinfo=timezone.utc)
    nxt = RIZIN_YEAR.replace("2026", "2027")
    fetch = fetcher({"2026_in_Rizin_Fighting_Federation": RIZIN_YEAR, "2027_in_Rizin_Fighting_Federation": nxt})
    evs = extra.discover(RIZIN, "\n".join([RIZIN_YEAR, nxt]), late)
    assert [e["date"] for e in evs] == ["2026-12-31"]           # 2027's cards are Sep+ (outside 60 days)
    extra.build(fetch, late)
    assert "2027_in_Rizin_Fighting_Federation" in fetch.calls
    assert fetch.calls.count("2026_in_Rizin_Fighting_Federation") == 1   # list page = year page: one fetch


def test_a_new_years_eve_rizin_card_survives_the_year_boundary():
    nye = RIZIN_YEAR + """
==Rizin: New Year's Eve Event==
{{MMAevent bout
|Lightweight
|Nye A
|vs.
|Nye B
}}
{{MMAevent bout
|Featherweight
|Nye C
|vs.
|Nye D
}}
"""
    jan1 = datetime(2027, 1, 1, 12, 0, tzinfo=timezone.utc)
    fetch = fetcher({"2026_in_Rizin_Fighting_Federation": nye, "2027_in_Rizin_Fighting_Federation": "== List of events ==\n"})
    feed, _ = extra.build(fetch, jan1)
    assert "2026_in_Rizin_Fighting_Federation" in fetch.calls
    assert [e["name"] for e in feed["events"] if e["promotion"] == "rizin"] == ["Rizin: New Year's Eve Event"]


# ----------------------------------------------------------------- DWCS --
# Trimmed from the real main article and season 10 page (2026-09-28).
DWCS_MAIN = """
==List of seasons==
{| class="wikitable sortable"
|-
!scope="col" |Name
!scope="col" |Start date
!scope="col" |End date
|-
![[Dana White's Contender Series season 10|Season 10]] (87-96)
|<ref>{{Cite web|url=https://example.com/a|date=2026-07-15}}</ref>
|{{dts|2026|August|11}}
|{{dts|2026|October|13}}
|34
|-
![[Dana White's Contender Series season 9|Season 9]] (77-86)
|{{dts|2025|August|12}}
|{{dts|2025|October|14}}
|46
|-
|}

==List of contract winners==
"""

DWCS_S10 = """{{Infobox television season
| first_aired = {{Start date|2026|08|11}}
}}
== Week 7 – September 22 ==
{{Infobox MMA event
|name=Dana White's Contender Series 93
|date=September 22, 2026
|venue=[[UFC Apex|Meta Apex]]
|city=[[Las Vegas, Nevada]], United States
}}
===Results===
{{MMAevent bout
|Middleweight
|[[Norbert Növényi Jr.]]
|def.
|Theo Haig
|Decision (unanimous) (29–28, 29–28, 29–28)
|3
|5:00
|
}}
{{MMAevent bout
|Welterweight
|Alvi Dasuyev
|def.
|Jaden Ortega
|Decision (unanimous) (30–27, 30–27, 29–28)
|3
|5:00
|
}}
== Week 8 – September 29 ==
{{Infobox MMA event
|name=Dana White's Contender Series 94
|date=September 29, 2026
|venue=[[UFC Apex|Meta Apex]]
|city=[[Las Vegas, Nevada]], United States
}}
===Background===
Announced on August 11, 2026.<ref>{{Cite web|title=Week 8 set|date=August 11, 2026}}</ref>
{{MMAevent bout
|Lightweight
|George Staines
|vs.
|Loai Abushaar
|
|
|
|
}}
{{MMAevent bout
|Featherweight
|[[Ilias Bulaid]]
|vs.
|Erick Visconde
|
|
|
|
}}
{{MMAevent bout
|Flyweight
|Jarrett Betancourt
|vs.
|TBA
|
|
|
|
}}
{{MMAevent end|notes=yes}}
== Week 10 – October 13 ==
{{MMAevent bout
|Middleweight
|Douglas da Lapa
|vs.
|Davi Cabral
|
|
|
|
}}
{{MMAevent bout
|Women's Bantamweight
|[[Aline Pereira]]
|vs.
|[[Smilla Sundell]]
|
|
|
|
}}
== References ==
"""

DWCS_PAGES = {"Dana_White's_Contender_Series": DWCS_MAIN, "Dana_White's_Contender_Series_season_10": DWCS_S10}


def test_dwcs_finds_the_running_season_and_one_card_per_week():
    assert [s["slug"] for s in extra.current_seasons(DWCS_MAIN, NOW)] == ["Dana_White's_Contender_Series_season_10"]
    feed, report = extra.build(fetcher(DWCS_PAGES), NOW)
    got = [e for e in feed["events"] if e["promotion"] == "dwcs"]
    # Week 7 (Sep 22) keeps its results until the day week 8 fights.
    assert [(e["date"], e["name"]) for e in got] == [
        ("2026-09-22", "Dana White's Contender Series 93"),
        ("2026-09-29", "Dana White's Contender Series 94"),
        # No infobox yet: dated from the heading and the season's year.
        ("2026-10-13", "Dana White's Contender Series, Week 10")]
    w8 = got[1]
    # The infobox date, not the reference's "August 11, 2026" further down.
    assert w8["venue"] == "Meta Apex" and w8["location"] == "Las Vegas, Nevada, United States"
    # An opponent still "TBA" is not a bout.
    assert [(b["a"], b["b"]) for b in w8["bouts"]] == [("George Staines", "Loai Abushaar"), ("Ilias Bulaid", "Erick Visconde")]
    assert all(r["source"] == "season page" for r in report if r["promotion"] == "dwcs")


def test_dwcs_results_attach_and_a_past_season_is_ignored():
    late = datetime(2026, 9, 23, 12, 0, tzinfo=timezone.utc)
    feed, _ = extra.build(fetcher(DWCS_PAGES), late)
    w7 = next(e for e in feed["events"] if e["name"] == "Dana White's Contender Series 93")
    assert w7["bouts"][0]["winner"] == "Norbert Novenyi Jr." and w7["bouts"][0]["round"] == 3
    off = datetime(2027, 3, 1, tzinfo=timezone.utc)
    assert extra.current_seasons(DWCS_MAIN, off) == []


def test_dwcs_keeps_its_cards_when_the_season_page_fails():
    prev, _ = extra.build(fetcher(DWCS_PAGES), NOW)
    feed, report = extra.build(fetcher({"Dana_White's_Contender_Series": DWCS_MAIN}), NOW, prev)
    was = [e for e in prev["events"] if e["promotion"] == "dwcs"]
    now_ = [e for e in feed["events"] if e["promotion"] == "dwcs"]
    assert was and now_ == was
    assert any("season page unavailable" in (r.get("problem") or "") for r in report)


# ------------------------------------------------------ per-promotion publish --
def test_only_published_promotions_reach_the_live_file(tmp_path, monkeypatch):
    live, cand, state = tmp_path / "events-extra.json", tmp_path / "cand.json", tmp_path / "state.json"
    monkeypatch.setattr(extra, "LIVE_JSON", live)
    monkeypatch.setattr(extra, "CANDIDATE_JSON", cand)
    monkeypatch.setattr(extra, "STATE_JSON", state)
    pages = dict(DWCS_PAGES, **{extra.PROMOTIONS[0]["list_page"]: LIST, "PFL_Chicago": CHICAGO,
                                "2026_in_Rizin_Fighting_Federation": RIZIN_YEAR})
    monkeypatch.setattr(extra.scrape, "fetch_wikitext", fetcher(pages))
    monkeypatch.setattr(extra, "PROMOTIONS", [dict(p, publish=(p["id"] == "pfl")) for p in extra.PROMOTIONS])
    monkeypatch.setenv("EXTRA_PUBLISH", "1")
    monkeypatch.setenv("EXTRA_FORCE", "1")
    assert extra.main(NOW) == 0
    lv, cd = json.loads(live.read_text()), json.loads(cand.read_text())
    # The switcher never offers a sport that isn't published, not even empty.
    assert [p["id"] for p in lv["promotions"]] == ["pfl"]
    assert {e["promotion"] for e in lv["events"]} == {"pfl"}
    # The candidate carries everything, so a shadowed promotion can be checked.
    assert {e["promotion"] for e in cd["events"]} == {"pfl", "rizin", "dwcs"}
    # Flipping one flag publishes it, and only it.
    monkeypatch.setattr(extra, "PROMOTIONS", [dict(p, publish=(p["id"] in ("pfl", "rizin"))) for p in extra.PROMOTIONS])
    assert extra.main(NOW) == 0
    lv = json.loads(live.read_text())
    assert {e["promotion"] for e in lv["events"]} == {"pfl", "rizin"}
    assert [p["id"] for p in lv["promotions"]] == ["pfl", "rizin"]


def test_every_promotion_says_whether_it_is_published():
    # A new promotion is added with publish=False and flipped only after a real
    # candidate card has been checked against the actual card (CLAUDE.md,
    # "Non-UFC cards"). A missing flag reads as unpublished, never as published.
    assert all(isinstance(p.get("publish"), bool) for p in extra.PROMOTIONS)
    assert extra.published_ids() == {p["id"] for p in extra.PROMOTIONS if p["publish"] is True}
    assert {p["id"]: p["publish"] for p in extra.PROMOTIONS} == {"pfl": True, "rizin": True, "dwcs": True}


# ------------------------------------------------- lines for the underdog bonus --
# scrape.py leaves every priced bout it saw in odds-lines.json; a bout here takes
# the line whose two fighters both match and whose start is within a day.
def _line(a, b, ao, bo, when="2026-09-30T00:00:00Z"):
    return {"a": a, "b": b, "a_odds": ao, "b_odds": bo, "commence_time": when}


def _dwcs(now=NOW, prev=None, lines=None):
    feed, _ = extra.build(fetcher(DWCS_PAGES), now, prev, lines)
    return next(e for e in feed["events"] if e["date"] == "2026-09-29")


def test_a_bout_takes_the_line_for_its_two_fighters():
    ev = _dwcs(lines=[_line("George Staines", "Loai Abushaar", -150, 130)])
    b = next(x for x in ev["bouts"] if x["a"] == "George Staines")
    assert b["odds"] == {"a": -150, "b": 130}
    others = [x for x in ev["bouts"] if x["a"] != "George Staines"]
    assert others and all(x["odds"] is None for x in others)


def test_a_line_listed_the_other_way_round_is_flipped_back():
    ev = _dwcs(lines=[_line("Loai Abushaar", "George Staines", 130, -150)])
    b = next(x for x in ev["bouts"] if x["a"] == "George Staines")
    assert b["odds"] == {"a": -150, "b": 130}       # each price stays with its own fighter


def test_no_lines_means_no_bonus_not_an_error():
    for lines in (None, [], [{"a": "x"}], [_line("George Staines", "Loai Abushaar", "n/a", None)]):
        ev = _dwcs(lines=lines)
        assert all(b["odds"] is None for b in ev["bouts"])


def test_a_line_needs_both_fighters_and_the_right_night():
    # Only one of the two fighters matches: someone else's fight.
    ev = _dwcs(lines=[_line("George Staines", "Somebody Else", -150, 130)])
    assert all(b["odds"] is None for b in ev["bouts"])
    # The same two fighters, three days later: another card.
    ev = _dwcs(lines=[_line("George Staines", "Loai Abushaar", -150, 130, "2026-10-02T00:00:00Z")])
    assert all(b["odds"] is None for b in ev["bouts"])
    # Two fighters sharing a surname are never told apart by surname alone.
    ev = _dwcs(lines=[_line("George Staines", "Ben Staines", -150, 130)])
    assert all(b["odds"] is None for b in ev["bouts"])


def test_a_line_stops_moving_once_the_bout_has_started():
    first = _dwcs(lines=[_line("George Staines", "Loai Abushaar", -150, 130, "2026-09-29T23:00:00Z")])
    prev = {"events": [first]}
    moved = [_line("George Staines", "Loai Abushaar", -400, 300, "2026-09-29T23:00:00Z")]
    before = datetime(2026, 9, 29, 22, 0, tzinfo=timezone.utc)
    after = datetime(2026, 9, 29, 23, 30, tzinfo=timezone.utc)
    live = _dwcs(before, prev, moved)
    assert next(b for b in live["bouts"] if b["a"] == "George Staines")["odds"] == {"a": -400, "b": 300}   # still moving
    frozen = _dwcs(after, {"events": [live]}, [_line("George Staines", "Loai Abushaar", -900, 600, "2026-09-29T23:00:00Z")])
    assert next(b for b in frozen["bouts"] if b["a"] == "George Staines")["odds"] == {"a": -400, "b": 300}  # the closing line


def test_a_line_is_never_replaced_by_nothing():
    # The market vanishes the moment a fight ends; the bonus must not vanish with it.
    first = _dwcs(lines=[_line("George Staines", "Loai Abushaar", -150, 130)])
    gone = _dwcs(prev={"events": [first]}, lines=[])
    assert next(b for b in gone["bouts"] if b["a"] == "George Staines")["odds"] == {"a": -150, "b": 130}
    gone2 = _dwcs(prev={"events": [first]}, lines=None)
    assert next(b for b in gone2["bouts"] if b["a"] == "George Staines")["odds"] == {"a": -150, "b": 130}


def test_odds_reach_the_feed_the_app_reads():
    ev = _dwcs(lines=[_line("George Staines", "Loai Abushaar", -150, 130)])
    b = next(x for x in ev["bouts"] if x["a"] == "George Staines")
    assert set(b["odds"]) == {"a", "b"} and all(isinstance(v, (int, float)) for v in b["odds"].values())


# --- each fighter's record and last fights (add_fighters) ---------------------
FIGHTER_PAGE = """{{Infobox martial artist
| name = Aki Sato
| mma_ko_win = 9
| mma_dec_win = 9
| mma_ko_loss = 6
}}
==Mixed martial arts record==
{{MMA record start}}
|-
| Loss || 19\u20136 (1) || Sam Two || TKO (punches) || Rizin 51 || December 31, 2025 || 1 || 2:54 || Saitama, Japan ||
|-
| {{no2}}NC || 19\u20135 (1) || Lee Three || NC (overturned) || Rizin 50 || July 27, 2025 || 3 || 5:00 || Saitama, Japan ||
|-
| Win || 19\u20135 || Lee Three || Decision (split) || Rizin 49 || May 4, 2025 || 3 || 5:00 || Tokyo, Japan ||
|-
| Win || 18\u20135 || Kei Four || Submission (armbar) || Rizin 48 || May 4, 2024 || 1 || 1:00 || Tokyo, Japan ||
|-
| Win || 17\u20135 || Kei Five || KO (punch) || Rizin 47 || May 4, 2023 || 1 || 1:00 || Tokyo, Japan ||
{{end}}
"""


def _with_links(monkeypatch, **titles):
    monkeypatch.setattr(extra.scrape, "_CARD_WIKI_TITLES", {k.replace("_", " "): v for k, v in titles.items()})


def _card(date="2026-09-30", **kw):
    return [{"promotion": "rizin", "name": "R", "date": date, "bouts": [dict({"a": "Aki Sato", "b": "No Page", "winner": ""}, **kw)]}]


def test_a_fighter_gets_a_record_and_last_fights_from_the_linked_article(monkeypatch):
    _with_links(monkeypatch, Aki_Sato="Aki Sato (fighter)", No_Page="")
    get, evs = fetcher({"Aki_Sato_(fighter)": FIGHTER_PAGE}), _card()
    cache = extra.add_fighters(evs, {}, get, NOW)
    b = evs[0]["bouts"][0]
    assert b["aRecord"] == "19-6"
    assert b["aForm"] == [{"r": "L", "m": "TKO"}, {"r": "W", "m": "Dec"}, {"r": "W", "m": "Sub"}]   # the no contest is not a result
    # A name the card doesn't link has no article: never guessed, never fetched.
    assert "bRecord" not in b and get.calls == ["Aki_Sato_(fighter)"]
    # Read once a day: the next pull uses what it kept.
    again = _card()
    extra.add_fighters(again, cache, get, NOW + timedelta(hours=4))
    assert again[0]["bouts"][0]["aRecord"] == "19-6" and len(get.calls) == 1
    extra.add_fighters(_card(), cache, get, NOW + timedelta(hours=21))
    assert len(get.calls) == 2


def test_a_failed_or_older_page_never_takes_a_record_away(monkeypatch):
    _with_links(monkeypatch, Aki_Sato="Aki Sato")
    had = {"Aki Sato": {"rec": "20-6", "form": [{"r": "W", "m": "KO"}], "at": "2026-01-01T00:00:00Z"}}
    for page in ("", FIGHTER_PAGE):
        evs = _card()
        extra.add_fighters(evs, had, fetcher({"Aki_Sato": page}), NOW)
        assert evs[0]["bouts"][0]["aRecord"] == "20-6"


def test_a_live_or_finished_card_reads_no_fighter_pages(monkeypatch):
    _with_links(monkeypatch, Aki_Sato="Aki Sato")
    get = fetcher({"Aki_Sato": FIGHTER_PAGE})
    today = NOW.strftime("%Y-%m-%d")
    extra.add_fighters(_card(today), {}, get, NOW)
    extra.add_fighters(_card("2026-01-01"), {}, get, NOW)
    # A US evening card past midnight UTC still shows what it had.
    evs = _card((NOW - timedelta(days=1)).strftime("%Y-%m-%d"))
    kept = extra.add_fighters(evs, {"Aki Sato": {"rec": "19-6", "form": [], "at": "2026-01-01T00:00:00Z"}}, get, NOW)
    assert evs[0]["bouts"][0]["aRecord"] == "19-6" and "Aki Sato" in kept
    # ...and a slow Wikipedia can't hold the run past its budget.
    ticks = iter([0, 1000])
    extra.add_fighters(_card(), {}, get, NOW, clock=lambda: next(ticks))
    assert get.calls == []


def test_a_draw_or_no_contest_ends_its_bout():
    """Rizin 55, 2026-11-08: one result was overturned to a no contest. It was
    dropped (no winner to match on), so the bout read as open, the card never
    finished and the scraper ran every five minutes for two days."""
    bout = "{{MMAevent bout\n| Featherweight\n| [[%s]]\n| %s\n| [[%s]]\n| %s\n| 1\n| 2:10\n}}\n"
    wt = (bout % ("Ann One", "def.", "Bea Two", "KO (punch)") + bout % ("Cat Three", "vs.", "Dee Four", "No Contest (overturned)")
          + bout % ("Eve Five", "vs.", "Fay Six", "Draw (majority)"))
    got = extra.card_from_wikitext(wt)
    assert [(b["winner"], b["method"]) for b in got] == [("Ann One", "KO/TKO"), ("", "NC"), ("", "Draw")]
    now = datetime(2026, 12, 31, 14, tzinfo=timezone.utc)
    ev = {"date": "2026-12-31", "name": "NYE", "bouts": got}
    assert extra.live_card([ev], now) is None
    assert extra.live_card([dict(ev, bouts=got + [{"a": "G", "b": "H", "winner": "", "method": ""}])], now)


def test_the_app_and_the_feed_keep_a_finished_card_equally_long():
    html = (extra.ROOT / "index.html").read_text(encoding="utf-8")
    assert "var SPORT_KEEP_DAYS=%d;" % extra.WINDOW_PAST_DAYS in html
    assert extra.WINDOW_PAST_DAYS < 7


def test_the_week_before_a_card_pulls_every_hour():
    """kick-scraper dispatches hourly then; a 4h gate would skip three runs of four."""
    now = datetime(2026, 12, 29, 12, tzinfo=timezone.utc)

    def go(minutes, date, winner=""):
        st = {"last_fetch": (now - timedelta(minutes=minutes)).strftime("%Y-%m-%dT%H:%M:%SZ")}
        return extra.should_fetch(st, {"events": [{"date": date, "name": "X", "bouts": [{"a": "A", "b": "B", "winner": winner}]}]}, now)[0]
    assert go(56, "2026-12-31") and not go(30, "2026-12-31")
    assert not go(56, "2027-01-08")                 # not this week yet
    assert not go(56, "2026-12-26", "A") and go(241, "2026-12-26", "A")   # over: every 4h is plenty


# Super Rizin 6's section as Wikipedia had it on card day: the visual editor had
# put every bout on one line, with flag icons and one empty template on top.
INLINE_CARD = """==Super Rizin 6==
===Fight card===
{{MMAevent}}
{{MMAevent card|Main card (Rizin.tv)}}
{{MMAevent bout||||||||
}}
{{MMAevent bout|Featherweight|{{flagicon|Kyrgyzstan}} [[Razhabali Shaydullaev]] (c)|vs.|{{flagicon|Japan}} Kyoma Akimoto||||For the [[Rizin Fighting Federation#Featherweight Championship|Rizin Featherweight Championship]].
}}
{{MMAevent bout|Featherweight|[[Chihiro Suzuki (fighter)|Chihiro Suzuki]]|%s|[[YA-MAN|{{nowrap|Ren Sugiyama}}]]|%s||
}}
{{MMAevent bout|Featherweight|Vugar Karamov|%s|Shunki Mitsui|%s|
}}
{{MMAevent card|Opening Ceremony: Rizin MMA Special Rules (5min / 2R)|header=no}}
{{MMAevent bout|Heavyweight|Masashi Inada|vs.|Kosuke Kindaichi||||
}}
{{MMAevent end|notes=yes}}
"""


def test_a_card_written_one_bout_to_a_line_still_reads():
    got = extra.card_from_wikitext(INLINE_CARD % ("vs.", "|", "vs.", "||"))
    assert [(b["a"], b["b"]) for b in got] == [
        ("Razhabali Shaydullaev", "Kyoma Akimoto"), ("Chihiro Suzuki", "Ren Sugiyama"),
        ("Vugar Karamov", "Shunki Mitsui"), ("Masashi Inada", "Kosuke Kindaichi")]
    assert got[0]["division"] == "Featherweight" and got[0]["title"] and not got[1]["title"]
    assert not any(extra.decided(b) for b in got)
    # ...and takes its results.
    got = extra.card_from_wikitext(INLINE_CARD % ("def.", "Decision (unanimous) (30–27, 30–27, 29–28)|3|5:00", "vs.", "No contest (missed weight)|2|3:11"))
    assert (got[1]["winner"], got[1]["method"], got[1]["round"]) == ("Chihiro Suzuki", "Decision (Unanimous)", 3)
    assert (got[2]["winner"], got[2]["method"]) == ("", "NC") and extra.decided(got[2])


def test_the_usual_one_cell_a_line_card_is_left_alone():
    assert extra.scrape.one_cell_per_line(CHICAGO) == CHICAGO
    # A flag icon's own braces used to end the bout early there too.
    wt = "{{MMAevent bout\n| Flyweight\n| {{flagicon|JPN}} [[Ann One]]\n| def.\n| {{flagicon|USA}} Bea Two\n| KO (punch)\n| 1\n| 0:30\n}}\n"
    assert [(b["a"], b["b"], b["winner"]) for b in extra.card_from_wikitext(wt)] == [("Ann One", "Bea Two", "Ann One")]
    # A title marked only in a footnote is still a title; one beside a name goes.
    wt = "{{MMAevent bout|Flyweight|Ann One{{efn|Missed weight.}}|vs.|Bea Two||||{{efn|For the vacant Flyweight Championship.}}}}"
    assert [(b["a"], b["b"], b["title"]) for b in extra.card_from_wikitext(wt)] == [("Ann One", "Bea Two", True)]
    # A template nobody closed is not guessed at.
    assert extra.card_from_wikitext("{{MMAevent bout|Flyweight|Ann One|vs.|Bea Two") == []


def test_a_win_after_missing_weight_is_the_no_contest_it_was_announced_as():
    def ruled(a, b, won, date="2026-12-31"):
        got = extra.with_rulings("rizin", date, [{"a": a, "b": b, "winner": won, "method": "KO/TKO", "round": 1}])[0]
        return got["winner"], got["method"]
    assert ruled("Vugar Karamov", "Shunki Mitsui", "Vugar Karamov") == ("", "NC")
    assert ruled("Kyohei Takagi", "Tatsuki Shinotsuka", "Tatsuki Shinotsuka") == ("", "NC")
    # The other fighter's win stands, and so does any other night's.
    assert ruled("Vugar Karamov", "Shunki Mitsui", "Shunki Mitsui") == ("Shunki Mitsui", "KO/TKO")
    assert ruled("Vugar Karamov", "Shunki Mitsui", "Vugar Karamov", "2027-05-01") == ("Vugar Karamov", "KO/TKO")
    assert ruled("Vugar Karamov", "Shunki Mitsui", "") == ("", "KO/TKO")


def test_a_finish_the_page_gets_wrong_is_put_right_for_that_bout_only():
    def ruled(a, b, won, date="2026-12-31", promo="rizin"):
        bout = {"a": a, "b": b, "label": "", "odds": None, "winner": won, "method": "KO/TKO", "round": 2}
        got = extra.with_rulings(promo, date, [bout])[0]
        # Who fought, who won and the price are never touched.
        assert {k: v for k, v in got.items() if k not in ("method", "round")} == \
            {k: v for k, v in bout.items() if k not in ("method", "round")}
        return got["method"], got["round"]
    dec = ("Decision (Unanimous)", 2)
    assert ruled("Sora Kaneko", "Christian Akira Matsuo", "Sora Kaneko") == dec
    assert ruled("Christian Akira Matsuo", "Sora Kaneko", "Sora Kaneko") == dec
    # Not decided yet, the other winner, another night, another opponent, another promotion.
    ko = ("KO/TKO", 2)
    assert ruled("Sora Kaneko", "Christian Akira Matsuo", "") == ko
    assert ruled("Sora Kaneko", "Christian Akira Matsuo", "Christian Akira Matsuo") == ko
    assert ruled("Sora Kaneko", "Christian Akira Matsuo", "Sora Kaneko", "2027-05-01") == ko
    assert ruled("Sora Kaneko", "Masashi Inada", "Sora Kaneko") == ko
    assert ruled("Sora Kaneko", "Christian Akira Matsuo", "Sora Kaneko", promo="pfl") == ko
