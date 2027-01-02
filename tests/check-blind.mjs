// check:blind: Blind Card (the `blind` block), five real past fights with the
// names hidden.
//
// The game is only fair if nothing on screen says who they are or who won
// before you've called it: not a name in the page, not the order the sides come
// in (the results tables name the winner first), not a number that moved with
// the result. It also has to deal two phones the same five, keep a day's card
// through a data update, leave out what spoiler-free mode is hiding, count
// right, and name only people League already shows you. It also remembers: a day
// lost or counted twice, a friend's score a stranger can read or a blocked one
// shown, or a guest's sent, would all be wrong (0054). And the daily reminder:
// off until asked for, once a day, never to someone who has played.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname, extname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import http from "node:http";
import { PGlite } from "@electric-sql/pglite";
import { transform } from "esbuild";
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

// A made-up past: ten cards of six fights, the winner always named first, as
// the results pages have it, and eleven losers who keep coming back, so a card
// often has to pass a fight over. Card 9 is only a week old on the test's clock.
const NOW = "2027-01-05T18:00:00Z", EVIL = "<img src=x onerror=window.__pwned=1>";
const day = (n) => new Date(Date.parse("2026-10-24T12:00:00Z") + n * 7 * 86400000).toISOString().slice(0, 10);
const stat = (i) => ({ dob: "Jan 01, 199" + (i % 9), ht: "5' " + (i % 12) + "\"", rch: 65 + (i % 15) + "\"", stn: i % 3 ? "Orthodox" : "Southpaw", slpm: 2 + (i % 40) / 10, td: (i % 30) / 10, tdd: i % 100, acc: 30 + (i % 30), rec: "9-1-0", ko: 4, sub: 2, form: [{ r: "W", m: "KO" }], res: ["W KO/TKO R1 2026"], opp: ["Somebody"] });
const archive = {}, stats = {};
for (let c = 0; c < 10; c++) archive[day(c)] = { name: "UFC " + (300 + c) + ": Main vs. Event", fights: Array.from({ length: 6 }, (_, f) => {
  const a = "Winner W" + c + f, b = "Loser L" + (c * 6 + f) % 11; stats[a] = stat(c * 6 + f); stats[b] = stat((c * 6 + f) % 11 + 7);
  return { f1: a, f2: b, winner: a, method: ["KO/TKO", "Submission", "Decision (Split)"][f % 3] };
}) };
archive[day(0)].fights.push({ f1: "Draw One", f2: "Draw Two", method: "Draw", winner: "" }, { f1: "Nostats Ann", f2: "Loser L0", method: "KO/TKO", winner: "Nostats Ann" });
const DATA = `;RESULTS_ARCHIVE=window.RESULTS_ARCHIVE=${JSON.stringify(archive)};`, STATS = `var FIGHTER_STATS=${JSON.stringify(stats)};`;

const errors = [];
async function phone({ ls = {}, extra = "", w = 390, now = NOW } = {}) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 844 }, serviceWorkers: "block", reducedMotion: "reduce", timezoneId: "America/Chicago" });
  const page = await ctx.newPage(), asked = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.clock.setSystemTime(new Date(now));
  await page.route((u) => !u.href.startsWith(base), (rt) => { asked.push(rt.request().url()); return rt.abort(); });
  await page.route(base + "/data.js*", (rt) => rt.fulfill({ contentType: "text/javascript", body: readFileSync(join(ROOT, "data.js"), "utf8") + DATA + extra }));
  await page.route(base + "/fighter-stats.js*", (rt) => rt.fulfill({ contentType: "text/javascript", body: STATS }));
  await page.addInitScript((s) => { sessionStorage.setItem("ufc_opened", "1"); for (const k in s) localStorage.setItem(k, s[k]); }, { ufc_whatsnew_seen: "9999", ufc_howto_seen: "1", ufc_landing_seen: "1", ...ls });
  await page.goto(base + "/index.html", { waitUntil: "load" });
  await page.waitForFunction(() => typeof window.blOpen === "function" && !!document.querySelector(".dq-bl"));
  return { ctx, page, asked };
}
const card = (page) => page.evaluate(() => blToday().q);

