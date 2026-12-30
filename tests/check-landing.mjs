// check:landing: the opening screen, the first thing a new player ever sees.
//
// It covers the whole app, on every new phone and in App Review's hands, so
// what matters is less the show than the way past it. Held here:
//   1. a new phone opens on it (from the loading screen, check:boot) until they
//      choose, unless they came by an invite link. People who already play get it once, on a plain
//      open, and never in the way of what they came for
//   2. every button on it works, fits and is thumb-sized, down to the smallest
//      iPhone and on its side, with or without the art
//   3. nothing moves when the phone asks for less motion, and nothing keeps
//      running or holding memory once it's closed
//   4. a replay changes nothing, and only this screen downloads its art
import { readFileSync, existsSync, statSync } from "node:fs";
import { join, dirname, extname } from "node:path";
import { fileURLToPath } from "node:url";
import http from "node:http";
import { launchChromium } from "./lib/browser.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(join(ROOT, "index.html"), "utf8");
let failures = 0;
const check = (name, cond, extra = "") => cond ? console.log("  ✓ " + name) : (failures++, console.error("  ✗ " + name + (extra ? "\n      " + extra : "")));

const markup = html.slice(html.indexOf("<!-- landing:start"), html.indexOf("<!-- landing:end -->"));
check("no promotion's or broadcaster's name on it, and no betting", !/\bUFC\b|ESPN|Octagon|PFL|RIZIN|\bbets?\b|wager|odds|\$\d/i.test(markup.replace(/<!--[\s\S]*?-->/, "")));
const art = join(ROOT, "landing/stickers-2.webp");
check("its art is one file, under 260 KB, and ships with the site", existsSync(art) && statSync(art).size < 260e3 && /"landing"/.test(readFileSync(join(ROOT, "scripts/site_files.py"), "utf8")));
check("installing the app doesn't download it", !/landing/.test(readFileSync(join(ROOT, "sw.js"), "utf8")));

