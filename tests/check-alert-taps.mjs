// check:alert-taps: a tapped alert opens the screen it is about.
//
// Until Dec 31, 2026 the app had one place to put a push: the trash talk sheet.
// "Main card starting", a result, your night, a fight that changed and a
// fighter you follow all opened League with "🎤 A Famous Friend says..." over
// it, a Report button and a Block button. Now send-push says where each kind
// belongs (tapKind) and `tap-go` in index.html goes there. A roast still opens
// as a roast (check:tap), and what a tap carries is only ever matched against
// what the app already holds.
import { readFileSync, existsSync } from "node:fs";
import { join, dirname, extname } from "node:path";
import { fileURLToPath } from "node:url";
import http from "node:http";
import { transform } from "esbuild";
import { launchChromium } from "./lib/browser.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
let failures = 0;
const check = (name, cond, extra = "") => cond ? console.log("  ✓ " + name) : (failures++, console.error("  ✗ " + name + (extra ? "\n      " + extra : "")));

// ── What the server says ────────────────────────────────────────────────────
const sp = readFileSync(join(ROOT, "supabase/functions/send-push/index.ts"), "utf8");
{
  const a = sp.indexOf("export function tapKind("), src = sp.slice(a, sp.indexOf("\n}", a) + 2);
  const { code } = await transform(src, { loader: "ts", format: "esm" });
  const { tapKind } = await import("data:text/javascript;base64," + Buffer.from(code).toString("base64"));
  const U = "a11ce000-0000-4000-8000-000000000001", D = "2027-01-16";
  const want = { main: "go:card:" + D, prelim: "go:card:" + D, ["swap-a1b2-c3"]: "go:swap:" + D, ["result:rosa-vega:win"]: "go:result:" + D,
    ["night-" + U]: "go:night:" + D, ["night-rizin-" + U]: "go:sport:rizin", "sport-rizin": "go:sport:rizin", ["follow-day-" + U]: "go:card:" + D, ["nudge-abc-def-1"]: "go:picks",
    ["pick-first-" + U]: "go:league", ["pick-done-" + U]: "go:league", "trash-talk-1767": undefined, "report-3": undefined, brief: undefined };
  const bad = Object.entries(want).filter(([t, k]) => tapKind(t, D) !== k);
  check("every kind of push says which screen it is about, and a roast stays a roast", !bad.length, JSON.stringify(bad.map(([t]) => [t, tapKind(t, D)])));
  check("...unless its sender knew better (a challenge, a followed fighter)", /kind: body\.kind \|\| tapKind\(body\.type, body\.event_date\)/.test(sp));
}

