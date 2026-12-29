// check:pickflow: the pick screen from the first fight to the finished card.
//
// Three things were wrong with the app's main job. A mistapped side couldn't
// be changed there (the other fighter ignored taps), the bottom bar said
// "Live" while you were picking, and the run just stopped on the main event
// without saying the card was in. Held here, in a real browser as a signed-in
// player with the database stubbed:
//   1. the other fighter can always be tapped, and that changes the pick
//   2. Picks is the tab that's lit, and Live from there really goes to Live
//   3. one bar per fight, in running order, that says what's picked and locked
//   4. the last fight leads to a summary whose "if they all hit" is pickPts'
//      own total, and which offers only what is actually left to do
import { readFileSync, existsSync } from "node:fs";
import { join, dirname, extname } from "node:path";
import { fileURLToPath } from "node:url";
import http from "node:http";
import { launchChromium } from "./lib/browser.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(join(ROOT, "index.html"), "utf8");
let failures = 0;
const check = (name, cond, extra = "") => cond ? console.log("  ✓ " + name) : (failures++, console.error("  ✗ " + name + (extra ? "\n      " + extra : "")));
const a = html.indexOf("// pick-flow:start"), b = html.indexOf("// pick-flow:end");
check("the pick-flow block is there and writes text only, never markup", a > 0 && b > a && !/innerHTML|insertAdjacentHTML|outerHTML/.test(html.slice(a, b)));
check("no money and no promotion's name in it", !/\$\d|\bbet\b|payout|\bUFC\b|ESPN/i.test(html.slice(a, b)));