try {
  const { ctx, page, asked } = await phone();
  const pool = await page.evaluate(() => { const p = blPool(); return { n: p.length, first: p.filter((q) => q.w === q.a).length, bad: p.filter((q) => /Draw|Nostats/.test(q.a + q.b)).length, last: p.map((q) => q.d).sort().pop() }; });
  check("a draw, a fight with no numbers on file and a card under two weeks old are never dealt", pool.bad === 0 && pool.n === 54 && pool.last === day(8), JSON.stringify(pool));
  check("the winner is no more on one side than the other", pool.first > pool.n * 0.3 && pool.first < pool.n * 0.7, JSON.stringify(pool));
  const laps = await page.evaluate(() => { const d = _dqDay(Date.now()), d0 = d - d % BL_LAP, lap = Math.min(BL_LAP, Math.floor(blPool(d0 * DAY_MS).length / 5 * .8)); let again = 0, twice = 0, none = 0; const seen = {}; for (let i = 0; i < lap; i++) { const c = blCard(d0 + i), n = {}; if (!c) none++; else c.forEach((q) => { const k = q.d + q.a; if (seen[k]) again++; seen[k] = 1; [q.a, q.b].forEach((x) => { if (n[x]) twice++; n[x] = 1; }); }); } const next = blCard(d), keep = RESULTS_ARCHIVE; RESULTS_ARCHIVE = { ...keep, [new Date(d0 * DAY_MS).toISOString().slice(0, 10)]: { name: "New", fights: Object.values(keep)[0].fights.map((f) => ({ ...f, f1: f.f2, f2: f.f1 })) } }; const same = JSON.stringify(blCard(d)) === JSON.stringify(next); RESULTS_ARCHIVE = keep; return { lap, again, twice, none, same }; });
  check("a fight doesn't come back inside a lap, a new card on file changes nothing in it, and nobody is on one card twice", laps.lap === 5 && laps.same && laps.again === 0 && laps.twice === 0 && laps.none === 0, JSON.stringify(laps));

  const sent = asked.length;
  await page.click(".dq-bl");
  await page.waitForTimeout(400);   // the sheet slides up
  const q = await card(page);
  const face = await page.evaluate(() => { const b = document.getElementById("bl-panel"); return { html: b.outerHTML, rows: b.querySelectorAll(".bl-tape div").length, tall: b.querySelector(".bl-f").getBoundingClientRect().height, wide: document.getElementById("bl-body").scrollWidth <= document.getElementById("bl-body").clientWidth, focus: document.activeElement.id }; });
  check("before you call it, the page holds no name, record, method or date", !new RegExp([q[0].a, q[0].b, "9-1", "KO", q[0].d, "UFC 3"].join("|")).test(face.html) && face.rows >= 6 && face.focus === "bl-heading", face.html.slice(0, 400));
  check("...and both fighters fit a small thumb", face.tall >= 100 && face.wide);
  // Two right, a wrong one, then two right.
  let ok = true, moved = 0; const said = [];
  for (let i = 0; i < 5; i++) {
    const right = q[i].w === q[i].a ? 0 : 1, tap = i === 2 ? 1 - right : right, y = await page.evaluate(() => document.querySelector(".bl-two").getBoundingClientRect().top);
    await page.locator(".bl-f").nth(tap).click();
    const s = await page.evaluate(() => ({ say: document.querySelector(".bl-say").innerText, won: document.querySelector(".bl-f.won").innerText, lost: document.querySelector(".bl-f.lost").innerText, y: document.querySelector(".bl-two").getBoundingClientRect().top, off: document.querySelector(".bl-f").disabled, next: document.activeElement.textContent }));
    moved = Math.max(moved, Math.abs(s.y - y)); said.push(s.say.split("\n")[0]);
    ok = ok && s.won.includes(q[i].w) && !s.lost.includes(q[i].w) && s.off && s.next === (i === 4 ? "See how you did" : "Next fight");
    if (i === 1) { // the app reopened halfway: the same five, and where you left off
      await page.evaluate(() => { blClose(); RESULTS_ARCHIVE = {}; _blAt = { day: -1, q: null }; });
      const back = await page.evaluate(() => ({ tile: document.querySelector(".dq-bl").innerText, n: blToday().said.length, q: blToday().q }));
      ok = ok && /Fight 3 of 5/.test(back.tile) && back.n === 2 && JSON.stringify(back.q) === JSON.stringify(q);
      await page.click(".dq-bl"); await page.waitForTimeout(400); continue;
    }
    await page.evaluate(() => blNext());
  }
  check("each call names the winner and the loser, locks, and nothing moves under your thumb", ok && moved < 2 && /called it/i.test(said[0]) && /not this one/i.test(said[2]), JSON.stringify({ said, moved, ok }));
  const end = await page.evaluate(() => ({ big: document.querySelector(".bl-big b").textContent, li: [...document.querySelectorAll(".bl-list li")].map((x) => x.className).join(), share: blShareText(_bl.run), stored: JSON.parse(localStorage.getItem("ufc_blind")).said.length, picks: Object.keys(preds).length }));
  check("the end counts what you called, the share has no name in it, and no pick is made", end.big === "4 of 5" && end.li === "hit,hit,,hit,hit" && /🟩🟩🟥🟩🟩 4 of 5/.test(end.share) && !/Winner|Loser/.test(end.share) && end.stored === 5 && end.picks === 0, JSON.stringify(end));
  check("it asks no server of ours for anything", !asked.slice(sent).some((u) => /supabase/.test(u) && /blind|rpc/.test(u)), asked.slice(sent).join("\n"));
  await ctx.close();

  // Day two and three on one phone: it remembers, and it's near the top.
  const w = await phone({ ls: { ufc_blind: JSON.stringify({ day: 0, q: [], said: [] }) } });
  const wk = await w.page.evaluate(() => {
    const o = {}, D = _dqDay(Date.now()), five = (n) => { blOpen(); for (let i = 0; i < 5; i++) { const q = _bl.run.q[i]; blPick((q.w === q.a) === (i < n) ? 0 : 1); blNext(); } }, days = () => [...document.querySelectorAll(".bl-days div")].map((x) => x.innerText.trim().split("\n")[0] + ":" + x.className).join();
    // Yesterday, finished before the log was kept: the card itself fills it in.
    localStorage.setItem("ufc_blind", JSON.stringify({ day: D - 1, q: blCard(D - 1), said: blCard(D - 1).map((q, i) => i < 2 ? q.w : "x") }));
    dqSync(); o.tile = document.querySelector(".dq-bl").innerText; o.log0 = JSON.stringify(blLog().map((x) => [x[0] - D, x[1]]));
    five(4); o.days = days(); o.say = document.querySelector(".bl-week").innerText.replace(/\n+/g, " · "); o.aria = document.querySelector(".bl-days").getAttribute("aria-label"); o.free = blAgain() || document.querySelectorAll(".bl-days").length;
    five(1); o.log = JSON.stringify(blLog().map((x) => [x[0] - D, x[1]])); blClose();
    const top = () => document.getElementById("dailyQ").previousElementSibling.id, was = daysOut; o.at = top(); window.daysOut = () => 3; dqSync(); document.getElementById("dailyQ")._sig = ""; dqSync(); o.near = top(); window.daysOut = was; dqSync(); o.back = top();
    localStorage.setItem("ufc_blind_log", '[["<img>",9],[5,99],null,7]'); o.bad = blLog().filter((x) => x[0] !== D).length;
    return o;
  });
  check("the next day it knows how yesterday went", /Beat your 2/.test(wk.tile) && wk.log0 === "[[-1,2]]", JSON.stringify(wk));
  check("...and the end shows the week from your first day, today's marked and the rest to come", /^2: did,4:on top,(\w*:next,?){5}$/.test(wk.days) && /2 days in a row · 6 of 10 right so far · New five at midnight/.test(wk.say) && /Your week: \w+ 2 of 5, \w+ 4 of 5/.test(wk.aria), JSON.stringify(wk));
  check("...counted once a day, and never from Play another", wk.log === "[[-1,2],[0,4]]" && wk.free === 0, wk.log);
  check("between cards the day's games are right under the countdown; the last three days your room comes first", wk.at === "heroTop" && wk.near === "followStrip" && wk.back === "heroTop", JSON.stringify([wk.at, wk.near, wk.back]));
  check("a broken log on the phone is ignored", wk.bad === 0, String(wk.bad));
  // Friends, with an account and a room.
  const fr = await w.page.evaluate(async (evil) => {
    localStorage.clear(); _blf.rows = null; _blf.at = 0; const D = _dqDay(Date.now()), day = (n) => _mfDate(D - n), sent = []; let rows = [["r", 0, 4], ["r", 1, 3], ["o", 1, 5], ["z", 0, 5], ["e", 0, 1], ["me", 2, 3]].map(([u, n, h]) => ({ user_id: u, day: day(n), hits: h }));
    const five = () => { blOpen(); for (let i = 0; i < 5; i++) { const q = _bl.run.q[i]; blPick(q.w === q.a ? (i < 3 ? 0 : 1) : (i < 3 ? 1 : 0)); blNext(); } }, wait = () => new Promise((r) => setTimeout(r, 30));
    const pushes = [], dares = () => [...document.querySelectorAll("#bl-friends .bl-dare")], line = () => [...document.querySelectorAll("#bl-friends li")].map((x) => x.innerText.replace(/\s+/g, " ").trim()).join("|"); let answer = { sent: 1 };
    window._roomRpc = (f, a) => { sent.push([f, a]); return Promise.resolve(f === "save_blind" ? true : rows); }; window._triggerPush = (...a) => { pushes.push(a); return Promise.resolve(answer); };
    five(); const guestDares = dares().length; blClose(); await wait(); const guest = sent.length; localStorage.removeItem("ufc_blind"); localStorage.removeItem("ufc_blind_log");
    window._sessEmail = () => "a@b.c"; USER_ID = "me"; userName = "🥊 Demo"; isBlocked = (id) => id === "z"; _wrRows = () => [["r", "🐺 Riley"], ["o", "🦂 Olly"], ["z", "🐍 Blocked"], ["e", "🐢 " + evil]].map(([user_id, nickname]) => ({ user_id, nickname, event_date: day(1) }));
    _rooms = [{ id: "x", members: ["me"] }]; dqSync(); await wait(); const alone = sent.length;
    _rooms = [{ id: "x", members: ["me", "r"] }]; dqSync(); await wait(); const tile = document.querySelector(".dq-bl").innerText; dqSync(); dqSync(); await wait(); const asked = sent.length - alone;
    blOpen(); const beat = document.querySelector(".bl-say").innerText; blClose();
    five(); await wait(); const told = JSON.stringify(pushes); pushes.length = 0; const board = [...document.querySelectorAll("#bl-friends li")].map((x) => x.innerText.replace(/\s+/g, " ")), days = [...document.querySelectorAll(".bl-days b")].map((x) => x.textContent).join("|");
    const d = {}; _rooms = [{ id: "x", members: ["me", "r", "o", "z", "n", "q"] }]; const wr = _wrRows(); _wrRows = () => wr.concat({ user_id: "n", nickname: "🐼 Nia", event_date: day(1) }); blClose(); blOpen(); await wait(); d.who = dares().map((b) => b.getAttribute("aria-label")).join(); d.tap = dares().every((b) => b.getBoundingClientRect().height >= 44);
    answer = { error: "Social pushes unlock after picking 2 cards" }; dares()[0].click(); await wait(); d.refused = dares().length; answer = { sent: 1 }; pushes.length = 0; dares().at(-1).click(); await wait(); d.sent = JSON.stringify(pushes); d.link = blLink(blToday()).replace(/^[^?]+/, ""); d.after = line(); d.left = dares().length;
    blAgain(); for (let i = 0; i < 5; i++) { blPick(0); blNext(); } d.free = dares().length; _wrRows = () => wr; _rooms = [{ id: "x", members: ["me", "r"] }];
    blClose(); blOpen(); await wait(); blClose(); const saves = sent.filter((x) => x[0] === "save_blind");
    // Yesterday's dare, tapped after midnight: the five they played, and they hear back.
    const yq = blCard(D - 1), yl = (D - 1) + "-2-" + _blMark(yq); sent.length = pushes.length = 0; _tapGo("go:blind:" + yl); d.old = JSON.stringify(_bl.run.q) === JSON.stringify(yq) && _bl.vs === 2;
    for (let i = 0; i < 5; i++) { const q = _bl.run.q[i]; blPick(q.w === q.a ? 0 : 1); blNext(); } await wait(); d.back = JSON.stringify([sent.filter((x) => x[0] === "save_blind"), pushes.map((x) => x.slice(0, 2))]); d.want = JSON.stringify([[["save_blind", { p_day: day(1), p_hits: 5 }]], [[day(1), "dare-back-me"]]]); d.kept = blHits(blToday()); blClose();
    _tapGo("go:blind:<img>"); d.junk = _bl.run.day === D && !_bl.free; blClose();
    _rooms = [{ id: "x", members: ["me"] }]; roomStripSync(); const left = blFriends(D).map((p) => p.name).join();
    _rooms = [{ id: "x", members: ["me", "r"] }]; roomStripSync(); await wait(); const back = blFriends(D).length; USER_ID = "other"; const swap = blFriends(D).filter((p) => !p.me).length; USER_ID = "me";
    _blf.at = 0; window._roomRpc = () => Promise.reject(new Error("Could not find the function public.circle_blind in the schema cache")); blAsk(); await wait(); const off = _blf.off; sent.length = 0; blAsk(); blSend();
    return { guest, alone, asked, tile, board, days, saves: JSON.stringify(saves), day: day(0), img: document.querySelectorAll("#bl-friends img").length, off, left, back, swap, guestDares, beat, told, d };
  }, EVIL);
  check("before the first tap it says who to beat", /Riley got 4 of 5 today\. Tap your winner/.test(fr.beat), fr.beat);
  check("finishing lets the server tell whoever dared you, naming nobody", fr.told === JSON.stringify([[fr.day, "dare-back-me", "", "", "me"]]), fr.told);
  check("a friend who hasn't played can be dared, one who has or who is blocked can't, and no account means no dares", fr.d.who === "Dare Olly to beat you,Dare Nia to beat you" && fr.d.tap && fr.guestDares === 0 && fr.d.free === 0, JSON.stringify(fr.d));
  check("...one tap sends it to them alone, with no words of ours, and it can't be sent twice", fr.d.sent === JSON.stringify([[fr.day, "dare-n-me", "", "", "me", { includeIds: ["n"], url: "./" + fr.d.link }]]) && /Nia Dared ✓/.test(fr.d.after) && fr.d.left === 1 && fr.d.refused === 2, JSON.stringify(fr.d));
  check("a dare tapped after midnight opens the card they played, answers them, and leaves today's alone", fr.d.old && fr.d.back === fr.d.want && fr.d.kept === 3 && fr.d.junk, JSON.stringify(fr.d));
  check("leave your last shared room, or switch account, and their scores go at once", fr.left === "You" && fr.back === 4 && fr.swap === 0, JSON.stringify([fr.left, fr.back, fr.swap]));
  check("no account, or nobody in your room: nothing is sent or asked", fr.guest === 0 && fr.alone === 0, JSON.stringify(fr));
  check("the tile says the friend to beat, and asks the server once", /Riley got 4/.test(fr.tile) && fr.asked === 1, JSON.stringify(fr));
  check("your score goes up once: the day and how many, nothing else", fr.saves === JSON.stringify([["save_blind", { p_day: fr.day, p_hits: 3 }]]), fr.saves);
  check("friends on the same five: best today first, the week beside it, nobody you blocked, a name is text", /^Riley 4 of 5 7 of 10 this week$/.test(fr.board[0]) && /^You 3 of 5 6 of 10 this week$/.test(fr.board[1]) && /^Olly Dare › 5 of 5/.test(fr.board[3]) && fr.board.length === 4 && !/Blocked/.test(fr.board.join()) && fr.img === 0, JSON.stringify(fr.board));
  check("...and a day played on another phone is in your week", /^3\|–\|3\|/.test(fr.days), fr.days);
  check("before 0054 is applied it asks once and leaves it", fr.off === true);
  // The daily reminder, offered on the result to an account that hasn't got it.
  const rem = await w.page.evaluate(async () => {
    const o = {}, wait = () => new Promise((r) => setTimeout(r, 30)), sw = []; let pushed = 0, on = false;
    const btn = () => document.querySelector(".bl-rem"), end = () => { blOpen(); return btn(); };
    localStorage.removeItem("ufc_notif_off"); window._notifKindWrite = (k, e) => sw.push([k, e]); window.enablePush = () => { pushed++; on = true; }; window._pushOn = () => on;
    window._sessEmail = () => ""; o.guest = !!end(); blClose();
    window._sessEmail = () => "a@b.c"; const b = end(); o.tall = b.getBoundingClientRect().height; b.click(); o.gone = !btn(); o.focus = document.activeElement.id; blClose();
    o.again = !!end(); blClose(); on = false; const back = end(); o.noPush = !!back; back.click(); o.sw = JSON.stringify(sw); o.pushed = pushed; blClose();
    flipNotifKind("blind"); o.last = JSON.stringify(sw.pop()); o.off = !_notifOn("blind") && !!end(); blClose();
    // The tap on it opens the card, whether the app was open, or ?blind got there first.
    _routeTap("blind", "", "", 111, 0); await wait(); o.tap = document.getElementById("bl-overlay").classList.contains("open");
    _routeTap("blind", "text", "", 222, 0); await wait(); o.roast = document.getElementById("trashSheet").classList.contains("open"); blClose(); return o;
  });
  check("the result offers the reminder to an account without it, never to a guest", !rem.guest && rem.tall >= 44 && rem.gone && rem.focus === "bl-heading" && !rem.again, JSON.stringify(rem));
  check("...one tap turns it on, and this phone's notifications with it, once each", rem.sw === '[["onblind",false]]' && rem.last === '["onblind",true]' && rem.pushed === 2 && rem.noPush && rem.off, JSON.stringify(rem));
  check("a tap on the reminder opens the card, not a message", rem.tap && !rem.roast, JSON.stringify(rem));
  await w.ctx.close();

  // Another phone, the same five; and "Play another" leaves the day's score be.
  const b = await phone({ w: 320 });
  check("another phone gets the same five", JSON.stringify(await card(b.page)) === JSON.stringify(q));
  const free = await b.page.evaluate(() => { blOpen(); const five = (x) => { for (let i = 0; i < 5; i++) { blPick(x); blNext(); } }; five(0); const kept = localStorage.getItem("ufc_blind"); blAgain(); const fresh = _bl.run.q.filter((n) => blToday().q.some((o) => o.d === n.d && o.a === n.a)).length; five(1); return { same: localStorage.getItem("ufc_blind") === kept, fresh, tile: document.querySelector(".dq-bl").innerText, wide: document.getElementById("bl-body").scrollWidth <= document.getElementById("bl-body").clientWidth, n: document.querySelectorAll(".bl-list li").length }; });
  check("Play another deals five different fights and leaves the day's score alone, on a small phone too", free.same && free.fresh === 0 && free.n === 5 && free.wide && /of 5 today/.test(free.tile), JSON.stringify(free));
  // The people League shows you, and no one else; a nickname is text.
  const night = await b.page.evaluate((evil) => {
    const q = blToday().q[0], other = q.w === q.a ? q.b : q.a, row = (id, nick, who, x = {}) => ({ user_id: id, nickname: nick, promotion: "ufc", event_date: q.d, f1: q.b, f2: q.a, pick: who, method: "", confidence: 0, ...x });
    userName = "🥊 Demo"; const real = [_frRows, standingsKeep, isBlocked];
    _frRows = () => [row("me", "🥊 Demo", q.w), row("r", "🐺 Riley", other), row("o", "🦂 Outsider", q.w), row("z", "🐍 Blocked", q.w), row("p", "🐻 Rizin", q.w, { promotion: "rizin" }), row("e", "🐢 " + evil, q.w)];
    standingsKeep = () => (p) => p.user_id !== "o"; isBlocked = (id) => id === "z";
    localStorage.removeItem("ufc_blind"); blOpen(); const before = document.getElementById("bl-body").innerText; blPick(0);
    const o = { before, line: [...document.querySelectorAll("#bl-body .bl-how")].map((x) => x.textContent).join(), img: document.querySelectorAll("#bl-body .bl-how img").length };
    [_frRows, standingsKeep, isBlocked] = real; blClose(); return o;
  }, EVIL);
  check("who had it on the night: you and your room, only after you call it, never an outsider, a blocked player or another sport", /✓ You, /.test(night.line) && /✗ Riley/.test(night.line) && !/Outsider|Blocked|Rizin/.test(night.line) && !/Riley/.test(night.before) && night.img === 0, JSON.stringify(night));
  await b.ctx.close();

  // Spoiler-free: a card it is hiding never comes up, however old the pool.
  const c = await phone({ now: "2027-01-08T18:00:00Z", ls: { ufc_spoiler: JSON.stringify({ on: true, since: day(8), seen: [], uid: "" }) }, extra: "" });
  const sp = await c.page.evaluate((d) => ({ hid: blPool().some((q) => Spoiler.hidden("ufc", q.d)), old: blPool().some((q) => q.d === d) }), day(7));
  check("with results hidden, no hidden card is dealt", !sp.hid && sp.old, JSON.stringify(sp));
  // Nothing on: Live offers it. A phone with too few old fights has no tile.
  const live = await c.page.evaluate(() => { const so = sportSooner; sportSooner = () => null; goTab("live"); const x = document.getElementById("fnw-blind"), shown = !x.hidden && document.getElementById("fnMode").classList.contains("fn-mode-wait"); x.click(); const on = document.getElementById("bl-overlay").classList.contains("open") && !fnModeOpen(); blClose(); RESULTS_ARCHIVE = {}; _blAt = { day: -1, q: null }; localStorage.removeItem("ufc_blind"); dqSync(); sportSooner = so; return { shown, on, tile: !!(document.querySelector(".dq-bl") || {}).offsetParent, said: blToday() }; });
  check("Live offers it when nothing is on, and with too little on file there's no tile", live.shown && live.on && !live.tile && live.said === null, JSON.stringify(live));
  await c.ctx.close();
  check("no script errors", !errors.length, errors.join("\n"));
} catch (e) { check("the run finished", false, e.stack || e.message); }
await browser.close(); server.close();