let chromium = null;
try { ({ chromium } = await import("playwright")); } catch { /* below */ }
if (!chromium) { console.error("  ✗ Playwright not installed (npm install)"); process.exit(1); }
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".png": "image/png", ".webp": "image/webp", ".woff2": "font/woff2" };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split("?")[0]); if (p === "/") p = "/index.html";
  const file = join(ROOT, p);
  if (!file.startsWith(ROOT) || !existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": TYPES[extname(file)] || "application/octet-stream" }); res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await launchChromium(chromium);
const open = async ({ seed = null, q = "", w = 390, h = 844, still = true, noArt = false, go = true } = {}) => {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, serviceWorkers: "block", reducedMotion: still ? "reduce" : "no-preference" });
  const page = await ctx.newPage(), errors = [], art = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => { if (/landing\//.test(r.url())) art.push(r.url()); });
  await page.route((u) => !u.href.startsWith(base) || (noArt && /landing\//.test(u.href)), (r) => r.abort());
  if (seed) await page.addInitScript((s) => { if (!sessionStorage.getItem("seeded")) { sessionStorage.setItem("seeded", "1"); for (const k in s) localStorage.setItem(k, s[k]); } }, seed);
  if (go) await page.goto(base + "/index.html" + q, { waitUntil: "load", timeout: 20000 });
  return { ctx, page, errors, art };
};
const isOpen = (page, id) => page.evaluate((i) => document.getElementById(i).classList.contains("open"), id);
const gone = (page) => page.waitForFunction(() => getComputedStyle(document.getElementById("landing")).display === "none", null, { timeout: 4000 }).then(() => true, () => false);
const btn = (page, name) => page.getByRole("button", { name, exact: true });
try {
  // 1. Who sees it.
  {
    const { ctx, page, errors, art } = await open();
    check("a new phone opens on it, and its loading screen is out of the way", await page.evaluate(() => _ldShown && !document.getElementById("boot")) && await isOpen(page, "landing"));
    await page.waitForTimeout(1600);
    check("…with no other sheet on top or underneath", (await page.evaluate(() => _escClosers.map((x) => x[0]).filter(_isOpen))).join() === "landing");
    const said = await page.evaluate(() => ({ h: [...document.querySelectorAll("#ld-h .ld-l")].map((l) => { const c = l.cloneNode(true); c.querySelectorAll("[aria-hidden]").forEach((e) => e.remove()); return c.textContent.trim(); }), inside: document.getElementById("landing").contains(document.activeElement) }));
    check("a screen reader hears the three steps, without the crossed-out word, and is on the screen", said.h.join(". ") === "Pick the fights. Call the finish. Own the group chat" && said.inside, JSON.stringify(said));
    await page.reload({ waitUntil: "load" });
    check("a reload before choosing brings it back", await isOpen(page, "landing"));
    await btn(page, "Look around first").click();
    check("Look around first goes home, with the first things to do", await gone(page) && await page.evaluate(() => !document.getElementById("startCard").hidden && document.body.style.position !== "fixed"));
    check("closed, it keeps nothing: no loop, no picture, no big canvas", await page.evaluate(() => _ld === null && _ldImg === null && ["ld-cv", "ld-bg", "ld-tw"].every((i) => document.getElementById(i).width === 1)));
    await page.reload({ waitUntil: "load" }); await page.waitForTimeout(1800); art.length = 0;
    await page.reload({ waitUntil: "load" }); await page.waitForTimeout(1800);
    check("the next open goes straight home, and doesn't download the art", !(await isOpen(page, "landing")) && await gone(page) && art.length === 0, art.join());
    check("no page errors", errors.length === 0, errors.join("\n"));
    await ctx.close();
  }
  for (const [what, o] of [["a phone that is up to date", { seed: { ufc_name: "🥊 Andy", ufc_whatsnew_seen: "9999" } }], ["someone who tapped an invite link", { q: "?join=ABCD2345" }]]) {
    const { ctx, page, art } = await open(o);
    check(what + " never sees it flash", await page.evaluate(() => !_ldShown) && !(await isOpen(page, "landing")) && art.length === 0);
    await ctx.close();
  }

  // 1b. Once, for people who already play.
  const OLD = { ufc_name: "🥊 Andy", ufc_whatsnew_seen: "2026-12-26-opening-screen" };
  // Tonight's real card can't decide it: the check says whether one is live.
  // Nor can news added since, which rightly follows the screen.
  const quiet = (page, live = false) => page.addInitScript((l) => { addEventListener("DOMContentLoaded", () => { window._ldLive = () => l; while (!WHATS_NEW[WHATS_NEW.length - 1].landing) WHATS_NEW.pop(); }, true); }, live);
  const once = async (o = {}, live = false) => {
    const r = await open({ seed: { ...OLD, ...o.seed }, q: o.q || "", go: false, still: o.still !== false });
    await quiet(r.page, live); if (o.before) await o.before(r.page);
    await r.page.goto(base + "/index.html" + (o.q || ""), { waitUntil: "load" }); await r.page.waitForTimeout(1700); return r;
  };
  {
    const { ctx, page, errors } = await once();
    check("someone who already plays gets it once", await isOpen(page, "landing"));
    check("…with a way past it instead of the beginner's words", await btn(page, "Skip").count() === 1 && await btn(page, "Look around first").count() === 0);
    await btn(page, "Skip").click();
    check("…one tap and it's gone, with no popup behind it and no beginner's list", await gone(page) && (await page.waitForTimeout(2200), !(await isOpen(page, "wn-overlay"))) && await page.evaluate(() => document.getElementById("startCard").hidden));
    await page.reload({ waitUntil: "load" }); await page.waitForTimeout(1700);
    check("…and never again", !(await isOpen(page, "landing")) && !(await isOpen(page, "wn-overlay")) && errors.length === 0, errors.join("\n"));
    await ctx.close();
  }
  {
    const wn = (page) => page.waitForFunction(() => document.getElementById("wn-overlay").classList.contains("open"), null, { timeout: 6000 }).then(() => true, () => false);
    const { ctx, page } = await once({ seed: { ufc_whatsnew_seen: "2026-12-23-zz" } }); await btn(page, "Skip").click();
    const said = await wn(page) && await page.textContent("#wn-list");
    check("the other news they missed comes after it, once", !!said && !/big red button/i.test(said));
    // A notification can take the popup's place, or the app can be shut on it.
    await page.reload({ waitUntil: "load" });
    check("…and again until they've closed it", await wn(page));
    await page.evaluate(() => closeWhatsNew()); await page.reload({ waitUntil: "load" }); await page.waitForTimeout(1800);
    check("…then not", !(await isOpen(page, "wn-overlay")) && !(await isOpen(page, "landing")));
    await ctx.close();
  }
  for (const [what, o, live] of [["a card is live", {}, true], ["they came by a link", { q: "?event=2027-01-16" }], ["they came by an invite", { q: "?join=ABCD2345" }],
    ["they tapped a notification", { q: "?inbox=1" }]]) {
    const { ctx, page } = await once(o, live);
    check(`it waits when ${what}, and is still owed`, !(await isOpen(page, "landing")) && await page.evaluate(() => _ldDue()));
    await ctx.close();
  }
  {
    const { ctx, page } = await once(); await page.evaluate(() => openBot("Home")); await page.waitForTimeout(200);
    check("anything that opens itself goes first: the screen steps aside, still owed", !(await isOpen(page, "landing")) && await isOpen(page, "botModal") && await page.evaluate(() => _ldDue()));
    await ctx.close();
  }
  {
    const { ctx, page } = await once({ before: (p) => p.addInitScript(() => addEventListener("DOMContentLoaded", () => { window._sessEmail = () => "me@example.com"; })) });
    check("signed in: Skip in place of Sign in, and nothing else to read", await page.evaluate(() => document.getElementById("ld-sign").textContent === "Skip" && document.getElementById("ld-alts").hidden));
    const say = await page.evaluate(() => { const ev = currentEvent(Date.now()), f = ev.fights.filter((x) => !boutDecided(x)), out = [_ldNext().say]; preds[pk(ev, f[0])] = f[0].f1; const w = window.fightLocked; window.fightLocked = () => false; out.push(_ldNext().say); f.forEach((x) => { preds[pk(ev, x)] = x.f1; }); out.push(_ldNext().say); window.fightLocked = w; return out.join("|"); });
    check("the main button is what's left to do", say === "Make my first pick|Make my picks|Let's go", say);
    await ctx.close();
  }

  // 2. The ways out.
  // A stranger's main button is a game, or on the day of a card their first pick (check:play-first).
  const hello = async (page) => (await page.evaluate(() => _ldNext().say)) === "Play now" ? "bl-overlay" : "fcg-overlay";
  {
    const { ctx, page } = await open(), want = await hello(page); await page.locator("#ld-go").click();
    check("the main button goes straight in", await isOpen(page, want) && await gone(page) && await isOpen(page, want));
    await ctx.close();
  }
  for (const [name, want] of [["How it works", "howto-overlay"], ["Sign in", "acctBg"]]) {
    const { ctx, page } = await open(); await btn(page, name).click();
    check(`${name} opens the right place`, await isOpen(page, want) && await gone(page) && await isOpen(page, want));
    await ctx.close();
  }
  {
    const { ctx, page } = await open(); await page.waitForTimeout(300); await page.keyboard.press("Escape");
    check("Escape is a way out too", await gone(page));
    await ctx.close();
  }
  for (const [w, h] of [[320, 568], [375, 667], [430, 932], [844, 390], [1280, 800]]) {
    const { ctx, page } = await open({ w, h }); await page.waitForFunction(() => _ldImg !== null);
    const bad = await page.evaluate(() => {
      const b = [...document.querySelectorAll("#landing button")].map((e) => ({ n: e.textContent || e.getAttribute("aria-label"), r: e.getBoundingClientRect(), e })), out = [];
      b.concat({ n: "headline", r: document.getElementById("ld-h").getBoundingClientRect(), e: document.getElementById("ld-h") }).forEach((x) => {
        if (x.r.left < 0 || x.r.top < 0 || x.r.right > innerWidth || x.r.bottom > innerHeight) out.push(x.n + " is off the screen");
        if (x.e.tagName === "BUTTON" && (x.r.height < 44 || x.r.width < 44)) out.push(x.n + " is small");
        const t = document.elementFromPoint(x.r.left + x.r.width / 2, x.r.top + x.r.height / 2); if (!x.e.contains(t)) out.push(x.n + " is covered");
      });
      if (document.documentElement.scrollWidth > innerWidth) out.push("too wide");
      // All the way round the ring: nothing on the button, nothing on "Called it!", nothing cut off.
      const L = _ld, cw = Math.min(L.rx * 2 - L.s * 1.12, (L.ry * 2 - L.s) * 1.5, 220), a = LD_ART.b1, ch = cw * a[3] / a[2];
      let on = 0, mid = 0, cut = 0;
      for (const set of [0, 1]) for (let k = 0; k < 24; k++) { L.set = set; L.spin = k / 24; for (let i = 0; i < L.n; i++) {
        const o = _ldPlace(i, 9), hw = LD_ART[o.n][2] * o.k * .46, hh = LD_ART[o.n][3] * o.k * .46;
        if (o.y + hh > L.by - L.bh * .3 && Math.abs(o.x - L.bx) < hw + L.bw * .1) on++;
        if (Math.abs(o.x - L.bx) < hw + cw * .4 && Math.abs(o.y - L.cy) < hh + ch * .2) mid++;
        if (o.x - hw < -6 || o.x + hw > L.w + 6 || o.y - hh < -6) cut++; } }
      if (on) out.push(on + " stickers on the button's mark"); if (mid) out.push(mid + " stickers over Called it!"); if (cut) out.push(cut + " stickers cut off");
      if (cw < 90) out.push("Called it! is tiny: " + cw);
      return out;
    });
    check(`everything fits and is thumb-sized at ${w}×${h}`, bad.length === 0, bad.join(", "));
    await ctx.close();
  }
  {
    const { ctx, page, errors } = await open({ noArt: true, still: false }); await page.waitForFunction(() => document.getElementById("landing").classList.contains("noart"), null, { timeout: 8000 }).catch(() => {}); await page.waitForTimeout(400);
    check("with no art it still says everything and lets you in", await page.evaluate(() => document.getElementById("landing").classList.contains("noart")) && await page.locator("#ld-go").isVisible());
    const want = await hello(page); await page.locator("#ld-go").click();
    check("…to where it says", await isOpen(page, want) && errors.length === 0, errors.join("\n"));
    await ctx.close();
  }

  // 3. The show, and no show.
  const look = (page) => page.evaluate(() => { const c = document.getElementById("ld-cv"), d = c.getContext("2d").getImageData(0, 0, c.width, Math.floor(c.height * .5)).data; let n = 0; for (let i = 3; i < d.length; i += 16) if (d[i] > 200) n++; return { full: n / (d.length / 16), sig: c.toDataURL().length + c.toDataURL().slice(-400) }; });
  {
    const { ctx, page } = await open(); await page.waitForFunction(() => _ldImg !== null); await page.waitForTimeout(200);
    const a = await look(page); await page.waitForTimeout(700); const b = await look(page);
    await page.evaluate(() => ldPress());
    check("motion turned off: the stickers are out, and nothing moves", a.full > .1 && a.sig === b.sig && await page.evaluate(() => document.getAnimations().filter((x) => x.playState === "running" && document.getElementById("landing").contains(x.effect.target)).length === 0), JSON.stringify([a.full, b.full]));
    await ctx.close();
  }
  {
    const { ctx, page, errors } = await open({ still: false }); await page.waitForFunction(() => _ldImg !== null);
    const run = await page.evaluate(() => {
      cancelAnimationFrame(_ld.raf); const step = (s) => { for (let i = 0; i < s * 60; i++) { _ldTick((_ld.ms || 1000) + 16.7); cancelAnimationFrame(_ld.raf); } };
      const c = document.getElementById("ld-cv"), out = [], n = () => { const y = Math.round(_ld.h * .42 * _ld.dpr), d = c.getContext("2d").getImageData(0, 0, c.width, y).data; let k = 0; for (let i = 3; i < d.length; i += 16) if (d[i] > 200) k++; return k / (d.length / 16); };
      _ld.ms = 1000; _ld.now = 0; step(.4); out.push(n()); step(3); out.push(n()); ldPress(); step(.24); out.push(n()); step(2.5); out.push(n()); return out;
    });
    check("the button lands alone, goes off, and the stickers settle over it", run[0] < .02 && run[1] > .1, run.join());
    check("pressing it pulls them in and sends them out again", run[2] < run[1] / 3 && run[3] > .1, run.join());
    check("no page errors", errors.length === 0, errors.join("\n"));
    await ctx.close();
  }

  {
    const { ctx, page } = await open({ still: false }); await page.waitForFunction(() => _ldImg !== null);
    const lv = await page.evaluate(() => { cancelAnimationFrame(_ld.raf); let ms = 1000; _ld.ms = ms; _ld.lv = _ld.f = _ld.fn = _ld.sum = 0; /* frames already drawn don't count */ const go = (n, gap) => { for (let i = 0; i < n; i++) { if (_ld.still) break; _ldTick(ms += gap); cancelAnimationFrame(_ld.raf); } }, out = []; go(3 + 48, 17); /* three to settle, then whole samples of 16 */ out.push(_ld.lv); go(22, 30); out.push(_ld.lv); go(300, 30); out.push(_ld.lv); go(1, 5000); out.push(_ld.lv); go(60, 60); out.push(_ld.lv + ":" + _ld.still); return out; });
    check("a phone that can't keep up steps down by itself, to a still picture at worst", lv.join() === "0,1,2,2,3:true", lv.join());
    check("…with every button still working", await btn(page, "Look around first").click().then(() => gone(page)));
    await ctx.close();
  }

  // 4. Watching it again.
  {
    const { ctx, page } = await open({ q: "?intro", seed: { ufc_name: "🥊 Andy", ufc_whatsnew_seen: "2026-01-01" } });
    check("?intro plays it for anyone", await isOpen(page, "landing"));
    await btn(page, "Skip").click();
    await page.waitForFunction(() => document.getElementById("wn-overlay").classList.contains("open"), null, { timeout: 6000 }).catch(() => {});
    check("…which counts as their once; the other news they missed still comes, and no beginner's list", await gone(page) && await isOpen(page, "wn-overlay") && await page.evaluate(() => !_ldDue() && document.getElementById("startCard").hidden));
    check("search finds it", await page.evaluate(() => searchPlaces("opening", 3)[0].t === "Opening screen"));
    await ctx.close();
  }
} catch (e) { failures++; console.error("  ✗ stopped: " + e.message.split("\n").slice(0, 5).join(" ")); } finally { await browser.close(); server.close(); }

if (failures) { console.error(`\ncheck:landing: ${failures} failure(s).`); process.exit(1); }
console.log("\ncheck:landing: a loud hello, and every way past it works.");
