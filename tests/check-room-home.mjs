// check:roomhome: your room on the home screen, before the card starts.
//
// It counts who's in for the next card. The ways that could go wrong: showing
// a pick (the server only ever sends counts), showing someone from outside the
// room or another account's room, staying up once the card has started, or
// counting a pick that never reached the account.
//
// It also measures the home screen (2026-12-22: three different side margins,
// a card touching the line above it, and rings that rested half scrolled):
// every section sits on one margin with one gap, on small and large iPhones.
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
  const setup = (o) => page.evaluate(async (a) => {
    const day = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
    const bout = (n1, n2, lbl) => ({ f1: { n: n1, r: "9-1-0" }, f2: { n: n2, r: "8-2-0" }, lbl, wc: "Lightweight", odds: null, winner: "", method: "", state: "pre" });
    EVENTS.splice(0, EVENTS.length, { id: "r", name: "Card One", date: day(a.days), time: "21:00", prelimTime: a.days ? "18:00" : "00:00", loc: "Houston", tv: "", fights: [bout("Rosa Vega", "Mia Stone", "Main Event"), bout("Ana Cruz", "Eve Park", "Co-Main")] });
    buildReg(); USER_ID = "me"; userName = "🥊 Me"; SPORT = "ufc"; _roomsFor = a.owner || "me"; lbRoom = null; _roomsAt = Date.now();
    const ev = EVENTS[0], hit = (u, n, f) => ({ user_id: u, nickname: n, f1: f.f1.n, f2: f.f2.n, updated_at: "2026-01-01T00:00:00Z" });
    window.__asked = 0;
    window._cardPickedBouts = () => { window.__asked++; return Promise.resolve([hit("r1", "🐺 Riley", ev.fights[0]), hit("r1", "🐺 Riley", ev.fights[1]), hit("c1", "Casey", ev.fights[0]), hit("zz", "Outsider", ev.fights[0])]); };
    window._commRows = [{ user_id: "q1", nickname: "🐻 Quinn" }];
    _rooms = a.rooms === false ? [] : [{ id: "g", name: "Garage <b>Crew</b>", code: "ABC234", owner_id: "me", members: a.members || ["me", "r1", "c1", "q1"] }];
    preds = {}; if (a.mine) { const k = pk(ev, ev.fights[0]); preds[k] = ev.fights[0].f1.n; }
    window.pickSendState = () => (a.draft ? "draft" : "");
    _rst.key = ""; roomStripSync(); await new Promise((r) => setTimeout(r, 60)); roomStripSync();
    const b = document.getElementById("roomStrip");
    return { on: !b.hidden, name: b.hidden ? "" : b.querySelector(".rst-nm").textContent, say: b.hidden ? "" : b.querySelector(".rst-say").textContent, html: b.innerHTML, asked: window.__asked,
      ppl: b.hidden ? [] : [...b.querySelectorAll("li[aria-label],li .rst-pg")].map((l) => l.getAttribute("aria-label").replace(/\. Open .*/, "")), tick: b.querySelectorAll(".rst-in").length };
  }, { days: 5, ...o });
  let s = await setup({});
  check("a room member sees everyone in the room and how far along they are", s.on && s.ppl.join("|") === "Riley: 2 of 2 picked|Casey: 1 of 2 picked|You: 0 of 2 picked|Quinn: 0 of 2 picked", JSON.stringify(s.ppl));
  check("…with a tick only for a whole card, and a line that says who's left", s.tick === 1 && s.say === "1 of 4 has called the whole card. You're not in yet.", s.say);
  check("nobody from outside the room, and no fighter named", !/Outsider/.test(s.html) && !/Vega|Stone|Cruz|Park/.test(s.html));
  check("a room's name goes in as text", s.name === "👥 Garage <b>Crew</b>");
  check("redraws don't ask the server again", s.asked === 1, String(s.asked));
  s = await setup({ mine: true });
  check("your own pick counts", s.ppl.includes("You: 1 of 2 picked"), JSON.stringify(s.ppl));
  s = await setup({ mine: true, draft: true });
  check("a pick that hasn't reached your account doesn't", s.ppl.includes("You: 0 of 2 picked"), JSON.stringify(s.ppl));
  s = await setup({ members: ["me"] });
  check("alone in a room, it offers the invite", s.on && /just you/.test(s.say) && /Invite/.test(s.html), s.say);
  check("no room, no strip", !(await setup({ rooms: false })).on);
  check("another account's room never shows", !(await setup({ owner: "someone-else" })).on);
  check("gone once the card has started", !(await setup({ days: 0 })).on);
  const swap = await page.evaluate(async () => {
    EVENTS[0].date = new Date(Date.now() + 5 * 864e5).toLocaleDateString("en-CA", { timeZone: "America/New_York" }); EVENTS[0].prelimTime = "18:00"; buildReg();
    USER_ID = "me"; _roomsFor = "me"; _roomsAt = Date.now(); let reads = 0; window.roomsLoad = () => { reads++; _roomsAt = Date.now(); return Promise.resolve(_rooms); };
    _rooms = [{ id: "a", name: "Room A", code: "AAAAAA", owner_id: "me", members: ["me", "r1"] }, { id: "b", name: "Room B", code: "BBBBBB", owner_id: "me", members: ["me", "c1"] }];
    const waits = []; window._cardPickedBouts = () => new Promise((r) => waits.push(r));
    const box = document.getElementById("roomStrip"), nm = () => (box.hidden ? "" : box.querySelector(".rst-nm").textContent);
    _rst.key = ""; lbRoom = "a"; roomStripSync(); lbRoom = "b"; roomStripSync();
    waits[0]([]); await new Promise((r) => setTimeout(r, 20)); const late = nm();
    waits[1]([]); await new Promise((r) => setTimeout(r, 20)); const shown = nm();
    lbRoom = "a"; roomStripSync(); const gone = nm();
    _roomsAt = Date.now() - 61000; roomStripSync();
    return { asked: waits.length, late, shown, gone, reads };
  });
  check("switching rooms drops the old strip and its late answer, and asks for the new one at once", swap.asked === 3 && swap.late === "" && swap.shown === "👥 Room B" && swap.gone === "", JSON.stringify(swap));
  check("the roster is re-read from the home screen, once a minute at most", swap.reads === 1, JSON.stringify(swap));
  await setup({ members: ["me", "r1", "c1", "q1", "r2"] });
  await page.evaluate(() => {
    render(); updatePicksWidget();
    for (const id of ["activityFeed", "cd-wrap"]) document.getElementById(id).style.display = "";
    for (const id of ["cdOther", "startCard", "sportBar"]) { const e = document.getElementById(id); e.hidden = false; if (!e.textContent) e.textContent = "x"; }
  });
  for (const width of [320, 375, 402, 440]) {
    await page.setViewportSize({ width, height: 900 });
    const g = await page.evaluate(() => {
      const box = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return { s, l: r.left, r: innerWidth - r.right, t: r.top, b: r.bottom }; };
      const cards = ["#sportBar", "#cdOther", "#cd-wrap", "#startCard", "#roomStrip", "#dailyQ", "#activityFeed", "#app .ev-band"].map(box);
      const gap = (a, b) => Math.round(box(b).t - box(a).b), ring = box(".rst-av").l, who = document.querySelector(".rst-who");
      return { sides: cards.filter((c) => Math.abs(c.l - 12) > .6 || Math.abs(c.r - 12) > .6).map((c) => c.s + " " + c.l + "/" + c.r),
        gaps: [gap("#sportBar", "#cdOther"), gap("#cdOther", "#cd-wrap"), gap(".hero-sub", "#dailyQ"), gap("#dailyQ", "#startCard"), gap("#startCard", "#roomStrip"), gap("#roomStrip", "#activityFeed"), gap("#activityFeed", "#app .ev-band")],
        ring: Math.abs(ring - box(".rst-nm").l), spill: who.scrollWidth - who.clientWidth, snap: getComputedStyle(who).scrollSnapType };
    });
    check(width + "px wide: every section has the same side margin", g.sides.length === 0, g.sides.join("\n      "));
    check("…and the same gap above it", g.gaps.every((x) => x === 12), g.gaps.join(" "));
    check("…the first ring starts where the room's name does" + (width >= 375 ? ", and five players plus Invite fit without scrolling" : ", and the row rests on a whole ring"), g.ring < .6 && (width >= 375 ? g.spill <= 0 : /mandatory/.test(g.snap)), JSON.stringify(g));
  }
  // A card of another promotion that closes before the next UFC one leads the page.
  const first = await page.evaluate(() => {
    const keep = [_sportFeed, SPORT, currentEvent], day = new Date(Date.now() + 2 * DAY_MS + 6e6).toISOString().slice(0, 10), went = [], open = openSportPick;
    SPORT = "ufc"; _sportFeed = { promotions: [{ id: "rizin", name: "RIZIN" }], events: [{ promotion: "rizin", date: day, name: "Super Card", bouts: [{ a: "Ana Cruz", b: "Eve Park" }, { a: "Rosa Vega", b: "Mia Stone" }] }] };
    currentEvent = () => ({ date: "2099-01-01", fights: [{}] }); openSportPick = (id, ev, at) => went.push([id, ev.name, at].join());
    const b = document.getElementById("cdOther"), say = () => { _syncSooner(); return [b.hidden, b.innerText.replace(/\s+/g, " "), b.nextElementSibling.id]; }, out = [say()];
    const k = _sportFeed.events[0].bouts.map((x) => sportKey("rizin", day, x.a, x.b)); _sportPicks[k[0]] = "Ana Cruz"; out.push(say()); _sportPicks[k[1]] = "Mia Stone"; out.push(say());
    b.click(); const sport = SPORT; _sportPicks = Object.fromEntries(Object.entries(_sportPicks).filter(([x]) => !k.includes(x))); [_sportFeed, SPORT, currentEvent] = keep; openSportPick = open; renderSportBar(); renderSportView();
    return { out, went, sport };
  });
  check("a card that closes first leads the home page, says how long and how many, and opens its picks", !first.out[0][0] && first.out[0][2] === "cd-wrap" && /^SUPER CARD Closes in \d.* · 0 of 2 picked Pick now$/i.test(first.out[0][1]) && /1 of 2 picked Finish/.test(first.out[1][1]) && /all 2 picked See picks/.test(first.out[2][1]) && first.went.join() === "rizin,Super Card,pick" && first.sport === "rizin", JSON.stringify(first));
  // Once that card has locked, the same line says how it's going, then how it went.
  const after = await page.evaluate(() => {
    const keep = [_sportFeed, SPORT, currentEvent], day = new Date(Date.now()).toISOString().slice(0, 10);
    const bouts = [{ a: "Ana Cruz", b: "Eve Park" }, { a: "Rosa Vega", b: "Mia Stone" }, { a: "Kim Lane", b: "Joy Reed" }];
    SPORT = "ufc"; _sportFeed = { promotions: [{ id: "rizin", name: "RIZIN" }], events: [{ promotion: "rizin", date: day, time: "00:00", name: "Super Card", bouts }] };
    const lock = sportLockMs, k = bouts.map((x) => sportKey("rizin", day, x.a, x.b)); const shut = Date.now() - 6e5; sportLockMs = () => shut; currentEvent = () => ({ date: "2099-01-01", fights: [{}] });
    const b = document.getElementById("cdOther"), say = () => { _syncSooner(); return b.hidden ? "" : b.innerText.replace(/\s+/g, " "); }, out = [say()];
    _sportPicks[k[0]] = "Ana Cruz"; _sportPicks[k[1]] = "Mia Stone"; out.push(say());
    Object.assign(bouts[0], { winner: "Ana Cruz", method: "Decision", round: 3 }); out.push(say());
    Object.assign(bouts[1], { winner: "Rosa Vega", method: "KO/TKO", round: 1 }); Object.assign(bouts[2], { winner: "", method: "NC" }); out.push(say());
    currentEvent = () => ({ date: day, fights: [{ winner: "", state: "in", f1: { n: "Q" }, f2: { n: "R" } }, { winner: "X", method: "KO/TKO", state: "post" }] }); out.push(say()); currentEvent = () => ({ date: "2099-01-01", fights: [{}] });
    b.hidden = false; _syncSooner(); b.click(); const sport = SPORT;
    _sportPicks = Object.fromEntries(Object.entries(_sportPicks).filter(([x]) => !k.includes(x))); sportLockMs = lock; [_sportFeed, SPORT, currentEvent] = keep; renderSportBar(); renderSportView();
    return { out, sport };
  });
  check("after it locks, a card you picked says how you're doing, and nothing if you didn't", after.out[0] === "" && /^SUPER CARD Picks closed Follow it$/i.test(after.out[1]) && /^SUPER CARD 1 of 1 right so far · 1 pt Follow it$/i.test(after.out[2]) && /^SUPER CARD 1 of 2 right · 1 pt See results$/i.test(after.out[3]) && after.sport === "rizin", JSON.stringify(after));
  check("...and makes way for a UFC card that's on", after.out[4] === "", after.out[4]);
  // The day's games as one message: how you did, never an answer.
  const day = await page.evaluate(() => {
    const said = [], ev = currentEvent(Date.now()), today = _dqDay(Date.now()), keep = ["ufc_tourney", DQ_KEY, MF_KEY, BL_KEY].map((x) => [x, localStorage.getItem(x)]), sh = navigator.share;
    navigator.share = (o) => { said.push(o.text); return Promise.resolve(); };
    const q = { day: today, date: ev.date, f1: "Ana Cruz", f2: "Eve Park", q: "Who has the longer reach?", ans: "Ana Cruz", vals: ["70\"", "68\""] }, ask = dqQuestion; dqQuestion = () => q;
    const mf = mfToday(Date.now()), bl = blToday(Date.now()), btn = () => { dqSync(); const b = document.querySelector("#dailyQ .dq-share"); if (b) b.click(); return !!b; }, shown = [btn()];
    dqAnswer(q, q.ans); shown.push(btn());
    mf.tries = [mf.q.ans]; _mfKeep(mf); shown.push(btn());
    bl.said = bl.q.map((x, i) => i ? x.w : x.a === x.w ? x.b : x.a); _blKeep(bl); localStorage.setItem("ufc_tourney", JSON.stringify({ day: today, res: [], score: 5 })); shown.push(btn());
    const names = [q.f1, q.f2, mf.q.ans, ...bl.q.flatMap((x) => [x.a, x.b])], line = document.querySelector("#dailyQ .dq-done").textContent;
    keep.forEach(([x, v]) => v === null ? localStorage.removeItem(x) : localStorage.setItem(x, v)); navigator.share = sh; dqQuestion = ask; document.getElementById("dailyQ")._sig = ""; dqSync();
    return { said, shown, line, leak: names.filter((n) => said.join().includes(n)) };
  });
  check("today's games share as one message once two are played", day.shown.join() === "false,false,true,true" && /❓ Question ✅\n🕵️ Mystery on clue 1 of 5\nYour turn:\nhttp\S+$/.test(day.said[0]) && !/blind=/.test(day.said[0]), JSON.stringify(day));
  check("...with the same five Blind Card fights behind the link, and no answer in it", /🙈 Blind Card 🟥🟩🟩🟩🟩\n🏆 Tournament 5 of 7\nYour turn:\nhttp\S+\?blind=\d+-4-\w+$/.test(day.said[1]) && !day.leak.length && /^All done today/.test(day.line), JSON.stringify(day));
  // The menu says what each row holds right now, from what's on the phone.
  const news = await page.evaluate(() => {
    const keep = [_sessEmail, _rooms, _chalIncoming, resolveChallenge, _challenges, _chalMine, _wrRows, myCardHistory, _pushOn], now = (id) => document.querySelector("#" + id + " > span").getAttribute("data-now"), hot = (id) => document.querySelector("#" + id + " > span").classList.contains("hot"), ids = ["roomsMenuBtn", "chalMenuBtn", "labBtn", "myCardsBtn", "notifBell"], out = [], say = () => { _menuNews(); out.push(ids.map((x) => (now(x) || "") + (hot(x) ? "!" : "")).join("|")); };
    const day = _dqDay(Date.now()); localStorage.removeItem("ufc_tourney"); _sessEmail = () => null; _challenges = []; _chalMine = () => null; _wrRows = () => null; _pushOn = () => true; say();
    _sessEmail = () => "a@b.c"; _rooms = [{ id: "a", name: "Crew", members: [] }]; _challenges = [{}, {}]; _chalIncoming = () => true; resolveChallenge = () => ({ kind: "pending" }); _wrRows = () => []; myCardHistory = () => ({ acc: 61 }); _pushOn = () => false;
    localStorage.ufc_tourney = JSON.stringify({ day, res: [], score: 5 }); say();
    _rooms.push({ id: "b", name: "Two", members: [] }); _challenges = []; _chalMine = () => ({ todo: [1] }); localStorage.ufc_tourney = JSON.stringify({ day: day - 1, res: [], score: 5 }); say();
    [_sessEmail, _rooms, _chalIncoming, resolveChallenge, _challenges, _chalMine, _wrRows, myCardHistory, _pushOn] = keep; localStorage.removeItem("ufc_tourney"); return out;
  });
  check("the menu says what is waiting under each row, and nothing where there is nothing", news[0] === "||New bracket!||" && news[1] === "Crew|2 to answer!|5 of 7 today|61% right|Off" && news[2] === "2 rooms|1 to do!|New bracket!|61% right|Off", JSON.stringify(news));
  const mine = await page.evaluate(() => {
    const keep = [EVENTS, openFighter, myFighterLedger, stOf], went = [], soon = new Date(Date.now() + 9 * DAY_MS).toISOString().slice(0, 10), F = (n) => ({ n, r: "1-0" });
    EVENTS = [{ date: soon, name: "Next Card", fights: [{ f1: F("Ana Cruz"), f2: F("Eve Park"), state: "pre" }] }]; openFighter = (f) => went.push(f.n); stOf = (f) => (f.n === "No Page" ? null : {});
    myFighterLedger = () => ({ picks: 6, lucky: null, bane: null, top: [{ name: "Ana Cruz", picks: 3, wins: 3, losses: 0 }, { name: "No Page", picks: 2, wins: 0, losses: 2 }] });
    const h = { cards: [{ date: "2026-01-01", evName: "Night", picks: 8, final: true, total: 10, correct: 8, dogs: 0, methods: 0, locksHit: 0, of: 1, rank: 1, resolved: [], pts: 8 }], played: 2, correct: 21, total: 30, acc: 70, wins: 0, podiums: 1, avgFinish: 2, parts: {}, pts: 0, best: null }; renderMyCards(h);
    const b = document.getElementById("mc-body"), rows = [...b.querySelectorAll(".mcf-row")], out = { next: b.querySelector(".mc-next").textContent, rows: rows.map((r) => r.tagName + ":" + r.textContent) };
    rows[0].click(); renderMyCards({ ...h, correct: 6000 }); out.shelf = b.querySelectorAll(".tr-b").length; b.querySelector('[data-k="perfect"]').click(); out.tap = b.querySelector(".mc-next").textContent; out.went = went.join(); b.textContent = ""; [EVENTS, openFighter, myFighterLedger, stOf] = keep; return out;
  });
  check("My Cards opens on the trophy you are nearest to, and a fighter you back says when they're next and opens their page", mine.next === "🎯 Right calls8 right picks. 2 more for bronze" && mine.shelf === 8 && mine.tap === "💎 Perfect card0 perfect cards. 1 more for bronze" && /^BUTTON:Ana CruzNext: .+ vs\. Park3-0$/.test(mine.rows[0]) && /^DIV:No Page0-2$/.test(mine.rows[1]) && mine.went === "Ana Cruz", JSON.stringify(mine));
  // Sections come and go: a new or signed-out player has no room, no activity
  // and no My Picks, and the gaps have to hold without them.
  const bare = await page.evaluate(() => {
    for (const id of ["activityFeed"]) document.getElementById(id).style.display = "none";
    for (const id of ["startCard", "roomStrip", "dailyQ"]) document.getElementById(id).hidden = true;
    const box = (s) => document.querySelector(s).getBoundingClientRect(), gap = (a, b) => Math.round(box(b).top - box(a).bottom);
    const shut = gap(".hero-sub", "#app .ev-band"); searchOpen(true);
    const open = [gap(".filter-wrap", "#app .ev-band")]; searchOpen(false); return [shut, ...open];
  });
  check("the gaps hold for a player with no room, activity or picks", bare.join() === "12,12", bare.join());
  await page.reload({ waitUntil: "load" });
  const other = await page.evaluate(async () => {
    const tab = document.querySelectorAll("#sportBar button")[1]; if (!tab) return "no other sport on";
    tab.click(); await new Promise((r) => setTimeout(r, 300));
    const box = (s) => document.querySelector(s).getBoundingClientRect(), all = [".sport-hero .cd-wrap", "#sportApp .ev-band"];
    return all.map((s) => Math.round(box(s).left) + "/" + Math.round(innerWidth - box(s).right)).concat(all.slice(1).map((s, i) => Math.round(box(s).top - box(all[i]).bottom))).join(" ");
  });
  check("the other sport's page keeps the same margins and gaps", other === "12/12 12/12 12" || other === "no other sport on", other);
  check("no page errors", errors.length === 0, errors.join("\n      "));
} catch (e) { check("the browser run finished", false, e.message); }
finally { await browser.close(); server.close(); }
if (failures) { console.error(`\ncheck-room-home: ${failures} check(s) failed.`); process.exit(1); }
console.log("\ncheck-room-home: who's in, never what they picked.");
