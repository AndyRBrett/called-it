// check:home: the home screen stays short enough to get around.
//
// Six cards, each starting open with two full bouts, made it about ten phones
// tall. Now the next card (and any other inside a week) starts open and the
// rest start closed. The ways that could go wrong: hiding the card people came
// for, hiding what a search found, or closing a card again on the next redraw.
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
  // Cards of its own, by days from today, so the test never depends on the calendar.
  const cards = () => page.evaluate(() => [...document.querySelectorAll("#app .ev-band")].map((b) => ({ name: b.querySelector(".ev-name").textContent,
    open: getComputedStyle(b.nextElementSibling).display !== "none", aria: b.getAttribute("aria-expanded"), tag: !!b.querySelector(".b-next") })));
  await page.evaluate(() => {
    const day = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString("en-CA");
    const bout = (n1, n2, lbl, wc) => ({ f1: { n: n1, r: "9-1-0" }, f2: { n: n2, r: "8-2-0" }, lbl, wc, odds: null, winner: "", method: "", state: "" });
    const card = (n, name, a, b) => ({ id: "h" + n, name, date: day(n), time: "21:00", prelimTime: "18:00", loc: "Houston", tv: "", fights: [bout(a, "Mia Stone", "Main Event", "Lightweight"), bout(b, "Eve Park", "Co-Main", "Flyweight")] });
    EVENTS.splice(0, EVENTS.length, card(3, "Card One", "Rosa Vega", "Ana Cruz"), card(6, "Card Two", "Kim Lane", "Joy Reed"), card(20, "Card Three", "Zoe Marsh", "Lia Holt"), card(40, "Card Four", "Uma Finch", "Ivy Rowe"));
    buildReg(); preds = {}; render();
  });
  let c = await cards();
  check("the next card and the one inside a week start open, the rest closed", JSON.stringify(c.map((x) => x.open)) === "[true,true,false,false]" && c[0].tag, JSON.stringify(c));
  check("…and say so to a screen reader", c.every((x) => x.aria === String(x.open)));
  await page.evaluate(() => { document.querySelectorAll("#app .ev-band")[2].click(); render(); });
  c = await cards();
  check("a card you open stays open through a redraw", c[2].open && c[2].aria === "true" && !c[3].open);
  await page.evaluate(() => { document.querySelectorAll("#app .ev-band")[0].click(); render(); });
  c = await cards();
  check("a card you close stays closed", !c[0].open && c[0].aria === "false");
  await page.evaluate(() => { document.querySelectorAll("#app .ev-band")[0].click(); curSearch = "finch"; render(); });
  c = await cards();
  check("a search opens the card its fighter is on", c.length >= 1 && c.filter((x) => x.name === "Card Four").every((x) => x.open) && c.some((x) => x.name === "Card Four"), JSON.stringify(c));
  await page.evaluate(() => { curSearch = ""; render(); });
  const look = await page.evaluate(() => {
    const mu = document.querySelector("#app .mu"), [l, r] = [...mu.querySelectorAll(":scope > .ft")].map((x) => x.getBoundingClientRect().top);
    const all = [...document.querySelectorAll("button,select,input,textarea")];
    return { tops: Math.abs(l - r), arial: all.filter((e) => /^arial/i.test(getComputedStyle(e).fontFamily)).map((e) => e.id || e.className), x: all.filter((e) => e.textContent.trim() === "x").length,
      qp: Math.min(...[...document.querySelectorAll("#app .ev-qp")].map((e) => e.getBoundingClientRect().height).filter(Boolean)) };
  });
  check("both fighters start on the same line", look.tops < 1, String(look.tops));
  check("no button or field falls back to the browser's own font", look.arial.length === 0, look.arial.slice(0, 5).join());
  check("every close button is the same ✕", look.x === 0);
  check("Quick Pick is a full 44px target on every card", look.qp >= 44, String(look.qp));
  check("no page errors", errors.length === 0, errors.join("\n"));
} finally { await browser.close(); server.close(); }
if (failures) { console.error(`\ncheck:home — ${failures} failure(s)`); process.exit(1); }
console.log("\ncheck:home — the next card is open, the rest are one tap away.");
