// check:boot: the loading screen, the first thing on every open.
//
// It covers the whole app before the app has run, so the one thing it must
// never do is stay. Held here:
//   1. it is up from the page's first few KB, in the player's theme, with
//      nothing to download, and is gone once the cards are drawn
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
check("it is all in the page's first 40 KB, ahead of the app's CSS and scripts", end > 0 && end < 40e3 && !/<script[^>]+src=|<link[^>]+stylesheet/.test(top) && top.indexOf('<style id="fonts">') < 0, String(end));
check("nothing in it to download", !/url\(|src="(?!data:)/.test(top.slice(top.indexOf('id="boot-css"')).replace(/\(new Image\(\)\)\.src="[^"]+"/, "")));
check("no promotion's name on it", !/\bUFC\b|ESPN|Octagon/i.test(top.slice(top.indexOf('<div id="boot">')).replace(/base64,[^"]+/g, "")));
{
  const want = [...html.matchAll(/<script src="((?:data|fighter-stats|scoring|kernel)\.js[^"]*)"/g)].map((m) => m[1]);
  const got = [...html.matchAll(/<link rel="preload" href="([^"]+)" as="script">/g)].map((m) => m[1]);
  check("the app's scripts are asked for at once, at the same addresses they run from", want.length === 4 && want.join() === got.join(), JSON.stringify([want, got]));
}
{
  // Its colours are the opening screen's, so one can become the other.
  const boot = (t) => new RegExp(t ? `data-boot="${t}"\\] #boot\\{--a:([\\d,]+)` : "#boot\\{--a:([\\d,]+)").exec(html)?.[1];
  const land = (t) => new RegExp(t ? `data-theme="${t}"\\] #landing\\{--ld-a:([\\d,]+)` : "\\n#landing\\{--ld-a:([\\d,]+)").exec(html)?.[1];
  const off = ["", "silver", "fire", "usa", "neon", "noche"].filter((t) => !boot(t) || boot(t) !== land(t));
  check("each theme's light is the opening screen's", off.length === 0, off.join());
}

let chromium = null;
try { ({ chromium } = await import("playwright")); } catch { /* below */ }
if (!chromium) { console.error("  ✗ Playwright not installed (npm install)"); process.exit(1); }
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".json": "application/json", ".png": "image/png", ".webp": "image/webp", ".woff2": "font/woff2" };
let hang = () => false, waiting = [];             // which requests get no answer, and how to let them go
const server = createServer(async (req, res) => {
  let p = decodeURIComponent(req.url.split("?")[0]); if (p === "/") p = "/index.html";
  const file = join(ROOT, p);
  if (!file.startsWith(ROOT) || !existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  if (hang(p)) await new Promise((go) => waiting.push(go));
  res.writeHead(200, { "content-type": TYPES[extname(file)] || "application/octet-stream" }); res.end(readFileSync(file));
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
  for (const still of [false, true]) {
    const { ctx, page, errors } = await start(HOME, { still });
    await page.goto(base + "/", { waitUntil: "load" });
    check(`it is gone once the cards are drawn${still ? ", at once with motion turned off" : ""}`, (still ? await page.evaluate(() => !document.getElementById("boot")) : await down(page, 3000)) && await page.evaluate(() => document.getElementById("app").childElementCount > 0 && !document.documentElement.classList.contains("booting")) && errors.length === 0, errors.join("\n"));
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
    const ok = await down(again, 9000), took = Date.now() - t;
    check(`a line that never answers: the saved cards are up in ${(took / 1000).toFixed(1)} s`, ok && took < 7000 && await again.evaluate(() => document.getElementById("app").childElementCount > 0));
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
    check("a new phone goes from it straight into the opening screen, and never sees the page between", await page.waitForFunction(() => document.getElementById("landing").classList.contains("open") && !document.getElementById("boot"), null, { timeout: 9000 }).then(() => true, () => false) && await page.evaluate(() => window.__home === 0 && _ld.landed === true));
    await ctx.close();
  }
  {
    const { ctx, page, errors } = await start({ ...HOME, ufc_whatsnew_seen: "2026-12-26-opening-screen" });
    await page.addInitScript(() => addEventListener("DOMContentLoaded", () => { window._ldLive = () => false; }, true));
    await page.goto(base + "/", { waitUntil: "load" });
    check("so does someone who already plays, their once", await page.waitForFunction(() => document.getElementById("landing").classList.contains("open") && !document.getElementById("boot"), null, { timeout: 9000 }).then(() => true, () => false) && await page.evaluate(() => _ld.landed === true) && errors.length === 0, errors.join("\n"));
    await ctx.close();
  }
  {
    const { ctx, page } = await start(null); await page.goto(base + "/?join=ABCD2345", { waitUntil: "load" });
    check("an invite link: it lifts, and the opening screen stays out of the way", await down(page, 1500) && await page.evaluate(() => !document.getElementById("landing").classList.contains("open")));
    await ctx.close();
  }
} catch (e) { failures++; console.error("  ✗ stopped: " + e.message.split("\n").slice(0, 5).join(" ")); } finally { letGo(); await browser.close(); server.close(); }

if (failures) { console.error(`\ncheck:boot: ${failures} failure(s).`); process.exit(1); }
console.log("\ncheck:boot: up at once, gone the moment there's something to see, and never stuck.");
