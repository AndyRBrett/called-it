// check:keyboard: room for the phone's keyboard (`// keyboard:start … :end`).
//
// No desktop browser has an iPhone's keyboard, so visualViewport is faked the way
// one behaves: the keyboard covers the bottom, the page keeps its size, and it is
// slid up until the box shows. Guards: whatever text box is in use, its sheet, the
// sheet's ✕ and the box stay on what is left of the screen, the tab bar is out of
// the way, everything goes back when the keyboard does, and a page that isn't
// covered (a keyboard on a desk) is left alone.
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
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".png": "image/png", ".woff2": "font/woff2" };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split("?")[0]); if (p === "/") p = "/index.html";
  const file = join(ROOT, p);
  if (!file.startsWith(ROOT) || !existsSync(file)) { res.writeHead(404); res.end(); return; }
  // An iPhone's status bar and home bar, which a desktop browser reports as 0.
  if (p === "/index.html") {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(readFileSync(file, "utf8").replace(/env\(safe-area-inset-top(,0px)?\)/g, "59px").replace(/env\(safe-area-inset-bottom(,0px)?\)/g, "34px")); return;
  }
  res.writeHead(200, { "content-type": TYPES[extname(file)] || "application/octet-stream" }); res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await launchChromium(chromium);
const SAFE = 59;

async function open([w, h], signed = true) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, serviceWorkers: "block", reducedMotion: "reduce", isMobile: true, hasTouch: true });
  const page = await ctx.newPage(), errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route((u) => !u.href.startsWith(base), (r) => r.abort());
  await page.addInitScript((signed) => {
    localStorage.setItem("ufc_whatsnew_seen", "9999"); localStorage.setItem("ufc_wrapped_seen", "9999"); localStorage.setItem("ufc_season_end", "{}"); localStorage.setItem("ufc_howto_seen", "1"); localStorage.setItem("ufc_landing_seen", "9");
    if (signed) localStorage.setItem("ufc_sb_session", JSON.stringify({ access_token: "t", refresh_token: "r", user_id: "u-Me", email: "me@example.com", expires_at: Math.floor(Date.now() / 1000) + 86400 }));
    const vv = Object.assign(new EventTarget(), { height: innerHeight, width: innerWidth, offsetTop: 0, offsetLeft: 0, scale: 1 });
    Object.defineProperty(window, "visualViewport", { value: vv, configurable: true });
    // slide: how far the phone moves the page up, before it says the keyboard is there (Safari's order).
    window._kbUp = (sel, tall, slide) => { const i = document.querySelector(sel); i.focus({ preventScroll: true }); vv.offsetTop = slide; vv.dispatchEvent(new Event("scroll")); vv.height = document.documentElement.clientHeight - tall; vv.dispatchEvent(new Event("resize")); };
    window._kbDown = () => { document.activeElement.blur(); vv.offsetTop = 0; vv.height = document.documentElement.clientHeight; vv.dispatchEvent(new Event("resize")); };
    window._kbSee = (sel) => { const y = (e) => { const r = e.getBoundingClientRect(); return [Math.round(r.top - vv.offsetTop), Math.round(r.bottom - vv.offsetTop)]; }, i = document.querySelector(sel);
      const d = i.closest(".nm-box,.modal,.lb-trash-sheet,.lb-wheel-sheet"), x = d && [...d.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Close");
      return { left: vv.height, box: y(i), sheet: d && y(d), x: x ? y(x) : null, tabs: getComputedStyle(document.querySelector(".tabbar")).display, kb: document.documentElement.classList.contains("kb") }; };
  }, signed);
  await page.goto(base + "/index.html", { waitUntil: "load", timeout: 20000 });
  await page.waitForFunction(() => !document.getElementById("boot"), null, { timeout: 15000 });
  await page.evaluate(() => { document.querySelectorAll(".open[id]").forEach((e) => { if (SHEETS[e.id] !== undefined) e.classList.remove("open"); }); userName = "🥊 Me"; _sheetSync(); });
  return { ctx, page, errors };
}
const BOXES = [
  ["FightBot", "#botInput", () => openBot("Home"), () => closeBot()],
  ["sign-in email", "#acctEmail", () => openAcct(), () => closeAcct()],
  ["sign-in code", "#acctCode", () => { _acctPending = { email: "a@example.com", type: "email" }; openAcct(); _acctStep(true); }, () => { _acctPending = null; closeAcct(); }],
  ["profile name", "#nmInput", () => openEditName(), () => closeNameModal()],
  ["room code", "#roomJoinCode", () => openRoomSheet(), () => closeRoomSheet()],
  ["room name", "#roomNewName", () => openRoomSheet(), () => closeRoomSheet()],
  ["Trash Talk search", "#trashPersonaSearch", () => { document.getElementById("lbPanel").classList.add("open"); document.getElementById("trashSheet").classList.add("open"); }, () => { document.getElementById("trashSheet").classList.remove("open"); document.getElementById("lbPanel").classList.remove("open"); }],
  ["challenge stakes", "#chalStakeInput", () => { document.getElementById("lbPanel").classList.add("open"); document.getElementById("chalSheet").classList.add("open"); document.getElementById("chalComposeView").style.display = "block"; }, () => { document.getElementById("chalSheet").classList.remove("open"); document.getElementById("lbPanel").classList.remove("open"); }],
  ["wheel challenge", "#wheelAddLabel", () => { document.getElementById("lbPanel").classList.add("open"); openWheelSheet(); showWheelView("manage"); }, () => { closeWheelSheet(); document.getElementById("lbPanel").classList.remove("open"); }],
];

