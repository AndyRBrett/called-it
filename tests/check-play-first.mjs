// check:play-first: someone who has never heard of the app (the `guest` block,
// the opening screen's main button, ?blind links and the link preview).
//
// A stranger should be playing within two taps and picking without an email.
// What could go wrong: a guest's pick reaching the server or a board, their
// picks lost at sign-in, sent after the fight began, or put over ones their
// account already had, RIZIN's picks loosening with the UFC's, a shared link
// saying who sent it, a made-up link breaking the game or claiming a score on
// other fights, and a preview that points at a picture the site doesn't have.
import { readFileSync, existsSync } from "node:fs";
import { join, dirname, extname } from "node:path";
import { fileURLToPath } from "node:url";
import http from "node:http";
import { launchChromium } from "./lib/browser.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
let failures = 0;
const check = (name, cond, extra = "") => cond ? console.log("  ✓ " + name) : (failures++, console.error("  ✗ " + name + (extra ? "\n      " + extra : "")));
const html = readFileSync(join(ROOT, "index.html"), "utf8");

// ------------------------------------------------------------- the preview
const meta = (k) => (html.match(new RegExp(`<meta (?:property|name)="${k}" content="([^"]*)"`)) || [])[1] || "";
const SITE = "https://andyrbrett.github.io/called-it/", pic = meta("og:image").replace(SITE, "");
check("a shared link has a title, a line and a picture the site really has", meta("og:title") && meta("og:description") && meta("og:image").startsWith(SITE) && existsSync(join(ROOT, pic)), pic);
check("...and both site builds ship that picture", ["build.mjs", "scripts/site_files.py"].every((f) => readFileSync(join(ROOT, f), "utf8").includes(`"${pic}"`)));
const jpg = readFileSync(join(ROOT, pic));
let w = 0, h = 0;
for (let i = 2; i < jpg.length;) { const m = jpg[i + 1], n = jpg.readUInt16BE(i + 2); if (m >= 0xc0 && m <= 0xc2) { h = jpg.readUInt16BE(i + 5); w = jpg.readUInt16BE(i + 7); break; } i += 2 + n; }
check("...in the size it says, and small enough for a chat to load", String(w) === meta("og:image:width") && String(h) === meta("og:image:height") && jpg.length < 300000, `${w}x${h} ${jpg.length}`);
check("the preview names no promotion, fighter or money", !/ufc|rizin|pfl|\$|bet|wager|win (?:cash|money)/i.test(["og:title", "og:description", "og:image:alt", "description"].map(meta).join(" ")));

