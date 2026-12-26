// check:howto: a new player's first open, and the How to play sheet.
//
// The first thing a brand-new player saw was What's New: five changelog lines
// about features they had never met. Now a phone with none of the app's keys
// gets a welcome that says how the game works and leads to a first pick, and
// everyone else still gets What's New. Held here:
//   1. every number the sheet states is scoring.js's own
//   2. a new phone gets the welcome, once, and is caught up on What's New; an
//      old phone never does; an invite link goes first
//   3. the sheet in a real browser: opens on a first visit, leads to the first
//      pick, closes with Escape, and Menu → How to play opens it any time
import { readFileSync, existsSync } from "node:fs";
import { join, dirname, extname } from "node:path";
import { fileURLToPath } from "node:url";
import http from "node:http";
import vm from "node:vm";
import { launchChromium } from "./lib/browser.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(join(ROOT, "index.html"), "utf8"), scoring = readFileSync(join(ROOT, "scoring.js"), "utf8");
let failures = 0;
const check = (name, cond, extra = "") => cond ? console.log("  ✓ " + name) : (failures++, console.error("  ✗ " + name + (extra ? "\n      " + extra : "")));
const block = (n) => { const a = html.indexOf(`// ${n}:start`), b = html.indexOf(`// ${n}:end`); if (a < 0 || b < 0) { console.error(`  ✗ no ${n} block`); process.exit(1); } return html.slice(a, b); };
const fn = (n) => { const i = html.indexOf("function " + n + "("); return html.slice(i, html.indexOf("\n}", i) + 2); };

// 1. The words, against the scorer. A changed constant must change the text.
const words = (tweak = "") => {
  const ctx = vm.createContext({ console: { log() {} }, EVENTS: [], RESULTS_ARCHIVE: {}, FIGHTER_ALIASES: {}, USER_ID: "" });
  vm.runInContext(scoring + "\n" + tweak + "\n" + block("howto"), ctx);
  return { steps: vm.runInContext("howtoSteps().map(function(s){return s.t+': '+s.d;})", ctx), ex: vm.runInContext("howtoExample()", ctx), ctx };
};
const w = words(), all = w.steps.join("\n");
check("five steps, each with a title and a line", w.steps.length === 5 && w.steps.every((s) => s.length > 20));
check("the points it states: winner 1, method +0.5, locks 2 at +1 / −1, underdogs +0.5 at +150 and +1 at +250",
  /is 1 point\./.test(all) && /too for \+0\.5 points/.test(all) && /You get 2 locks a card\. \+1 point if a lock hits, −1 point if it misses/.test(all)
  && /\+0\.5 points at \+150 odds, \+1 point at \+250 or longer/.test(all), all);