let chromium = null;
try { ({ chromium } = await import("playwright")); } catch { /* below */ }
if (!chromium) { failures++; console.error("  ✗ Playwright not installed (npm install)"); }
else {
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
    // The database stores what it's sent. The player's own picks read back as
    // stored (nothing there would mean another device cleared them); every other
    // read finds nothing.
    const stored = new Map();
    await page.route((u) => !u.href.startsWith(base), (r) => {
      const q = r.request(), headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
      if (!/\.supabase\.co\/rest\//.test(q.url())) return r.abort();
      if (q.method() === "OPTIONS") return r.fulfill({ status: 204, headers });
      const sent = q.method() === "POST" ? JSON.parse(q.postData() || "[]") : [];
      if (/\/picks\?/.test(q.url())) {
        const at = (p) => [p.event_date, p.f1, p.f2].join("|"), u = new URL(q.url()), eq = (k) => (u.searchParams.get(k) || "").slice(3);
        for (const p of [].concat(sent)) stored.set(at(p), p);
        if (q.method() === "DELETE") stored.delete([eq("event_date"), eq("f1"), eq("f2")].join("|"));
        if (q.method() === "GET" && /event_date=in\./.test(q.url())) sent.push(...stored.values());
      }
      return r.fulfill({ status: q.method() === "POST" ? 201 : 200, headers, contentType: "application/json", body: JSON.stringify([].concat(sent)) });
    });
    await page.addInitScript((terms) => {
      const enc = (o) => btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_"), uid = "11111111-1111-4111-8111-111111111111";
      const exp = Math.floor(Date.now() / 1000) + 3600;
      localStorage.setItem("ufc_whatsnew_seen", "9999");
      localStorage.setItem("ufc_name", "🥊 Tester");
      localStorage.setItem("ufc_terms", JSON.stringify({ v: terms, at: "2026-12-20" }));
      localStorage.setItem("ufc_sb_session", JSON.stringify({ user_id: uid, email: "tester@example.com", refresh_token: "r", expires_at: exp,
        access_token: [enc({ alg: "HS256" }), enc({ sub: uid, email: "tester@example.com", is_anonymous: false, exp }), "x"].join(".") }));
    }, (html.match(/TERMS_VERSION="([^"]+)"/) || [])[1]);
    await page.goto(base + "/index.html", { waitUntil: "load", timeout: 20000 });
    // The committed feed's own cards come and go (RIZIN's lock came due and put a
    // row of its own on this summary); a check below covers that row.
    await page.evaluate(() => { window.sportSooner = () => null; });
    // A card of its own, a day ahead, so the test never depends on the real calendar.
    await page.evaluate(() => {
      const bout = (n1, n2, lbl, odds) => ({ f1: { n: n1, r: "9-1-0" }, f2: { n: n2, r: "8-2-0" }, lbl, wc: "Lightweight", odds, winner: "", method: "", state: "" });
      const d = new Date(Date.now() + 3 * 864e5).toLocaleDateString("en-CA");
      window.__ev = { id: "pf", name: "Fight Night: Vega vs. Stone", date: d, time: "21:00", prelimTime: "18:00", loc: "Houston", tv: "", fights: [
        bout("Rosa Vega", "Mia Stone", "Main Event", { f1: 260, f2: -320 }), bout("Ana Cruz", "Eve Park", "Co-Main", { f1: -110, f2: -110 }), bout("Kim Lane", "Joy Reed", "Prelim", null)] };
      EVENTS.splice(0, EVENTS.length, window.__ev); buildReg(); preds = {}; preds_method = {}; preds_conf = {}; render(); openFN(window.__ev);
    });
    const st = () => page.evaluate(() => ({ tab: document.querySelector("#tabBar .active").id, i: fnIdx, pick: preds[pk(fnEv, fnFights[fnIdx])] || null, cls: document.getElementById("fnMode").className,
      next: document.getElementById("fn-next").textContent, ctr: document.getElementById("fn-ctr").textContent,
      segs: [...document.querySelectorAll("#fn-prog .fn-seg")].map((s) => [s.className, s.getAttribute("aria-label")]), review: !document.getElementById("fn-review").hidden }));
    let s = await st();
    check("the Picks tab is lit while you pick, not Live", s.tab === "tabPicks", s.tab);
    check("one bar per fight, first bout first, none picked", s.segs.length === 3 && s.segs[0][1] === "Fight 1 of 3, Lane vs Reed: no pick yet" && /\bcur\b/.test(s.segs[0][0]) && !s.segs.some((x) => /\bon\b/.test(x[0])), JSON.stringify(s.segs));
    check("nothing picked: the button skips, and there's no card to review", /^Skip/.test(s.next) && !s.review);
    await page.click("#fn-f1-wrap"); s = await st();
    check("a tap picks, and the button now moves on", s.pick === "Kim Lane" && /^Next fight/.test(s.next) && s.review && /1 picked/.test(s.ctr));
    await page.click("#fn-f2-wrap"); s = await st();
    check("tapping the other fighter changes the pick", s.pick === "Joy Reed" && /picked Reed/.test(s.segs[0][1]), s.pick);
    await page.click("#fn-next"); await page.click("#fn-f1-wrap"); await page.click("#fn-extras .fn-ex-btn >> nth=2");
    await page.click("#fn-next"); await page.click("#fn-f1-wrap"); await page.click("#fn-extras .fn-ex-btn >> nth=0"); await page.click(".fn-ex-lock"); s = await st();
    check("the last fight finishes the card instead of stopping", s.i === 2 && s.next === "Finish" && /\block\b/.test(s.segs[2][0]) && /, locked$/.test(s.segs[2][1]), JSON.stringify(s));
    await page.click("#fn-next");
    const d = await page.evaluate(() => { const b = document.getElementById("fnDoneBody"), f = (w, m, o) => ({ winner: w, method: m, odds: o });
      const want = pickPts({ pick: "Rosa Vega", method: "KO/TKO", confidence: 1, event_date: fnEv.date }, { ...f("Rosa Vega", "KO/TKO", { f1: 260, f2: -320 }), f1n: "Rosa Vega", f2n: "Mia Stone" })
        + pickPts({ pick: "Ana Cruz", method: "Dec", confidence: 0, event_date: fnEv.date }, { ...f("Ana Cruz", "Decision", null), f1n: "Ana Cruz", f2n: "Eve Park" }) + pickPts({ pick: "Joy Reed", method: "", confidence: 0, event_date: fnEv.date }, { ...f("Joy Reed", "Decision", null), f1n: "Kim Lane", f2n: "Joy Reed" });
      return { shown: getComputedStyle(b).display !== "none" && getComputedStyle(document.getElementById("fnPreBody")).display === "none", text: b.innerText, want, focus: document.activeElement.className, best: fnCardSum(fnEv).best, cta: document.querySelector("#fnDoneFoot .cd-cta").textContent }; });
    check("…with a summary, read out by its heading", d.shown && /card called/i.test(d.text) && /fnd-stamp/.test(d.focus), JSON.stringify(d));
    check("\"if they all hit\" is the scorer's own total", d.best === d.want && d.text.includes(d.want + " points"), `${d.best} vs ${d.want}`);
    check("it names the lock and the boldest underdog", /Riding on Vega/.test(d.text) && /Boldest call: Vega, \+260/.test(d.text), d.text);
    check("it offers what's left (a method, a lock, reminders, a room) and nothing that's done", /1 pick has no method/.test(d.text) && /1 lock left/.test(d.text) && /Remind me/.test(d.text) && /Start a room/.test(d.text) && !/to pick/.test(d.text) && d.cta === "Share my card", d.text);
    // The Bonus Pick is part of the card: set here, sent with every pick row,
    // counted in the total, and read back in words once the winners are posted.
    await page.selectOption("#fnDoneBody .fotn-sel", "Eve Park");
    await page.waitForTimeout(300);
    const bp = await page.evaluate(() => {
      const ev = window.__ev, said = (won, over, date) => { ev.fotn = won; const f = ev.fights[0]; f.winner = over ? "Rosa Vega" : ""; const keep = [ev.date, _eventFinished]; if (date) ev.date = date; _eventFinished = () => over;
        const r = bonusSaid(ev.date, "Eve Park"), none = bonusSaid(ev.date, ""); [ev.date, _eventFinished] = keep; f.winner = ""; delete ev.fotn; return [r && r.text, none && none.text, r && r.hit]; };
      const best = fnCardSum(fnEv).best; render(); const onCard = document.querySelector(".fotn-row .fotn-sel").value;
      ev.fotn = ["Eve Park", "Rosa Vega"]; render(); const row = document.querySelector(".fotn-row").innerText; delete ev.fotn; render();
      return { best, saved: preds_fotn["fotn_" + ev.date], onCard, row, open: said(undefined, false, "2027-01-16"), wait: said(undefined, true, "2027-01-16"), old: said(undefined, true, "2026-12-12"), hit: said(["Eve Park", "Rosa Vega"], true), miss: said(["Rosa Vega", "Mia Stone", "Joy Reed"], true) }; });
    check("the Bonus Pick can be set at the end, and adds its point to the total", bp.saved === "Eve Park" && bp.onCard === "Eve Park" && bp.best === d.want + 1, JSON.stringify(bp));
    check("…it goes up with the card's picks", stored.size === 3 && [...stored.values()].every((p) => p.bonus_pick === "Eve Park"), JSON.stringify([...stored.values()]));
    check("…and says nothing early, then waiting, right or who won", bp.open[0] === null && bp.old[0] === null && /aren't posted yet/.test(bp.wait[0]) && bp.wait[1] === null && bp.hit[2] && /^Park won one: \+1 point$/.test(bp.hit[0]) && bp.miss[0] === "Park missed out. Won by Vega, Stone and Reed" && bp.miss[1] === "Won by Vega, Stone and Reed" && /Park won one/.test(bp.row), JSON.stringify(bp));
    await page.evaluate(() => { fnDone(true); });
    await page.click(".fnd-row:has-text(\"no method\")"); s = await st();   // by its words: another sport's card closing sooner goes above it
    check("the method row goes to the fight that needs one", s.i === 0 && !/fn-mode-done/.test(s.cls), JSON.stringify(s));
    const part = await page.evaluate(() => { delete preds[pk(fnEv, fnFights[1])]; fnDone(true); const b = document.getElementById("fnDoneBody"); return { t: b.innerText, cta: document.querySelector("#fnDoneFoot .cd-cta").textContent }; });
    check("a part-picked card says so, and its main button goes back to picking", /2 of 3 called/i.test(part.t) && part.cta === "Finish your picks", JSON.stringify(part));
    await page.click("#fnDoneFoot .cd-cta"); s = await st();
    check("…at the fight without a pick", s.i === 1 && s.pick === null);
    // The last thing to do is sharing: it must show with nothing else left.
    const lone = await page.evaluate(() => {
      const keep = [_rooms, _pushOn, locksOn]; _rooms = [{ id: "r" }]; _pushOn = () => true; locksOn = () => false;
      fnFights.forEach((f, i) => { if (i !== 1) preds_method[pk(fnEv, f)] = "Dec"; }); fnDone(true);
      const t = [...document.querySelectorAll("#fnDoneBody .fnd-row")].map((b) => b.textContent);
      [_rooms, _pushOn, locksOn] = keep; delete preds_method[pk(fnEv, fnFights[0])]; fnDone(false); return t;
    });
    check("a part-picked card with nothing else left still offers to share", lone.length === 2 && /^🎁Bonus Pick/.test(lone[0]) && /Share what I have/.test(lone[1]), JSON.stringify(lone));
    // A room's games show without choosing the room on League first, and the
    // screen's main button stays in view however long the list gets.
    const crew = await page.evaluate(async () => {
      const keep = [_rooms, _roomsFor, lbRoom, sportSooner, _bc.room, _sessEmail], ev = fnEv, went = [];
      _rooms = [{ id: "small", name: "Two", members: [USER_ID, "b"] }, { id: "big", name: "Crew", members: [USER_ID, "b", "c"] }]; _roomsFor = USER_ID; lbRoom = null; _sessEmail = () => "a@b.c";
      sportSooner = () => ({ id: "rizin", name: "RIZIN", ev: { name: "Super Card" }, total: 18, picked: 4 }); sportGoPick = (x) => went.push(x.id);
      const room = [_gameRoom().id, _curRoom()]; lbRoom = "small"; room.push(_gameRoom().id); lbRoom = null;
      _bc.room = { key: "big|" + ev.date, rows: [], state: "ok", at: Date.now() }; fnDone(true); bcRenderPick(); await new Promise((r) => setTimeout(r, 60));
      const m = document.getElementById("fnMode"), rows = [...m.querySelectorAll("#fnDoneBody .fnd-row")].map((b) => b.textContent), bold = document.getElementById("fnd-bold"), foot = document.querySelector("#fnDoneFoot .cd-cta");
      m.scrollTop = 0; const r = foot.getBoundingClientRect(), box = m.getBoundingClientRect();
      const out = { room, rows, bold: !bold.hidden && bold.innerText, named: document.querySelector("#fn-bold .bc-room")?.textContent, inView: r.top >= box.top && r.bottom <= box.bottom + 1, over: m.scrollHeight - m.clientHeight };
      [...m.querySelectorAll("#fnDoneBody .fnd-row")][0].click(); out.went = went; out.shut = !fnModeOpen();
      [_rooms, _roomsFor, lbRoom, sportSooner, _bc.room, _sessEmail] = keep; openFN(ev); fnDone(false); return out;
    });
    check("room games use the room picked on League, else your biggest", crew.room.join() === "big,,small", JSON.stringify(crew.room));
    check("a card that closes sooner heads the list and opens its picks", /^🥊Super Card closes first4\/18$/.test(crew.rows[0]) && crew.went[0] === "rizin" && crew.shut, JSON.stringify(crew));
    check("the bold call is offered here, naming the room, beside calling out a friend", /Make a bold call/.test(crew.bold) && crew.named === "Crew" && crew.rows.some((t) => /Challenge a friend/.test(t)), JSON.stringify(crew));
    check("the main button is in view without scrolling", crew.inView, JSON.stringify(crew));
    // Picks the account hasn't got aren't called.
    const sent = await page.evaluate(() => {
      const keep = pickSendState, k = fnFights.map((f) => pk(fnEv, f)), s = {}; pickSendState = (x) => s[x] || "";
      preds[k[1]] = "Ana Cruz"; s[k[0]] = "draft"; fnDone(true); const draft = [fnCardSum(fnEv), document.getElementById("fnDoneBody").innerText];
      s[k[0]] = "missed"; fnDone(true); const missed = [fnCardSum(fnEv), document.getElementById("fnDoneBody").innerText];
      pickSendState = keep; delete preds[k[1]]; fnDone(false); return { draft, missed };
    });
    check("a pick still waiting for a signal isn't counted in, and the summary says so", sent.draft[0].picked === 2 && sent.draft[0].best === null && /2 of 3 called/i.test(sent.draft[1]) && /1 pick isn't submitted yet/.test(sent.draft[1]), JSON.stringify(sent.draft));
    check("a pick that missed its lock isn't either", sent.missed[0].picked === 2 && sent.missed[0].missed === 1 && /1 pick missed the lock/.test(sent.missed[1]), JSON.stringify(sent.missed));
    await page.evaluate(() => { fnIdx = 1; updateFN(); });
    const over = await page.evaluate(() => { fnFights[0].winner = "Joy Reed"; fnFights[0].state = "post"; const o = fnCardSum(fnEv); fnFights[0].winner = ""; fnFights[0].state = ""; return o.best; });
    check("once a fight is decided it stops saying \"if they all hit\"", over === null);
    await page.evaluate(() => goTab("live")); s = await st();
    check("Live from the pick screen goes to Live", s.tab === "tabLive" && /fn-mode-wait/.test(s.cls), JSON.stringify([s.tab, s.cls]));
    await page.evaluate(() => closeFN());
    check("closing resets it for the next open", await page.evaluate(() => { openFN(window.__ev); const c = document.getElementById("fnMode").className; closeFN(); return !/fn-mode-(done|wait)/.test(c); }));
    // Card-wide games wait on the summary, folded, and leave the fights alone.
    const more = await page.evaluate(async () => {
      const b = document.getElementById("fn-bold"), v = document.getElementById("fn-survivor"), d = document.getElementById("fnd-bold"), e = document.getElementById("fnd-survivor"), tick = () => new Promise((r) => setTimeout(r, 20));
      openFN(window.__ev); const onFight = document.getElementById("fnPreBody").contains(b); b.hidden = v.hidden = false; b.innerHTML = '<div class="bc-said">“Two knockouts”</div><button>Change it</button>'; v.innerHTML = '<div class="bc-note">Your host starts a season.</div>'; await tick();
      const pre = d.getClientRects().length; fnDone(true); const said = d.querySelector("summary").textContent, seen = d.getClientRects().length > 0 && !d.open, host = e.hidden;
      v.innerHTML = '<select class="sv-sel"><option>Pick a fighter to win</option></select>'; await tick(); const pool = e.querySelector("summary").textContent; b.hidden = v.hidden = true; await tick(); const gone = d.hidden && e.hidden; b.textContent = v.textContent = ""; closeFN();
      return { onFight, pre, said, seen, host, pool, gone };
    });
    check("the bold call and survivor pick wait on the summary, not under every fight", !more.onFight && more.pre === 0 && more.seen && more.said === "🎯Your bold call: “Two knockouts”" && more.host && more.pool === "🛡️Survivor · pick one fighter to win" && more.gone, JSON.stringify(more));
    const sim = await page.evaluate(() => {
      const keep = [modelEdge, openSim], went = []; openSim = (f, e) => went.push(f.f1.n + e.id); openFN(window.__ev);
      modelEdge = () => null; updateFN(); const none = !document.querySelector("#fn-tape .fn-sim"); modelEdge = () => ({ model: { p1: 0.5 } }); updateFN();
      const b = document.querySelector("#fn-tape .fn-sim"), h = b ? b.getBoundingClientRect().height : 0; if (b) b.click(); closeFN(); [modelEdge, openSim] = keep; return { none, h, went };
    });
    check("Fight Sim opens for the fight you're picking, when there's enough on both to run it", sim.none && sim.h >= 44 && sim.went.join() === "Ana Cruzpf", JSON.stringify(sim));
    const swap = await page.evaluate(() => {
      const ev = window.__ev, f = ev.fights[0], had = preds[pk(ev, f)], k = ev.date + "|" + f.f1.n + "|Marco Silva"; delete preds[pk(ev, f)];
      const plain = _fnSwap(ev, f); preds[k] = f.f1.n; const said = _fnSwap(ev, f), other = _fnSwap(ev, ev.fights[1]); preds[ev.date + "|Joe Smith|Al Jones"] = "Joe Smith"; delete preds[k]; const gone = _fnSwap(ev, f);
      delete preds[ev.date + "|Joe Smith|Al Jones"]; if (had) preds[pk(ev, f)] = had;
      return { plain, said, other, gone, want: "New opponent: " + shortNm(f.f2.n) + " is in for " + shortNm("Marco Silva") + ". You had " + shortNm(f.f1.n) + "." };
    });
    check("A picked fight with a new opponent says who is in and who you had; a scrapped or untouched fight says nothing", swap.plain === "" && swap.said === swap.want && swap.other === "" && swap.gone === "", JSON.stringify(swap));
    // Fill the gaps, not the whole card: Next goes from one missing pick to the
    // next, then to the summary. A bar goes back to one fight at a time.
    const gap = await page.evaluate(() => {
      const keep = [preds, preds_method], [a, b, c] = fnEv.fights.slice().reverse().map((f) => [pk(fnEv, f), f.f1.n]);
      preds = { [b[0]]: b[1] }; preds_method = {}; openFN(window.__ev); const o = [fnIdx]; fnPick(0); fnNext(); o.push(fnIdx); fnPick(0);
      const last = document.getElementById("fn-next").textContent; fnNext(); const done = document.getElementById("fnMode").classList.contains("fn-mode-done");
      preds_method = { [b[0]]: "Dec" }; _fnGo("method"); const m = [fnIdx]; fnNext(); m.push(fnIdx);
      document.querySelectorAll("#fn-prog .fn-seg")[0].click(); fnNext(); const by = fnIdx;
      delete preds[a[0]]; openPicksSheet(); const cta = document.getElementById("psCta").textContent; preds[a[0]] = a[1]; renderPicksSheet(); const cta2 = document.getElementById("psCta").textContent, how = [...document.querySelectorAll("#psList .ps-st")].map((e) => e.textContent);
      preds_method = {}; renderPicksSheet(); document.getElementById("psCta").click(); const from = fnIdx; openPicksSheet(); preds_method = { [b[0]]: "Dec" };
      fnEv.fights[0].winner = "Rosa Vega"; fnEv.fights[0].method = "KO/TKO"; preds_method[c[0]] = "KO/TKO"; renderPicksSheet(); const paid = document.querySelector("#psList .ps-st").textContent;
      const send = pickSendState; pickSendState = (k) => k === c[0] ? "missed" : ""; renderPicksSheet(); const late = document.querySelector("#psList .ps-st").textContent, sum = document.getElementById("psSum").textContent; pickSendState = send;
      const want = pickPts({ pick: "Rosa Vega", method: "KO/TKO", confidence: preds_conf[c[0]] || 0, event_date: fnEv.date }, { winner: "Rosa Vega", method: "KO/TKO", odds: fnEv.fights[0].odds, f1n: "Rosa Vega", f2n: "Mia Stone" });
      fnEv.fights[0].winner = ""; fnEv.fights[0].method = ""; closePicksSheet(); [preds, preds_method] = keep; closeFN(); return { o, last, done, m, by, cta, cta2, how, paid, want, from, late, sum };
    });
    check("Next goes from missing pick to missing pick, then to the summary", gap.o.join() === "0,2" && gap.last === "Finish" && gap.done, JSON.stringify(gap));
    check("...the same for missing methods, and a tapped bar goes one by one again", gap.m.join() === "0,2" && gap.by === 1, JSON.stringify(gap));
    check("the Picks tab says which picks still need a method, and what a finished fight paid", gap.cta === "Finish your picks" && gap.cta2 === "Finish your methods" && gap.from === 0 && gap.how.join() === "How does it end?,by Dec ›,How does it end?" && gap.paid === "✓ +" + gap.want, JSON.stringify(gap));
    check("...and a pick that missed its lock paid nothing", gap.late === "Didn't count" && !/right/.test(gap.sum), JSON.stringify([gap.late, gap.sum]));
    // The Picks tab is the whole card on one screen: a name is a pick, what goes
    // with it sits under it, and it all goes through the setters the card uses.
    const one = await page.evaluate(() => {
      const keep = [preds, preds_method, preds_conf, fightLocked], ev = fnEv, k = ev.fights.map((f) => pk(ev, f)), rows = () => [...document.querySelectorAll("#psList .ps-row")];
      const b = (i, j) => rows()[i].querySelectorAll(".ps-b")[j], m = (i, t) => [...rows()[i].querySelectorAll(".ps-m")].find((x) => x.textContent === t), cta = () => document.getElementById("psCta").textContent, sum = () => document.getElementById("psSum").textContent;
      preds = {}; preds_method = {}; preds_conf = {}; openPicksSheet(); const o = { rows: rows().length, n: ev.fights.length, bare: !document.querySelector("#psList .ps-m"), hint: sum() };
      const top0 = b(0, 0).getBoundingClientRect(); o.tall = top0.height >= 44; o.wide = document.getElementById("psBox").scrollWidth <= document.getElementById("psBox").clientWidth;
      const y1 = b(1, 0).getBoundingClientRect().top; b(1, 1).focus(); b(1, 1).click(); o.still = Math.abs(b(1, 0).getBoundingClientRect().top - y1) < 1; o.took = preds[k[1]] === ev.fights[1].f2.n && b(1, 1).getAttribute("aria-pressed") === "true"; o.focus = document.activeElement === b(1, 1);
      const y0 = b(1, 0).getBoundingClientRect().top; m(1, "Dec").click(); o.how = preds_method[k[1]] === "Dec" && Math.abs(b(1, 0).getBoundingClientRect().top - y0) < 1 && !!m(1, "Sub");
      m(1, "🔓 Lock").click(); o.lock = preds_conf[k[1]] === 1 && !!m(1, "🔒 Locked") && /1 of 2 locks/.test(sum());
      b(1, 0).click(); o.changed = preds[k[1]] === ev.fights[1].f1.n; o.finish = cta();
      ev.fights.forEach((f, i) => { if (!preds[k[i]]) b(i, 0).click(); m(i, "Sub").click(); }); o.done = cta();
      closePicksSheet(); openPicksSheet(); o.folded = !document.querySelector("#psList .ps-m"); b(0, 0).click(); o.open = !!m(0, "Sub") && preds[k[0]] === ev.fights[0].f1.n;
      fightLocked = () => true; const was = preds[k[1]]; b(1, 1).click(); o.shut = preds[k[1]] === was; renderPicksSheet(); o.none = !document.querySelector("#psList .ps-b") && document.getElementById("psCta").hidden; fightLocked = keep[3];
      renderPicksSheet(); document.getElementById("psCta").click(); o.review = document.getElementById("fnMode").classList.contains("fn-mode-done");
      [preds, preds_method, preds_conf] = keep; closeFN(); return o;
    });
    check("the Picks tab is the whole card: tap a name and it's picked, in place, with a thumb-sized button", one.rows === one.n && one.bare && one.hint === "Tap who wins each fight" && one.tall && one.wide && one.still && one.took && one.focus && one.changed, JSON.stringify(one));
    check("...how it ends and the lock sit under your pick, fold once it's finished and open again on a tap", one.how && one.lock && one.folded && one.open, JSON.stringify(one));
    check("...a fight that has locked can't be picked there, and a full card goes to its summary", one.shut && one.none && one.finish === "Finish your picks" && one.done === "Review my card" && one.review, JSON.stringify(one));
    // Choosing how it ends moves on by itself; touching anything stops it, and a
    // phone set to less motion never does it.
    const auto = await page.evaluate(async () => {
      const keep = [preds, preds_method, FN_AUTO_MS, window.matchMedia], nx = document.getElementById("fn-next"), wait = (n) => new Promise((r) => setTimeout(r, n)), how = () => document.querySelector("#fn-extras .fn-ex-btn").click();
      preds = {}; preds_method = {}; FN_AUTO_MS = 60; openFN(window.__ev); fnPick(0); how(); const calm = nx.classList.contains("auto"); await wait(120); const stay = fnIdx;
      window.matchMedia = () => ({ matches: false, addEventListener() {} }); preds_method = {}; updateFN(); how(); const on = nx.classList.contains("auto"); for (let i = 0; i < 100 && fnIdx === 0; i++) await wait(30); const moved = fnIdx;
      fnPick(0); how(); document.getElementById("fn-extras").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); await wait(120); const held = fnIdx;
      [preds, preds_method, FN_AUTO_MS, window.matchMedia] = keep; closeFN(); return { calm, stay, on, moved, held };
    });
    check("choosing the method moves on by itself, a touch stops it, and less motion turns it off", !auto.calm && auto.stay === 0 && auto.on && auto.moved === 1 && auto.held === 1, JSON.stringify(auto));
    // Fill the rest: only after a call of your own, only the fights still empty,
    // the favorite in each, and Undo leaves anything you've touched since.
    const rest = await page.evaluate(async () => {
      const keep = [preds, preds_method, preds_conf, syncPick, deleteSbPick, fightLocked, modelEdge], ev = window.__ev, F = ev.fights, was = F.slice(), k = (i) => pk(ev, F[i]), odds = F.map((f) => f.odds), sent = [], gone = [], r = {}; let landed; const up = new Promise((ok) => { landed = ok; });
      [["Una Bell", "Ivy Rowe"], ["Lia Holt", "Zoe Marsh"]].forEach(([a, b]) => F.push({ ...F[2], f1: { n: a, r: "" }, f2: { n: b, r: "" } }));
      syncPick = (e, f, tell) => { sent.push([F.indexOf(f), tell]); return up; }; deleteSbPick = (e, f) => { gone.push(F.indexOf(f)); };
      fightLocked = (e, f) => f === F[1];
      F.forEach((f) => { f.odds = { f1: -150, f2: 130 }; }); F[2].odds = { f1: 210, f2: -250 }; F[3].odds = null; F[4].odds = { f1: -110, f2: -110 };
      modelEdge = (f) => f === F[3] ? { model: { p1: .3, p2: .7, factors: [] } } : null;
      preds = {}; preds_method = {}; preds_conf = {}; r.none = restSay(ev);
      preds[k(0)] = F[0].f2.n; r.say = restSay(ev); goTab("picks"); const b = document.getElementById("psRest"); r.shown = !b.hidden && b.textContent === r.say; b.click();
      r.mine = preds[k(0)] === F[0].f2.n; r.locked = !preds[k(1)]; r.dog = preds[k(2)] === F[2].f2.n; r.model = preds[k(3)] === F[3].f2.n; r.even = !preds[k(4)]; r.n = Object.keys(preds).length; r.want = F.length - 2;
      r.bare = !Object.keys(preds_method).length && !Object.keys(preds_conf).length; r.told = sent.filter((x) => x[1]).length; r.sent = sent.length; r.hid = document.getElementById("psRest").hidden;
      preds[k(2)] = F[2].f1.n; preds_method[k(3)] = "Dec"; const u = document.querySelector("#toast button"); r.undo = u.textContent; u.click();
      r.left = Object.keys(preds).sort().join() === [k(0), k(2), k(3)].sort().join(); r.early = gone.length; landed(null); await new Promise((ok) => setTimeout(ok, 20)); r.gone = gone.length === r.sent - 2;
      F.length = 3; renderPicksSheet(); document.body.classList.add("sport-other"); const other = window.renderSportPicksSheet; window.renderSportPicksSheet = () => {}; document.getElementById("psRest").hidden = false; renderPicksSheet(); r.sport = document.getElementById("psRest").hidden && !document.getElementById("psRest").onclick; window.renderSportPicksSheet = other; document.body.classList.remove("sport-other");
      closePicksSheet(); goTab("cards"); F.splice(0, F.length, ...was); F.forEach((f, i) => { f.odds = odds[i]; }); [preds, preds_method, preds_conf, syncPick, deleteSbPick, fightLocked, modelEdge] = keep; save(); render(); return r;
    });
    check("Fill the rest waits for your first call, then offers every fight still open", rest.none === "" && rest.say === "Fill the other " + (rest.want - 1) + " with favorites" && rest.shown, JSON.stringify(rest));
    check("...picks the favorite by the line, by the model with no line, and skips an even or closed fight", rest.mine && rest.locked && rest.dog && rest.model && rest.even && rest.n === rest.want && rest.hid, JSON.stringify(rest));
    check("...sets no method or lock, and tells friends once at most", rest.bare && rest.told === 1 && rest.sent === rest.want - 1, JSON.stringify(rest));
    check("...and Undo takes back only what it added and you haven't touched", rest.undo === "Undo" && rest.left && rest.gone, JSON.stringify(rest));
    check("...off the server only once the upload it undoes has landed", rest.early === 0 && rest.gone, JSON.stringify(rest));
    check("...and another sport's picks never show the UFC button", rest.sport, JSON.stringify(rest));
    // How and Lock it are the reason to stay on a fight after picking: on every
    // phone size they sit above the button, with nothing to scroll.
    const fit = [];
    for (const [width, height] of [[390, 844], [375, 667], [320, 568]]) {
      await page.setViewportSize({ width, height });
      fit.push(await page.evaluate(() => { openFN(window.__ev); if (!document.querySelector("#fnMode .fn-picked")) fnPick(0);
        const e = document.getElementById("fn-extras").getBoundingClientRect(), n = document.querySelector(".fn-nav").getBoundingClientRect(), t = document.getElementById("fn-ev").getBoundingClientRect(), x = document.querySelector(".fn-tvpre").getBoundingClientRect();
        const r = [Math.round(e.height), Math.round(n.top - e.bottom), Math.round(x.left - t.right)]; closeFN(); return r; }));
    }
    check("after a pick, How and Lock it show above the button on every phone size, and the card's name clears the buttons", fit.every(([h, gap, side]) => h > 80 && gap >= 0 && side >= 0), JSON.stringify(fit));
    await page.evaluate(() => openFN(window.__ev)); await page.context().setOffline(true); await page.waitForSelector("#offlineStrip");
    const off = await page.evaluate(() => { const s = document.getElementById("offlineStrip").getBoundingClientRect(), fn = document.querySelector(".fn-mode").getBoundingClientRect(); _botGiveBack("who wins?"); const back = document.getElementById("botInput").value; _botGiveBack("other"); const kept = document.getElementById("botInput").value; document.getElementById("botInput").value = ""; return { fn: Math.round(fn.bottom), s: Math.round(s.top), h: s.height, back, kept }; });
    await page.context().setOffline(false); await page.waitForSelector("#offlineStrip", { state: "detached" });
    check("The offline line sits under Quick Pick, never over its buttons, and goes when the signal is back", off.fn <= off.s && off.h <= 30 && !(await page.evaluate(() => document.body.classList.contains("is-offline"))), JSON.stringify(off));
    check("A question FightBot couldn't answer goes back in the box, unless you've typed another", off.back === "who wins?" && off.kept === "who wins?", JSON.stringify(off));
    await page.evaluate(() => closeFN());
    // Live: one game on screen at a time, all of them in reach, the choice kept.
    const play = await page.evaluate(async () => {
      const ids = FNL_PLAY.map((x) => x[0]), el = (i) => document.getElementById(i), bar = el("fnl-play");
      const showing = () => ids.filter((i) => !el(i).hidden && !el(i).classList.contains("fnl-off")), names = () => [...bar.children].map((b) => b.textContent);
      ids.forEach((i) => { el(i).hidden = i === "fnl-trivia"; }); fnlPlaySync(); const first = [showing(), names(), bar.hidden];
      [...bar.children].find((b) => b.textContent === "Scorecard").click(); const picked = showing();
      el("fnl-trivia").hidden = false; await new Promise((r) => setTimeout(r, 30)); const later = [showing(), names().includes("Trivia")];
      ids.forEach((i) => { el(i).hidden = i !== "fnl-score"; }); fnlPlaySync(); const one = [showing(), bar.hidden];
      const order = [...document.querySelector(".fnl-scroll").children].map((e) => e.id || e.className);
      ids.forEach((i) => { el(i).hidden = true; }); fnlPlaySync(); _fnlPlay = "";
      return { first, picked, later, one, up: order.indexOf("fnl-panel") < order.indexOf("fnl-play") };
    });
    check("Live shows one game at a time with a button for each, and keeps the one you chose when another turns up",
      play.first[0].join() === "fnl-calls" && play.first[1].join() === "Finish calls,Scorecard" && !play.first[2] && play.picked.join() === "fnl-score" && play.later[0].join() === "fnl-score" && play.later[1], JSON.stringify(play));
    check("a single game needs no buttons, and tonight's standings sit above the games", play.one[0].join() === "fnl-score" && play.one[1] && play.up, JSON.stringify(play));
    // Fight night: a fight still to come is picked from Live, and closing the
    // pick screen lands back on Live. The strip opens on your own place.
    const lv = await page.evaluate(async () => {
      const keep = [fnIsLive, fightLocked, preds, preds_method, _lbSorted], ev = window.__ev, first = ev.fights[2];
      fnIsLive = (e) => e === ev; fightLocked = (e, f) => f === first; preds = {}; preds_method = {};
      _lbSorted = ["Ann Longname", "Bea Longname", "Cat Longname", "Dee Longname", "Me"].map((n, i) => ({ nickname: "🥊 " + n, user_id: "u" + i, isMe: i === 4, correct: 9 - i, methods: 0, fotn: 0 }));
      openFN(ev); const from = fnLive, none = document.querySelector("#fnl-result .fnl-pickbtn") === null; fnIdx = 1; updateFN();
      const say = () => document.querySelector("#fnl-result .fnl-pickbtn").textContent, one = say(), st = document.getElementById("fnl-stand"), me = st.querySelector(".me").getBoundingClientRect(), box = st.getBoundingClientRect();
      const mine = me.right <= box.right + 1 && me.left >= box.left - 1;
      document.querySelector("#fnl-result .fnl-pickbtn").click(); const pickView = !fnLive && fnIdx === 1; fnPick(0); document.querySelector("#fnMode .fn-close").click();
      const back = fnLive && fnModeOpen(); fnIdx = 1; updateFN(); const two = say(); closeFN(); const shut = !fnModeOpen();
      [fnIsLive, fightLocked, preds, preds_method, _lbSorted] = keep; return { from, none, one, two, pickView, back, shut, mine };
    });
    check("on fight night a later fight is picked from Live, and closing that lands back on Live", lv.from && lv.none && lv.one === "Make your pick" && lv.pickView && lv.back && lv.two === "Add how it ends" && lv.shut, JSON.stringify(lv));
    check("tonight's standings open on your own place", lv.mine, JSON.stringify(lv));
    // An empty board's button must land on the pick screen, not behind the board.
    const eb = await page.evaluate(() => { goTab("league"); const el = lbEmptyEl("No picks yet.", "Make your picks", _lbGoPick), body = document.getElementById("lbBody"); body.textContent = ""; body.appendChild(el);
      el.querySelector("button").click(); const top = document.elementFromPoint(195, 200); const r = { pick: !!top && !!top.closest("#fnMode"), board: document.getElementById("lbPanel").classList.contains("open"), same: fnEv === window.__ev }; closeFN(); return r; });
    check("\"Make your picks\" on an empty board opens the pick screen in front", eb.pick && !eb.board && eb.same, JSON.stringify(eb));
    // Motion on: a new fight's corners come in, the fighter you pick jumps.
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const moves = await page.evaluate(() => {
      const ev = EVENTS.find((e) => e.fights.length > 2 && e.fights.every((f) => !f.winner && !fightLocked(e, f)));
      const on = (id) => document.getElementById(id).getAnimations().map((a) => a.animationName).filter((n) => /^fn(In|Pop)/.test(n)).join();
      closeFN(); openFN(ev); const out = { open: [on("fn-f1-wrap"), on("fn-f2-wrap")] };
      fnPick(1); out.pick = [on("fn-f1-wrap"), on("fn-f2-wrap")]; fnNav(fnIdx ? -1 : 1); out.next = [on("fn-f1-wrap"), on("fn-f2-wrap")];
      closeFN(); return out;
    });
    check("a new fight's corners come in from their own sides, and your pick jumps", moves.open.join() === "fnInL,fnInR" && moves.pick[1] === "fnPop" && moves.pick[0] !== "fnPop" && moves.next.join() === "fnInL,fnInR", JSON.stringify(moves));
    // The fighter's own page: who's next, and the pick, right there.
    const own = await page.evaluate(async () => {
      const wait = () => new Promise((r) => setTimeout(r, 60)), el = document.getElementById("mNext"), txt = () => el.innerText.replace(/\s+/g, " ");
      const at = EVENTS.flatMap((e) => evConcluded(e) ? [] : e.fights.map((f) => [e, f])).find(([e, f]) => !f.winner && !fightLocked(e, f)), [ev, b] = at, k = pk(ev, b), page = (f) => openFighter({ ...f, s: { rec: "10-2-0", slpm: 3 } });
      delete preds[k]; page(b.f1); await wait(); const out = { first: txt(), opp: b.f2.n };
      el.querySelector(".m-pick").click(); await wait(); out.saved = preds[k] === b.f1.n; out.mine = txt(); out.still = _isOpen("statsModal"); closeModal();
      page(b.f2); await wait(); out.other = txt(); el.querySelector(".m-pick").click(); await wait(); out.moved = preds[k] === b.f2.n; closeModal();
      const locked = fightLocked; fightLocked = () => true; page(b.f1); await wait(); out.shut = !el.querySelector(".m-pick"); el.querySelector(".m-cmp").click(); await wait(); out.cmp = _isOpen("cmpBg") && !_isOpen("statsModal"); closeCmp(); fightLocked = locked;
      page({ n: "Nobody Booked", r: "10-2-0" }); out.none = el.hidden; out.rec = document.getElementById("mSub").textContent; closeModal();
      return out;
    });
    check("a fighter's page says who's next and takes the pick, or changes it", /^Next · /.test(own.first) && own.first.includes("vs. " + own.opp) && own.saved && /✓ Your pick/.test(own.mine) && own.still && /You picked .*Switch to /.test(own.other) && own.moved, JSON.stringify(own));
    check("...once the fight locks it offers the matchup, and with nothing booked it offers nothing", own.shut && own.cmp && own.none && own.rec === "10-2", JSON.stringify(own));
    // From Fight Lab: #pick=One~Two lands on that fight, #pick on the first one left.
    const lab = await page.evaluate(() => {
      const ev = EVENTS.find((e) => !evConcluded(e) && e.fights.some((f) => !f.winner && !fightLocked(e, f))), b = ev.fights.find((f) => !f.winner && !fightLocked(ev, f)), out = {};
      const go = (h) => { closeFN(); history.replaceState(null, "", location.pathname + h); _pickLink(); const f = _isOpen("fnMode") ? fnFights[fnIdx] : null; return f && [f.f1.n, f.f2.n].join("~"); };
      const n = [b.f1.n, b.f2.n], q = (x) => "#pick=" + x.map(encodeURIComponent).join("~");
      out.one = go(q(n)) === n.join("~") && location.hash === ""; out.swapped = go(q([n[1], n[0]])) === n.join("~");
      out.bare = !!go("#pick"); out.unknown = !!go(q(["Nobody", "<img src=x>"])); out.broken = !!go("#pick=%E0%A4%A~x"); out.other = go("#picks") === null && go("") === null;
      history.replaceState(null, "", location.pathname); closeFN(); return out;
    });
    check("a link from Fight Lab opens the pick for that fight, and a broken one the first fight left", Object.values(lab).every(Boolean), JSON.stringify(lab));
    // The same button in Compare Fighters, a frame over the card: the app itself opens the pick.
    const two = await page.evaluate(() => { const [f, s] = EVENTS.filter((e) => !evConcluded(e)).flatMap((e) => e.fights.filter((x) => !x.winner && !fightLocked(e, x))).filter((x) => FIGHTER_STATS[x.f1.n] && FIGHTER_STATS[x.f2.n]); const x = s || f; if (!x) return null; openCmp(x.f1, x.f2); return x.f1.n + "~" + x.f2.n; });
    if (two) {
      await page.frameLocator("#cmpBg iframe").locator('a.dm-btn').click({ timeout: 15000 });
      const cmp = await page.evaluate(() => ({ at: _isOpen("fnMode") && [fnFights[fnIdx].f1.n, fnFights[fnIdx].f2.n].join("~"), shut: !_isOpen("cmpBg") && !document.querySelector("#cmpBg iframe") }));
      check("...and from Compare Fighters it closes the sheet and opens it in the app", cmp.at === two && cmp.shut, JSON.stringify([two, cmp]));
      await page.evaluate(() => closeFN());
    }
    check("no page errors", errors.length === 0, errors.join("\n"));
  } finally { await browser.close(); server.close(); }
}
if (failures) { console.error(`\ncheck:pickflow — ${failures} failure(s)`); process.exit(1); }
console.log("\ncheck:pickflow — a card can be picked, changed and finished in one run.");