// ------------------------------------------------------ the daily reminder, sent
{
  const SB = "https://sb.test", id = (n) => `${String(n).repeat(8)}-0000-4000-8000-000000000000`, A = id(1), B = id(2);
  const ENV = { CRON_SECRET: "s", SUPABASE_URL: SB, SB_ANON_KEY: "anon", SB_SERVICE_ROLE_KEY: "svc" }, RealDate = Date, realFetch = globalThis.fetch;
  let at = 0, on = [], played = {}, log = [], pushes = [], down = "", fail = false, handler = null; const reads = [];
  class FakeDate extends RealDate { constructor(...a) { super(...(a.length ? a : [at])); } static now() { return at; } }
  globalThis.Deno = { env: { get: (k) => ENV[k] }, serve: (h) => { handler = h; } };
  globalThis.fetch = async (url, init) => {
    url = String(url); const js = (x, status = 200) => new Response(JSON.stringify(x), { status });
    if (/data\.js/.test(url)) return new Response("var EVENTS=[];", { status: 200 });
    if (/functions\/v1\/send-push/.test(url)) {
      const b = JSON.parse(init.body); if (b.type !== "blind") return js({ sent: 0 });
      if (fail) return js({}, 503);
      log.push(b.event_date); pushes.push(b); return js({ sent: b.include_user_ids.length });
    }
    if (down && url.includes("/rest/v1/" + down) && /onblind|blind_scores|type=eq\.blind/.test(url)) return js({}, 500);
    if (/user_prefs.*onblind/.test(url)) { reads.push(url); return js(on.map((user_id) => ({ user_id }))); }
    if (/blind_scores/.test(url)) { reads.push(url); const d = /day=gte\.([\d-]+)/.exec(url)[1]; return js(Object.keys(played).filter((x) => x >= d).flatMap((x) => played[x]).map((user_id) => ({ user_id }))); }
    if (/notif_log.*type=eq\.blind/.test(url)) { const d = /event_date=eq\.([\d-]+)/.exec(url)[1]; return js(log.filter((x) => x === d).map(() => ({ type: "blind" }))); }
    return js([]);
  };
  const { code } = await transform(readFileSync(join(ROOT, "supabase/functions/send-reminders/index.ts"), "utf8"), { loader: "ts", format: "esm" });
  const mod = await import("data:text/javascript;base64," + Buffer.from(code.replace(/from "\.\.\/_shared\/([\w-]+\.js)"/g, (_m, x) => `from "${pathToFileURL(join(ROOT, "supabase/functions/_shared", x)).href}"`)).toString("base64"));
  const run = async (iso) => {
    at = RealDate.parse(iso); pushes = []; reads.length = 0; globalThis.Date = FakeDate; const warn = console.warn; console.warn = () => {};
    try { return (await (await handler(new Request("https://fn/x", { method: "POST", headers: { Authorization: "Bearer s" } }))).json()).blind; } finally { globalThis.Date = RealDate; console.warn = warn; }
  };
  check("the reminder is due 6 to 8 PM Eastern, winter and summer, across midnight UTC", mod.blindDue(Date.parse("2027-01-05T22:59:00Z")) === null && mod.blindDue(Date.parse("2027-01-05T23:00:00Z")) === "2027-01-05" && mod.blindDue(Date.parse("2027-01-06T00:59:00Z")) === "2027-01-05" && mod.blindDue(Date.parse("2027-01-06T01:00:00Z")) === null && mod.blindDue(Date.parse("2027-07-05T22:00:00Z")) === "2027-07-05");
  await run("2027-01-05T23:05:00Z"); check("nobody turned it on: nothing is sent", !pushes.length);
  on = [A, B]; await run("2027-01-05T20:00:00Z"); check("outside the window it doesn't even ask", !pushes.length && !reads.length);
  played = { "2027-01-05": [A], "2027-01-04": [B] };
  for (down of ["user_prefs", "blind_scores", "notif_log"]) { const r = await run("2027-01-05T23:05:00Z"); check(`${down} can't be read: nothing goes out`, !pushes.length && !!r.error, JSON.stringify(r)); }
  down = ""; fail = true; await run("2027-01-05T23:10:00Z"); fail = false; await run("2027-01-05T23:15:00Z");
  check("one push, to who asked and hasn't played today, after a failed try", pushes.length === 1 && pushes[0].include_user_ids.join() === B && pushes[0].event_date === "2027-01-05" && pushes[0].url === "./?blind" && pushes[0].kind === "blind", JSON.stringify(pushes));
  check("...it names no fighter, score or money", !/\$|vs|\d/.test(pushes[0].title + pushes[0].body), JSON.stringify(pushes[0]));
  await run("2027-01-05T23:20:00Z"); check("...once a day", !pushes.length);
  await run("2027-01-06T23:05:00Z"); check("...and again the next day, for both", pushes.length === 1 && pushes[0].include_user_ids.join() === [A, B].join());
  played["2027-01-09"] = [A]; await run("2027-01-08T23:05:00Z"); check("someone abroad who has played tomorrow's already isn't told to play", pushes.length === 1 && pushes[0].include_user_ids.join() === B); delete played["2027-01-09"];
  played["2027-01-07"] = [A, B]; await run("2027-01-07T23:05:00Z"); check("everyone has played: nothing is sent", !pushes.length);
  globalThis.fetch = realFetch;
}

