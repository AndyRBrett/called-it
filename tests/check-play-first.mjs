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
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
// `store`: a stand-in for the picks table, one account's rows. Without it nothing answers.
async function phone({ q = "", ahead = 11, ls = {}, store = null } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block", reducedMotion: "reduce", timezoneId: "America/Chicago" });
  const page = await ctx.newPage(), sent = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.clock.setSystemTime(new Date(NOW));
  await page.route((u) => !u.href.startsWith(base), (r) => { const x = r.request(); if (/\/rest\/v1\//.test(x.url()) && x.method() !== "GET") sent.push(x.method() + " " + x.url());
    if (!store || store.down || !/\/rest\/v1\/(picks|player_names)/.test(x.url())) return r.abort();
    const json = (b) => r.fulfill({ status: 200, headers: { ...CORS, "content-type": "application/json" }, body: JSON.stringify(b) });
    if (/player_names/.test(x.url())) return json(store.name ? [{ name: store.name }] : []);
    if (x.method() === "POST") { const b = JSON.parse(x.postData()), i = store.rows.findIndex((p) => p.f1 === b.f1 && p.f2 === b.f2); if (i < 0) store.rows.push(b); else store.rows[i] = { ...store.rows[i], ...b }; return json([b]); }
    return x.method() === "GET" ? json(/user_id=eq\.u1\b/.test(x.url()) ? store.rows : []) : r.fulfill({ status: 204, headers: CORS }); });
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

  await a.ctx.close();

  // ---- signing in, with a stand-in server: no pick lost, none replaced unasked
  const P = (f1, f2, pick, more) => ({ user_id: "u1", event_date: EV, f1, f2, pick, method: "", confidence: 0, round: null, bonus_pick: null, nickname: "🥊 Old", updated_at: "2027-01-01T00:00:00Z", ...more });
  const EV = events(11)[0].date;
  // A guest's phone with Rosa by KO and a lock, Eve, and a Bonus Pick; then the code is right.
  const signIn = async (store, { name = "", down = false, won = false } = {}) => {
    const g = await phone({ ls: { ufc_whatsnew_seen: "9999" }, store });
    await g.page.evaluate(() => { const ev = EVENTS[0]; [["Rosa Vega", "KO/TKO", 1], ["Eve Park", "", 0]].forEach(([n, m, l], i) => { const k = pk(ev, ev.fights[i]); preds[k] = n; preds_method[k] = m; preds_conf[k] = l; syncPick(ev, ev.fights[i], true); }); preds_fotn["fotn_" + ev.date] = "Mia Stone"; save(); saveMethod(); saveConf(); saveFOTN(); });
    store.down = down;
    store.name = name;
    await g.page.evaluate(({ won }) => { if (won) { EVENTS[0].fights[1].winner = "Ana Cruz"; EVENTS[0].fights[1].state = "post"; } USER_ID = "anon"; _adoptSession({ access_token: "a." + btoa('{"is_anonymous":false}') + ".c", refresh_token: "r", expires_in: 36000, user: { id: "u1", email: "a@b.c" } }, null); _postSignIn("anon", "a@b.c"); }, { won });
    await g.page.waitForTimeout(700);
    g.look = () => g.page.evaluate(() => { roomStripSync(); const b = document.getElementById("roomStrip"), ev = EVENTS[0]; return { open: [...document.querySelectorAll(".open")].map((e) => e.id).filter(Boolean).join(), strip: b.hidden ? "" : b.innerText.replace(/\s+/g, " "), phone: ev.fights.map((f) => [preds[pk(ev, f)], preds_method[pk(ev, f)], preds_conf[pk(ev, f)] || 0, pickSendState(pk(ev, f))].join("/")), left: Object.keys(_guest.mine).length, toast: (document.getElementById("toast") || {}).textContent || "", bonus: preds_fotn["fotn_" + ev.date] }; });
    g.has = () => store.rows.map((r) => [r.pick, r.method, r.confidence].join("/")).sort().join();
    return g;
  };
  let g = await signIn({ rows: [] }, { name: "Old" });
  s = await g.look();
  check("signing in puts a guest's picks on the account and says so", g.has() === "Eve Park//0,Rosa Vega/KO/TKO/1" && s.left === 0 && s.strip === "" && /Your 2 picks are on your account/.test(s.toast) && s.phone.every((x) => x.endsWith("/")), JSON.stringify([g.has(), s]));
  await g.ctx.close();
  g = await signIn({ rows: [] }, { name: "Old", won: true });
  s = await g.look();
  check("a fight that started before the sign-in is left out, and it says why", g.has() === "Rosa Vega/KO/TKO/1" && /1 pick was on a fight that had already started/.test(s.toast) && /^\/|^undefined|^\/\//.test(s.phone[1]), JSON.stringify([g.has(), s]));
  await g.ctx.close();
  g = await signIn({ rows: [] });
  s = await g.look();
  check("a new account is asked for a name first, and nothing goes up without one", /nmBg/.test(s.open) && g.has() === "", JSON.stringify(s));
  await g.page.evaluate(() => closeNameModal()); await g.page.goto(base + "/index.html"); await g.page.waitForTimeout(600);
  s = await g.look();
  check("closing that box, or the app, doesn't strand the picks: home says they're waiting, and they read as drafts", /2 picks not sent yet/.test(s.strip) && /Pick a name/.test(s.strip) && s.phone.every((x) => x.endsWith("draft")) && s.left === 2, JSON.stringify(s));
  await g.page.click("#roomStrip button"); await g.page.evaluate(() => { _commitName("🥊", "Rookie"); }); await g.page.waitForTimeout(600);
  s = await g.look();
  check("...and a name sends them", g.has() === "Eve Park//0,Rosa Vega/KO/TKO/1" && s.left === 0 && s.strip === "", JSON.stringify([g.has(), s]));
  await g.ctx.close();
  let store = { rows: [] };
  g = await signIn(store, { name: "Old", down: true });
  s = await g.look();
  check("a sign-in that loses its signal keeps them, and offers to send them", /2 picks not sent yet/.test(s.strip) && s.left === 2 && g.has() === "", JSON.stringify(s));
  check("...without asking for a name the account may already have", s.open === "" && /Send them now/.test(s.strip), JSON.stringify(s));
  check("...and signing out then warns first", await g.page.evaluate(() => _signOutUnsent()) === 2);
  store.down = false; await g.page.goto(base + "/index.html"); await g.page.waitForTimeout(700);
  s = await g.look();
  check("...and the next open sends them by itself", g.has() === "Eve Park//0,Rosa Vega/KO/TKO/1" && s.left === 0, JSON.stringify([g.has(), s]));
  await g.ctx.close();
  // The account already called these: another winner, and the same winner another way.
  const had = () => ({ rows: [P("Rosa Vega", "Mia Stone", "Mia Stone", { method: "Sub", round: 2, bonus_pick: "Ana Cruz" }), P("Ana Cruz", "Eve Park", "Eve Park", { confidence: 1 })] });
  const before = "Eve Park//1,Mia Stone/Sub/0";
  g = await signIn(had(), { name: "Old" });
  s = await g.look();
  const ask = await g.page.evaluate(() => document.getElementById("gtBg").innerText);
  check("where the account has a different call, neither is touched until they choose", /gtBg/.test(s.open) && g.has() === before && s.left === 2 && /^Rosa Vega\/KO/.test(s.phone[0]) && /Account: Stone by Sub/.test(ask) && /This phone: Vega by KO\/TKO 🔒/.test(ask) && /Account: Park 🔒/.test(ask), JSON.stringify([g.has(), s, ask]));
  check("...and the account's Bonus Pick stays, and says so", s.bonus === "Ana Cruz" && /Bonus Pick stays: Cruz/.test(s.toast), s.toast);
  await g.page.keyboard.press("Escape"); s = await g.look();
  check("...deciding later leaves it on the home screen", s.open === "" && /2 picks to sort out/.test(s.strip) && g.has() === before, JSON.stringify(s));
  await g.page.click("#roomStrip button"); await g.page.locator("#gtBg .nm-btn").nth(0).click(); await g.page.waitForTimeout(400); s = await g.look();
  check("keeping the account's brings them to this phone, finish and lock included", g.has() === before && s.phone.join() === "Mia Stone/Sub/0/,Eve Park//1/" && s.left === 0 && s.open === "", JSON.stringify([g.has(), s]));
  await g.ctx.close();
  store = had(); g = await signIn(store, { name: "Old" });
  await g.page.locator("#gtBg .nm-btn").nth(1).click(); await g.page.waitForTimeout(500); s = await g.look();
  check("...and nothing of the account's call stays on them: its round is cleared", store.rows.every((r) => !r.round) && store.rows.length === 2, JSON.stringify(store.rows.map((r) => r.round)));
  check("choosing this phone's puts those on the account", g.has() === "Eve Park//0,Rosa Vega/KO/TKO/1" && s.left === 0 && s.phone.every((x) => x.endsWith("/")), JSON.stringify([g.has(), s]));
  await g.ctx.close();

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
    const day = _dqDay(Date.now()), q = blToday().q, put = (o) => { localStorage.removeItem("ufc_blind_log"); localStorage.setItem("ufc_blind", JSON.stringify(o)); return blSay(blToday()); }, all = q.map((x) => x.a);
    return [put({ day: day - 1, q, said: all, run: 2 }), put({ day: day - 1, q, said: all.slice(0, 3), run: 2 }), put({ day: day - 2, q, said: all, run: 2 }), put({ day: day - 1, q, said: all })];
  });
  check("days in a row carry on from a finished yesterday, and only then", s[0] === "🔥 3 days" && s[1] === "5 real fights" && s[2] === "5 real fights" && /^Beat your \d$/.test(s[3]), JSON.stringify(s));
  await e.ctx.close();
  check("no script errors", !errors.length, errors.join("\n      "));
} catch (x) { check("the run finished", false, x.stack || x.message); }
await browser.close(); server.close();
console.log(failures ? `check-play-first: ${failures} failed.` : "check-play-first: all checks passed.");
process.exit(failures ? 1 : 0);
