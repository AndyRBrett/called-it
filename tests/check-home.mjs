// check:home: the home screen stays short enough to get around.
//
// Six cards, each starting open with two full bouts, made it about ten phones
// tall. Now the next card (and any other inside a week) starts open and the
// rest start closed. The ways that could go wrong: hiding the card people came
// for, hiding what a search found, or closing a card again on the next redraw.
import { readFileSync, existsSync } from "node:fs";
import { join, dirname, extname } from "node:path";
import { fileURLToPath } from "node:url";
import http from "node:http";
import { launchChromium } from "./lib/browser.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
let failures = 0;
const check = (name, cond, extra = "") => cond ? console.log("  ✓ " + name) : (failures++, console.error("  ✗ " + name + (extra ? "\n      " + extra : "")));

let chromium = null;
try { ({ chromium } = await import("playwright")); } catch { /* below */ }
if (!chromium) { console.error("  ✗ Playwright not installed (npm install)"); process.exit(1); }
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".png": "image/png" };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split("?")[0]); if (p === "/") p = "/index.html";
  const file = join(ROOT, p);
  if (!file.startsWith(ROOT) || !existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": TYPES[extname(file)] || "application/octet-stream" }); res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await launchChromium(chromium);
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block", reducedMotion: "reduce" });
  const page = await ctx.newPage(), errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route((u) => !u.href.startsWith(base), (r) => r.abort());
  await page.addInitScript(() => { localStorage.setItem("ufc_whatsnew_seen", "9999"); });
  await page.goto(base + "/index.html", { waitUntil: "load", timeout: 20000 });
  // Cards of its own, by days from today, so the test never depends on the calendar.
  const cards = () => page.evaluate(() => [...document.querySelectorAll("#app .ev-band")].map((b) => ({ name: b.querySelector(".ev-name").textContent,
    open: getComputedStyle(b.nextElementSibling).display !== "none", aria: b.getAttribute("aria-expanded"), tag: !!b.querySelector(".b-next") })));
  await page.evaluate(() => {
    const day = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString("en-CA");
    const bout = (n1, n2, lbl, wc) => ({ f1: { n: n1, r: "9-1-0" }, f2: { n: n2, r: "8-2-0" }, lbl, wc, odds: null, winner: "", method: "", state: "" });
    const card = (n, name, a, b) => ({ id: "h" + n, name, date: day(n), time: "21:00", prelimTime: "18:00", loc: "Houston", tv: "", fights: [bout(a, "Mia Stone", "Main Event", "Lightweight"), bout(b, "Eve Park", "Co-Main", "Flyweight")] });
    EVENTS.splice(0, EVENTS.length, card(3, "Card One", "Rosa Vega", "Ana Cruz"), card(6, "Card Two", "Kim Lane", "Joy Reed"), card(20, "Card Three", "Zoe Marsh", "Lia Holt"), card(40, "Card Four", "Uma Finch", "Ivy Rowe"));
    buildReg(); preds = {}; render();
  });
  let c = await cards();
  check("the next card and the one inside a week start open, the rest closed", JSON.stringify(c.map((x) => x.open)) === "[true,true,false,false]" && c[0].tag, JSON.stringify(c));
  check("…and say so to a screen reader", c.every((x) => x.aria === String(x.open)));
  await page.evaluate(() => { document.querySelectorAll("#app .ev-band")[2].click(); render(); });
  c = await cards();
  check("a card you open stays open through a redraw", c[2].open && c[2].aria === "true" && !c[3].open);
  await page.evaluate(() => { document.querySelectorAll("#app .ev-band")[0].click(); render(); });
  c = await cards();
  check("a card you close stays closed", !c[0].open && c[0].aria === "false");
  // The question of the day: one a day, the same for everyone, both numbers
  // after you answer, and a streak that a missed day ends.
  const dq = await page.evaluate(() => {
    const ev = EVENTS[0], box = document.getElementById("dailyQ"), r = {}, set = (d) => { localStorage.setItem("ufc_daily", JSON.stringify(d)); dqSync(); }, day = _dqDay(Date.now());
    const stat = (rch, ht, rec) => ({ rch, ht, rec, dob: "Jan 1, 1995", stn: "Orthodox", form: [{ r: "W", m: "Dec" }] });
    r.bare = (localStorage.removeItem("ufc_daily"), [ev.fights[0].f1, ev.fights[0].f2, ev.fights[1].f1, ev.fights[1].f2].forEach((x) => { x.s = null; delete FIGHTER_STATS[x.n]; }), dqSync(), !box.querySelector(".dq-b") && !!box.querySelector(".dq-two.solo"));
    const rk = RANKINGS, old = RESULTS_ARCHIVE; RANKINGS = {}; RESULTS_ARCHIVE = {}; _mf.qDay = _blAt.day = -1; dqSync(); r.none = box.hidden; RANKINGS = rk; RESULTS_ARCHIVE = old; _mf.qDay = _blAt.day = -1;
    ev.fights[0].f1.s = stat('70"', "5' 8\"", "9-1-0"); ev.fights[0].f2.s = stat('74"', "5' 8\"", "8-2-0"); ev.fights[1].f1.s = stat('66"', "5' 5\"", "9-1-0"); ev.fights[1].f2.s = stat('64"', "5' 4\"", "8-2-0");
    dqSync(); r.shown = !box.hidden && box.querySelectorAll(".dq-b").length === 2; r.tall = Math.round(box.getBoundingClientRect().height);
    const seen = new Set(), ask = [...Array(4).keys()].map((i) => dqQuestion(ev, day + i)); ask.forEach((q) => seen.add(q.f1 + q.q)); r.fresh = seen.size === 4; r.same = JSON.stringify(dqQuestion(ev, day)) === JSON.stringify(ask[0]);
    r.true = ask.every((q) => { const f = ev.fights.find((x) => x.f1.n === q.f1); return q.vals.every(Boolean) && [f.f1.n, f.f2.n].includes(q.ans); });
    const q = ask[0], wrong = q.ans === q.f1 ? q.f2 : q.f1; [...box.querySelectorAll(".dq-b")].find((b) => b.textContent === wrong).click();
    const bs = [...box.querySelectorAll(".dq-b:not(.dq-pick)")]; r.told = bs.every((b, i) => b.disabled && b.textContent.includes(q.vals[i])) && box.querySelector(".right").textContent.includes(q.ans) && box.querySelector(".wrong").textContent.includes(wrong);
    r.one = /1 day in a row/.test(box.textContent); dqAnswer(q, q.ans); r.once = JSON.parse(localStorage.getItem("ufc_daily")).said === wrong;
    const un = userName, one = () => [...box.querySelectorAll(".dq-pick")], links = () => [...box.querySelectorAll(".dq-go")]; userName = "🥊 T"; window.syncPick = () => {}; const open0 = ev.fights.filter((f) => !_myPickKey(ev, f)).length;
    r.asks = one().length === 2 && one()[0].getAttribute("aria-label") === "Pick " + q.f1; one()[1].click(); const mine = ev.fights.find((f) => f.f1.n === q.f1);
    r.called = preds[pk(ev, mine)] === q.f2 && one().length === 0 && new RegExp("You've got " + shortNm(q.f2)).test(box.textContent) && box.textContent.includes(ev.fights.length - open0 + 1 + " of " + ev.fights.length + " called");
    links()[0].click(); r.went = document.getElementById("fnMode").classList.contains("open") && fnFights[fnIdx].f1.n === q.f1; closeFN();
    const nextF = [...ev.fights].reverse().find((f) => !_myPickKey(ev, f)); links().at(-1).click(); r.next = one()[0].getAttribute("aria-label") === "Pick " + nextF.f1.n;
    for (let i = 0; i < 20 && (one()[0] || links().at(-1)) && !/whole card/.test(box.textContent); i++) { if (one()[0]) one()[0].click(); else links().at(-1).click(); }
    r.full = ev.fights.every((f) => _myPickKey(ev, f)) && /The whole card is called/.test(box.textContent) && one().length === 0;
    Object.keys(preds).forEach((k) => delete preds[k]); userName = un;
    set({ last: day - 1, streak: 4, said: "x", q }); r.kept = /4 days in a row/.test(box.textContent) && !box.querySelector(".dq-b").disabled; box.querySelector(".dq-b").click(); r.five = /5 days in a row/.test(box.textContent);
    set({ last: day - 2, streak: 4, said: "x", q }); r.lost = !/in a row/.test(box.textContent);
    const was = fightLocked; fightLocked = () => true; dqSync(); r.live = box.hidden; fightLocked = was;
    dqSync(); box.querySelector(".dq-mf").click(); r.mf = document.getElementById("mfBg").classList.contains("open") && document.querySelectorAll("#mfBody .dq-b").length === 8 && [...document.querySelectorAll("#mfBody button")].every((b) => b.getBoundingClientRect().height >= 44); mfTry(""); mfClose(); r.back = /Clue 2 of 5/.test(box.textContent); localStorage.removeItem("ufc_mystery");
    localStorage.removeItem("ufc_daily"); ev.fights.forEach((f) => { f.f1.s = f.f2.s = undefined; }); dqSync(); return r;
  });
  // A fight without odds says so, once per card and on its own pick screen.
  const odds = await page.evaluate(() => {
    const o = { f1: -120, f2: 100 }, none = [null, undefined, { f1: null, f2: 100 }], ev = EVENTS.find((e) => !evConcluded(e) && e.fights.length > 1 && e.fights.every((f) => !f.winner && !fightLocked(e, f)));
    const r = { all: oddsSay([o, o], true) + oddsSay([], true) + oddsSay([o], false), some: oddsSay([o, ...none], true), noUfc: oddsSay(none, true), noOther: oddsSay(none, false), someOther: oddsSay([o, null], false) };
    const was = ev.fights.map((f) => f.odds), at = (x) => { ev.fights.forEach((f, i) => { f.odds = x(i); }); render(); return document.querySelector("#app .odds-note")?.textContent || ""; };
    r.card = at((i) => (i ? null : o)); openFN(ev); const said = () => document.querySelector("#fn-info .fn-no-odds")?.textContent || "", bar = () => !!document.querySelector("#fn-info .fn-odds");
    r.pick = [fnIdx = fnFights.indexOf(ev.fights[1]), updateFN(), said(), bar()].slice(2).join(); fnIdx = fnFights.indexOf(ev.fights[0]); updateFN(); r.priced = [said(), bar()].join(); closeFN();
    renderParlayBuilder(ev); r.build = document.querySelector("#parlayBuilder .pl-empty").textContent; ev.fights.forEach((f) => { f.odds = o; }); renderParlayBuilder(ev); r.build2 = document.querySelectorAll("#parlayBuilder .pl-bout").length === ev.fights.length;
    r.full = [...document.querySelectorAll("#app .odds-note")].length; at(() => o); r.gone = !document.getElementById("app").textContent.includes(" of " + ev.fights.length + " fights so far"); at((i) => was[i]); return r;
  });
  check("a card says how many of its fights have odds, and nothing once they all do", odds.all === "" && odds.some === "Odds are out for 1 of 4 fights so far." && /^Odds aren't out yet/.test(odds.noUfc) && /^Odds are out for 1 of \d+ fights so far\.$/.test(odds.card) && odds.gone, JSON.stringify(odds));
  check("...and a card from another promotion says what that costs, without promising any", odds.noOther === "No odds for this card, so no underdog bonus." && /no underdog bonus/.test(odds.someOther) && !/yet|so far/.test(odds.noOther + odds.someOther), JSON.stringify(odds));
  check("the pick screen says so where the odds would be, and Parlay Picks says it takes two", odds.pick === "Odds not out yet,false" && odds.priced === ",true" && /^Only one fight/.test(odds.build) && odds.build2, JSON.stringify(odds));
  const bot = await page.evaluate(() => {
    const box = document.getElementById("botStrip"), keep = [_sessEmail, _rooms, SPORT, _sportFeed], o = {}; _sessEmail = () => null; _rooms = [];
    SPORT = "ufc"; bbStripSync(); o.ufc = !box.hidden; SPORT = "rizin"; _sportFeed = null; bbStripSync(); dqSync(); o.loading = box.hidden && document.getElementById("dailyQ").hidden;
    [_sessEmail, _rooms, SPORT, _sportFeed] = keep; bbStripSync(); dqSync(); return o;
  });
  check("the FightBot box and the daily games wait for another promotion's card instead of flashing up", bot.ufc && bot.loading, JSON.stringify(bot));
  check("the question of the day shows in a small box, and not at all without the numbers for one", dq.bare && dq.none && dq.shown && dq.tall < 215, JSON.stringify(dq));
  check("the mystery fighter opens from the same box, and it says where you got to", dq.mf && dq.back, JSON.stringify(dq));
  check("...it's the same for everyone, true to the numbers, and doesn't repeat day to day", dq.same && dq.fresh && dq.true, JSON.stringify(dq));
  check("...one answer a day, then both numbers and a way to pick that fight", dq.told && dq.once && dq.went, JSON.stringify(dq));
  check("...and it asks who wins right there: one tap is the real pick, the next fight waits until asked", dq.asks && dq.called && dq.next && dq.full, JSON.stringify(dq));
  check("...the streak counts days in a row, and a missed day ends it", dq.one && dq.kept && dq.five && dq.lost, JSON.stringify(dq));
  check("...and it's gone once the card is under way", dq.live);
  await page.evaluate(() => { document.querySelectorAll("#app .ev-band")[0].click(); curSearch = "finch"; render(); });
  c = await cards();
  check("a search opens the card its fighter is on", c.length >= 1 && c.filter((x) => x.name === "Card Four").every((x) => x.open) && c.some((x) => x.name === "Card Four"), JSON.stringify(c));
  await page.evaluate(() => { curSearch = ""; render(); });
  const look = await page.evaluate(() => {
    const mu = document.querySelector("#app .mu"), [l, r] = [...mu.querySelectorAll(":scope > .ft")].map((x) => x.getBoundingClientRect().top);
    const all = [...document.querySelectorAll("button,select,input,textarea")];
    return { tops: Math.abs(l - r), arial: all.filter((e) => /^arial/i.test(getComputedStyle(e).fontFamily)).map((e) => e.id || e.className), x: all.filter((e) => e.textContent.trim() === "x").length,
      qp: Math.min(...[...document.querySelectorAll("#app .ev-qp")].map((e) => e.getBoundingClientRect().height).filter(Boolean)) };
  });
  check("both fighters start on the same line", look.tops < 1, String(look.tops));
  check("no button or field falls back to the browser's own font", look.arial.length === 0, look.arial.slice(0, 5).join());
  check("every close button is the same ✕", look.x === 0);
  check("Quick Pick is a full 44px target on every card", look.qp >= 44, String(look.qp));
  // Fight night: the top card says how you're doing, not how full your card is.
  const night = await page.evaluate(() => {
    const read = () => { updateCountdown(); const t = (i) => document.getElementById(i).textContent;
      return { label: t("cd-label"), rows: ["picks", "methods", "locks"].map((x) => t("cd-" + x + "-l") + " " + t("cd-" + x + "-n")).join(" | ") }; };
    const day = new Date(Date.now() - 6 * 36e5).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
    const bout = (a, b, lbl, x) => ({ f1: { n: a, r: "9-1-0" }, f2: { n: b, r: "8-2-0" }, lbl, wc: "Lightweight", odds: { f1: 200, f2: -250 }, winner: "", method: "", state: "", ...x });
    const ev = { id: "n1", name: "Card Night", date: day, time: "00:01", prelimTime: "", loc: "Houston", tv: "", fights: [
      bout("Rosa Vega", "Mia Stone", "Main Event"), bout("Ana Cruz", "Eve Park", "Co-Main"), bout("Kim Lane", "Joy Reed", "Prelim"), bout("Zoe Marsh", "Lia Holt", "Prelim")] };
    EVENTS.splice(0, EVENTS.length, ev); buildReg(); preds = {}; preds_method = {}; preds_conf = {};
    ev.fights.forEach((f) => { preds[pk(ev, f)] = f.f1.n; });
    preds_method[pk(ev, ev.fights[3])] = "KO/TKO"; preds_conf[pk(ev, ev.fights[2])] = 1;
    const real = currentEvent; currentEvent = () => ev;
    const before = read();
    Object.assign(ev.fights[3], { winner: "Zoe Marsh", method: "KO/TKO", state: "post" });   // 1 + 0.5 method + 0.5 underdog
    Object.assign(ev.fights[2], { winner: "Joy Reed", method: "Decision", state: "post" });   // a missed lock: -1
    const during = read(), n = heroNight(ev);
    Object.assign(ev.fights[1], { winner: "Ana Cruz", method: "Sub", state: "post" }); Object.assign(ev.fights[0], { winner: "Rosa Vega", method: "Sub", state: "post" });
    const after = { ...read(), n: heroNight(ev) };
    currentEvent = real; return { before, during, n, after };
  });
  check("before a result the card counts your picks", /^Your picks .*Methods .*Locks/.test(night.before.rows), JSON.stringify(night.before));
  check("once fights are decided it says Live now, how many you got right, your points and what's to come",
    night.during.label === "Live now" && night.during.rows === "Right 1 of 2 | Points 1 | To come 2 of 4", JSON.stringify(night.during));
  check("a finished card goes back to your picks", night.after.label === "Last event" && night.after.n === null && /^Your picks/.test(night.after.rows), JSON.stringify(night.after));
  // Short by default: a closed card is a strip, weight classes wait behind the
  // magnifier, and the full pick history opens from the Picks tab.
  const short = await page.evaluate(() => {
    const day = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString("en-CA");
    const bout = (n1, n2, lbl, wc) => ({ f1: { n: n1, r: "9-1-0" }, f2: { n: n2, r: "8-2-0" }, lbl, wc, odds: null, winner: "", method: "", state: "" });
    const card = (n, name, a) => ({ id: "s" + n, name, date: day(n), time: "21:00", prelimTime: "18:00", loc: "Houston", tv: "", fights: [bout(a, "Mia Stone", "Main Event", "Lightweight"), bout("Kim Lane", "Eve Park " + n, "Co-Main", "Flyweight")] });
    EVENTS.splice(0, EVENTS.length, card(3, "UFC Fight Night: Vega vs. Stone", "Rosa Vega"), card(40, "UFC Fight Night: Marsh vs. Stone", "Zoe Marsh"));
    for (const k in _collapsed) delete _collapsed[k];
    buildReg(); preds = {}; preds[pk(EVENTS[0], EVENTS[0].fights[0])] = "Rosa Vega"; curFilter = "all"; curSearch = ""; render(); updatePicksWidget();
    const seen = (sel) => { const e = document.querySelector(sel); return !!e && e.getClientRects().length > 0; };
    const band = document.querySelectorAll("#app .ev-band")[1], qp = band.querySelector(".ev-qp").getBoundingClientRect();
    const out = { h: band.offsetHeight, text: band.innerText.replace(/\s+/g, " "), qp: qp.height, home: [seen(".filter-wrap"), seen("#picksWidget")] };
    focusSearch(); out.open = [seen("#fighterSearch"), seen('.ftab[data-f="Flyweight"]')];
    document.querySelector('.ftab[data-f="Flyweight"]').click(); closeSearch(); out.kept = seen('.ftab[data-f="all"]');
    document.querySelector('.ftab[data-f="all"]').click(); out.gone = !seen(".filter-wrap");
    openPicksSheet(); [...document.querySelectorAll("#picksSheet .ps-all")].find((b) => /past picks/.test(b.textContent)).click(); out.hist = seen("#picksBody");
    togglePicks(); out.shut = !seen("#picksWidget");
    return out;
  });
  check("a closed card is a strip that still says when, who and how much you've picked, with a full-size Quick Pick",
    short.h <= 100 && /Marsh vs\. Stone/i.test(short.text) && !/Fight Night|Houston/i.test(short.text) && /0\/2 picked/i.test(short.text) && short.qp >= 44, JSON.stringify(short));
  check("weight classes open from the magnifier, stay while one is on, and go with All",
    !short.home[0] && short.open.every(Boolean) && short.kept && short.gone, JSON.stringify(short));
  check("your full pick history is off the home screen until the Picks tab opens it", !short.home[1] && short.hist && short.shut, JSON.stringify(short));
  const find = await page.evaluate(() => {
    const st = { "Ian Machado garry": { rec: "17-1-0", fetched_at: "2026-01-01" }, "Ian Machado Garry": { rec: "18-2-0", fetched_at: "2026-11-01" }, "Lone'er Kay": { rec: "2-0-0", fetched_at: "2026-11-01" }, "Loneer Kay": { rec: "1-0-0", fetched_at: "2026-02-01" }, "Al Garry": { rec: "5-0-0" } };
    const real = {}; Object.keys(FIGHTER_STATS).forEach((n) => { const k = _nmFold(nmKey(n)).replace(/[^a-z]/g, ""); (real[k] = real[k] || []).push(n); });
    const twice = Object.values(real).filter((x) => x.length > 1).filter((x) => searchFighters(_nmFold(x[0]).split(" ").pop(), FIGHTER_STATS, 99).filter((h) => x.includes(h.n)).length > 1);
    const garry = searchFighters("garry", st, 6).map((x) => x.s.rec).sort().join(), kay = searchFighters("kay", st, 6).map((x) => x.s.rec).join();
    const seen = (sel) => { const e = document.querySelector(sel); return !!e && e.getClientRects().length > 0; };
    focusSearch(); const i = document.getElementById("fighterSearch"); i.value = "garry"; setSearch("garry"); const up = seen("#searchMore");
    setSport("rizin"); const over = seen("#searchMore"), left = i.value; setSport("ufc"); return { garry, kay, twice, up, over, left, back: seen("#searchMore") };
  });
  check("search lists a fighter once, with their latest numbers, whichever way the stats spell them", find.garry === "18-2-0,5-0-0" && find.kay === "2-0-0" && find.twice.length === 0, JSON.stringify(find));
  check("switching to another promotion closes the search and its results", find.up && !find.over && !find.left && !find.back, JSON.stringify(find));
  const near = await page.evaluate(() => {
    const vis = (sel) => { const e = document.querySelector(sel); return !!e && e.getClientRects().length > 0; };
    window.scrollTo(0, 900); focusSearch(); const i = document.getElementById("fighterSearch"); i.value = "prochazka"; setSearch("prochazka");
    const r = document.querySelector("#searchMore .search-hit").getBoundingClientRect(), out = { bottom: r.bottom, hero: vis(".hero") };
    goTab("cards"); return { ...out, back: vis(".hero"), box: vis("#fighterSearch"), left: i.value, y: scrollY };
  });
  check("a search shows its match near the top, clear of the keyboard, and Cards brings the home screen back",
    near.bottom < 330 && !near.hero && near.back && !near.box && !near.left, JSON.stringify(near));
  await page.evaluate(() => { document.body.style.minHeight = ""; toggleMoreMenu(); }); await page.waitForTimeout(350);
  const mn = await page.evaluate(() => { const e = document.querySelector(".drawer-scroll"), b = [...document.querySelectorAll("#moreMenu .btn-more-item")].filter((x) => x.getClientRects().length); const o = { over: e.scrollHeight - e.clientHeight, small: b.filter((x) => x.offsetHeight < 44 || x.scrollWidth > x.clientWidth + 1).map((x) => x.textContent.trim()) }; closeMoreMenu(); return o; });
  check("the whole menu shows without scrolling, every row still full size", mn.over <= 0 && !mn.small.length, JSON.stringify(mn));
  const info = await page.evaluate(() => { document.getElementById("lbPanel").classList.add("open"); const m = document.getElementById("lbInfoModal"); m.classList.add("open"); const o = { over: m.scrollHeight - m.clientHeight, pts: [...m.querySelectorAll(".lb-info-row:not([hidden]) .lb-info-pts")].map((x) => x.textContent).join(), shut: m.querySelectorAll("details:not([open])").length }; m.classList.remove("open"); document.getElementById("lbPanel").classList.remove("open"); return o; });
  check("League's points guide fits the screen, with the fine print folded", info.over <= 0 && info.pts === "1 pt,+0.5 pt,+0.5 pt,+1 pt,+1 pt,+1 pt,−1 pt" && info.shut === 6, JSON.stringify(info));
  const ctl = await page.evaluate(() => {
    const up = () => !document.querySelector("#lbPanel .lb-ctl").hidden;
    lbCtl(true); const off = up(); setSport("rizin"); loadLeaderboard(); const on = up();
    setSport("ufc"); return { off, on };
  });
  check("the board's controls come back for another promotion after the signed-out UFC board hid them", !ctl.off && ctl.on, JSON.stringify(ctl));
  const rc = await page.evaluate(() => {
    renderCardRecap({ date: "2026-12-12", evName: "UFC Fight Night: Vega vs. Stone", title: { holder: "Vic", changed: true, pts: 9 }, stories: [{ em: "🔥", text: "A story" }],
      me: { correct: 8, total: 12, pts: 9.5, cardRank: 2, of: 5, rankBefore: 3, rankAfter: 2, upset: null }, standings: [{ base: "vic", name: "Vic", rank: 1, pts: 10, correct: 9, total: 12 }] });
    const t = document.getElementById("rc-body").innerText, g = document.getElementById("rc-gotit-btn").getBoundingClientRect(); closeCardRecap();
    return { order: [/your night/i, /8\/12/, /9\.5/, /#2\s*of 5/, /stories/i, /standings/i].map((r) => t.search(r)), upset: /Best upset/.test(t), h: g.height };
  });
  check("the card recap leads with your night, and leaves out an upset you didn't have", rc.order.every((x, i) => x >= 0 && (!i || x > rc.order[i - 1])) && !rc.upset && rc.h >= 44, JSON.stringify(rc));
  // The recap says how your matchup came out, and leads on to the next card.
  const on = await page.evaluate(() => {
    const keep = [roomStripRoom, mmBrief, preds, _commRows], last = EVENTS.filter((e) => evConcluded(e)).pop() || EVENTS[0], nx = currentEvent(Date.now());
    const show = (date) => renderCardRecap({ date, evName: "x", title: { holder: "Vic", changed: true, pts: 9 }, stories: [], me: { correct: 1, total: 2, pts: 1, cardRank: 2, of: 5, rankBefore: 3, rankAfter: 2, upset: null }, standings: [] });
    const btn = () => document.getElementById("rc-gotit-btn").textContent, mu = () => document.getElementById("rc-mu").textContent;
    preds = {}; roomStripRoom = () => null; show("2000-01-01"); const go = btn(), none = mu();
    roomStripRoom = () => ({ id: "r", name: "Crew", members: [] }); mmBrief = () => ({ m: { foe: "z", me: 11.5, them: 9, res: "w" }, state: "final", name: "Riley" });
    _rcMuSync(last.date); const won = mu(); rcGo(); const picking = fnModeOpen() && fnEv === nx && !document.getElementById("recap-overlay").classList.contains("open"); closeFN();
    preds = { [pk(nx, nx.fights[0])]: nx.fights[0].f1.n }; show("2000-01-01"); const plain = btn(); rcGo(); const shut = !fnModeOpen();
    [roomStripRoom, mmBrief, preds, _commRows] = keep; return { go, none, won, picking, plain, shut };
  });
  check("the recap says how your matchup came out, and its button starts the next card you haven't picked", on.go === "Pick the next card" && on.none === "" && on.won === "🆚 vs. RileyWon 11.5–9" && on.picking && on.plain === "Got it" && on.shut, JSON.stringify(on));
  const nr = await page.evaluate(async () => {
    const keep = [_sessEmail, _roomRpc, roomsLoad, _rooms, _roomsFor, shareRoom], r = { id: "r9", name: "Fight Pals", code: "QWERTY2345", owner_id: USER_ID, members: [{ user_id: USER_ID }] }; let shared = "";
    _sessEmail = () => "a@b.c"; _roomsFor = USER_ID; _rooms = []; roomsLoad = () => Promise.resolve(); _roomRpc = () => { _rooms = [r]; return Promise.resolve(r); }; shareRoom = (id) => { shared = id; };
    _circleSig = ""; openRoomSheet(); const alone = document.getElementById("roomList").textContent; document.getElementById("roomNewName").value = "Fight Pals"; roomCreateSubmit(); await new Promise((x) => setTimeout(x, 60));
    const box = document.getElementById("roomList"), said = box.textContent, forms = document.getElementById("roomForms").style.display; box.querySelector(".nm-btn").click(); closeRoomSheet(); openRoomSheet(); const again = document.getElementById("roomList").textContent; closeRoomSheet(); selectRoom(null);
    [_sessEmail, _roomRpc, roomsLoad, _rooms, _roomsFor, shareRoom] = keep; return { alone, said, forms, shared, again };
  });
  check("a new room goes straight to its invite", nr.alone === "" && /Fight Pals is ready/.test(nr.said) && /QWERTY2345/.test(nr.said) && nr.forms === "none" && nr.shared === "r9" && !/is ready/.test(nr.again), JSON.stringify(nr));
  // Challenges start from their own sheet, and a settled one can be run back.
  const ch = await page.evaluate(() => {
    const keep = [_lbSorted, _lbShown, _challenges, userName, USER_ID, _chalNextEv, resolveChallenge, fetchChallenges], nx = currentEvent(Date.now());
    USER_ID = "me"; userName = "🥊 Me"; _chalNextEv = () => nx; fetchChallenges = () => {}; _lbShown = null; _challenges = [];
    _lbSorted = [{ nickname: "🐺 Riley", user_id: "r" }, { nickname: "🥊 Me", user_id: "me", isMe: true }, { nickname: "🔥 Casey", user_id: "c" }];
    const board = _lbSorted; _lbSorted = []; openChallengeInbox(); const early = document.querySelectorAll("#chalList .chal-rivals button").length; _lbSorted = board; _chalRivalSync();
    const late = document.querySelectorAll("#chalList .chal-rivals button").length; closeChalSheet();
    openChallengeInbox(); const names = [...document.querySelectorAll("#chalList .chal-rivals button")].map((b) => b.textContent).join();
    document.querySelectorAll("#chalList .chal-rivals button")[1].click(); const to = document.getElementById("chalComposeTitle").textContent;
    const c = (id) => ({ id, challenger_id: "me", challenger_name: "🥊 Me", target_id: "r", target_name: "🐺 Riley", event_date: "2000-01-0" + id, event_name: "x", stake: "Loser wears my jersey", status: "accepted", created_at: "2000-01-0" + id });
    resolveChallenge = () => ({ kind: "decided", winner: "🥊 Me", loser: "🐺 Riley" }); _challenges = [c(1), c(2)]; openChallengeInbox();
    const again = [...document.querySelectorAll("#chalList .chal-act-btn")].filter((b) => /Rematch/.test(b.textContent)); again[0].click();
    const out = { early, late, names, to, n: again.length, back: document.getElementById("chalComposeTitle").textContent, stake: document.getElementById("chalStakeInput").value };
    closeChalSheet(); closeLeaderboard(); [_lbSorted, _lbShown, _challenges, userName, USER_ID, _chalNextEv, resolveChallenge, fetchChallenges] = keep; return out;
  });
  check("Challenges fills in once the board has loaded", ch.early === 0 && ch.late === 2, JSON.stringify(ch));
  check("Challenges lists who you can call out, never you, and offers one rematch per rival at the same stakes", ch.names === "⚔️ 🐺 Riley,⚔️ 🔥 Casey" && /Casey/.test(ch.to) && ch.n === 1 && /Riley/.test(ch.back) && ch.stake === "Loser wears my jersey", JSON.stringify(ch));
  // Another promotion's list moves on to the next open fight, unless motion is off.
  const go = await page.evaluate(async () => {
    const keep = [_sportGoTo, _sportPicks, FN_AUTO_MS, window.matchMedia, curSport, sportLocked], went = []; _sportGoTo = (p, e, b) => went.push(b.a); FN_AUTO_MS = 20; curSport = () => "rizin"; sportLocked = (e, b) => b.a === "C";
    const ev = { date: "2099-01-01", bouts: ["A", "B", "C", "D"].map((a) => ({ a, b: a + "2" })) }, wait = () => new Promise((r) => setTimeout(r, 60)); _sportPicks = { [sportKey("rizin", ev.date, "A", "A2")]: "A", [sportKey("rizin", ev.date, "B", "B2")]: "B" };
    _sportNextOpen("rizin", ev, ev.bouts[0]); await wait(); const calm = went.length; window.matchMedia = () => ({ matches: false, addEventListener() {} });
    _sportNextOpen("rizin", ev, ev.bouts[0]); await wait(); const one = went.join(); _sportNextOpen("rizin", ev, ev.bouts[0]); document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); await wait(); const held = went.length;
    [_sportGoTo, _sportPicks, FN_AUTO_MS, window.matchMedia, curSport, sportLocked] = keep; return { calm, one, held };
  });
  check("another promotion's list moves on to the next fight without a pick, and a touch stops it", go.calm === 0 && go.one === "D" && go.held === 1, JSON.stringify(go));
  const sm = await page.evaluate(() => {
    renderSim({ f1: { n: "Rosa Vega" }, f2: { n: "Mia Stone" } }, { runs: 5000, rounds: 3, win: [60, 40], top: { side: 0, method: "ko", round: 1, pct: 22 }, how: [{ ko: 30, sub: 6, dec: 24 }, { ko: 10, sub: 0, dec: 30 }], finishRound: [0, 20, 15, 11], distance: 54, story: ["R1: x"] });
    return { rows: [...document.querySelectorAll("#sim-body .sim-duo")].map((r) => [...r.children].map((c) => c.textContent).join("|")), folded: !document.querySelector("#sim-body .sim-when").open };
  });
  check("Fight Sim sets each fighter's ways to win side by side, as a share of their own wins", sm.rows.join() === "50%|KO/TKO|25%,10%|Submission|0%,40%|Decision|75%" && sm.folded, JSON.stringify(sm));
  // A computer gets the same page in one column down the middle; a phone is untouched.
  const wide = async (w) => { await page.setViewportSize({ width: w, height: 900 }); return page.evaluate(() => {
    const at = (e) => { const b = e.getBoundingClientRect(); return [b.left, innerWidth - b.right].map(Math.round); };
    openLeaderboard(); const row = document.createElement("div"); row.id = "wideT"; row.textContent = "x"; document.getElementById("lbBody").appendChild(row);
    const out = { band: at(document.querySelector("#app .ev-band")), hero: at(document.getElementById("cd-wrap")), board: at(row), tabs: at(document.getElementById("tabCards"))[0], bar: at(document.getElementById("tabBar")).join(), over: document.documentElement.scrollWidth > innerWidth };
    row.remove(); closeLeaderboard(); return out; }); };
  const w1440 = await wide(1440), w390 = await wide(390);
  check("on a computer the page, the hero, the board and the tabs share one 820px column, and the bars still run full width",
    [w1440.band, w1440.hero, w1440.board].every((b) => b.every((x) => Math.abs(x - 310) <= 10)) && Math.abs(w1440.tabs - 310) <= 10 && w1440.bar === "0,0" && !w1440.over, JSON.stringify(w1440));
  check("…and a phone keeps its 12px edges", [w390.band, w390.hero, w390.board].every((b) => b.join() === "12,12") && w390.tabs === 6, JSON.stringify(w390));
  const empty = await page.evaluate(() => {
    const keep = [_lbSorted, _lbShown, _challenges, _chalGot, fetchChallenges, openInvite]; let asked = 0; fetchChallenges = () => {}; openInvite = () => asked++;
    _lbSorted = []; _lbShown = []; _challenges = []; _chalGot = "ok"; openChallengeInbox();
    const b = [...document.querySelectorAll("#chalList button")]; b[0]?.click(); const shut = !document.getElementById("chalSheet").classList.contains("open");
    closeLeaderboard(); [_lbSorted, _lbShown, _challenges, _chalGot, fetchChallenges, openInvite] = keep; return { b: b.map((x) => x.textContent).join(), asked, shut };
  });
  check("with nobody to challenge yet, Challenges offers to invite somebody", empty.b === "Invite friends" && empty.asked === 1 && empty.shut, JSON.stringify(empty));
  check("no page errors", errors.length === 0, errors.join("\n"));
} finally { await browser.close(); server.close(); }
if (failures) { console.error(`\ncheck:home — ${failures} failure(s)`); process.exit(1); }
console.log("\ncheck:home — the next card is open, the rest are one tap away.");