// --------------------------------------------------------------- the database
{
  const DIR = join(ROOT, "supabase", "migrations"), files = readdirSync(DIR).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort(), db = new PGlite();
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
    create table auth.users (id uuid primary key, email text);
    create table auth.identities (id bigserial primary key, user_id uuid not null references auth.users(id) on delete cascade);
    grant usage on schema auth to anon, authenticated, service_role; grant execute on function auth.uid(), auth.jwt() to anon, authenticated, service_role;`);
  for (const f of files) await db.exec(readFileSync(join(DIR, f), "utf8"));
  for (const n of ["0054", "0014"]) await db.exec(readFileSync(join(DIR, files.find((f) => f.startsWith(n))), "utf8"));   // twice, and 0014 again after it
  const id = (n) => `${String(n).repeat(8)}-0000-4000-8000-000000000000`, U = [1, 2, 3].map(id), OUT = id(9), R = "aaaaaaaa-0000-4000-8000-000000000001";
  const as = (role, uid, sql, args = [], anonymous = false) => db.transaction(async (tx) => {
    await tx.query(`select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)`, [uid || "", uid ? JSON.stringify({ sub: uid, is_anonymous: anonymous }) : ""]);
    await tx.exec(`set local role ${role}`); return (await tx.query(sql, args)).rows;
  });
  const refused = (p, re = /./) => p.then(() => false, (e) => re.test(e.message));
  for (const u of [...U, OUT]) await db.query("insert into auth.users (id, email) values ($1, 'p@x.test')", [u]);
  await db.query("insert into rooms (id, name, code, owner_id) values ($1, 'Crew', 'AAAAAA', $2)", [R, U[0]]);
  for (const u of U) await db.query("insert into room_members (room_id, user_id) values ($1, $2)", [R, u]);
  const iso = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10), today = iso(0);
  const save = (u, d, h, anon) => as("authenticated", u, "select save_blind($1, $2)", [d, h], anon), read = (u, d = today) => as("authenticated", u, "select * from circle_blind($1)", [d]);
  await save(U[0], today, 2); await save(U[0], today, 5); await save(U[1], iso(-1), 0);
  check("the first score of the day stands", (await read(U[0])).find((x) => x.user_id === U[0]).hits === 2);
  check("roommates read each other's, a stranger reads nobody's", (await read(U[1])).length === 2 && (await read(OUT)).length === 0);
  check("only today's, only 0 to 5, only an email account", await refused(save(U[2], iso(-3), 2), /not today/) && await refused(save(U[2], iso(5), 2), /not today/) && await refused(save(U[2], null, 2), /not today/) && await refused(save(U[2], today, 6), /no such score/) && await refused(save(U[2], today, null), /no such score/) && await refused(save(U[2], today, 1, true), /link an email/) && await refused(as("authenticated", null, "select save_blind($1, 1)", [today]), /not signed in/));
  await db.query("insert into blind_scores values ($1, $2, 1), ($1, $3, 1)", [U[2], iso(-60), iso(-9)]); await save(U[2], today, 4);
  check("scores older than 40 days go, and the board reads one week", (await db.query("select day from blind_scores where user_id = $1", [U[2]])).rows.length === 2 && !(await read(U[0])).some((x) => x.day < iso(-6)) && (await read(U[0], "x' or 1=1")).length === 0);
  check("the table itself is closed, and so is everything to the public key", await refused(as("authenticated", U[0], "select * from blind_scores")) && await refused(as("authenticated", U[0], "insert into blind_scores (user_id, day, hits) values ($1, $2, 5)", [U[0], today])) && await refused(as("anon", null, "select * from circle_blind($1)", [today])) && await refused(as("anon", null, "select save_blind($1, 1)", [today])));
  const out = await as("authenticated", U[2], "select delete_my_account()");
  check("deleting your account takes them with it, and nobody deleted can write one", (await db.query("select 1 from blind_scores where user_id = $1", [U[2]])).rows.length === 0 && /blind_scores/.test(JSON.stringify(out)) && await refused(save(U[2], today, 1)));
  await db.query("delete from auth.users where id = $1", [U[1]]);
  check("...nor does removing the login by hand leave any", (await db.query("select 1 from blind_scores where user_id = $1", [U[1]])).rows.length === 0);
  await db.close();
}
console.log(failures ? `check-blind: ${failures} failed.` : "check-blind: all checks passed.");
process.exit(failures ? 1 : 0);