check("the worked example adds up to the scorer's own total", /1 for the winner, 0\.5 for the method, 0\.5 for the underdog and 1 for the lock\. That's 3 points/.test(w.ex), w.ex);
const w2 = words("LOCKS_PER_CARD=3;LOCK_HIT=2;DOG_TIERS=[{min:300,pts:2},{min:200,pts:1}];");
check("…and follows the rules if they change", /You get 3 locks a card\. \+2 points/.test(w2.steps.join("\n")) && /\+200 odds, \+2 points at \+300/.test(w2.steps.join("\n")));
check("no promotion's or broadcaster's name in it", !/\bUFC\b|ESPN|Octagon|PFL|RIZIN|Dana|Buffer/i.test(all + w.ex + JSON.stringify(vm.runInContext("[HOWTO_WORDS,HOWTO_PLACES,HOWTO_LOCK_LINE]", w.ctx))));
check("the five places are the five tabs, in order", vm.runInContext("HOWTO_PLACES.map(function(p){return p[0];}).join()", w.ctx)
  === [...html.slice(html.indexOf('id="tabBar"'), html.indexOf("</nav>", html.indexOf('id="tabBar"'))).matchAll(/<\/svg><span>([^<]+)</g)].map((m) => m[1]).join());
check("text only, never markup", !/innerHTML|insertAdjacentHTML|outerHTML/.test(block("howto") + block("howto-ui")));

// 2. Who is new. The check runs before anything can write a key.
const first = html.indexOf("<script>"), freshSrc = html.slice(first + 8, html.indexOf("</script>", first));
const isNew = (keys) => {
  const s = Object.fromEntries(keys.map((k) => [k, "x"]));
  const ls = { get length() { return Object.keys(s).length; }, key: (i) => Object.keys(s)[i], setItem: (k, v) => { s[k] = v; }, getItem: (k) => s[k] ?? null };
  vm.runInNewContext(freshSrc, { localStorage: ls });
  return s.ufc_new_player === "1";
};
check("a phone with none of the app's keys is new, before any other script runs", isNew([]) && isNew(["dnd-theme", "other"]));
check("…and one with any of them is not", !isNew(["ufc_theme"]) && !isNew(["dnd-theme", "ufc_sb_session"]));
check("the welcome catches them up on What's New and never comes back",
  /removeItem\(HOWTO_NEW_KEY\)[\s\S]*setItem\(WHATS_NEW_SEEN_KEY,WHATS_NEW\[WHATS_NEW\.length-1\]\.id\)/.test(fn("_htSeen")) && /_ldSeen\(\)/.test(fn("closeLanding")) && /_htSeen\(\)/.test(fn("_ldSeen")));
{
  const cw = fn("checkWhatsNew");
  check("the welcome waits for an open sheet or a tapped notification, like What's New", cw.indexOf("_anyOverlayOpen()") > 0 && cw.indexOf("_anyOverlayOpen()") < cw.indexOf("openLanding()"));
  check("an invite link goes first, but not for ever", /if\(joining&&_wnJoinWaits\+\+<8\)/.test(cw) && cw.indexOf("joining&&") < cw.indexOf("openLanding()"));
}
check("it is a real overlay (Escape closes it, other popups wait for it)", /\["howto-overlay",function\(\)\{closeHowTo\(\);\}\]/.test(html));

// 3. In a browser.
let chromium = null;
try { ({ chromium } = await import("playwright")); } catch { /* below */ }
if (!chromium) { failures++; console.error("  ✗ Playwright not installed (npm install)"); }
else {
  const TYPES = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".png": "image/png", ".mp3": "audio/mpeg" };
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(req.url.split("?")[0]); if (p === "/") p = "/index.html";
    const file = join(ROOT, p);
    if (!file.startsWith(ROOT) || !existsSync(file)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "content-type": TYPES[extname(file)] || "application/octet-stream" }); res.end(readFileSync(file));
  });
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await launchChromium(chromium);
  const open = async (seed) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
    const page = await ctx.newPage(), errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    if (seed) await page.addInitScript((s) => { try { if (!sessionStorage.getItem("seeded")) { sessionStorage.setItem("seeded", "1"); for (const k in s) localStorage.setItem(k, s[k]); } } catch (e) {} }, seed);
    await page.goto(base + "/index.html", { waitUntil: "load", timeout: 20000 });
    return { ctx, page, errors };
  };
  const isOpen = (page, id) => page.evaluate((i) => document.getElementById(i).classList.contains("open"), id);
  try {
    const { ctx, page, errors } = await open(null);
    await page.waitForFunction(() => document.getElementById("landing").classList.contains("open"), null, { timeout: 12000 }).catch(() => {});
    check("first ever open: the opening screen, not the changelog", await isOpen(page, "landing") && !(await isOpen(page, "wn-overlay")));
    await page.getByRole("button", { name: "How it works" }).click();
    // Measured once it has slid up, not on the way.
    const st = await page.evaluate(async () => {
      await Promise.all(document.getElementById("howto-panel").getAnimations().map((x) => x.finished.catch(() => {})));
      const p = document.getElementById("howto-panel").getBoundingClientRect(), b = document.getElementById("howto-body"), g = document.getElementById("howto-go").getBoundingClientRect();
      return { title: document.getElementById("howto-heading").textContent, steps: document.querySelectorAll("#howto-body .ht-step").length, folded: [...document.querySelectorAll("#howto-body details")][0].textContent, go: document.getElementById("howto-go").textContent,
        fits: p.left >= 0 && p.right <= innerWidth && p.top >= 0 && g.bottom <= innerHeight, wide: b.scrollWidth <= b.clientWidth, focus: document.activeElement?.id };
    });
    check("it says welcome, shows three steps, and its button is on screen", /Welcome/.test(st.title) && st.steps === 3 && st.go === "Make my first pick" && st.fits && st.wide, JSON.stringify(st));
    check("…with locks and underdogs one tap below them", /Lock your surest calls/.test(st.folded) && /Trust an underdog/.test(st.folded), st.folded);
    check("…with focus on that button", st.focus === "howto-go");
    await page.click("#howto-go");
    check("the button leads to the first pick", !(await isOpen(page, "howto-overlay")) && await isOpen(page, "fcg-overlay"));
    await page.keyboard.press("Escape");
    const card = await page.evaluate(() => ({ shown: !document.getElementById("startCard").hidden, rows: [...document.querySelectorAll("#startCard .sc-l")].map((x) => x.textContent) }));
    check("the home screen keeps the first things to do", card.shown && card.rows.length === 3 && /first pick/.test(card.rows[0]), JSON.stringify(card));
    // With a pick made, the second row goes to that fight, where the How: buttons are.
    const how = await page.evaluate(() => {
      const ev = window.currentEvent(Date.now()), f = ev.fights[1], k = window.pk(ev, f);
      window.preds[k] = f.f1.n; [...document.querySelectorAll("#startCard .sc-row")][1].click();
      const out = { open: window.fnModeOpen(), f1: document.getElementById("fn-f1").textContent, want: f.f1.n, how: document.getElementById("fn-extras").textContent };
      window.closeFN(); delete window.preds[k]; return out;
    });
    check("“Call how a fight ends” opens a fight already picked, with How: showing", how.open && how.f1 === how.want && /How/.test(how.how), JSON.stringify(how));
    await page.reload({ waitUntil: "load" });
    await page.waitForTimeout(2600);
    check("the second open is quiet: no welcome, no changelog", !(await isOpen(page, "landing")) && !(await isOpen(page, "howto-overlay")) && !(await isOpen(page, "wn-overlay")));
    await page.evaluate(() => window.startCardClose());
    check("the list goes away for good on its X", await page.evaluate(() => { window.startCardSync(); return document.getElementById("startCard").hidden; }));
    await page.evaluate(() => { window.openMoreMenu(); document.getElementById("howtoBtn").click(); });
    check("Menu → How to play opens it any time", await isOpen(page, "howto-overlay") && !(await isOpen(page, "moreMenu"))
      && await page.evaluate(() => document.getElementById("howto-heading").textContent === "How to play" && document.getElementById("howto-go").textContent === "Got it"));
    check("…with all five steps", await page.evaluate(() => document.querySelectorAll("#howto-body .ht-step").length) === 5);
    await page.keyboard.press("Escape");
    check("Escape closes it", !(await isOpen(page, "howto-overlay")));
    check("no page errors", errors.length === 0, errors.join("\n"));
    await ctx.close();

    // Behind on the news and owed the opening screen: that first, then the rest.
    const old = await open({ ufc_name: "🥊 Andy" });
    await old.page.evaluate(() => { window._ldLive = () => false; });
    await old.page.waitForFunction(() => document.getElementById("landing").classList.contains("open"), null, { timeout: 12000 }).catch(() => {});
    await old.page.waitForTimeout(300);
    await old.page.evaluate(() => window.ldGo("look"));
    await old.page.waitForFunction(() => document.getElementById("wn-overlay").classList.contains("open"), null, { timeout: 12000 }).catch(() => {});
    check("a phone that already had the app still gets What's New, without the opening screen in it", await isOpen(old.page, "wn-overlay") && !(await isOpen(old.page, "landing")) && !(await isOpen(old.page, "howto-overlay")) && !/big red button/i.test(await old.page.textContent("#wn-list")));
    await old.ctx.close();
  } finally { await browser.close(); server.close(); }
}

if (failures) { console.error(`\ncheck:howto: ${failures} failure(s).`); process.exit(1); }
console.log("\ncheck:howto: a new player gets the game explained, by the rules that score it.");
