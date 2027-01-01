// check:season-start: a new season's first weeks, before its first card.
//
// Jan 1, 2027 is the first time the board starts again from 0, two weeks
// before a card to score. Played on that date (Dec 28, 2026), League was an
// empty page that said "nobody has picks here yet" to a room that had played
// all year; the card that crowns the old season's champion opened behind
// League, in the closed live view, so no phone had ever shown it; the room on
// the home screen called every friend "New here" until the picks arrived; and
// Year Wrapped turned to the new year after one card. It also covers your past
// calls on a fighter (`your-calls` block): your own picks only.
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

const ID = (n) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`, ME = ID(1), RILEY = ID(2), CASEY = ID(3), OUT = ID(4), NEW = ID(5);
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const pick = (id, nick, date, f1, f2, who) => ({ user_id: id, nickname: nick, promotion: "ufc", event_name: "Card " + date, event_date: date, f1, f2, pick: who, method: "", confidence: 0, round: null, updated_at: date + "T12:00:00Z", bonus_pick: null });
const OLD = "2026-12-12", NEXT = "2027-01-16", BOUTS = [["Rosa Vega", "Mia Stone"], ["Kim Lane", "Eve Park"], ["Ana Cruz", "Joy Reed"]];   // the first name wins each
const calls = (id, nick, right) => BOUTS.map(([a, b], i) => pick(id, nick, OLD, a, b, i < right ? a : b));
const ROWS = [...calls(ME, "🥊 Demo", 1), ...calls(RILEY, "🐺 Riley", 3), ...calls(CASEY, "🔥 Casey", 2), ...calls(OUT, "🦂 Outsider", 3)];
const ROOM = { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", name: "Garage Crew", code: "ABCD2345", owner_id: ME, pass: null, pass_expires: null, show_picks: false, season_months: 2, season_cuts: [], scoring: [], room_members: [ME, RILEY, CASEY, NEW].map((u) => ({ user_id: u })) };

let blind = [];   // this week's Blind Card, as the server hands it to the room
const errors = [], cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
// A phone whose clock reads `now`, with the two cards above and `rows` as the picks.
async function phone(now, rows, keep = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block", reducedMotion: "reduce" });
  const page = await ctx.newPage(), sec = Math.floor(Date.parse(now) / 1000);
  let picksAnswer = true;
  page.on("pageerror", (e) => errors.push(e.message));
  await page.clock.setSystemTime(new Date(now));
  await page.route((u) => !u.href.startsWith(base), async (rt) => {
    const rq = rt.request(), u = new URL(rq.url());
    if (!u.host.endsWith("supabase.co")) return rt.abort();
    if (rq.method() === "OPTIONS") return rt.fulfill({ status: 204, headers: cors });
    const j = (b) => rt.fulfill({ status: 200, headers: { ...cors, "content-type": "application/json" }, body: JSON.stringify(b) });
    if (u.pathname.endsWith("/rest/v1/rooms")) return j([ROOM]);
    if (u.pathname.endsWith("/rest/v1/picks")) {
      if (u.searchParams.get("user_id")) return j([]);
      if (!picksAnswer) return;
      const cut = (u.searchParams.get("event_date") || "").split(".");
      return j(rows.filter((r) => cut[0] === "lt" ? r.event_date < cut[1] : cut[0] === "gte" ? r.event_date >= cut[1] : true).sort((a, b) => b.updated_at.localeCompare(a.updated_at)));
    }
    if (u.pathname.endsWith("/rpc/circle_blind")) return j(blind);
    return j([]);
  });
  const bout = ([a, b], i, done) => ({ f1: { n: a, r: "9-1-0" }, f2: { n: b, r: "8-2-0" }, lbl: i ? "Main Card" : "Main Event", wc: "Lightweight", odds: null, winner: done ? a : "", method: done ? "KO/TKO" : "", round: done ? "1" : "", state: done ? "post" : "pre" });
  const card = (date, name, done, bouts) => ({ id: date, name, date, time: "21:00", prelimTime: "18:00", loc: "Houston", tv: "", fights: bouts.map((x, i) => bout(x, i, done)) });
  const evs = [card(OLD, "UFC 900: Vega vs. Stone", true, BOUTS), card(NEXT, "UFC 901: Vega vs. Lane", false, [["Rosa Vega", "Kim Lane"], ["Mia Stone", "Nia Holt"]]), card("2027-02-06", "UFC 902: Cruz vs. Reed", false, [["Ana Cruz", "Joy Reed"]])];
  await page.route(base + "/data.js*", async (rt) => rt.fulfill({ contentType: "text/javascript", body: readFileSync(join(ROOT, "data.js"), "utf8") + `;EVENTS.splice(0,EVENTS.length,...${JSON.stringify(evs)});Object.keys(RESULTS_ARCHIVE).forEach(function(d){delete RESULTS_ARCHIVE[d];});` }));
  const s = JSON.stringify({ user_id: ME, email: "demo@example.com", access_token: b64({ alg: "HS256" }) + "." + b64({ sub: ME, email: "demo@example.com", is_anonymous: false, exp: sec + 3600, role: "authenticated" }) + ".x", refresh_token: "r", expires_at: sec + 3600 });
  await page.addInitScript((o) => {
    if (sessionStorage.getItem("_s")) return;
    sessionStorage.setItem("_s", "1");
    for (const [k, v] of Object.entries(o)) localStorage.setItem(k, v);
  }, { ufc_whatsnew_seen: "9999", ufc_name: "🥊 Demo", ufc_sb_session: s, ufc_terms: JSON.stringify({ v: "2026-12-18", at: "2026-12-20" }), ufc_wrapped_seen: "2027", ufc_howto_seen: "1", ufc_recap_seen: OLD, ufc_lb_room: ROOM.id, ...keep });
  const load = () => page.goto(base + "/index.html", { waitUntil: "load", timeout: 20000 });
  return { ctx, page, load, hang: () => { picksAnswer = false; } };
}
const league = async (page) => {
  await page.waitForFunction(() => { const b = document.getElementById("boot"); return !b || getComputedStyle(b).display === "none" || b.hidden; }, null, { timeout: 9000 }).catch(() => {});   // the opening
  await page.evaluate(() => { goTab("league"); });
  await page.waitForFunction(() => document.querySelector("#lbBody .lb-row,#lbBody .lb-empty"), null, { timeout: 9000 }).catch(() => {});
  return page.evaluate(() => ({ rows: [...document.querySelectorAll("#lbBody .lb-row")].map((r) => [r.querySelector(".lb-name-txt").textContent, r.querySelector(".lb-metaline").textContent, r.querySelector(".lb-pts").textContent, r.querySelector(".lb-rank,.lb-medal").textContent].join("|")),
    bar: (document.querySelector("#lbBody .lb-szn-s") || {}).textContent || "", go: (document.querySelector("#lbBody .lb-fresh-go") || {}).textContent || "", more: (document.querySelector("#lbBody .lb-more") || {}).textContent || "", empty: !!document.querySelector("#lbBody .lb-empty") }));
};
// What a finger would touch: on screen and on top, not just un-hidden.
const revealed = (page) => page.evaluate(() => {
  const el = document.getElementById("rv"), c = el.querySelector(".rv-card").getBoundingClientRect();
  if (el.hidden || !c.width) return "";
  el.style.pointerEvents = "auto"; const top = document.elementFromPoint(c.left + c.width / 2, c.top + 8); el.style.pointerEvents = "";
  return el.contains(top) ? document.getElementById("rv-stamp").textContent + "|" + document.getElementById("rv-pick").textContent : "covered by " + (top && (top.id || top.className));
});

try {
  // --- New Year's Day: the old season's champion, then the new season ---
  const a = await phone("2027-01-01T16:00:00Z", ROWS);
  await a.load();
  let b = await league(a.page);
  check("everyone who played last season lines up at 0, in the order they finished", b.rows.map((r) => r.split("|")[0]).join() === "🐺 Riley,🔥 Casey,🥊 Demo", JSON.stringify(b));
  check("each says how they finished, and nobody has a rank yet", /Champion of 2026/.test(b.rows[0]) && /2nd in 2026/.test(b.rows[1]) && /3rd in 2026/.test(b.rows[2]) && b.rows.every((r) => /\|0 picks\|–$/.test(r)), JSON.stringify(b.rows));
  check("nobody from outside the room is on it", !b.rows.some((r) => /Outsider/.test(r)));
  check("the season's line counts its cards and names the first", b.bar === "Everyone's at 0 · first of 2 cards Jan 16", b.bar);
  check("one button leads to the picks, and your own record is still there", b.go === "Make your picks" && !b.empty && /My Cards/.test(b.more) && /2026 Wrapped/.test(b.more), JSON.stringify(b));
  let rv = await revealed(a.page);
  check("the old season's champion is crowned on top of League", /CHAMPION\|🐺 Riley2026 season · Garage Crew$/.test(rv), rv);
  check("a friend with nothing on the board can still be challenged", await a.page.evaluate(() => _chalRivals().map((u) => u.nickname).sort().join()) === "🐺 Riley,🔥 Casey".split(",").sort().join());
  await a.page.evaluate(() => { rvHide(); goTab("cards"); goTab("league"); });
  await a.page.waitForTimeout(900);
  rv = await revealed(a.page);
  check("next time the new season opens, on top of League too, and only then", /Season 1 is on/.test(rv), rv);
  await a.page.evaluate(() => document.getElementById("lbInfoModal").classList.add("open"));
  await a.page.waitForTimeout(200);
  check("...and is out of the way of a sheet opened while it's up", await a.page.evaluate(() => document.getElementById("rv").hidden && _isOpen("lbInfoModal")));
  await a.page.evaluate(() => { document.getElementById("lbInfoModal").classList.remove("open"); goTab("cards"); goTab("league"); });
  await a.page.waitForTimeout(900);
  check("each shows once", await revealed(a.page) === "");
  check("the live view's own cards go back inside it", await a.page.evaluate(() => { rvPlace(); return document.getElementById("rv").parentNode.id; }) === "fnMode");
  await a.page.evaluate(() => { document.querySelector("#lbBody .lb-szn-b").click(); });
  await a.page.waitForFunction(() => /2026 season/.test((document.querySelector("#lbBody .lb-szn-n") || {}).textContent || ""), null, { timeout: 6000 }).catch(() => {});
  const old = await a.page.evaluate(() => document.getElementById("lbBody").textContent);
  check("paged back to 2026, its final board says nothing about the next card", /2026 season/.test(old) && /Final/.test(old) && !/Next up/.test(old), old.slice(0, 200));
  // The room on the home screen, opened again on a line that doesn't answer.
  a.hang(); await a.load();
  await a.page.waitForFunction(() => !document.getElementById("roomStrip").hidden, null, { timeout: 6000 }).catch(() => {});
  let strip = await a.page.evaluate(() => ({ rows: _commRows === null, t: [...document.querySelectorAll("#roomStrip .rst-n")].map((e) => e.textContent).join() }));
  check("the home screen has your friends' names before the picks arrive", strip.rows && /Riley/.test(strip.t) && /Casey/.test(strip.t), JSON.stringify(strip));
  await a.ctx.close();
  const c = await phone("2027-01-01T16:00:00Z", ROWS); c.hang(); await c.load(); await c.page.waitForTimeout(700);
  check("...and a phone that has never had them waits, rather than call everyone new", await c.page.evaluate(() => document.getElementById("roomStrip").hidden && _rst.rows !== null));
  await c.ctx.close();

  // --- a phone left on League as the year turns (midnight Eastern) ---
  const n = await phone("2027-01-01T04:58:00Z", ROWS);
  await n.load(); b = await league(n.page); await n.page.evaluate(() => rvHide());
  const eve = await n.page.evaluate(() => document.querySelector("#lbBody .lb-szn-n").textContent);
  await n.page.clock.setSystemTime(new Date("2027-01-01T14:00:00Z"));
  await n.page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await n.page.waitForFunction(() => /Season 1/.test((document.querySelector("#lbBody .lb-szn-n") || {}).textContent || ""), null, { timeout: 6000 }).catch(() => {});
  const morn = await n.page.evaluate(() => document.querySelector("#lbBody .lb-szn-n").textContent);
  check("a phone left on League overnight comes back to the new season", /2026 season/.test(eve) && /Season 1/.test(morn), eve + " / " + morn);
  await n.ctx.close();

  // --- picks in for the first card, nothing scored ---
  // --- between cards: the week's Blind Card on the season's card ---
  blind = [[CASEY, "2027-01-01", 4], [CASEY, "2026-12-31", 5], [ME, "2026-12-31", 3], [OUT, "2027-01-01", 5]].map(([user_id, day, hits]) => ({ user_id, day, hits }));
  const g = await phone("2027-01-01T16:00:00Z", ROWS), deal = () => { _blAt = { day: _dqDay(Date.now()), q: Array.from({ length: 5 }, (_, i) => ({ a: "A" + i, b: "B" + i, w: "A" + i, d: "2026-12-12", m: "KO/TKO" })) }; };
  const line = (pg) => pg.evaluate(() => { const e = document.getElementById("lbBlind"); return e ? [...e.querySelectorAll(".sc-lt b,.sc-lt span,.sc-ch")].map((x) => x.textContent).join("|") : ""; });
  await g.load(); await g.page.evaluate(deal); await league(g.page);
  await g.page.evaluate(() => goTab("live")); await g.page.waitForTimeout(300);
  check("a season card never follows you out of League", await revealed(g.page) === "");
  await g.page.evaluate(() => goTab("league")); await g.page.waitForFunction(() => /Casey/.test((document.getElementById("lbBlind") || {}).textContent || ""), null, { timeout: 6000 }).catch(() => {});
  let bl = await line(g.page);
  check("between cards League says who leads Blind Card this week, your room only", bl === "🙈 Blind Card this week|Casey 9 right · You 3|Play ›", bl);
  check("...and nobody reads as late two weeks out", await g.page.evaluate(() => !document.querySelector("#lbBody .lb-nudge") && _slackersFor(EVENTS[1], _commRows).length === 0));
  await g.page.evaluate(() => { rvHide(); document.querySelector("#lbBlind button").click(); }); await g.page.waitForTimeout(300);
  check("...one tap opens today's, on top of League", await g.page.evaluate(() => { const o = document.getElementById("bl-overlay"), r = document.getElementById("bl-heading").getBoundingClientRect(); return o.classList.contains("open") && o.contains(document.elementFromPoint(r.left + 5, r.top + 5)); }));
  await g.page.evaluate(() => { _blKeep({ day: _bl.run.day, q: _bl.run.q, said: _bl.run.q.map((q) => q.w), run: 0, sent: true }); blClose(); }); bl = await line(g.page);
  check("...and your score counts as soon as you close it", bl === "🙈 Blind Card this week|Casey 9 right · You 8|See ›", bl);
  await g.page.evaluate(() => document.querySelector("#lbBody .lb-szn-b").click()); await g.page.waitForTimeout(500);
  check("...on this season's card only", await line(g.page) === "");
  await g.ctx.close(); blind = [];

  const d = await phone("2027-01-15T16:00:00Z", [...ROWS, pick(NEW, "🐢 Newbie", NEXT, "Rosa Vega", "Kim Lane", "Kim Lane"), pick(CASEY, "🔥 Casey", NEXT, "Rosa Vega", "Kim Lane", "Kim Lane")]);
  await d.load(); await d.page.evaluate(deal); b = await league(d.page);
  check("in the last three days the board is about the card: who's late is there, Blind Card isn't", await d.page.evaluate(() => !!document.querySelector("#lbBody .lb-nudge") && !document.getElementById("lbBlind") && /finished the main card/.test(document.getElementById("lbBody").textContent)));
  check("someone new to the room joins the line, under those who played", b.rows.length === 4 && /^🐢 Newbie\|New this season/.test(b.rows[3]) && /^🔥 Casey\|2nd in 2026[^|]*\|1 pick\|/.test(b.rows[1]), JSON.stringify(b.rows));
  // Your past calls, on the pick screen and the fighter's page.
  const mine = await d.page.evaluate(async () => {
    const ev = EVENTS[1]; openFN(ev); await new Promise((r) => setTimeout(r, 300));
    const at = (n) => { fnIdx = fnFights.findIndex((f) => f.f1.n === n || f.f2.n === n); _fnInfo(fnFights[fnIdx]); const e = document.querySelector("#fn-info .fn-calls"); return e ? e.getAttribute("aria-label") : ""; };
    const out = { one: at("Rosa Vega"), two: at("Nia Holt"), list: _myCalls("Kim Lane"), none: _myCalls("Nia Holt").length };
    EVENTS[0].fights[0].winner = ""; out.held = _myCalls("Rosa Vega").length; return out;
  });
  check("the pick screen marks how your earlier calls on each fighter went", mine.one === "Your past calls. Vega: 1 of 1 right. Lane: 0 of 1 right", JSON.stringify(mine));
  check("...from your own picks only, and says nothing about a fighter you never picked on", mine.two === "Your past calls. Stone: 1 of 1 right" && mine.none === 0 && mine.list.length === 1 && mine.list[0].pick === "Eve Park" && !mine.list[0].hit, JSON.stringify(mine));
  check("a fight with no result on this phone (spoiler-free) is left out", mine.held === 0);
  await d.ctx.close();

  // --- the first card is scored: the ordinary board ---
  const e = await phone("2027-01-17T16:00:00Z", [...ROWS, pick(CASEY, "🔥 Casey", NEXT, "Rosa Vega", "Kim Lane", "Rosa Vega"), pick(ME, "🥊 Demo", NEXT, "Rosa Vega", "Kim Lane", "Kim Lane")]);
  await e.load(); await e.page.evaluate(() => { EVENTS[1].fights.forEach((f) => { f.winner = f.f1.n; f.method = "KO/TKO"; f.state = "post"; }); });
  b = await league(e.page);
  check("once a card is scored it's the board as before: who has picks, ranked by points", b.rows.length === 2 && /^🔥 Casey\|.*\|1 pts\|🥇$/.test(b.rows[0]) && !b.go && /ends Feb 28/.test(b.bar), JSON.stringify(b));
  check("in January Year Wrapped is still last year's", /Your 2026 Wrapped/.test(b.more), b.more);
  await e.ctx.close();
  check("no page errors", !errors.length, errors.join("; "));
} finally {
  await browser.close(); server.close();
}
if (failures) { console.error(`\ncheck:season-start: ${failures} failed`); process.exit(1); }
console.log("\ncheck:season-start: all good");