// ------------------------------------------------------------------ the app
let chromium = null;
try { ({ chromium } = await import("playwright")); } catch { /* below */ }
if (!chromium) { console.error("  ✗ Playwright not installed (npm install)"); process.exit(1); }
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".png": "image/png", ".webp": "image/webp" };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split("?")[0]); if (p === "/") p = "/index.html";
  const file = join(ROOT, p);
  if (!file.startsWith(ROOT) || !existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": TYPES[extname(file)] || "application/octet-stream" }); res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await launchChromium(chromium);
const errors = [];

// Ten made-up past cards for Blind Card, and one card ahead, `ahead` days out.
const NOW = "2027-01-05T18:00:00Z";
const day = (n) => new Date(Date.parse("2026-10-24T12:00:00Z") + n * 7 * 864e5).toISOString().slice(0, 10);
const stat = (i) => ({ dob: "Jan 01, 199" + (i % 9), ht: "5' " + (i % 12) + "\"", rch: 65 + (i % 15) + "\"", stn: "Orthodox", slpm: 2 + (i % 40) / 10, td: (i % 30) / 10, tdd: i % 100, acc: 40 });
const archive = {}, stats = {};
for (let c = 0; c < 10; c++) archive[day(c)] = { name: "UFC " + (300 + c), fights: Array.from({ length: 6 }, (_, f) => { const a = "Winner W" + c + f, b = "Loser L" + c + f; stats[a] = stat(c * 6 + f); stats[b] = stat(c * 6 + f + 7); return { f1: a, f2: b, winner: a, method: "KO/TKO" }; }) };
const bout = (a, b, lbl) => ({ f1: { n: a, r: "9-1-0" }, f2: { n: b, r: "8-2-0" }, lbl, wc: "Lightweight", odds: null, winner: "", method: "", state: "pre" });
const events = (ahead) => [{ id: "g", name: "Card One", date: new Date(Date.parse(NOW) + ahead * 864e5).toISOString().slice(0, 10), time: "21:00", prelimTime: "18:00", loc: "Houston", tv: "", fights: [bout("Rosa Vega", "Mia Stone", "Main Event"), bout("Ana Cruz", "Eve Park", "Co-Main")] }];
async function phone({ q = "", ahead = 11, ls = {} } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block", reducedMotion: "reduce", timezoneId: "America/Chicago" });
  const page = await ctx.newPage(), sent = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.clock.setSystemTime(new Date(NOW));
  await page.route((u) => !u.href.startsWith(base), (r) => { const x = r.request(); if (/\/rest\/v1\//.test(x.url()) && x.method() !== "GET") sent.push(x.method() + " " + x.url()); return r.abort(); });
  await page.route(base + "/data.js*", (r) => r.fulfill({ contentType: "text/javascript", body: readFileSync(join(ROOT, "data.js"), "utf8") + `;RESULTS_ARCHIVE=window.RESULTS_ARCHIVE=${JSON.stringify(archive)};EVENTS=window.EVENTS=${JSON.stringify(events(ahead))};` }));
  await page.route(base + "/fighter-stats.js*", (r) => r.fulfill({ contentType: "text/javascript", body: `var FIGHTER_STATS=${JSON.stringify(stats)};` }));
  await page.addInitScript((s) => { sessionStorage.setItem("ufc_opened", "1"); for (const k in s) if (localStorage.getItem(k) === null) localStorage.setItem(k, s[k]); }, ls);
  await page.goto(base + "/index.html" + q, { waitUntil: "load" });
  const open = () => page.evaluate(() => [...document.querySelectorAll(".open")].map((e) => e.id).filter(Boolean).join());
  return { ctx, page, sent, open, until: (id) => page.waitForFunction((x) => document.getElementById(x).classList.contains("open"), id) };
}

try {
  // ---- opening it for the first time
  const a = await phone(); await a.until("landing");
  const go = await a.page.evaluate(() => document.getElementById("ld-go").innerText);
  check("a stranger's main button is Play now, and says there's no sign-up", /Play now/.test(go) && /No sign-up/.test(go), go);
  await a.page.click("#ld-go"); await a.page.waitForTimeout(400);
  check("one tap and they're on a fight; the second one answers it", await a.open() === "bl-overlay");
  await a.page.locator(".bl-f").first().click();
  check("...right there", /called it|not this one/i.test(await a.page.locator(".bl-say").innerText()));
  await a.page.evaluate(() => { blNext(); for (let i = 0; i < 4; i++) { blPick(0); blNext(); } });
  const first = await a.page.evaluate(() => [...document.querySelectorAll("#bl-body > .nm-btn")].map((b) => b.textContent));
  check("the end sends someone with no picks to the next real card first", first[0] === "Now call the real card" && first.includes("Challenge a friend"), first.join());
  await a.page.click("#bl-body > .nm-btn"); await a.page.waitForTimeout(300);

  // ---- picking with no account
  await a.page.locator(".ps-b").nth(0).click(); await a.page.locator(".ps-m").nth(1).click(); await a.page.locator(".ps-m.lk").first().click();
  let s = await a.page.evaluate(() => ({ p: Object.values(preds), m: Object.values(preds_method), l: Object.values(preds_conf), sum: document.getElementById("psSum").textContent, mine: Object.keys(JSON.parse(localStorage.getItem("ufc_guest")).mine).length }));
  check("a pick, how it ends and a lock all work with no email asked", await a.open() === "picksSheet" && s.p.join() === "Rosa Vega" && s.m.join() === "Sub" && s.l.join() === "1" && s.mine === 1, JSON.stringify(s));
  check("...and it says they're on this phone only", /on this phone only/.test(s.sum), s.sum);
  await a.page.locator(".ps-one").nth(1).locator(".ps-b").nth(1).click(); await a.page.locator(".ps-one").nth(1).locator(".ps-m").nth(0).click();
  await a.page.click("#psCta"); await a.page.waitForTimeout(200);
  s = await a.page.evaluate(() => ({ t: document.getElementById("acctTitle").textContent, d: document.getElementById("acctDesc").textContent, tick: document.getElementById("acctAgree").checked }));
  check("a whole card offers to save it, through the usual sign-in with its Terms box unticked", /acctBg/.test(await a.open()) && s.t === "Save Your Picks" && /Your 2 picks go with you/.test(s.d) && !s.tick, JSON.stringify(s));
  await a.page.keyboard.press("Escape");
  check("Escape closes the sign-in box and leaves the card under it", await a.open() === "picksSheet");
  s = await a.page.evaluate(() => { closePicksSheet(); roomStripSync(); const b = document.getElementById("roomStrip"); return { strip: b.hidden ? "" : b.innerText, board: boardPrivateEl().textContent, bot: [...document.querySelectorAll("#roomStrip button")].length }; });
  const gap = await a.page.evaluate(() => { const b = document.getElementById("roomStrip"), h = b.querySelector(".rst-nm"), r = document.createRange(); r.selectNodeContents(h); return Math.round(r.getBoundingClientRect().top - b.getBoundingClientRect().top); });
  check("...with room above its title", gap >= 10 && gap <= 20, gap + "px");
  check("the home screen keeps one line about it", /2 picks on this phone/.test(s.strip) && /Save my picks/.test(s.strip) && s.bot === 1, s.strip);
  check("League still shows nobody", /private/i.test(s.board), s.board);
  s = await a.page.evaluate(() => { openFN(EVENTS[0]); fnDone(true); const t = document.getElementById("fnDoneBody").innerText + document.getElementById("fnDoneFoot").innerText; closeFN(); return t; });
  check("the end of the card says it too, and doesn't offer what needs an account", /On this phone only so far/.test(s) && /Save my picks/.test(s) && !/Remind me|Start a room/.test(s), s);
  // An old name on the phone, a resync, another sport.
  s = await a.page.evaluate(() => { userName = "🥊 Old Name"; syncAllPicks(); syncPick(EVENTS[0], EVENTS[0].fights[0], true); userName = ""; const was = curSport; window.curSport = () => "rizin"; const other = _pickNeedsAccount(null); closeAcct(); window.curSport = was; return other; });
  await a.page.waitForTimeout(150);
  check("nothing a guest does writes to the server", a.sent.filter((x) => /picks|lock/.test(x)).length === 0, a.sent.join("\n      "));
  check("RIZIN and the other sports still ask for an email first", s === true);
  s = await a.page.evaluate(() => { const was = _readSession; _saveSession({ user_id: "u1", lost_email: "a@b.c" }); const g = _guestOn(), n = _pickNeedsAccount(null); closeAcct(); localStorage.removeItem("ufc_sb_session"); return { g, n, was: !!was }; });
  check("an account waiting to be signed back in to is not a guest", !s.g && s.n === true, JSON.stringify(s));

  // ---- signing in
  s = await a.page.evaluate(() => {
    EVENTS[0].fights[1].winner = "Ana Cruz"; EVENTS[0].fights[1].state = "post"; window._pp = null;
    const order = []; window._sessEmail = () => "a@b.c"; window._roomsAfterSignIn = window._restoreMyPicks = window._prefsLoad = window._recordTerms = window._notifOffLoad = window.fetchCommunityPicks = window._claimInvite = () => {};
    window.syncAllPicks = () => order.push("send " + Object.values(preds).join()); const cn = checkName; window.checkName = (cb) => { order.push("name"); userName = "🥊 New"; cb(); };
    USER_ID = "anon-1"; _postSignIn("anon-1", "a@b.c");
    return new Promise((r) => setTimeout(() => { window.checkName = cn; r({ order, left: localStorage.getItem("ufc_guest"), m: Object.values(preds_method) }); }, 400));
  });
  check("signing in asks a new player's name, then sends the picks, less the one whose fight was over", s.order.includes("name") && s.order.includes("send Rosa Vega") && !s.order.some((x) => /Eve/.test(x)) && s.left === null && s.m.join() === "Sub", JSON.stringify(s));
  s = await a.page.evaluate(() => { const ev = EVENTS[0], f = ev.fights[0], k = pk(ev, f); const plan = startupSyncPlan([{ ev, f }], [{ event_date: ev.date, f1: f.f1.n, f2: f.f2.n, pick: "Mia Stone", updated_at: "2027-01-01T00:00:00Z" }], _unsentMap(), { [k]: "Rosa Vega" }, {}); return { send: plan.send.length, keep: plan.keep.length }; });
  check("a pick the account already had is never replaced by one made as a guest", s.send === 0 && s.keep === 1, JSON.stringify(s));
  await a.ctx.close();

  // ---- card day, and someone who already plays
  const b = await phone({ ahead: 0 }); await b.until("landing");
  check("on the day of a card the hello is the card", /Make my first pick/.test(await b.page.innerText("#ld-go")), await b.page.innerText("#ld-go"));
  await b.page.click("#ld-go"); await b.page.waitForTimeout(300); await b.page.locator(".fcg-side").first().click(); await b.page.waitForTimeout(300);
  s = await b.page.innerText("#fcg-body");
  check("...and that first pick lands without an email too", await b.open() === "fcg-overlay" && /Rosa Vega to win/.test(s) && /Kept on this phone/.test(s) && !/Sign in with your email/.test(s), s);
  await b.ctx.close();

  // ---- a friend's link
  const c = await phone({ ls: { ufc_whatsnew_seen: "9999" } });
  await c.page.waitForFunction(() => !!document.querySelector(".dq-bl"));
  const link = await c.page.evaluate(() => { userName = "🥊 Secret Name"; blOpen(); const q = _bl.run.q; q.forEach((x, i) => { blPick(x.w === x.a ? (i ? 0 : 1) : (i ? 1 : 0)); blNext(); }); const same = blLink(_bl.run), t = blShareText(_bl.run); blAgain(); const free = blLink(_bl.run); blClose(); return { same, free, t, q: q.map((x) => x.a) }; });
  const qs = "?" + link.same.split("?")[1];
  check("the shared link carries the day and the score, never who sent it or a fighter", /^\?blind=\d{5}-4-[0-9a-z]{1,2}$/.test(qs) && !/Secret|Winner|Loser/.test(link.same + link.t) && /\?blind$/.test(link.free), JSON.stringify(link));
  await c.ctx.close();
  const d = await phone({ q: qs }); await d.until("bl-overlay");
  s = await d.page.evaluate(() => ({ say: document.querySelector(".bl-say").innerText, q: _bl.run.q.map((x) => x.a), url: location.search }));
  check("it opens straight into the same five, with the score to beat, for someone who has never been here", /Your friend got 4 of 5/.test(s.say) && s.q.join() === link.q.join() && s.url === "", JSON.stringify(s));
  s = await d.page.evaluate(() => { _bl.run.q.forEach((x) => { blPick(x.w === x.a ? 0 : 1); blNext(); }); return document.querySelector(".bl-big").innerText; });
  check("...and the end says who won", /5 of 5/i.test(s) && /Your friend got 4\. You win\./.test(s), s);
  await d.page.evaluate(() => blClose()); await d.page.waitForTimeout(2300);
  check("nothing else jumps out at them after it", await d.open() === "", await d.open());
  s = await d.page.evaluate(() => {
    const day = _dqDay(Date.now()), y = blCard(day - 1), was = localStorage.getItem("ufc_blind");
    const old = blFromLink(day - 1 + "-3-" + _blMark(y)); blOpen(old); blPick(0); const kept = localStorage.getItem("ufc_blind") === was; blClose();
    return { old: !!old && !old.today, kept, bad: ["", "x", day + "-9-aa", day + "-4-!!", day + "-4-zz", day - 60 + "-4-" + _blMark(y), day + 40 + "-1-a", "<img>"].map((x) => blFromLink(x)).filter(Boolean).length };
  });
  check("yesterday's link plays yesterday's five on the side, and leaves today's card alone", s.old && s.kept, JSON.stringify(s));
  check("a made-up link claims nothing", s.bad === 0);
  await d.ctx.close();
  const e = await phone({ q: "?blind=%3Cimg%20src=x%3E" }); await e.until("bl-overlay");
  check("...and just opens today's game", /Two real fighters/.test(await e.page.innerText(".bl-say")) && await e.page.evaluate(() => _bl.vs === null));
  // Days in a row, by finishing the card.
  s = await e.page.evaluate(() => {
    const day = _dqDay(Date.now()), q = blToday().q, put = (o) => { localStorage.setItem("ufc_blind", JSON.stringify(o)); return blSay(blToday()); }, all = q.map((x) => x.a);
    return [put({ day: day - 1, q, said: all, run: 2 }), put({ day: day - 1, q, said: all.slice(0, 3), run: 2 }), put({ day: day - 2, q, said: all, run: 2 }), put({ day: day - 1, q, said: all })];
  });
  check("days in a row carry on from a finished yesterday, and only then", s[0] === "🔥 3 days" && s.slice(1).every((x) => x === "5 real fights"), JSON.stringify(s));
  await e.ctx.close();
  check("no script errors", !errors.length, errors.join("\n      "));
} catch (x) { check("the run finished", false, x.stack || x.message); }
await browser.close(); server.close();
console.log(failures ? `check-play-first: ${failures} failed.` : "check-play-first: all checks passed.");
process.exit(failures ? 1 : 0);
