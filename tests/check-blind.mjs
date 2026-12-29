// check:blind: Blind Card (the `blind` block), five real past fights with the
// names hidden.
//
// The game is only fair if nothing on screen says who they are or who won
// before you've called it: not a name in the page, not the order the sides come
// in (the results tables name the winner first), not a number that moved with
// the result. It also has to deal two phones the same five, keep a day's card
// through a data update, leave out what spoiler-free mode is hiding, count
// right, and name only people League already shows you.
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
console.log(failures ? `check-blind: ${failures} failed.` : "check-blind: all checks passed.");
process.exit(failures ? 1 : 0);
