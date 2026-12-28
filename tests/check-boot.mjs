// check:boot: the loading screen, the first thing on every open.
//
// It covers the whole app before the app has run, so the one thing it must
// never do is stay. Held here:
//   1. it is up from the page's first few KB, in the player's theme, with
//      nothing to download; the app's icon and name, then the button for one
//      full pulse, then it fades over a page that has stopped moving. A tap
//      skips it. A link, the same visit loading again and motion turned off get
//      a short fade, no name and no wait
//   2. on a line that hangs it says so and offers Try again, still lifts by
//      itself if the rest turns up, and a phone that has the app saved opens it
//      from there (sw.js)
//   3. offline with nothing saved it says that, and keeps what is saved
//   4. it turns into the opening screen for whoever is owed one, and stays out
//      of the way of a link
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync } from "node:fs";
import { join, dirname, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { launchChromium } from "./lib/browser.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(join(ROOT, "index.html"), "utf8");
let failures = 0;
const check = (name, cond, extra = "") => cond ? console.log("  ✓ " + name) : (failures++, console.error("  ✗ " + name + (extra ? "\n      " + extra : "")));

const end = html.indexOf("<!-- boot:end -->"), top = html.slice(0, end);
check("it is all in the page's first 56 KB, ahead of the app's CSS and scripts", end > 0 && end < 56e3 && !/<script[^>]+src=|<link[^>]+stylesheet/.test(top) && top.indexOf('<style id="fonts">') < 0, String(end));
check("nothing in it to download", !/url\((?!data:)|src="(?!data:)/.test(top.slice(top.indexOf('id="boot-css"')).replace(/\(new Image\(\)\)\.src="[^"]+"/, "")));
check("no promotion's name on it", !/\bUFC\b|ESPN|Octagon/i.test(top.slice(top.indexOf('<div id="boot">')).replace(/base64,[^"]+/g, "")));
{
  const want = [...html.matchAll(/<script src="((?:data|fighter-stats|spoiler|scoring|kernel)\.js[^"]*)"/g)].map((m) => m[1]);
  const got = [...html.matchAll(/<link rel="preload" href="([^"]+)" as="script">/g)].map((m) => m[1]);
  check("the app's scripts are asked for at once, at the same addresses they run from", want.length === 5 && want.join() === got.join(), JSON.stringify([want, got]));
}
{
  // Its colours are the opening screen's, so one can become the other.
  const boot = (t) => new RegExp(t ? `data-boot="${t}"\\] #boot\\{--a:([\\d,]+)` : "#boot\\{--a:([\\d,]+)").exec(html)?.[1];
  const land = (t) => new RegExp(t ? `data-theme="${t}"\\] #landing\\{--ld-a:([\\d,]+)` : "\\n#landing\\{--ld-a:([\\d,]+)").exec(html)?.[1];
  const off = ["", "silver", "fire", "usa", "neon", "noche"].filter((t) => !boot(t) || boot(t) !== land(t));
  check("each theme's light is the opening screen's", off.length === 0, off.join());
  // Its button is the theme's own accent: the same as every other button's.
  const css = (re) => re.exec(html)?.[1]?.trim(), rgb = (h) => h?.match(/\w\w/g).map((x) => parseInt(x, 16)).join();
  const wrong = ["", "silver", "fire", "usa", "neon", "noche"].filter((t) => {
    const b = t ? `data-boot="${t}"\\] #boot\\{--bt:` : "\\n#boot\\{--bt:", a = t ? `\\nbody\\[data-theme="${t}"\\]\\{\\s*--bg:[^}]*` : ":root\\{[^}]*";
    const one = (v, k, d) => (css(new RegExp(b + (k ? "[^}]*--bk:" : "") + "(#\\w+)")) || d) === (css(new RegExp(a + `--${v}:(#\\w+)`)) || (k ? "#fff" : "?"));
    return !one("red") || !one("on-accent", true, "#fff");
  });
  check("each theme's button is that theme's accent, its words too", wrong.length === 0, wrong.join());
  const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].filter((m) => {
    const s = new RegExp(`data-season="${m}"\\]\\{[^}]*--se-accent:#(\\w{6});--se-accent2:#(\\w{6})`).exec(html), b = new RegExp(`data-month="${m}"\\]\\{--sr:([\\d,]+);--sh:([\\d,]+)\\}`).exec(html);
    return !s || !b || rgb(s[1]) !== b[1] || rgb(s[2]) !== b[2];
  });
  check("each month's too", months.length === 0, months.join());
}

let chromium = null;
try { ({ chromium } = await import("playwright")); } catch { /* below */ }
if (!chromium) { console.error("  ✗ Playwright not installed (npm install)"); process.exit(1); }
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".json": "application/json", ".png": "image/png", ".webp": "image/webp", ".woff2": "font/woff2" };
let stamp = Date.now() - 3600e3;                   // when this "deploy" went out, as Pages says it
const override = new Map();
let hang = () => false, waiting = [];             // which requests get no answer, and how to let them go
const server = createServer(async (req, res) => {
  let p = decodeURIComponent(req.url.split("?")[0]); if (p === "/") p = "/index.html";
  const file = join(ROOT, p);
  if (!file.startsWith(ROOT) || !existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  if (hang(p)) await new Promise((go) => waiting.push(go));
  res.writeHead(200, { "content-type": TYPES[extname(file)] || "application/octet-stream", "last-modified": new Date(stamp).toUTCString() }); res.end(override.get(p) ?? readFileSync(file));
});
const letGo = () => { hang = () => false; waiting.splice(0).forEach((go) => go()); };
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await launchChromium(chromium);
const HOME = { ufc_name: "🥊 Andy", ufc_whatsnew_seen: "9999" };
const start = async (seed, { sw = "block", still = false } = {}) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: sw, reducedMotion: still ? "reduce" : "no-preference" });
  const page = await ctx.newPage(), errors = []; page.on("pageerror", (e) => errors.push(e.message));
  if (seed) await page.addInitScript((s) => { for (const k in s) if (localStorage.getItem(k) === null) localStorage.setItem(k, s[k]); }, seed);
  return { ctx, page, errors };
};
const up = (page) => page.evaluate(() => { const b = document.getElementById("boot"); return !!b && getComputedStyle(b).display !== "none" && document.elementFromPoint(innerWidth / 2, 20)?.closest("#boot") === b; });
const down = (page, ms = 4000) => page.waitForFunction(() => !document.getElementById("boot"), null, { timeout: ms }).then(() => true, () => false);
try {
  // How long it stood, and what the page did under it once it began to go.
  const watch = (page) => page.addInitScript(() => {
    const w = window.__w = { shown: 0, bye: 0, gone: 0, sight: [], fade: [], see: [] };
    // How much of each part can be seen: its opacity, less if it is turned edge-on or not there.
    const seen = (id) => { let e = document.getElementById(id), o = 1; if (!e || !e.getClientRects().length) return 0; const r = e.getBoundingClientRect(); if (r.width < e.offsetWidth * .1) return 0; for (; e && e.id !== "boot"; e = e.parentElement) o *= +getComputedStyle(e).opacity; return o; };
    const look = () => {
      const b = document.getElementById("boot"), t = performance.now();
      if (b && !w.shown) w.shown = t;
      if (b && !w.bye) w.see.push({ t: Math.round(t - w.shown), icon: seen("boot-k"), name: seen("boot-l"), btn: seen("boot-p") });
      if (b && b.classList.contains("bye")) { if (!w.bye) w.bye = t; w.sight.push(document.documentElement.scrollHeight + "/" + document.getElementById("app").getBoundingClientRect().top); w.fade.push(+getComputedStyle(b).opacity); }
      if (!b && w.shown && !w.gone) w.gone = t;
      requestAnimationFrame(look);
    }; requestAnimationFrame(look);
  });
  const timed = async (seed, o = {}) => { const s = await start(seed, o); await watch(s.page); await s.page.goto(base + "/" + (o.q || ""), { waitUntil: "load" }); await down(s.page, 6000); await s.page.waitForTimeout(60); return { ...s, w: await s.page.evaluate(() => { const w = window.__w; return { held: Math.round(w.bye - w.shown), fade: Math.round(w.gone - w.bye), steps: w.fade, see: w.see, sights: [...new Set(w.sight)] }; }) }; };
  {
    const { ctx, page, w } = await timed(HOME);
    check(`a fast open: the name and one full pulse of the button (${w.held} ms), then it fades (${w.fade} ms)`, w.held >= 4000 && w.held < 6000 && w.fade > 350, JSON.stringify(w));
    const at = (from, to) => w.see.filter((x) => x.t >= from && x.t < to);
    check("…the icon and name have the screen for two seconds, the button none of it yet", at(1200, 2300).length > 3 && at(1200, 2300).every((x) => x.icon > .99 && x.name > .99 && x.btn < .01), JSON.stringify(at(1200, 2300).slice(0, 3)));
    check("…then the button has it, with nothing left of them", at(3900, 4200).length > 1 && at(3900, 4200).every((x) => x.btn > .99 && x.name < .01 && x.icon < .02), JSON.stringify(at(3900, 4200).slice(0, 3)));
    check("…smoothly, never back up, over cards that have stopped moving", w.sights.length === 1 && w.steps.some((x) => x > .2 && x < .8) && w.steps.every((x, i) => !i || x <= w.steps[i - 1] + .01), JSON.stringify(w));
    await page.reload({ waitUntil: "load" }); await down(page); await page.waitForTimeout(60);
    const again = await page.evaluate(() => Math.round(window.__w.bye - window.__w.shown));
    check(`the same visit loading again doesn't wait for it (${again} ms)`, again < 1600 && await page.evaluate(() => _bootQuick && !document.documentElement.classList.contains("nm")), String(again));
    await ctx.close();
  }
  for (const [what, o] of [["a link", { q: "?event=2027-01-16" }], ["an invite", { q: "?join=ABCD2345" }], ["a tapped notification", { q: "?inbox=1" }], ["motion turned off", { still: true }]]) {
    const { ctx, page, w } = await timed(HOME, o);
    check(`${what}: a short fade, no wait (${w.held} ms)`, w.held < 1600 && w.fade < 500 && !w.see.some((x) => x.name > 0) && (await page.evaluate(() => _bootQuick)), JSON.stringify(w));
    await ctx.close();
  }
  for (const ready of [true, false]) {
    const { ctx, page } = await start(HOME); if (!ready) hang = (p) => p === "/data.js";
    page.goto(base + "/").catch(() => {}); await page.waitForSelector("#boot-m", { state: "attached" });
    if (ready) await page.waitForFunction(() => typeof _bootGoing !== "undefined" && _bootGoing, null, { timeout: 9000 });
    const t = Date.now(); await page.mouse.click(195, 300);
    if (ready) check(`a tap goes straight to the cards, and only that (${Date.now() - t} ms)`, await down(page, 1500) && await page.evaluate(() => !document.querySelector(".open:not(#app *)") && scrollY === 0));
    else { await page.waitForTimeout(120); check("a tap before the cards are in: the button, waiting", await up(page) && await page.evaluate(() => getComputedStyle(document.getElementById("boot-n")).display === "none" && getComputedStyle(document.getElementById("boot-b")).opacity === "1" && !document.getElementById("boot").hasAttribute("role"))); letGo(); check("…and no wait once they are", await down(page, 4000)); }
    await ctx.close();
  }
  {
    // What's New is due: it waits for the opening to finish, and so does a message.
    const { ctx, page } = await start({ ...HOME, ufc_whatsnew_seen: "2026-12-28-year-in-pictures" });
    await page.addInitScript(() => { window.__over = 0; const look = () => { const b = document.getElementById("boot"); if (b && !b.classList.contains("bye") && document.querySelector(".toast.show,#wn-overlay.open")) window.__over++; requestAnimationFrame(look); }; requestAnimationFrame(look); });
    await page.goto(base + "/", { waitUntil: "load" }); await page.evaluate(() => toast("Hello"));
    const gone = await down(page, 9000), said = await page.waitForFunction(() => document.querySelector(".toast.show")?.textContent === "Hello", null, { timeout: 2000 }).then(() => true, () => false);
    check("nothing opens or speaks over it; a message waits its turn", gone && said && await page.waitForFunction(() => document.querySelector("#wn-overlay.open"), null, { timeout: 3000 }).then(() => true, () => false) && await page.evaluate(() => window.__over === 0));
    await ctx.close();
  }
  {
    const { ctx, page } = await start({ ...HOME, ufc_theme: "silver" });
    await page.addInitScript(() => { window.__bar = new Set(); const look = () => { const b = document.getElementById("boot"), m = document.querySelector('meta[name="theme-color"]'); if (b && !b.classList.contains("bye") && m) window.__bar.add(m.content); requestAnimationFrame(look); }; requestAnimationFrame(look); });
    await page.goto(base + "/", { waitUntil: "load" }); await down(page, 6000);
    const bar = await page.evaluate(() => [[...window.__bar].join(), document.querySelector('meta[name="theme-color"]').content]);
    check("the strip above it stays dark until it goes, then takes the theme's colour", bar[0] === "#07070a" && bar[1] === "#c4cdd5", bar.join());
    await ctx.close();
  }
  for (const [what, later] of [["the page is already the new one: no reload", false], ["the page is an old copy: it reloads", true]]) {
    // Under load Chrome sometimes leaves a new worker waiting behind an old one it
    // still counts as busy; that update lands on the next open. Its timing, not
    // ours, so the reload gets three goes. A reload that shouldn't be gets none.
    let ok = false, said = "";
    for (let go = 0; go < (later ? 3 : 1) && !ok; go++) {
      // A deploy: a new sw.js, met on the next open.
      const { ctx, page } = await start(HOME, { sw: "allow" }); await page.goto(base + "/", { waitUntil: "load" });
      await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 20000 }); await page.close();
      const next = await ctx.newPage(); let loads = 0; next.on("load", () => loads++);
      const deploy = () => { stamp += 60e3; override.set("/sw.js", readFileSync(join(ROOT, "sw.js"), "utf8").replace(/SW_VERSION="[^"]+"/, 'SW_VERSION="2099-01-01-1"')); };
      if (!later) deploy();
      await next.goto(base + "/", { waitUntil: "load" }); if (later) { await next.waitForTimeout(2500); deploy(); }   // Chrome holds a new worker back while the old one is still answering
      // Asked until it lands: an update already under way when the deploy happens answers for the old one.
      for (let i = 0; i < 25; i++) {
        if (await next.evaluate(async () => { if ((await caches.keys()).some((k) => k.startsWith("ufc-2099"))) return true; const r = await navigator.serviceWorker.getRegistration(); if (r) await r.update(); return false; }).catch(() => false)) break;
        await new Promise((r) => setTimeout(r, 300));
      }
      await next.waitForFunction(async () => (await caches.keys()).join().includes("ufc-2099") && !(await caches.keys()).some((k) => /^ufc-202/.test(k)), null, { timeout: 15000 }).catch(() => {});
      for (let i = 0; i < 40 && loads < (later ? 2 : 9) && (later || i < 10); i++) await new Promise((r) => setTimeout(r, 200));
      await next.waitForLoadState("load");
      ok = loads === (later ? 2 : 1) && await next.evaluate(() => ![...document.body.children].some((e) => /^Update ready/.test(e.textContent))); said = "loads " + loads;
      override.clear(); await ctx.close();
    }
    check("an update arrives and " + what, ok, said);
  }
  for (const still of [false, true]) {
    const { ctx, page, errors } = await start(HOME, { still });
    await page.goto(base + "/", { waitUntil: "load" });
    check(`it is gone once the cards are drawn${still ? ", with motion turned off too" : ""}`, await down(page, 5000) && await page.evaluate(() => document.getElementById("app").childElementCount > 0 && !document.documentElement.classList.contains("booting")) && errors.length === 0, errors.join("\n"));
    await ctx.close();
  }
  {
    const { ctx, page } = await start({ ...HOME, ufc_theme: "silver" }); hang = (p) => p === "/data.js";
    page.goto(base + "/").catch(() => {}); await page.waitForSelector("#boot-m", { state: "attached" }); await page.waitForTimeout(400);
    check("while the cards are on their way it covers the page, in the player's theme", await up(page) && await page.evaluate(() => getComputedStyle(document.getElementById("boot")).getPropertyValue("--a").trim() === "70,160,255"));
    check("…without a word of worry yet, and its button is a picture, not a control", await page.evaluate(() => getComputedStyle(document.getElementById("boot-m")).visibility === "hidden"));
    await page.waitForFunction(() => document.getElementById("boot").classList.contains("slow"), null, { timeout: 9000 }).catch(() => {});
    const m = await page.evaluate(() => { const b = document.querySelector("#boot-m button").getBoundingClientRect(), p = document.getElementById("boot-p").getBoundingClientRect(), t = document.getElementById("boot-t").getBoundingClientRect(); return { say: document.getElementById("boot-t").textContent, big: b.height >= 44, on: b.bottom < innerHeight, clear: t.top >= p.bottom - 4, hit: document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)?.tagName }; });
    check("a line that hangs: it says so, with Try again under the button", /Slow connection/.test(m.say) && m.big && m.on && m.clear && m.hit === "BUTTON", JSON.stringify(m));
    letGo();
    check("…and still lifts by itself when the rest turns up", await down(page, 8000) && await page.evaluate(() => document.getElementById("app").childElementCount > 0));
    await ctx.close();
  }
  {
    // The app is saved on the phone; the line answers nothing at all.
    const { ctx, page } = await start(HOME, { sw: "allow" });
    await page.goto(base + "/", { waitUntil: "load" });
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 20000 }).catch(() => {});
    await page.waitForFunction(async () => { const k = (await caches.keys()).filter((x) => x.startsWith("ufc-2")); if (!k.length) return false; const c = await caches.open(k[0]); return !!(await c.match("./")) && !!(await c.match("./data.js")) && !!(await c.match("./fighter-stats.js")) && (await c.keys()).some((r) => /scoring\.js/.test(r.url)) && (await c.keys()).some((r) => /kernel\.js/.test(r.url)); }, null, { timeout: 20000 }).catch(() => {});
    await page.close(); hang = () => true;
    const again = await ctx.newPage(), t = Date.now(); await again.goto(base + "/", { waitUntil: "domcontentloaded", timeout: 20000 }).catch(() => {});
    const ok = await down(again, 11000), took = Date.now() - t;
    check(`a line that never answers: the saved cards are up in ${(took / 1000).toFixed(1)} s`, ok && took < 9500 && await again.evaluate(() => document.getElementById("app").childElementCount > 0));
    letGo(); await ctx.close();
  }
  {
    const { ctx, page } = await start(HOME); await page.route("**/data.js", (r) => r.abort());
    await page.addInitScript(() => Object.defineProperty(navigator, "onLine", { get: () => false }));
    await page.addInitScript(() => { window.__reloads = +(sessionStorage.getItem("n") || 0); sessionStorage.setItem("n", window.__reloads + 1); });
    await page.goto(base + "/", { waitUntil: "load" }); await page.waitForTimeout(3600);
    const s = await page.evaluate(() => ({ say: document.getElementById("boot-t")?.textContent, slow: document.getElementById("boot")?.classList.contains("slow"), n: window.__reloads }));
    check("offline with no cards saved: it says so and stays, without clearing what is saved", s.slow && /offline/.test(s.say) && s.n === 0, JSON.stringify(s));
    await ctx.close();
  }
  {
    const { ctx, page } = await start(null);
    await page.addInitScript(() => { window.__home = 0; const look = () => { const b = document.getElementById("boot"), l = document.getElementById("landing"), a = document.getElementById("app"); if (a && a.childElementCount && (!b || b.classList.contains("bye")) && !(l && l.classList.contains("open"))) window.__home++; requestAnimationFrame(look); }; requestAnimationFrame(look); });
    await page.goto(base + "/", { waitUntil: "load" });
    check("a new phone goes from it straight into the opening screen, and never sees the page between", await page.waitForFunction(() => document.getElementById("landing").classList.contains("open") && !document.getElementById("boot"), null, { timeout: 25000 }).then(() => true, () => false) && await page.evaluate(() => window.__home === 0 && _ld.landed === true));
    await ctx.close();
  }
  {
    const { ctx, page, errors } = await start({ ...HOME, ufc_whatsnew_seen: "2026-12-26-opening-screen" });
    await page.addInitScript(() => addEventListener("DOMContentLoaded", () => { window._ldLive = () => false; }, true));
    await page.goto(base + "/", { waitUntil: "load" });
    check("so does someone who already plays, their once", await page.waitForFunction(() => document.getElementById("landing").classList.contains("open") && !document.getElementById("boot"), null, { timeout: 25000 }).then(() => true, () => false) && await page.evaluate(() => _ld.landed === true) && errors.length === 0, errors.join("\n"));
    await ctx.close();
  }
  {
    const { ctx, page } = await start(null); await page.goto(base + "/?join=ABCD2345", { waitUntil: "load" });
    check("an invite link: it lifts, and the opening screen stays out of the way", await down(page, 3000) && await page.evaluate(() => !document.getElementById("landing").classList.contains("open")));
    await ctx.close();
  }
} catch (e) { failures++; console.error("  ✗ stopped: " + e.message.split("\n").slice(0, 5).join(" ")); } finally { letGo(); await browser.close(); server.close(); }

if (failures) { console.error(`\ncheck:boot: ${failures} failure(s).`); process.exit(1); }
console.log("\ncheck:boot: up at once, gone the moment there's something to see, and never stuck.");
