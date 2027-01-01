// check:league: League opens on the standings.
//
// The race, the rival line, the room's tape and the nudges used to stack above
// the first player, and a failed load was a dead end. Now what isn't urgent
// sits under the last player, moves up when the card is close, and a failed
// load offers the tap that tries again.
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
  // A fixed day: the season on screen must hold both finished cards.
  await page.clock.setSystemTime(new Date("2027-03-20T18:00:00Z"));
  await page.goto(base + "/index.html", { waitUntil: "load", timeout: 20000 });
  // Two finished cards, then one `days` ahead; three players, one still to pick.
  const board = (days) => page.evaluate(async (n) => {
    const day = (k) => new Date(Date.UTC(2027, 2, 20 + k)).toISOString().slice(0, 10);
    const bout = (a, b, lbl, w) => ({ f1: { n: a, r: "9-1-0" }, f2: { n: b, r: "8-2-0" }, lbl, wc: "Lightweight", odds: null, winner: w || "", method: w ? "DEC" : "", state: w ? "post" : "pre" });
    const card = (k, name, a, b, done) => ({ id: name, name, date: day(k), time: "21:00", prelimTime: "18:00", loc: "Houston", tv: "", fights: [bout(a, "Mia Stone", "Main Event", done && a), bout(b, "Eve Park", "Co-Main", done && b)] });
    EVENTS.splice(0, EVENTS.length, card(-14, "Card One", "Rosa Vega", "Ana Cruz", 1), card(-7, "Card Two", "Kim Lane", "Joy Reed", 1), card(n, "Card Next", "Zoe Marsh", "Lia Holt"));
    buildReg(); USER_ID = "me";
    const rows = [];
    [["me", "🥊 Me", 1], ["r1", "🐺 Riley", 0], ["c1", "🔥 Casey", 2]].forEach(([id, nick, miss]) => EVENTS.slice(0, 2).forEach((ev, e) => ev.fights.forEach((f, i) =>
      rows.push({ user_id: id, nickname: nick, promotion: "ufc", event_date: ev.date, event_name: ev.name, f1: f.f1.n, f2: f.f2.n, pick: e * 2 + i < miss ? f.f2.n : f.f1.n, method: "", confidence: 0, updated_at: ev.date + "T12:00:00Z" }))));
    window.loadPickRows = () => Promise.resolve(rows); window._cardPickedBouts = () => Promise.resolve([]);
    document.getElementById("lbPanel").classList.add("open"); loadLeaderboard();
    await new Promise((r) => setTimeout(r, 300));
    const at = (sel) => { const e = document.querySelector("#lbBody " + sel); return e ? Math.round(e.getBoundingClientRect().top) : null; };
    const rowsEl = [...document.querySelectorAll("#lbBody .lb-row")];
    return { names: rowsEl.map((r) => r.querySelector(".lb-name-txt").textContent), first: at(".lb-row"), last: rowsEl.length ? Math.round(rowsEl.at(-1).getBoundingClientRect().top) : null,
      race: at(".lb-szn-race"), rival: at(".lb-szn-rival"), nudge: at(".lb-trash-chip"), chips: document.querySelectorAll("#lbBody .lb-next-picks").length };
  }, days);
  const far = await board(6);
  check("three players on the board, best first", far.names.join() === "🐺 Riley,🥊 Me,🔥 Casey", JSON.stringify(far));
  check("the race, the rival and the nudges sit under the last player", [far.race, far.rival, far.nudge].every((y) => y !== null && y > far.last), JSON.stringify(far));
  check("weeks out, nobody's row carries a line of hidden or empty picks", far.chips === 0, JSON.stringify(far));
  const parts = await page.evaluate(() => { const row = document.querySelector("#lbBody .lb-row"), box = row.parentElement, seen = () => { const e = box.querySelector(".lb-parts"); return !!e && e.getClientRects().length > 0; };
    const shut = seen(), h = row.offsetHeight; row.click(); const open = seen(), txt = box.querySelector(".lb-parts").textContent; row.click(); return { shut, h, open, txt }; });
  check("a player's row is short, and a tap shows where the points came from", !parts.shut && parts.h <= 76 && parts.open && /of 4 right/.test(parts.txt), JSON.stringify(parts));
  const mc = await page.evaluate(() => {
    const h = myCardHistory(_wrRows() || [], _lbBaseName("🥊 Me")); if (!h) return null;
    const one = h.cards[h.cards.length - 1]; renderMyCards({ ...h, cards: Array.from({ length: 9 }, () => one) });
    const seen = () => [...document.querySelectorAll("#mc-overlay .mc-row")].filter((r) => !r.hidden).length, first = seen(), b = document.querySelector("#mc-overlay .mc-more"), txt = b && b.textContent;
    if (b) b.click(); return { first, txt, all: seen() }; });
  check("My Cards lists five cards and opens the rest on a tap", !!mc && mc.first === 5 && mc.txt === "Show 4 more cards" && mc.all === 9, JSON.stringify(mc));
  const near = await board(2);
  check("two days out, the nudges are back above the standings", near.nudge !== null && near.nudge < near.first && near.race > near.last, JSON.stringify(near));
  check("…and each row shows its picks line", near.chips === 3, JSON.stringify(near));
  const again = await page.evaluate(async () => {
    const was = console.error; console.error = () => {};
    const ok = window.loadPickRows; let n = 0;
    window.loadPickRows = () => { n++; return n === 1 ? Promise.reject(new Error("down")) : ok(); };
    _lbLast = null; _lbRows = null;   // nothing up yet: a board already on screen stays (check:signal)
    loadLeaderboard(); await new Promise((r) => setTimeout(r, 200));
    const b = document.querySelector("#lbBody .lb-retry button"), txt = b && b.textContent, h = b && b.getBoundingClientRect().height;
    if (b) b.click(); await new Promise((r) => setTimeout(r, 300)); console.error = was;
    return { txt, h, n, rows: document.querySelectorAll("#lbBody .lb-row").length };
  });
  check("a failed load offers Try again, and it does", again.txt === "Try again" && again.h >= 44 && again.n === 2 && again.rows === 3, JSON.stringify(again));
  check("no page errors", errors.length === 0, errors.join("\n      "));
} catch (e) { check("the browser run finished", false, e.message); }
finally { await browser.close(); server.close(); }
if (failures) { console.error(`\ncheck-league: ${failures} check(s) failed.`); process.exit(1); }
console.log("\ncheck-league: standings first, everything else within reach.");
