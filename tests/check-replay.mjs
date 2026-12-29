// check:replay: your night played back, call by call (`// replay:start … :end`),
// and the button it borrows from the loading screen (`// btn-art:start … :end`).
//
// Guards: every call adds what the board gives it and the end is the board's own
// total and place; nothing before the press says how the night went; it only
// takes the recap's place for someone with a night to show and motion on; closed
// early it stays on the home screen and springs nothing else; "Called it!" shows
// only for something called; and it fits a small phone.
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
  res.writeHead(200, { "content-type": TYPES[extname(file)] || "application/octet-stream" }); res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await launchChromium(chromium);

// A finished card of our own, two days back, and what five people had on it.
async function open({ w = 390, h = 844, still = false, calls = 7 } = {}) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, serviceWorkers: "block", reducedMotion: still ? "reduce" : "no-preference" });
  const page = await ctx.newPage(), errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route((u) => !u.href.startsWith(base), (r) => r.abort());
  await page.addInitScript(() => { localStorage.setItem("ufc_whatsnew_seen", "9999"); localStorage.setItem("ufc_wrapped_seen", "9999"); localStorage.setItem("ufc_season_shown", "{}"); });
  await page.goto(base + "/index.html", { waitUntil: "load", timeout: 20000 });
  await page.waitForFunction(() => !document.getElementById("boot"), null, { timeout: 15000 });
  await page.evaluate((calls) => {
    const day = new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10);
    const F = (a, b, winner, method, o1, o2, lbl) => ({ f1: { n: a, r: "1-0-0" }, f2: { n: b, r: "1-0-0" }, wc: "Lightweight", lbl: lbl || "", winner, method, odds: { f1: o1, f2: o2 }, state: "post" });
    const fights = [
      F("Ann Ace", "Bea Bow", "Ann Ace", "KO/TKO", -200, 170, "Main Event"), F("Cat Cole", "Dee Dunn", "Dee Dunn", "Decision (Unanimous)", -300, 260, "Co-Main"),
      F("Eve East", "Fay Ford", "Eve East", "Submission", -150, 130), F("Gia Gold", "Hal Hart", "", "No Contest", -110, -110),
      F("Ivy Inch", "Joy Jett", "Joy Jett", "KO/TKO", -500, 380), F("Kim King", "Lea Lane", "Kim King", "Decision", -120, 100), F("Mia Moon", "Nia Nash", "Nia Nash", "KO/TKO", -250, 210),
    ];
    const ev = { date: day, name: "UFC 999: Ace vs. Bow", fights, time: "8:00 PM" };
    for (let i = EVENTS.length - 1; i >= 0; i--) if (EVENTS[i].date <= day && EVENTS[i].date !== day) EVENTS.splice(i, 1);
    EVENTS.unshift(ev);
    //          main hit+method+lock, dog hit, hit+wrong method, void, miss, hit, locked miss
    const mine = [["Ann Ace", "KO/TKO", 1], ["Dee Dunn", "", 0], ["Eve East", "Dec", 0], ["Gia Gold", "", 0], ["Ivy Inch", "", 0], ["Kim King", "Dec", 0], ["Mia Moon", "KO/TKO", 1]];
    userName = "🥊 Me"; const rows = [];
    const put = (uid, nick, i, p) => rows.push({ user_id: uid, promotion: "ufc", nickname: nick, event_date: day, event_name: ev.name, f1: fights[i].f1.n, f2: fights[i].f2.n, pick: p[0], method: p[1], confidence: p[2], updated_at: day + "T00:00:00Z" });
    mine.slice(0, calls).forEach((p, i) => { const k = pk(ev, fights[i]); preds[k] = p[0]; preds_method[k] = p[1]; preds_conf[k] = p[2]; put(USER_ID || "me", userName, i, p); });
    ["Al", "Bo", "Cy"].forEach((n, j) => fights.forEach((f, i) => put("u" + j, "🐺 " + n, i, [i === 0 ? f.f2.n : j ? f.f1.n : f.winner || f.f1.n, "", 0])));
    window._day = day; window._rows = rows; window._ev = ev;
  }, calls);
  return { ctx, page, errors };
}
const up = (page, id) => page.evaluate((id) => document.getElementById(id).classList.contains("open"), id);
const pop = async (page) => { await page.evaluate(() => checkCardRecap(_rows)); await page.waitForTimeout(150); };
const mid = (page) => page.evaluate(() => document.getElementById("rp-mid").innerText.replace(/\s+/g, " ").trim());
// How it went, in any of the words it could be said in.
const TELLS = /Ace|Bow|Dunn|East|Jett|King|Nash|called it|missed|won|lost|beat|#\d|of 6|pts|points/i;