try {
  for (const [size, tall] of [[[396, 859], 383], [[375, 667], 260]]) {
    const { ctx, page, errors } = await open(size);
    const bad = [], back = [];
    for (const [name, sel, show, hide] of BOXES) for (const slide of [0, tall]) {
      await page.evaluate(show); await page.waitForTimeout(/wheel|Trash|stakes/.test(name) ? 380 : 60);
      await page.evaluate(([sel, tall, slide]) => _kbUp(sel, tall, slide), [sel, tall, slide]);
      const v = await page.evaluate((s) => _kbSee(s), sel);
      const inside = ([a, b]) => a >= SAFE - 1 && b <= v.left + 1;
      if (!v.kb || v.tabs !== "none" || !inside(v.box) || !inside(v.sheet) || !v.x || !inside(v.x)) bad.push(name + " " + slide + " " + JSON.stringify(v));
      await page.evaluate(() => _kbDown()); await page.waitForTimeout(90);
      const b = await page.evaluate((s) => _kbSee(s), sel); if (b.kb || b.tabs === "none") back.push(name);
      await page.evaluate(hide); await page.waitForTimeout(20);
    }
    check(`${size.join("x")}: with the keyboard up, every box, its sheet and its ✕ are on screen and the tab bar is gone`, !bad.length, bad.join("\n      "));
    check("...and all of it goes back when the keyboard does", !back.length, back.join(", "));
    check("...with no page errors", !errors.length, errors.join("\n      "));
    await ctx.close();
  }
  {
    const { ctx, page } = await open([396, 859]);
    await page.evaluate(() => openBot("Home")); await page.waitForTimeout(400);
    check("opening FightBot on a phone leaves the keyboard down, its questions in view", await page.evaluate(() => document.activeElement.id !== "botInput" && document.querySelectorAll("#botQuickQs .quick-q").length > 3));
    const chat = await page.evaluate(() => {
      for (let i = 0; i < 30; i++) _botBubble(i % 2 ? "bot" : "user", "Message " + i + " about a fight");
      _kbUp("#botInput", 383, 383);
      const h = document.getElementById("botHistory"), m = document.querySelector("#botModal .modal"), r = m.getBoundingClientRect();
      return { scrolls: h.scrollHeight > h.clientHeight, still: m.scrollHeight <= m.clientHeight + 1, gap: Math.round(visualViewport.offsetTop + visualViewport.height - r.bottom) };
    });
    check("a long chat scrolls inside the sheet, which rests right above the keyboard", chat.scrolls && chat.still && chat.gap >= 0 && chat.gap <= 12, JSON.stringify(chat));
    const put = await page.evaluate(() => { let n = 0; const was = window.scrollTo; window.scrollTo = () => { n++; }; for (let i = 0; i < 20; i++) { visualViewport.offsetTop = 200 + i; visualViewport.dispatchEvent(new Event("scroll")); } window.scrollTo = was; const r = document.querySelector("#botModal .modal").getBoundingClientRect(); return { n, top: Math.round(r.top - visualViewport.offsetTop) }; });
    check("a phone that keeps sliding the page is followed, not fought", put.n <= 3 && put.top >= SAFE, JSON.stringify(put));
    await page.evaluate(() => { _kbDown(); }); await page.waitForTimeout(90);
    // The keyboard's height is remembered, so the next tap on a box makes room at once...
    await page.tap("#botInput"); await page.waitForTimeout(30);
    const early = await page.evaluate(() => ({ open: document.getElementById("botModal").classList.contains("open"), kb: document.documentElement.classList.contains("kb"), b: getComputedStyle(document.documentElement).getPropertyValue("--kb") }));
    check("the next tap on a box makes room before the keyboard arrives", early.kb && early.b === "383px" && early.open, JSON.stringify(early));
    await page.waitForTimeout(1000);
    check("...and gives it back if no keyboard comes", await page.evaluate(() => !document.documentElement.classList.contains("kb") && document.activeElement.id === "botInput"));
    // Pinched to zoom, the visible part shrinks with no keyboard at all.
    check("a page zoomed in is left alone", await page.evaluate(() => { const v = visualViewport; v.scale = 2; v.height = 430; v.dispatchEvent(new Event("resize")); return !document.documentElement.classList.contains("kb"); }));
    await ctx.close();
  }
} finally { await browser.close(); server.close(); }
if (failures) { console.error(`\ncheck:keyboard — ${failures} failure(s)`); process.exit(1); }
console.log("\ncheck:keyboard — all good");
