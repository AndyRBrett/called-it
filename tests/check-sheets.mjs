// check:sheets: every sheet behaves like one in a phone app.
//
// Each open and close function used to do its own share of the work, or none:
// half the sheets let the page scroll away behind them, closing a fighter over
// League let go of the page under League, and a screen reader stayed on the
// button behind the sheet. One place does it now (// sheets:start in
// index.html). This opens every sheet it lists and holds that, plus two things
// a thumb feels on the same screens: pick buttons big enough to hit, and a tap
// made before the picks have loaded that waits instead of asking for another.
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

  // A sheet the manager doesn't know about would go back to the old ways.
  const unknown = await page.evaluate(() => {
    const seen = new Set(_escClosers.map((x) => x[0]).concat([...document.querySelectorAll(".nm-bg,.modal-bg,.cmp-bg,.share-modal-bg,[id$='-overlay']")].map((e) => e.id)));
    ["lbPanel", "fnMode"].forEach((x) => seen.delete(x));
    return [...seen].filter((id) => !(id in SHEETS));
  });
  check("every sheet in the page is on the list", unknown.length === 0, unknown.join());

  // Each one, opened over a scrolled home page from a real button.
  const res = await page.evaluate(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms)), out = [];
    document.body.style.minHeight = "4000px";
    const from = document.getElementById("hdrAvatar");
    for (const id of Object.keys(SHEETS)) {
      const el = document.getElementById(id), inLb = document.getElementById("lbPanel").contains(el);
      if (inLb) document.getElementById("lbPanel").classList.add("open");
      window.scrollTo(0, 500); from.focus({ preventScroll: true });
      el.classList.add("open"); await wait(5);
      const held = document.body.style.position === "fixed";
      for (let i = 0; i < 100 && !el.contains(document.activeElement); i++) await wait(20);
      const inside = el.contains(document.activeElement);
      const box = el.matches("[role=dialog]") ? el : el.querySelector("[role=dialog]");
      const named = id === "moreMenu" || (!!box && box.getAttribute("aria-modal") === "true" && !!(box.getAttribute("aria-label") || (document.getElementById(box.getAttribute("aria-labelledby")) || {}).id));
      el.classList.remove("open"); if (inLb) document.getElementById("lbPanel").classList.remove("open"); await wait(10);
      out.push({ id, held, inside, named, free: document.body.style.position === "" && Math.abs(window.scrollY - 500) < 2, back: document.activeElement === from });
    }
    document.body.style.minHeight = ""; window.scrollTo(0, 0);
    return out;
  });
  const bad = (k) => res.filter((r) => !r[k]).map((r) => r.id).join();
  check(`the page behind holds still under all ${res.length}`, res.length > 25 && !bad("held"), bad("held"));
  check("…and is where you left it when they close", !bad("free"), bad("free"));
  check("a screen reader moves into the sheet", !bad("inside"), bad("inside"));
  check("…which says it's a dialog and what it's called", !bad("named"), bad("named"));
  check("…and goes back to the button it came from", !bad("back"), bad("back"));

  const nest = await page.evaluate(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms)), is = () => document.body.style.position === "fixed", on = (id, v) => document.getElementById(id).classList.toggle("open", v);
    on("lbPanel", true); await wait(5); on("statsModal", true); await wait(5);
    closeModal(); const under = is(); await wait(5); const still = is(); on("lbPanel", false); await wait(5);
    return { under, still, free: !is() };
  });
  check("closing a fighter over League keeps League's page held", nest.under && nest.still && nest.free, JSON.stringify(nest));
  // Closing lets go at once, so a jump to a fight right after isn't undone.
  check("code that scrolls right after closing a sheet gets its way", await page.evaluate(async () => {
    document.body.style.minHeight = "4000px"; openPicksSheet(); await new Promise((r) => setTimeout(r, 120));
    closePicksSheet(); window.scrollTo(0, 900); await new Promise((r) => setTimeout(r, 60));
    const y = window.scrollY; document.body.style.minHeight = ""; window.scrollTo(0, 0); return y === 900;
  }));
  await page.evaluate(() => openNotifSheet()); await page.waitForTimeout(150);
  const seen = [];
  for (let i = 0; i < 14; i++) { await page.keyboard.press("Tab"); seen.push(await page.evaluate(() => document.getElementById("notifBg").contains(document.activeElement))); }
  await page.keyboard.press("Shift+Tab");
  check("Tab goes round inside the sheet", seen.every(Boolean) && await page.evaluate(() => document.getElementById("notifBg").contains(document.activeElement)));
  await page.keyboard.press("Escape");

  // Thumb-sized: the most tapped controls in the app.
  for (const w of [390, 320]) {
    await page.setViewportSize({ width: w, height: 844 });
    const small = await page.evaluate(() => {
      const f = EVENTS.find((e) => !picksLocked(e) && e.fights.length); if (!f) return ["no card to pick"];
      preds[pk(f, f.fights[0])] = f.fights[0].f1.n; render();
      const hit = (e) => { const b = e.getBoundingClientRect(), s = getComputedStyle(e, "::before"); return b.height + (s.content !== "none" && s.position === "absolute" ? -2 * parseFloat(s.top) : 0); };
      const r = [...document.querySelectorAll("#app .pick-btn,#app .lock-btn,#app .more-btn,#app .tools-btn,.sport-tab")].filter((e) => e.getClientRects().length).map((e) => [e.className + " " + e.textContent.trim(), hit(e)]);
      delete preds[pk(f, f.fights[0])]; render();
      return r.length < 6 ? ["too few: " + r.length] : r.filter((x) => x[1] < 39.5).map((x) => x.join(" "));
    });
    check(`at ${w} wide, picks, methods and locks are big enough for a thumb`, small.length === 0, small.join(" | "));
  }

  const early = await page.evaluate(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms)), was = [_commRows, _lbRows, _recapRows, fetchCommunityPicks]; let opened = 0, asked = 0;
    _commRows = _lbRows = _recapRows = null; window.fetchCommunityPicks = () => { asked++; setTimeout(() => { _commRows = []; }, 200); };
    _whenReady(_wrRows, () => opened++); await wait(60); const early = opened; await wait(500);
    const once = opened; _commRows = null; window.fetchCommunityPicks = () => { setTimeout(() => { _commRows = []; }, 200); };
    _whenReady(_wrRows, () => opened++); await wait(40); openNotifSheet(); await wait(500); closeNotifSheet();
    // Tapped in the menu, which closes as it goes; then another sheet instead.
    _commRows = null; openMoreMenu(); await wait(120); closeMoreMenu(); _whenReady(_wrRows, () => opened++); await wait(40); openSafety(); await wait(500); closeSafety();
    const swapped = opened;
    _commRows = null; openMoreMenu(); await wait(120); closeMoreMenu(); _whenReady(_wrRows, () => opened++); await wait(500);
    const menu = opened - swapped;
    [_commRows, _lbRows, _recapRows] = was; window.fetchCommunityPicks = was[3];
    return { early, asked, once, after: swapped, menu };
  });
  check("a tap before the picks arrive waits for them, and is dropped if you've moved on", early.early === 0 && early.asked === 1 && early.once === 1 && early.after === 1 && early.menu === 1, JSON.stringify(early));
  check("no page errors", errors.length === 0, errors.join("\n      "));
} finally { await browser.close(); server.close(); }
if (failures) { console.error(`\ncheck-sheets: ${failures} check(s) failed.`); process.exit(1); }
console.log("\ncheck-sheets: the page holds still, focus follows, and thumbs can hit the picks.");