try {
  {
    const { ctx, page, errors } = await open();
    const sums = await page.evaluate(() => {
      const c = rpCalls(_ev), b = boardStandings(_recapBoardOrder(_rows), { date: _day }).find((u) => u.nickname === userName);
      return { order: c.map((x) => shortNm(x.f.f1.n)), pts: c.map((x) => x.pts), board: userPts(b), parts: c.every((x) => x.pts === (x.hit ? 1 : 0) + x.m + x.dog + x.lock) };
    });
    check("first fight to main event, each worth what the board gives it", sums.order.join() === "Moon,King,Inch,Gold,East,Cole,Ace" && sums.pts.reduce((a, b) => a + b, 0) === sums.board && sums.parts, JSON.stringify(sums));

    const strip = await page.evaluate(() => { rpStripSync(); const b = document.getElementById("rpStrip"); return { on: !b.hidden, t: b.innerText.replace(/\s+/g, " "), h: b.getBoundingClientRect().height, art: [...b.querySelectorAll("img")].every((i) => i.src.startsWith("data:")) }; });
    check("a way in on the home screen, that doesn't say how it went", strip.on && /UFC 999/.test(strip.t) && !TELLS.test(strip.t.replace("UFC 999", "")) && strip.h >= 44, JSON.stringify(strip));
    check("the button is the loading screen's: nothing to download", strip.art);

    await pop(page);
    check("a finished card opens with it, not the recap", await up(page, "rp") && !await up(page, "recap-overlay"));
    const before = await page.evaluate(() => document.getElementById("rp-mid").innerText + " " + document.getElementById("rp-act").innerText);
    check("nothing before the press says how it went", /7 calls on UFC 999/.test(before) && !TELLS.test(before), before);
    check("nothing on it moves on by itself", (await page.waitForTimeout(1600), await page.evaluate(() => document.getElementById("rp").dataset.step)) === "go");
    await page.mouse.click(195, 130);
    check("only the button starts it", await page.evaluate(() => document.getElementById("rp").dataset.step) === "go");

    await page.click("#rp-btn"); await page.waitForTimeout(700);
    const one = await mid(page), bub1 = await page.evaluate(() => document.querySelector("#rp-btn .bb").className);
    check("the first fight comes in: a locked miss takes its point, and no \"Called it!\"", /Nash beat Moon/i.test(one) && /You had Moon/.test(one) && /Lock −1/.test(one) && /\boff\b/.test(bub1), one + " / " + bub1);
    await page.mouse.click(195, 300); await page.waitForTimeout(450);
    const two = await mid(page), bub2 = await page.evaluate(() => document.querySelector("#rp-btn .bb").className);
    check("a tap brings the next: a hit presses the button and adds up", /King beat Lane/i.test(two) && /You called it, decision and all/.test(two) && /Method \+0\.5/.test(two) && /0\.5 points/i.test(two) && /\bgo\b/.test(bub2) && !/\boff\b/.test(bub2), two + " / " + bub2);
    check("…and says who else had it", /\d of 4 had it|All 4 had it/.test(two), two);
    await page.waitForTimeout(1300);
    check("left alone it carries on by itself", /Jett beat Inch/i.test(await mid(page)), await mid(page));
    await page.mouse.click(195, 300); await page.waitForTimeout(60);
    const nc = await mid(page);
    check("a no contest counts for nothing, either way", /No contest/i.test(nc) && /doesn't count/.test(nc) && !/\+1|−1/.test(nc), nc);
    for (let i = 0; i < 3; i++) { await page.mouse.click(195, 300); await page.waitForTimeout(60); }
    const main = await mid(page);
    check("the main event is last, with everything it earned", /Main event Ace beat Bow/i.test(main) && /Only you had it/.test(main) && /Lock \+1/.test(main), main);
    await page.mouse.click(195, 300); await page.waitForTimeout(1200);
    const end = await page.evaluate(() => ({ t: document.getElementById("rp-mid").innerText.replace(/\s+/g, " "), rc: computeCardRecap(_rows, _day, _lbBaseName(userName)).me, dots: [...document.querySelectorAll("#rp-dots i")].map((d) => d.className).join(""), b: [...document.querySelectorAll("#rp-act button")].map((b) => b.innerText), f: document.activeElement.id }));
    check("it ends on the board's own numbers", /4 of 6 called/i.test(end.t) && end.t.includes(end.rc.pts + " points") && (end.rc.cardRank === 1 ? /Top of 4/ : new RegExp("#" + end.rc.cardRank + " of 4")).test(end.t) && end.rc.pts === sums.board, JSON.stringify(end));
    check("one bar a call: hit, miss, or neither", end.dots === "lwlnwww", end.dots);
    check("watched, it leaves the home screen", await page.evaluate(() => (rpStripSync(), document.getElementById("rpStrip").hidden)));
    await page.click("#rp-act .rp-t"); await page.waitForTimeout(100);
    check("and can be watched again", /How did you do/i.test(await mid(page)));
    await page.click("#rp-act .rp-t"); await page.waitForTimeout(200);
    check("the way out leads to the recap", !await up(page, "rp") && await up(page, "recap-overlay"));
    await page.click(".rc-replay"); await page.waitForTimeout(200);
    check("which can play it again", await up(page, "rp") && !await up(page, "recap-overlay"));
    await page.keyboard.press("Escape"); await page.waitForTimeout(200);
    check("and gets you back where you were", !await up(page, "rp") && await up(page, "recap-overlay"));
    await page.evaluate(() => closeCardRecap()); await pop(page);
    check("it opens itself once", !await up(page, "rp") && !await up(page, "recap-overlay"));
    check("no errors", !errors.length, errors.join("; ")); await ctx.close();
  }
  {
    const { ctx, page } = await open(); await pop(page);
    await page.click(".rp-x"); await page.waitForTimeout(500);
    const s = await page.evaluate(() => ({ strip: !document.getElementById("rpStrip").hidden, any: _anyOverlayOpen() }));
    check("closed before the press: nothing else opens, and it waits on the home screen", s.strip && !s.any, JSON.stringify(s));
    await pop(page); check("…without opening itself again", !await up(page, "rp"));
    await page.click("#rpStrip"); await page.waitForTimeout(150); check("…one tap away", await up(page, "rp"));
    await ctx.close();
  }
  {
    const { ctx, page } = await open({ still: true }); await pop(page);
    check("motion turned off: the recap opens, as it always did", await up(page, "recap-overlay") && !await up(page, "rp"));
    await page.click(".rc-replay"); await page.click("#rp-btn"); await page.waitForTimeout(700);
    const moving = await page.evaluate(() => document.getElementById("rp").getAnimations({ subtree: true }).filter((a) => a.playState === "running" && a.effect.getTiming().duration > 1).map((a) => a.animationName || a.transitionProperty));
    check("…and asked for, it changes without moving", /Nash/i.test(await mid(page)) && !moving.length, moving.join());
    await ctx.close();
  }
  {
    const { ctx, page } = await open({ calls: 2 }); await pop(page);
    const s = await page.evaluate(() => ({ strip: document.getElementById("rpStrip").hidden, b: !!document.querySelector(".rc-replay") }));
    check("two calls is not a night: the recap, and no way in", await up(page, "recap-overlay") && s.strip && !s.b, JSON.stringify(s));
    await ctx.close();
  }
  for (const [w, h] of [[320, 568], [375, 667], [430, 932], [844, 390]]) {
    const { ctx, page } = await open({ w, h }); await pop(page); const bad = [];
    const look = async (when) => bad.push(...(await page.evaluate((when) => {
      const R = (e) => e.getBoundingClientRect(), out = [], top = R(document.getElementById("rp-dots")).bottom;
      const shown = [...document.querySelectorAll("#rp .rp-h,#rp .rp-num,#rp .rp-p,#rp .rp-card,#rp .rp-act button,#rp .rp-hint,#rp .bb-b,#rp .rp-x")].filter((e) => R(e).width);
      for (const e of shown) { const r = R(e); if (r.left < -1 || r.right > innerWidth + 1 || r.top < 0 || r.bottom > innerHeight + 1) out.push(when + " off the screen: " + e.className); if (!e.matches(".rp-x") && r.top < top - 1) out.push(when + " over the bars: " + e.className); }
      const btn = R(document.querySelector("#rp .bb-b"));
      for (const e of shown) if (!e.matches(".bb-b,.rp-x")) { const r = R(e); if (r.bottom > btn.top + 2 && r.top < btn.bottom - 2 && r.right > btn.left + 2 && r.left < btn.right - 2) out.push(when + " on the button: " + e.className); }
      const c = document.querySelector("#rp .rp-card"); if (c && c.scrollHeight > c.clientHeight + 1) out.push(when + " spills out of its card");
      return out;
    }, when)));
    await page.waitForTimeout(400); await look("before");
    await page.click("#rp-btn"); await page.waitForTimeout(800);
    for (let i = 0; i < 7; i++) { await page.waitForTimeout(260); await look("call " + (i + 1)); await page.evaluate(() => document.getElementById("rp-mid").click()); }
    await page.waitForTimeout(500); await look("end");
    check(`everything fits at ${w} by ${h}`, !bad.length, bad.slice(0, 5).join("; ")); await ctx.close();
  }
  {
    // The same button elsewhere: it speaks only for a call that was made.
    const { ctx, page } = await open();
    const hero = await page.evaluate(() => {
      const ev = EVENTS.find((e) => e.date > new Date().toISOString().slice(0, 10) && e.fights.every((f) => !f.winner)), box = document.getElementById("cd-picks"), off = () => document.querySelector("#cd-bb .bb").classList.contains("off"), out = [];
      box._sig = null; _heroPicks(ev, false); out.push(off());
      ev.fights.slice(1).forEach((f) => { preds[pk(ev, f)] = f.f1.n; }); box._sig = null; _heroPicks(ev, false); out.push(off());
      preds[pk(ev, ev.fights[0])] = ev.fights[0].f1.n; box._sig = null; _heroPicks(ev, false); out.push(off()); return out;
    });
    check("on the home screen it says \"Called it!\" once every fight is called", hero.join() === "true,true,false", hero.join());
    // Pressed before that, it goes down without a word. Looked at, not asked: the
    // animation once ended on a bubble its class said was hidden.
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const said = async (quiet) => { await page.evaluate((q) => { bbGo(document.querySelector("#cd-bb .bb"), q); }, quiet); await page.waitForTimeout(700); return page.evaluate(() => getComputedStyle(document.querySelector("#cd-bb .bb-w")).opacity); };
    const loud = await said(false), quiet = await said(true);
    check("pressed with fights still to call, it doesn't say it", loud === "1" && quiet === "0", loud + "," + quiet);
    await page.evaluate(() => { bbGo(document.querySelector("#cd-bb .bb")); }); await page.waitForTimeout(700); await page.emulateMedia({ reducedMotion: "reduce" });
    const tight = [], names = await page.evaluate(() => [...new Set(EVENTS.map((e) => e.name))].concat("UFC Fight Night: Cortes-Acosta vs. Walker", "UFC Fight Night: Della Maddalena vs. Nurmagomedov"));
    for (const w of [340, 351, 375, 396, 430, 900]) for (const theme of ["octagon", "seasonal", "silver", "noche"]) for (const big of [false, true]) {
      await page.setViewportSize({ width: w, height: 860 });
      tight.push(...await page.evaluate(([w, theme, big, names]) => {
        applyTheme(theme); const out = [], q = (s) => document.querySelector(s), R = (s) => q(s).getBoundingClientRect(), el = q("#cd-event");
        let st = q("#big"); if (!st) { st = document.createElement("style"); st.id = "big"; document.head.appendChild(st); }
        st.textContent = big ? ".hero #cd-wrap .cd-event{font-size:44px}.hero #cd-wrap .cd-label{font-size:14px}.hero #cd-wrap .cd-when{font-size:17px}" : "";   // larger text
        for (const n of names) {
          el.textContent = n; _heroFit(true);
          const words = (e) => { const g = document.createRange(); g.selectNodeContents(e); return [...g.getClientRects()]; };
          const b = R("#cd-bb .bb-b"), say = R("#cd-bb .bb-w"), card = R("#cd-wrap"), hit = [];
          if (document.documentElement.scrollWidth > innerWidth) hit.push("wider than the phone");
          if (b.width) {
            for (const r of [...words(el), ...words(q("#cd-when"))]) if (r.bottom > b.top && r.top < b.bottom && b.left - r.right < 10) hit.push("on the words by " + Math.round(b.left - r.right));
            if (say.top - card.top < 10 || card.right - Math.max(b.right, say.right) < 10) hit.push("against the edge");
            if (R("#cd-timer").top - b.bottom < 6) hit.push("on the clock");
          }
          const lines = new Set(words(el).map((r) => Math.round(r.top))).size;
          if (lines > (big ? 5 : n === "UFC Fight Night: Rodriguez vs. Garcia" && w > 380 ? 2 : 3)) hit.push(lines + " lines");
          if (hit.length) out.push(`${w} ${theme}${big ? " larger text" : ""} ${n}: ${hit[0]}`);
        }
        const hue = getComputedStyle(q("#cd-bb .bb-b"), "::after").backgroundColor, cta = getComputedStyle(q("#cd-cta")).backgroundColor; if (hue !== cta) out.push(`${theme}: ${hue} beside ${cta}`);
        return out;
      }, [w, theme, big, names]));
    }
    check("it has room beside every name, and is the color of the button under it", !tight.length, tight.length + ": " + tight.slice(0, 6).join("; "));
    const rv = await page.evaluate(() => { const f = _ev.fights[0], see = () => getComputedStyle(document.getElementById("rv-bb")).display !== "none"; document.getElementById("fnMode").classList.add("open"); rvShow(f, "Ann Ace", { hit: true, method: 0, dog: 0, lock: 0, total: 1 }); const a = see(); rvShow(f, "Bea Bow", { hit: false, method: 0, dog: 0, lock: 0, total: 0 }); return [a, see()]; });
    check("in the live view it goes down on a hit, never on a miss", rv.join() === "true,false", rv.join());
    await ctx.close();
  }
} finally { await browser.close(); server.close(); }
if (failures) { console.error(`\ncheck-replay: ${failures} failure(s).`); process.exit(1); }
console.log("\ncheck-replay: your night, call by call, adds up.");
