// check:friends: a friend's page and "who picked who" (the `friends` block).
//
// Both are readers: every number has to be the board's own, and nobody may show
// that League wouldn't. So this plays a room of three with someone outside it,
// two finished cards and one half fought, and checks the head to head against
// boardStandings, that a card still going isn't counted, that a pick on a bout
// that hasn't locked is a count and never a name, and that a nickname is text.
// Then the same screen for a RIZIN card, and as a picture.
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

const ID = (n) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`, ME = ID(1), RILEY = ID(2), CASEY = ID(3), OUT = ID(4), ODD = ID(5);
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const pick = (id, nick, date, f1, f2, who, x = {}) => ({ user_id: id, nickname: nick, promotion: "ufc", event_name: "Card " + date, event_date: date, f1, f2, pick: who, method: "", confidence: 0, round: null, updated_at: date + "T12:00:00Z", bonus_pick: null, ...x });
const OLD = "2026-12-12", NEXT = "2027-01-16", BOUTS = [["Rosa Vega", "Mia Stone"], ["Kim Lane", "Eve Park"], ["Ana Cruz", "Joy Reed"]], NBOUTS = [["Rosa Vega", "Kim Lane"], ["Mia Stone", "Nia Holt"], ["Ana Cruz", "Eve Park"]];
const calls = (id, nick, right, x) => BOUTS.map(([a, b], i) => pick(id, nick, OLD, a, b, i < right ? a : b, x));
const EVIL = "<img src=x onerror=window.__pwned=1>";
const ROWS = [...calls(ME, "🥊 Demo", 1), ...calls(RILEY, "🐺 Riley", 3, { method: "KO/TKO" }), ...calls(CASEY, "🔥 Casey", 1), ...calls(OUT, "🦂 Outsider", 3), ...calls(ODD, "🐢 " + EVIL, 0)];
const ROOM = { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", name: "Garage Crew", code: "ABCD2345", owner_id: ME, pass: null, pass_expires: null, show_picks: false, season_months: 2, season_cuts: [], scoring: [], room_members: [ME, RILEY, CASEY, ODD].map((u) => ({ user_id: u })) };

const errors = [], cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
// A phone whose clock reads `now`, with the two cards above and `rows` as the picks.
async function phone(now, rows, keep = {}, hidden = []) {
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
    if (u.pathname.endsWith("/rpc/card_picked_bouts")) return j(hidden);
    return j([]);
  });
  const bout = ([a, b], i, done) => ({ f1: { n: a, r: "9-1-0" }, f2: { n: b, r: "8-2-0" }, lbl: i ? "Main Card" : "Main Event", wc: "Lightweight", odds: null, winner: done ? a : "", method: done ? "KO/TKO" : "", round: done ? "1" : "", state: done ? "post" : "pre" });
  const card = (date, name, done, bouts) => ({ id: date, name, date, time: "21:00", prelimTime: "18:00", loc: "Houston", tv: "", fights: bouts.map((x, i) => bout(x, i, done)) });
  const evs = [card(OLD, "UFC 900: Vega vs. Stone", true, BOUTS), card(NEXT, "UFC 901: Vega vs. Lane", false, NBOUTS)];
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
const ready = async (page) => {
  await page.waitForFunction(() => { const b = document.getElementById("boot"); return (!b || getComputedStyle(b).display === "none" || b.hidden) && _wrRows() && _rooms.length; }, null, { timeout: 9000 }).catch(() => {});
};
const league = async (page) => {
  await page.evaluate(() => goTab("league"));
  await page.waitForFunction(() => document.querySelector("#lbBody .lb-row") && _frBoard, null, { timeout: 9000 }).catch(() => {});
  await page.evaluate(() => rvHide());
};
const sheet = async (page) => (await page.waitForFunction(() => !document.getElementById("fr-body").hasAttribute("aria-busy"), null, { timeout: 5000 }), page.evaluate(() => { const o = document.getElementById("fr-overlay"), q = (s) => [...o.querySelectorAll(s)];
  return { open: o.classList.contains("open"), title: document.getElementById("fr-heading").textContent, sub: document.getElementById("fr-sub").textContent, text: document.getElementById("fr-body").textContent,
    vs: q(".fr-side b").map((e) => e.textContent).join("-"), tape: q(".tape-row").map((r) => [...r.children].map((c) => c.textContent).join("|")), ppl: q(".pw-p").map((e) => e.getAttribute("aria-label")),
    bouts: q(".pw-f").map((f) => [...f.querySelectorAll(".pw-s")].map((s) => s.querySelector(".pw-nm").textContent + ":" + [...s.querySelectorAll(".pw-c")].map((c) => c.getAttribute("aria-label")).join("+")).join(" / ")),
    notes: q(".pw-note,.pw-shut").map((e) => e.textContent), back: !document.getElementById("fr-back").hidden, img: q("img").length }; }));

try {
  // --- between cards ---
  const a = await phone("2026-12-29T16:00:00Z", ROWS);
  await a.load(); await ready(a.page);
  await a.page.waitForSelector("#roomStrip .rst-pg", { timeout: 9000 }).catch(() => {});
  await a.page.evaluate(() => [...document.querySelectorAll("#roomStrip .rst-pg")].find((b) => /Riley/.test(b.textContent)).click());
  let s = await sheet(a.page);
  const board = await a.page.evaluate((d) => boardStandings(_wrRows(), roomScope({ date: d })).map((u) => [u.nickname, userPts(u)]), OLD);
  const pts = (n) => board.find((x) => x[0].includes(n))[1];
  check("a tap on a friend at home opens their page", s.open && s.title === "🐺 Riley" && /^#1 in 2026 · /.test(s.sub), JSON.stringify(s));
  check("cards won, head to head, in the board's points", s.vs === "0-1" && s.text.includes("Riley won" + pts("Demo") + " to " + pts("Riley")), s.vs + " " + s.text);
  check("how often you agree, and who's right when you don't", s.text.includes("You agree on 33% of fights. When you split, Riley is usually right: 2 to 0."), s.text);
  check("side by side, off the board's own picks", s.tape.includes("33%|Accuracy|100%") && s.tape.some((t) => /^—\|Methods\|100% \(3\/3\)$/.test(t)), s.tape.join(" "));
  check("Report and Block are on it", /🚩 Report/.test(s.text) && /🚫 Block/.test(s.text));
  await a.page.click("#fr-body .mc-row");
  s = await sheet(a.page);
  check("a card on it opens who picked who for that night", s.title === "👀 Who picked who" && s.back && s.bouts.length === 3 && s.bouts[1] === "✓ Lane:Riley, KO/TKO / Park:Casey+You+" + EVIL, JSON.stringify(s.bouts));
  check("only the room is in it, with the board's points, best first", s.ppl.length === 4 && !/Outsider/.test(JSON.stringify(s)) && s.ppl[0] === "Riley, " + pts("Riley") + " pts", JSON.stringify(s.ppl));
  check("a call one player made alone says so", s.notes.filter((n) => n === "Only Riley called it").length === 2, JSON.stringify(s.notes));
  check("a nickname is text, never markup", s.img === 0 && !(await a.page.evaluate(() => window.__pwned)));
  const dim = await a.page.evaluate(() => { document.querySelectorAll(".pw-p")[0].click(); return { off: document.querySelectorAll(".pw-c.off").length, on: document.querySelectorAll(".pw-c:not(.off)").length, say: document.querySelector(".pw-say").textContent }; });
  check("a tap on a name leaves just their picks lit", dim.on === 3 && dim.off === 9 && /^Riley: 3 of 3 right/.test(dim.say) && /Riley's page/.test(dim.say), JSON.stringify(dim));
  await a.page.click("#fr-back"); s = await sheet(a.page);
  check("‹ goes back to the page it came from", s.title === "🐺 Riley" && !s.back, s.title);
  // A room that pays bingo: the page's cards carry it, as League's do.
  const bingo = await a.page.evaluate((d) => {
    const keep = [bingoRule, roomBingoApply], mine = () => frCards(_frRows(), "demo", "riley", roomScope, _curRoom())[0].me, plain = mine();
    bingoRule = () => ({ line: 4 }); roomBingoApply = (u) => { u.forEach((x) => { x.bingoPts = x.isMe ? 4 : 0; }); return u; };
    const out = [plain, mine(), whoPicked(d, _frRows()).ppl.find((p) => p.me).pts]; [bingoRule, roomBingoApply] = keep; return out;
  }, OLD);
  check("bingo a room pays is in the cards won, as it is on League", bingo[1] === bingo[0] + 4 && bingo[2] === bingo[1], JSON.stringify(bingo));
  await a.page.keyboard.press("Escape");
  check("Escape closes it and the page lets go", !(await sheet(a.page)).open && await a.page.evaluate(() => document.body.style.position !== "fixed"));
  await a.page.evaluate(() => openFriend("🦂 Outsider"));
  check("someone outside the room has no page", !(await sheet(a.page)).open);
  await a.page.evaluate(() => openFriend(userName));
  check("your own name is My Cards", await a.page.evaluate(() => { const o = document.getElementById("mc-overlay").classList.contains("open"); closeMyCards(); return o; }));
  // Over the recap: Escape shuts this sheet, and the recap stays.
  await a.page.evaluate((d) => { openCardRecap(d); document.querySelector("#rc-body .rc-who").click(); }, OLD);
  s = await sheet(a.page); await a.page.keyboard.press("Escape");
  check("the recap opens it on top of itself, and is still there after", s.open && s.bouts.length === 3 && await a.page.evaluate(() => document.getElementById("recap-overlay").classList.contains("open") && !document.getElementById("fr-overlay").classList.contains("open")));
  await a.ctx.close();

  // --- a card half fought: one bout over, two that haven't locked ---
  const on = [pick(RILEY, "🐺 Riley", NEXT, "Ana Cruz", "Eve Park", "Ana Cruz"), pick(CASEY, "🔥 Casey", NEXT, "Ana Cruz", "Eve Park", "Eve Park"), ...NBOUTS.map(([x, y]) => pick(ME, "🥊 Demo", NEXT, x, y, x))];
  const wait = [[RILEY, "🐺 Riley", 0], [CASEY, "🔥 Casey", 0], [RILEY, "🐺 Riley", 1], [OUT, "🦂 Outsider", 1]].map(([id, n, i]) => ({ user_id: id, nickname: n, f1: NBOUTS[i][0], f2: NBOUTS[i][1], updated_at: NEXT + "T12:00:00Z" }));
  const b = await phone("2027-01-17T00:30:00Z", [...ROWS, ...on], {}, wait);
  await b.load(); await ready(b.page);
  await b.page.evaluate(() => { const f = EVENTS[1].fights[2]; f.winner = "Ana Cruz"; f.method = "Submission"; f.round = "2"; f.state = "post"; });
  await league(b.page);
  check("League's card line leads to it once a bout has locked", await b.page.evaluate(() => { const x = document.querySelector("#lbBody .pw-open"); if (x) x.click(); return !!x; }));
  s = await sheet(b.page);
  check("the bout that's over shows everyone, how it ended and who had it", s.bouts.length === 1 && s.bouts[0] === "✓ Cruz:You+Riley / Park:Casey" || s.bouts[0] === "✓ Cruz:Riley+You / Park:Casey", JSON.stringify(s.bouts));
  check("bouts still open are a count, with nobody's pick", s.notes.includes("🙈 2 fights are still open. Picks show as each one locks."), JSON.stringify(s.notes));
  // One more result while it's on screen.
  await b.page.evaluate(async () => { const f = EVENTS[1].fights[1]; f.winner = "Nia Holt"; f.method = "KO/TKO"; f.state = "post"; await loadLeaderboard(true); });
  await b.page.waitForFunction(() => document.querySelectorAll(".pw-f").length === 2, null, { timeout: 9000 }).catch(() => {});
  s = await sheet(b.page);
  check("it follows the night while it's open", s.bouts.length === 2 && s.notes.includes("🙈 1 fight is still open. Picks show as each one locks."), JSON.stringify(s));
  // Off League, the home screen's own poll is the newer read.
  const fresh = await b.page.evaluate(() => {
    const row = { ..._frRows().find((p) => /Riley/.test(p.nickname)), user_id: "77777777-1111-4111-8111-111111111111", nickname: "🐙 Late" }, had = _frRows().length;
    _commRows = _commRows.concat([row]); frFresh(); return _frRows().length - had;
  });
  check("picks that arrive after League was left are in it", fresh === 1, String(fresh));
  await b.page.evaluate(() => openFriend("🐺 Riley")); s = await sheet(b.page);
  check("a card still going doesn't count in the head to head", s.vs === "0-1" && !/901/.test(s.text), s.vs + s.text);
  await b.page.evaluate(() => { closeFriends(); const r = [...document.querySelectorAll("#lbBody .lb-item")].find((e) => /Casey/.test(e.textContent)); r.querySelector(".lb-row").click(); r.querySelector(".fr-open").click(); });
  s = await sheet(b.page);
  check("a player's row on League opens their page too", s.title === "🔥 Casey" && s.vs === "0-0" && /1 tied/.test(s.text), JSON.stringify([s.title, s.vs, s.text]));
  await b.page.evaluate(() => document.querySelector(".fr-chal").click());
  check("Challenge starts one with them", await b.page.evaluate(() => document.getElementById("chalSheet").classList.contains("open") && /Casey/.test(document.getElementById("chalComposeTitle").textContent) && !document.getElementById("fr-overlay").classList.contains("open")));
  await b.page.evaluate(() => { closeChalSheet(); openFriend("🔥 Casey"); }); await sheet(b.page);
  const tt = await b.page.evaluate(() => { document.querySelectorAll(".fr-chal")[1].click(); return { open: _isOpen("trashSheet"), gone: !_isOpen("fr-overlay"), who: _trashTargetNames(), n: _selectedTargets.size }; });
  check("Roast aims one at them", tt.open && tt.gone && tt.n === 1 && /Casey/.test(tt.who.join()), JSON.stringify(tt));
  // Share my picks: your own calls as a poster, and nobody else's.
  const mine = await b.page.evaluate(async () => {
    closeTrashSheet();
    const F = (a, c, w) => ({ lbl: "Main Card", f1: { n: a }, f2: { n: c }, winner: w || "" });
    const ev = { name: "UFC 999: Ada vs. Bea", date: "2030-01-05", fights: [F("Ada Aoki", "Bea Bell", "Ada Aoki"), F("Cat Cole", "Dee Dunn", "Dee Dunn"), F("Eve East", "Fay Ford"), F("Gia Gray", "Hal Hope")] };
    const K = (k) => pk(ev, ev.fights[k]); preds[K(0)] = "Ada Aoki"; preds_method[K(0)] = "Decision"; preds[K(1)] = "Cat Cole"; preds[K(2)] = "Fay Ford";
    const said = [], real = CanvasRenderingContext2D.prototype.fillText; CanvasRenderingContext2D.prototype.fillText = function (t, ...a) { said.push(String(t)); return real.call(this, t, ...a); };
    openShare(ev); for (let n = 0; n < 60 && !_shareFile; n++) await new Promise((r) => setTimeout(r, 50));
    CanvasRenderingContext2D.prototype.fillText = real;
    let sent = null; window._shareImageFile = (f, t) => { sent = [f.name, f.type, t]; }; document.querySelector("#shareBg .share-done-btn").click();
    return { said, sent, size: [_shareCanvas.width, _shareCanvas.height] };
  });
  check("Share picks draws your calls and how they went, and sends the picture", ["1/2", "MY PICKS", "Ada vs. Bea", "Aoki", "over Bell", "Decision", "✓", "Cole", "✕", "Ford"].every((x) => mine.said.includes(x)) && mine.size.join() === "1080,1350" && mine.sent && mine.sent[1] === "image/png", JSON.stringify(mine));
  check("...a fight you didn't pick stays off it", !mine.said.some((x) => /Gray|Hope/.test(x)), JSON.stringify(mine.said));
  await b.ctx.close();

  // --- the same screen for a RIZIN card ---
  const RZ = "2026-12-31", RB = [["Rin Abe", "Sho Oda"], ["Ken Ito", "Jun Mori"], ["Aki Ueda", "Taro Endo"], ["Yui Hara", "Emi Kato"]];
  const rp = (id, nick, i, who, x) => pick(id, nick, RZ, ...RB[i], RB[i][who], { promotion: "rizin", ...x });
  const rz = [rp(ME, "🥊 Demo", 0, 0), rp(ME, "🥊 Demo", 1, 0), rp(ME, "🥊 Demo", 2, 0), rp(RILEY, "🐺 Riley", 0, 1, { method: "KO/TKO", confidence: 1 }), rp(RILEY, "🐺 Riley", 1, 0), rp(RILEY, "🐺 Riley", 2, 1), rp(CASEY, "🔥 Casey", 0, 0), rp(CASEY, "🔥 Casey", 1, 1), rp(OUT, "🦂 Outsider", 0, 1)];
  const feed = (won) => ({ promotions: [{ id: "rizin", name: "RIZIN" }], events: [{ promotion: "rizin", date: RZ, name: "Test Night 6", location: "Nagoya", bouts: RB.map(([x, y], i) => ({ a: x, b: y, label: i ? "Main Card" : "Main Event", division: "Featherweight", title: false, odds: null, winner: "", method: "", round: null, ...won[i] })) }] });
  const RES = { 0: { winner: "Sho Oda", method: "KO/TKO", round: 2 }, 1: { winner: "Ken Ito", method: "Decision (Split)", round: 3 }, 2: { winner: "", method: "NC", round: null } };
  const night = async (now, won) => {
    const c = await phone(now, now < "2026-12-31T02:05" ? rz.filter((p) => p.user_id === ME) : rz, { ufc_sport: "rizin" });
    let f = feed(won);
    await c.page.route(base + "/events-extra.json*", (rt) => rt.fulfill({ contentType: "application/json", body: JSON.stringify(f) }));
    await c.load(); await ready(c.page);
    await c.page.waitForFunction(() => curSport() === "rizin" && document.querySelector(".sport-hero"), null, { timeout: 9000 }).catch(() => {});
    return { ...c, feed: (w) => { f = feed(w); } };
  };
  const who = (page) => page.evaluate(() => [...document.querySelectorAll(".sport-hero .cd-cta")].some((x) => /Who picked who/.test(x.textContent)));
  const r0 = await night("2026-12-30T20:00:00Z", {});
  check("RIZIN: nothing offers who picked who before the card locks", !(await who(r0.page)) && !(await r0.page.evaluate(async () => { goTab("league"); await loadLeaderboard(true); return !!document.querySelector("#lbBody .pw-open"); })));
  await r0.ctx.close();
  const r1 = await night("2026-12-31T05:00:00Z", { 1: RES[1] });
  check("RIZIN: the card offers it once everyone's picks can be read", await who(r1.page));
  await r1.page.evaluate(() => [...document.querySelectorAll(".sport-hero .cd-cta")].pop().click());
  await r1.page.waitForFunction(() => document.querySelector("#fr-overlay.open .pw-f"), null, { timeout: 9000 }).catch(() => {});
  s = await sheet(r1.page);
  check("...with every fight, and only the room", s.sub.startsWith("Test Night 6") && s.bouts.length === 4 && !/Outsider/.test(JSON.stringify(s)) && s.bouts[1] === "✓ Ito:You+Riley / Mori:Casey", JSON.stringify(s));
  r1.feed(RES); await r1.page.evaluate(() => _sportFeedLoad());
  s = await sheet(r1.page);
  check("...it follows the results, a lone call and a no contest included", s.bouts[0] === "Abe:You+Casey / ✓ Oda:Riley, KO/TKO, locked" && s.notes[0] === "Only Riley called it" && /No contest/.test(s.text), JSON.stringify([s.bouts, s.notes]));
  await r1.page.evaluate(() => { closeFriends(); goTab("league"); });
  await r1.page.waitForFunction(() => _sportBoardCache && _sportBoardCache.users.length && document.querySelector("#lbBody .pw-open"), null, { timeout: 9000 }).catch(() => {});
  const std = await r1.page.evaluate(() => _sportBoardCache.users.map((u) => [splitNick(u.nickname).name, u.pts]));
  await r1.page.evaluate(() => document.querySelector("#lbBody .pw-open").click()); s = await sheet(r1.page);
  check("...points are the standings' own", std.length === 3 && s.ppl.every((x) => { const [n, p] = x.replace("You", "Demo").split(", "); return std.some(([m, v]) => m === n && parseFloat(p) === v); }), JSON.stringify([std, s.ppl]));
  // --- as a picture ---
  await r1.page.waitForFunction(() => _pwPic.file, null, { timeout: 9000 }).catch(() => {});
  const pic = await r1.page.evaluate(() => {
    const said = [], real = CanvasRenderingContext2D.prototype.fillText; CanvasRenderingContext2D.prototype.fillText = function (t, ...a) { said.push(String(t)); return real.call(this, t, ...a); };
    const w = whoPickedSport("rizin", _fr.arg, _fr.bd); drawWhoPoster(document.createElement("canvas"), w, "Garage Crew"); const all = said.splice(0);
    w.bouts[3].open = true; w.bouts[3].f1 = "Still Open"; drawWhoPoster(document.createElement("canvas"), w, ""); CanvasRenderingContext2D.prototype.fillText = real;
    return { file: _pwPic.file && _pwPic.file.type, all, open: said, share: [...document.querySelectorAll(".pw-say .pw-go")].map((x) => x.textContent) };
  });
  check("Share makes a picture of the same screen, room and all", pic.file === "image/png" && pic.share.includes("Share ›") && ["WHO PICKED WHO · Garage Crew", "Test Night 6", "✓ Oda", "Riley", "No contest"].every((x) => pic.all.includes(x)) && !pic.all.includes("Outsider"), JSON.stringify(pic));
  check("...and a fight that hasn't locked stays out of it", !pic.open.includes("Open") && pic.open.includes("✓ Oda"), JSON.stringify(pic.open));
  await r1.ctx.close();
  check("no page errors", !errors.length, errors.join("; "));
} finally {
  await browser.close(); server.close();
}
if (failures) { console.error(`\ncheck:friends: ${failures} failed`); process.exit(1); }
console.log("\ncheck:friends: all good");
