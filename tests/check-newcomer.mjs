// check:newcomer: the app for someone who came alone, or has never watched a fight.
//
// With no room there was nobody to play: League said "It's just you here so
// far" and that was all. A new fan got fourteen rows of numbers per fight and no
// sentence. And the search box knew fighters but not the app. Held here:
//   1. Beat FightBot is scored by the board's own rules, on the fights you
//      picked and no others, and never counts a card with no line on record
//   2. it shows on the home screen and League only while you're alone, and in
//      the recap for everyone
//   3. the plain read says nothing the numbers don't
//   4. every place the search box can find opens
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
  await page.waitForTimeout(600);

  // 1. The match, on cards of our own.
  const m = await page.evaluate(() => {
    const line = (f1, f2) => ({ f1, f2 }), F = (a, b, winner, odds, method = "KO/TKO") => ({ f1: a, f2: b, winner, method, odds });
    RESULTS_ARCHIVE["2020-01-04"] = { name: "Old night", fights: [F("Ann Ace", "Bea Bow", "Ann Ace", null)] };
    RESULTS_ARCHIVE["2020-02-01"] = { name: "Night one", fights: [
      F("Ann Ace", "Bea Bow", "Ann Ace", line(-200, 170)), F("Cat Cole", "Dee Dunn", "Dee Dunn", line(-300, 260)),
      F("Eve East", "Fay Ford", "Eve East", line(-150, 130)), F("Gia Gold", "Hal Hart", "Gia Gold", line(-110, -110)) ] };
    RESULTS_ARCHIVE["2020-03-07"] = { name: "Night two", fights: [F("Ann Ace", "Bea Bow", "Ann Ace", line(-200, 170)), F("Cat Cole", "Dee Dunn", "Dee Dunn", line(-300, 260))] };
    RESULTS_ARCHIVE["2020-04-04"] = { name: "Night three", fights: [F("Ann Ace", "Bea Bow", "Ann Ace", line(-200, 170))] };
    const p = (d, f1, f2, pick, method = "", u = "me") => ({ user_id: u, nickname: "🥊 Me", event_date: d, event_name: "x", f1, f2, pick, method, confidence: 0 });
    const rows = [
      p("2020-01-04", "Ann Ace", "Bea Bow", "Ann Ace"),
      p("2020-02-01", "Ann Ace", "Bea Bow", "Ann Ace", "KO/TKO"), p("2020-02-01", "Dee Dunn", "Cat Cole", "Dee Dunn"),
      p("2020-03-07", "Ann Ace", "Bea Bow", "Bea Bow"), p("2020-04-04", "Ann Ace", "Bea Bow", "Ann Ace"),
      p("2020-02-01", "Eve East", "Fay Ford", "Eve East", "", "someone"),
    ];
    const one = bbCard(rows, "2020-02-01", "me"), r = bbRecord(rows, "me");
    const board = userPts(boardStandings(rows.filter((x) => x.user_id === "me"), { date: "2020-02-01" })[0]);
    return { one, board, r, say: bbSay(r), line: bbLine(one), even: bbSide({ f1: -110, f2: -110 }, "a", "b"), none: bbSide(null, "a", "b"), nobody: bbRecord([], "me").cards.length,
      trail: bbSay({ w: 1, l: 3, d: 1, cards: [1] }), level: bbSay({ w: 2, l: 2, d: 0, cards: [1] }) };
  });
  check("your side is the board's own number for the card", m.one.me === m.board && m.one.me === 3.5, JSON.stringify(m.one) + " " + m.board);
  check("FightBot gets a point per winning favorite, on the fights you picked and no others", m.one.bot === 1 && m.one.n === 2 && m.one.res === "w", JSON.stringify(m.one));
  check("a card with no line on record isn't counted, and an even fight has no favorite", m.r.cards.length === 3 && m.even === "" && m.none === "", JSON.stringify(m.r.cards));
  check("the record adds up: a win, a loss and a draw", m.r.w === 1 && m.r.l === 1 && m.r.d === 1 && m.say === "All square at 1–1–1" && m.line === "Won 3.5–1", m.say + " / " + m.line);
  check("…and says who leads", m.trail === "FightBot leads 3–1–1" && m.level === "All square at 2–2" && m.nobody === 0, m.trail);

  // 2. Where it shows.
  const ui = await page.evaluate(() => {
    const st = () => { bbStripSync(); const b = document.getElementById("botStrip"); return b.hidden ? "" : b.innerText.replace(/\n/g, " "); }, out = {};
    out.out = st();
    const h = document.querySelector("#botStrip .bb-go").getBoundingClientRect().height;
    const sess = window._sessEmail; window._sessEmail = () => "me@x.test";
    _roomsFor = "nobody"; out.loading = st();
    _roomsFor = USER_ID; _rooms = []; out.alone = st();
    _rooms = [{ id: "r", name: "Just me", owner_id: USER_ID, members: [USER_ID] }]; out.one = st();
    _rooms = [{ id: "r", name: "Us", owner_id: USER_ID, members: [USER_ID, "b"] }]; out.friends = st();
    _rooms = []; const s = curSport; window.curSport = () => "rizin"; out.other = st(); window.curSport = s;
    const rows = Object.keys(RESULTS_ARCHIVE).filter((d) => d.startsWith("2020-0")).flatMap((d) => RESULTS_ARCHIVE[d].fights.map((f) => ({ user_id: USER_ID, nickname: "🥊 Me", event_date: d, event_name: "x", f1: f.f1, f2: f.f2, pick: f.winner, method: "", confidence: 0 })));
    const was = _commRows, old = _lbRows; _commRows = rows; _lbRows = [];
    const b = bbBoardEl(); out.board = b && b.innerText; out.rec = st();
    _rooms = [{ id: "r", name: "Just me", owner_id: USER_ID, members: [USER_ID] }]; out.boardOne = !!bbBoardEl();
    _rooms = [{ id: "r", name: "Us", owner_id: USER_ID, members: [USER_ID, "b"] }]; out.boardFriends = !!bbBoardEl();
    _rooms = []; _roomsFor = "nobody"; out.boardLoading = !!bbBoardEl(); _roomsFor = USER_ID;
    _commRows = was; _lbRows = old; window._sessEmail = sess; _rooms = []; bbStripSync();
    return { ...out, h };
  });
  check("signed out, or in with no room or a room of one: the strip is there", /Beat FightBot/.test(ui.out) && /Beat FightBot/.test(ui.alone) && /Beat FightBot/.test(ui.one) && ui.h >= 44, JSON.stringify(ui));
  check("…and gone with friends to play, on another sport, or while rooms load", ui.friends === "" && ui.other === "" && ui.loading === "", JSON.stringify(ui));
  check("League lists the cards you've played it on", /You vs\. FightBot/i.test(ui.board) && /Night one/.test(ui.board) && /You lead/.test(ui.board) && /You lead/.test(ui.rec), String(ui.board));
  check("…in a room of one too, and never with friends to play or while rooms load", ui.boardOne && !ui.boardFriends && !ui.boardLoading, JSON.stringify(ui));
  check("both read the freshest picks, the ones My Cards reads, not League's last look", /You lead/.test(ui.rec));
  const src = readFileSync(join(ROOT, "index.html"), "utf8");
  check("the recap and My Cards show it to everyone", /_rcStat\(you,"🤖 vs\. FightBot"/.test(src) && /_rcStat\(body,"🤖 vs\. FightBot/.test(src));

  // 3. The plain read, on every fight in the app and a few of our own.
  const q = await page.evaluate(() => {
    const st = (o) => ({ slpm: "4", acc: "45", td: "1", tdd: "60", ...o }), f = (o1, o2, odds) => ({ f1: { n: "Ann Ace", s: o1 }, f2: { n: "Bea Bow", s: o2 }, odds });
    const W = (n) => Array.from({ length: n }, () => ({ r: "W", m: "Dec" }));
    const all = EVENTS.flatMap((e) => e.fights.map((x) => [x, quickRead(x)]));
    return {
      big: quickRead(f({ form: W(3) }, {}, { f1: -600, f2: 430 })), even: quickRead(f({}, {}, { f1: -108, f2: -108 })), dog: quickRead(f({}, {}, { f1: 180, f2: -220 })), bare: quickRead(null),
      reach: quickRead(f(st({ rch: '75"' }), st({ rch: '70"' }), { f1: -150, f2: 130 })),
      bad: all.filter(([, t]) => (/undefined|NaN|null/.test(t) || /\bbets?\b|\block/i.test(t)) || t.length > 230).map(([, t]) => t), n: all.filter(([, t]) => t).length, of: all.length,
      wrong: all.filter(([x, t]) => { const o = x.odds; if (!o || typeof o.f1 !== "number" || o.f1 === o.f2 || !/favorite/.test(t)) return false; return !t.startsWith(shortNm((o.f1 < o.f2 ? x.f1 : x.f2).n)); }).map(([, t]) => t),
    };
  });
  check("it names the side the odds favor, on every fight on file", q.wrong.length === 0 && q.n > q.of / 2, q.wrong.join("\n") + ` ${q.n}/${q.of}`);
  check("a big favorite on a streak, an even fight and an underdog read right", q.big === "Ace is a big favorite and has won three straight." && q.even === "Close to a coin flip." && q.dog === "Bow is the favorite." && q.bare === "", JSON.stringify(q));
  check("an edge it states is one the numbers have", /has 5 more inches of reach/.test(q.reach), q.reach);
  check("no holes, no advice to bet, nothing longer than a few lines", q.bad.length === 0, q.bad.join("\n"));
  const inQp = await page.evaluate(() => { const ev = currentEvent(Date.now()), f = ev.fights.find((x) => quickRead(x)); _fnJumpTo(ev, f); const t = document.querySelector("#fn-tape .fn-read"); const r = t && t.textContent === quickRead(f); closeFN(); return r; });
  check("Quick Pick shows it above the tape", inQp);

  // 4. Search.
  const s = await page.evaluate(() => {
    const t = (x) => searchPlaces(_nmFold(x), 3).map((p) => p.t);
    return { pts: t("how do points work"), belt: t("belt"), dark: t("dark mode"), notif: t("notif"), del: t("delete my account"), garcia: t("garcia"), one: t("a"), the: t("the"), junk: t("belt garcia") };
  });
  check("it knows the words people type", s.pts[0] === "How to play" && s.belt[0] === "Leaderboard" && s.dark[0] === "Theme" && s.notif[0] === "Notifications" && s.del[0] === "Profile", JSON.stringify(s));
  check("…and stays out of a search for a fighter", !s.garcia.length && !s.one.length && !s.the.length && !s.junk.length, JSON.stringify(s));
  const opens = await page.evaluate(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms)), bad = [];
    const calls = []; for (const n of ["openMyCards", "openWrapped", "openPlayback", "openInvite", "openChallengeInbox", "openEditName", "openRoomSheet", "_lbGoPick"]) { const w = window[n]; if (typeof w !== "function") { bad.push(n); continue; } window[n] = () => { calls.push(n); }; }
    for (const p of APP_PLACES) {
      if (p.t === "Fight Lab") continue;
      calls.length = 0; goTab("cards"); await wait(30);
      const before = [...document.querySelectorAll(".open")].map((e) => e.id).join();
      try { p.go(); } catch (e) { bad.push(p.t + ": " + e.message); continue; }
      await wait(120);
      const now = [...document.querySelectorAll(".open")].map((e) => e.id).join();
      if (!calls.length && now === before && !document.body.classList.contains("search-on")) bad.push(p.t);
      closeSearch();
      _escClosers.forEach((x) => { const el = document.getElementById(x[0]); if (el && el.classList.contains("open")) x[1](); });
    }
    return bad;
  });
  check("every place it can find opens", opens.length === 0, opens.join("\n"));
  const hit = await page.evaluate(() => {
    goTab("cards"); focusSearch(); const i = document.getElementById("fighterSearch"); i.value = "points"; setSearch("points");
    const b = document.querySelector("#searchMore .search-hit"), txt = document.getElementById("searchMore").innerText; b.click();
    return { txt, h: b.getBoundingClientRect().height, open: document.getElementById("howto-overlay").classList.contains("open"), left: i.value };
  });
  check("tapping one closes the search and goes there", hit.open && hit.left === "" && !/Nobody by that name/.test(hit.txt), JSON.stringify(hit));
  check("no page errors", errors.length === 0, errors.join("\n"));
} finally { await browser.close(); server.close(); }

if (failures) { console.error(`\ncheck:newcomer: ${failures} failure(s).`); process.exit(1); }
console.log("\ncheck:newcomer: someone alone has a rival, someone new has a plain word, and everything can be found.");