// ── Where the app goes ──────────────────────────────────────────────────────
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
const base = `http://127.0.0.1:${server.address().port}`, browser = await launchChromium(chromium), errors = [];
const OLD = "2027-01-16", NEXT = "2027-01-23", NOW = "2027-01-17T18:00:00Z";
const bout = (a, b, i, done) => ({ f1: { n: a, r: "9-1-0" }, f2: { n: b, r: "8-2-0" }, lbl: i ? "Main Card" : "Main Event", wc: "Lightweight", odds: null, winner: done ? a : "", method: done ? "KO/TKO" : "", round: done ? "1" : "", state: done ? "post" : "pre" });
const names = [["Rosa Vega", "Mia Stone"], ["Kim Lane", "Eve Park"], ["Ana Cruz", "Joy Reed"], ["Lia Fox", "Uma Hart"]];
const card = (date, done) => ({ id: date, name: `UFC ${date === OLD ? 901 : 902}: Vega vs. Stone`, date, time: "21:00", prelimTime: "18:00", loc: "Houston", tv: "", fights: names.map(([a, b], i) => bout(a, b, i, done)) });
const feed = { schema: 1, promotions: [{ id: "rizin", name: "RIZIN" }], events: [{ promotion: "rizin", name: "RIZIN 60", date: "2027-01-31", loc: "Tokyo", lockUtc: "2027-01-31T06:00:00Z", bouts: [{ a: "Ren Abe", b: "Sho Kato", wc: "" }, { a: "Taro Ito", b: "Jun Mori", wc: "" }] }] };
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block", reducedMotion: "reduce", timezoneId: "America/Chicago" });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  await page.clock.setSystemTime(new Date(NOW));
  await page.route((u) => !u.href.startsWith(base), (rt) => rt.abort());
  await page.route(base + "/data.js*", (rt) => rt.fulfill({ contentType: "text/javascript", body: readFileSync(join(ROOT, "data.js"), "utf8") + `;EVENTS.splice(0,EVENTS.length,...${JSON.stringify([card(OLD, true), card(NEXT, false)])});` }));
  await page.route(base + "/fighter-stats.js*", (rt) => rt.fulfill({ contentType: "text/javascript", body: `var FIGHTER_STATS={"Rosa Vega":{rec:"9-1-0",ht:"5' 6\\"",rch:"67\\"",slpm:4,acc:45,td:1,tdd:70,res:["W"],opp:["X"]}};` }));
  await page.addInitScript(() => { sessionStorage.setItem("ufc_opened", "1"); for (const [k, v] of Object.entries({ ufc_whatsnew_seen: "9999", ufc_howto_seen: "1", ufc_landing_seen: "1", ufc_wrapped_seen: "2027", ufc_recap_seen: "2027-12-31", ufc_name: "🥊 Demo" })) localStorage.setItem(k, v); });
  await page.goto(base + "/index.html", { waitUntil: "load" });
  await page.waitForFunction(() => typeof window._tapGo === "function" && typeof window.blOpen === "function");
  await page.waitForTimeout(900);
  await page.evaluate((f) => { const v = PickEngine.validateFeed(f); _sportFeed = { promotions: v.promotions.length ? v.promotions : f.promotions, events: v.events.length ? v.events : f.events }; _commRows = _commRows || []; }, feed);
  let ts = 1;
  // One tap, from a clean screen; answers what is showing.
  const tap = async (kind, msg = "The alert's own words", { before = null, wait = 700 } = {}) => {
    await page.evaluate(() => { for (const x of _escClosers) { const e = document.getElementById(x[0]); if (e) e.classList.remove("open"); } setSport("ufc"); goTab("cards"); document.getElementById("toast").classList.remove("show"); });
    if (before) await page.evaluate(before);
    await page.evaluate(([k, m, t]) => window._routeTap(k, m, "", t, 0), [kind, msg, ts++]);
    await page.waitForTimeout(wait);
    return page.evaluate(() => ({ open: _escClosers.map((x) => x[0]).filter((id) => { const e = document.getElementById(id); return e && e.classList.contains("open"); }).join(), sport: SPORT, who: document.getElementById("mName").textContent, toast: document.getElementById("toast").classList.contains("show") ? document.getElementById("toast").textContent : "", img: document.querySelectorAll("img[src='x']").length }));
  };
  const pickAll = (date, on) => page.evaluate(([d, y]) => { const ev = EVENTS.find((e) => e.date === d); ev.fights.forEach((f) => { if (y) preds[pk(ev, f)] = f.f1.n; else delete preds[pk(ev, f)]; }); }, [date, on]);

  let r = await tap("go:card:" + NEXT);
  check("card starting, picks still owed: the picks", r.open === "picksSheet", JSON.stringify(r));
  r = await tap("go:picks"); check("a friend's nudge: the picks", r.open === "picksSheet", JSON.stringify(r));
  r = await tap("go:swap:" + NEXT, "Mia Stone is out. Rosa Vega now fights Nia Holt.");
  check("a fight changed: the picks, with what changed said once more", r.open === "picksSheet" && /Nia Holt/.test(r.toast), JSON.stringify(r));
  await pickAll(NEXT, true);
  r = await tap("go:card:" + NEXT); check("nothing owed and the card days away: the cards", r.open === "", JSON.stringify(r));
  await page.clock.setSystemTime(new Date("2027-01-23T22:30:00Z"));
  r = await tap("go:card:" + NEXT); check("nothing owed and it's about to start: the live screen", r.open === "fnMode", JSON.stringify(r));
  await page.clock.setSystemTime(new Date("2027-01-24T02:30:00Z"));
  r = await tap("go:result:" + NEXT); check("a result while the card is on: the live screen", r.open === "fnMode", JSON.stringify(r));
  await page.clock.setSystemTime(new Date(NOW));
  r = await tap("go:night:" + OLD); check("your night, with no calls on it: League", r.open === "lbPanel", JSON.stringify(r));
  await pickAll(OLD, true);
  r = await tap("go:night:" + OLD); check("your night: played back, call by call", r.open === "rp", JSON.stringify(r));
  r = await tap("go:result:" + OLD); check("...and so is a result tapped after the card is over", r.open === "rp", JSON.stringify(r));
  r = await tap("go:sport:rizin"); check("another promotion's card, picks owed: its picks", r.sport === "rizin" && r.open === "picksSheet", JSON.stringify(r));
  await page.evaluate(() => { sportEvents("rizin")[0].bouts.forEach((b) => { _sportPicks[sportKey("rizin", "2027-01-31", b.a, b.b)] = b.a; }); });
  r = await tap("go:sport:rizin"); check("...nothing owed: its card", r.sport === "rizin" && r.open === "", JSON.stringify(r));
  r = await tap("go:sport:nope"); check("...a promotion the app doesn't have: home", r.sport === "ufc" && r.open === "", JSON.stringify(r));
  r = await tap("go:fighter:Rosa Vega"); check("a fighter you follow: their page", r.open === "statsModal" && r.who === "Rosa Vega", JSON.stringify(r));
  r = await tap("go:fighter:<img src=x>"); check("a name the app doesn't hold is never shown", r.open === "" && r.img === 0, JSON.stringify(r));
  r = await tap("go:league"); check("a friend's picks: League", r.open === "lbPanel", JSON.stringify(r));
  for (const k of ["go:card:2031-01-01", "go:", "go:nowhere:x", "go:card"]) { r = await tap(k); check(`“${k}” is just the home screen`, r.open === "" && r.sport === "ufc", JSON.stringify(r)); }
  r = await tap("go:league", "", { before: () => { openNotifSheet(); } });
  check("an alert with no words still goes, and what was open is out of the way", r.open === "lbPanel", JSON.stringify(r));
  for (const id of ["recap-overlay", "wn-overlay"]) {
    r = await tap("go:picks", "", { before: `document.getElementById("${id}").classList.add("open")` });
    check(`...nor does ${id}, which isn't in that list`, r.open === "picksSheet" && !(await page.evaluate((i) => _isOpen(i), id)), JSON.stringify(r));
  }
  r = await tap("", "You went 0 for 3. — Joe Rogan"); check("a roast is still a roast", /trashSheet/.test(r.open), JSON.stringify(r));
  // The service worker's message, as it arrives.
  await page.evaluate(() => { closeTrashSheet(); goTab("cards"); navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { type: "go:league", fullMessage: "x", sender: "", ts: 990 } })); });
  await page.waitForTimeout(500);
  check("the service worker's own message gets there too", await page.evaluate(() => _isOpen("lbPanel") && !_isOpen("trashSheet")));
  await page.evaluate((k) => { goTab("cards"); navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { type: k, fullMessage: "Nia Holt is in.", sender: "", ts: 991 } })); }, "go:swap:" + NEXT);
  await page.waitForTimeout(500);
  check("...with its words, so what changed is still said", await page.evaluate(() => _isOpen("picksSheet") && /Nia Holt is in/.test(document.getElementById("toast").textContent)));
  check("a tap whose page reloads right after (an update) is tried again, not lost, and not for long", await page.evaluate(() => { const was = _tapStillLive(); _liveTap.at -= 9000; return was && !_tapStillLive(); }));
  check("no script errors", !errors.length, errors.join("\n"));
  await ctx.close();
} finally { await browser.close(); server.close(); }
console.log(failures ? `check:alert-taps: ${failures} failed.` : "check:alert-taps: all good.");
process.exit(failures ? 1 : 0);
