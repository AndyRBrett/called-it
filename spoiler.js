// spoiler.js — spoiler-free mode ("Watching it later?").
//
// Off by default. With it on, a card you haven't marked as watched reads as if
// it hasn't happened: this file takes its results out of the data the app and
// the Fight Lab load, before anything else reads them. The board, the belt,
// recaps, trophies, streaks, bingo, challenges and the fight model are all
// worked out on the phone from that data, so none of them can show what this
// removed. The places that get results another way (the live polls, the Live
// tab, pop-ups, FightBot's searches, alerts) ask Spoiler.hidden() themselves;
// CLAUDE.md, "Spoiler-free mode", lists them. "I've watched it" adds the card
// to the seen list and reloads the page, so nothing half-hidden is left over.
//
// Loaded right after data.js and fighter-stats.js, and applied to both there
// and then. Nothing here touches picks, locks or what is scored on the server.
/* global EVENTS */
var Spoiler = (function () {
  var KEY = "ufc_spoiler", DAY = 86400000;
  var CARD = /^[a-z0-9-]{2,24}\|\d{4}-\d{2}-\d{2}$/, YMD = /^\d{4}-\d{2}-\d{2}$/;

  // {on, since, seen[], uid, dirty}: since is the first card date it covers,
  // seen the "promotion|date" cards already watched, uid whose choice it is,
  // dirty a change the account hasn't been told about yet.
  function state() {
    var s = null;
    try { s = JSON.parse(localStorage.getItem(KEY) || "null"); } catch (e) {}
    if (!s || typeof s !== "object") s = {};
    return { on: s.on === true && YMD.test(s.since || ""), since: YMD.test(s.since || "") ? s.since : "",
      seen: Array.isArray(s.seen) ? s.seen.filter(function (c) { return CARD.test(c); }) : [],
      uid: typeof s.uid === "string" ? s.uid : "", dirty: s.dirty === true };
  }
  function save(s) {
    try { localStorage.setItem(KEY, JSON.stringify({ on: !!s.on, since: s.since || "", seen: (s.seen || []).slice(-40), uid: s.uid || "", dirty: !!s.dirty })); return true; }
    catch (e) { return false; }
  }
  function shift(ymd, days) { return new Date(Date.parse(ymd + "T12:00:00Z") + days * DAY).toISOString().slice(0, 10); }
  // Card dates are US Eastern dates.
  function today() {
    var d = "";
    try { d = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" }); } catch (e) {}
    return YMD.test(d) ? d : new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10);   // some browsers write it another way
  }
  // Turning it on covers last night's card too.
  function firstDay() { return shift(today(), -1); }
  // Is this card one whose results must not show? True from the moment the
  // mode is on, results or not. It lets go by itself after keepDays(), while
  // the app still lists the card: UFC cards two weeks, other promotions six
  // days (extra.py's WINDOW_PAST_DAYS). spoiler_held (0053) goes by the same.
  function keepDays(promo) { return (promo || "ufc") === "ufc" ? 14 : 6; }
  function hidden(promo, date) {
    var s = state();
    return s.on && YMD.test(date || "") && date >= s.since && date >= shift(today(), -keepDays(promo)) && s.seen.indexOf((promo || "ufc") + "|" + date) < 0;
  }

  // Fighter names, near enough for one card: accents, case and suffixes aside.
  function nk(n) {
    return String(n || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z ]/g, " ")
      .replace(/\b(jr|sr|ii|iii|iv)\b/g, " ").replace(/\s+/g, " ").trim();
  }
  function over(b) { return !!(b.winner || b.state === "post" || b.method); }

  // The results tables name the winner first, so a finished card's own corner
  // order gives it away. A hidden one goes back to an order the result has no
  // say in: the main event as the card's title has it, the rest by name.
  function flips(a, b, title) {
    var last = function (n) { return nk(n).split(" ").pop(); }, t = title ? nk(title) : "";
    var i = t ? t.lastIndexOf(last(a)) : -1, j = t ? t.lastIndexOf(last(b)) : -1;
    return i >= 0 && j >= 0 && i !== j ? j < i : nk(b) < nk(a);
  }

  // What a fighter's page says, as it stood before this fight. Returns a new
  // object; the numbers it can't be sure of come out for everyone on the card,
  // since a gap on one side only would be a clue too.
  function before(st, rival) {
    var o = {}, k;
    for (k in st) o[k] = st[k];
    var opp = Array.isArray(st.opp) ? st.opp : [], res = Array.isArray(st.res) ? st.res : [], form = Array.isArray(st.form) ? st.form : [];
    if (opp.length && nk(opp[0]) === nk(rival)) {
      var r = String(res[0] || "");
      o.opp = opp.slice(1); o.res = res.slice(1); o.form = form.slice(1);
      if (r.charAt(0) === "W" && / KO/.test(r) && o.ko > 0) o.ko = o.ko - 1;
      if (r.charAt(0) === "W" && / Sub/.test(r) && o.sub > 0) o.sub = o.sub - 1;
    } else if (!opp.length) { delete o.form; delete o.ko; delete o.sub; }
    delete o.rec;
    return o;
  }

  // The UFC side: g has EVENTS, RESULTS_ARCHIVE, FIGHTER_STATS and RANKINGS.
  function apply(g) {
    if (!g || !state().on) return g;
    var who = {}, stats = g.FIGHTER_STATS || {};
    (Array.isArray(g.EVENTS) ? g.EVENTS : []).forEach(function (ev) {
      if (!ev || !hidden("ufc", ev.date)) return;
      var fs = ev.fights || [];
      if (!fs.some(over)) return;
      fs.forEach(function (f, i) {
        who[nk(f.f1.n)] = f.f2.n; who[nk(f.f2.n)] = f.f1.n;
        f.winner = ""; f.method = ""; f.round = null; f.state = "pre";
        if (flips(f.f1.n, f.f2.n, i ? "" : ev.name)) {
          var c = f.f1; f.f1 = f.f2; f.f2 = c;
          if (f.odds) f.odds = Object.assign({}, f.odds, { f1: f.odds.f2, f2: f.odds.f1 });
        }
      });
      delete ev.fotn; delete ev.bonus; delete ev.bonuses; delete ev.potn;
    });
    Object.keys(g.RESULTS_ARCHIVE || {}).forEach(function (d) {
      if (!hidden("ufc", d)) return;
      ((g.RESULTS_ARCHIVE[d] || {}).fights || []).forEach(function (f) { who[nk(f.f1)] = f.f2; who[nk(f.f2)] = f.f1; });
      delete g.RESULTS_ARCHIVE[d];
    });
    if (!Object.keys(who).length) return g;
    // The day's mystery fighter is the same for everyone, so it is still
    // picked from the lists as they came (its clues aren't: mfClues).
    api.raw = { FIGHTER_STATS: Object.assign({}, stats), RANKINGS: Object.assign({}, g.RANKINGS) };
    Object.keys(stats).forEach(function (n) { if (who[nk(n)]) stats[n] = before(stats[n], who[nk(n)]); });   // every spelling on file
    Object.keys(g.RANKINGS || {}).forEach(function (n) { if (who[nk(n)]) delete g.RANKINGS[n]; });
    // Their record and rank on every card they are on, not just this one.
    g.EVENTS.forEach(function (ev) {
      (ev.fights || []).forEach(function (f) { [f.f1, f.f2].forEach(function (x) { if (who[nk(x.n)]) { x.r = ""; x.rk = ""; } }); });
    });
    return g;
  }

  // The other promotions' feed (events-extra.json), as it arrives.
  function feed(j) {
    if (!j || !Array.isArray(j.events) || !state().on) return j;
    j.events.forEach(function (ev) {
      if (!ev || !hidden(ev.promotion, ev.date) || !Array.isArray(ev.bouts) || !ev.bouts.some(over)) return;
      ev.bouts.forEach(function (b, i) {
        b.winner = ""; b.method = ""; b.round = null; delete b.state;
        ["aRecord", "bRecord", "aForm", "bForm"].forEach(function (k) { delete b[k]; });
        if (flips(b.a, b.b, i ? "" : ev.name)) {
          var a = b.a; b.a = b.b; b.b = a;
          if (b.odds) b.odds = Object.assign({}, b.odds, { a: b.odds.b, b: b.odds.a });
        }
      });
    });
    return j;
  }

  // Fight Week Intel: no headline from the day of a hidden card on, whichever
  // card it is filed under ("X wants a rematch" shows under the next one).
  function intel(j) {
    var s = state(), from = "";
    if (!j || !j.events || !s.on) return j;
    var ds = [];
    if (typeof EVENTS !== "undefined") EVENTS.forEach(function (e) { if (hidden("ufc", e.date) && e.date <= today()) ds.push(e.date); });
    from = ds.sort()[0]; if (!from) return j;
    Object.keys(j.events).forEach(function (k) {
      var e = j.events[k];
      if (e && Array.isArray(e.items)) e.items = e.items.filter(function (it) { return it && it.published && String(it.published) < from; });
    });
    return j;
  }

  var api = { raw: null, KEY: KEY, keepDays: keepDays, state: state, save: save, today: today, firstDay: firstDay, hidden: hidden, apply: apply, feed: feed, intel: intel };
  return api;
})();
if (typeof window !== "undefined") Spoiler.apply(window);
if (typeof module !== "undefined" && module.exports) module.exports = Spoiler;
