// check:reviewpath: Apple's reviewer can sign in and find everything the review
// notes name, by tapping exactly what the notes say.
//
// App Review opens the live site inside the iOS app, with the steps in
// docs/APP-STORE-LISTING.md and nothing else. A renamed button or a moved row
// would fail a review days later with nobody watching, so the walk is played
// here in a real browser with the sign-in server stubbed:
//   1. avatar → Sign In / Link Email → the review email → the password box
//      stands where "Email me a code" was; the Terms tick is required
//   2. a wrong password says so, the right one signs in; nothing ever asks the
//      server to email this address a code, and the password isn't kept
//   3. any other address still gets a code, and can be swapped for this one
//   4. every tab and row in "Where things are" is where the notes say
// The password here is made up: only Andy has the real one.
import { readFileSync, existsSync } from "node:fs";
import { join, dirname, extname } from "node:path";
import { fileURLToPath } from "node:url";
import http from "node:http";
import { launchChromium } from "./lib/browser.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(join(ROOT, "index.html"), "utf8");
const doc = readFileSync(join(ROOT, "docs/APP-STORE-LISTING.md"), "utf8");
const notes = doc.slice(doc.indexOf("**Notes for App Review:**"));
let failures = 0;
const check = (name, cond, extra = "") => cond ? console.log("  ✓ " + name) : (failures++, console.error("  ✗ " + name + (extra ? "\n      " + extra : "")));
const EMAIL = (html.match(/var REVIEW_EMAIL="([^"]+)"/) || [])[1] || "", PASS = "made-up-for-this-check";
check("the notes name the app's review address and its real button names", EMAIL && notes.includes(EMAIL) && ["Sign In / Link Email", "\"Email me a code\"", "18+ Terms box", "Privacy & Safety", "✏️ Profile → Delete my account", "📸 Photo credits"].every((t) => notes.includes(t)));

let chromium = null;
try { ({ chromium } = await import("playwright")); } catch { /* below */ }
if (!chromium) { failures++; console.error("  ✗ Playwright not installed (npm install)"); }
else {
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
    const page = await ctx.newPage(), errors = [], otp = [], tries = [];
    page.setDefaultTimeout(8000);
    page.on("pageerror", (e) => errors.push(e.message));
    const uid = "22222222-2222-4222-8222-222222222222", exp = Math.floor(Date.now() / 1000) + 3600;
    const enc = (o) => Buffer.from(JSON.stringify(o)).toString("base64url"), token = [enc({ alg: "HS256" }), enc({ sub: uid, email: EMAIL, is_anonymous: false, exp }), "x"].join(".");
    await page.route((u) => !u.href.startsWith(base), (r) => {
      const q = r.request(), headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
      const say = (status, body) => r.fulfill({ status, headers, contentType: "application/json", body: JSON.stringify(body) });
      if (!/\.supabase\.co\//.test(q.url())) return r.abort();
      if (q.method() === "OPTIONS") return r.fulfill({ status: 204, headers });
      if (/\/auth\/v1\/otp/.test(q.url())) { otp.push(JSON.parse(q.postData()).email); return say(200, {}); }
      if (/grant_type=password/.test(q.url())) {
        const b = JSON.parse(q.postData()); tries.push(b.email);
        return b.password === PASS && b.email === EMAIL ? say(200, { access_token: token, refresh_token: "r", expires_in: 3600, expires_at: exp, user: { id: uid, email: EMAIL } }) : say(400, { error: "invalid_grant" });
      }
      if (/\/auth\/v1\/user/.test(q.url())) return say(200, { id: uid, email: EMAIL, user_metadata: {} });
      if (/\/auth\/v1\//.test(q.url())) return say(400, { error: "no session" });
      return say(200, []);
    });
    await page.goto(base + "/index.html", { waitUntil: "load", timeout: 20000 });
    // What a person can see, and tap: a control showing that text.
    const shown = (sel) => page.evaluate((s) => { const e = document.querySelector(s); return !!e && e.getClientRects().length > 0; }, sel);
    const tap = async (text, within = "body") => { await page.locator(within).locator("button:visible, [role=button]:visible").filter({ hasText: text }).first().click(); };
    // A fresh install lands on the opening screen. Sign in is on it, and "Look
    // around first" leads to the steps as the notes write them.
    await page.waitForSelector("#landing.open", { timeout: 10000 }).catch(() => {});
    check("the opening screen offers Sign in and a way past it", await page.getByRole("button", { name: "Sign in", exact: true }).isVisible() && await page.getByRole("button", { name: "Look around first" }).isVisible());
    await tap("Look around first");
    for (const x of ["#whatsnew-overlay"]) if (await shown(x)) await page.keyboard.press("Escape");

    // 1. The steps, as written.
    await page.click("#hdrAvatar");
    await tap("Sign In / Link Email");
    check("avatar, top left → Sign In / Link Email opens the sign-in sheet", await shown("#acctEmail") && !(await shown("#acctPass")) && (await page.textContent("#acctSendBtn")) === "Email me a code");
    await page.fill("#acctEmail", "someone@example.com");
    await page.check("#acctAgree"); await page.click("#acctSendBtn"); await page.waitForSelector("#acctCode", { state: "visible" });
    check("any other address is emailed a code, with no password box", otp.join() === "someone@example.com" && !(await shown("#acctPass")));
    await tap("Use another email"); await page.uncheck("#acctAgree").catch(() => {});
    await page.fill("#acctEmail", EMAIL);
    check("the review address swaps \"Email me a code\" for a password box", await shown("#acctPass") && await shown("#acctPassBtn") && !(await shown("#acctSendBtn")) && !(await shown("#acctCode")));
    await page.fill("#acctPass", PASS); await page.click("#acctPassBtn");
    check("without the 18+ Terms tick it asks for the tick, and sends nothing", tries.length === 0 && /Tick the box/.test(await page.textContent("#acctErr")));
    await page.check("#acctAgree");
    // 2. Wrong, then right.
    await page.fill("#acctPass", "nope"); await page.click("#acctPassBtn"); await page.waitForSelector("#acctErr", { state: "visible" });
    check("a wrong password says so, and the box stays", /Wrong password/.test(await page.textContent("#acctErr")) && await shown("#acctPass"));
    await page.fill("#acctPass", PASS); await page.click("#acctPassBtn");
    await page.waitForFunction((e) => { const s = JSON.parse(localStorage.getItem("ufc_sb_session") || "null"); return !!s && s.email === e; }, EMAIL);
    check("the right one signs in, and the sheet closes", !(await shown("#acctPass")));
    check("no code is ever emailed to the review address", !otp.includes(EMAIL));
    check("the password isn't kept on the phone", !(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).includes(PASS));
    // A first sign-in is asked for a name, as anyone's is.
    await page.waitForSelector("#nmBg.open", { timeout: 5000 }).catch(() => {});
    if (await shown("#nmInput")) { await page.fill("#nmInput", "Reviewer"); await page.click("#nmBtn"); await page.waitForTimeout(300); }
    await page.evaluate(() => document.querySelectorAll(".open").forEach((e) => { if (/overlay|Bg$/.test(e.id)) e.classList.remove("open"); }));

    // 4. "Where things are", from the notes.
    const tabs = await page.evaluate(() => [...document.querySelectorAll("#tabBar button, #tabBar [role=button]")].map((b) => b.innerText.trim()));
    check("the tabs are Cards, Picks, Live, League and FightBot", tabs.join() === "Cards,Picks,Live,League,FightBot", tabs.join());
    await page.click("#tabLeague");
    const league = await page.evaluate(() => document.getElementById("lbPanel").innerText);
    check("League opens the Leaderboard, with 👥 at the top and ✏️ Profile", /Leaderboard/i.test(league) && await shown("#lbRoomBtn") && /👥/.test(await page.textContent("#lbRoomBtn")) && /Profile/i.test(league), league.slice(0, 200));
    await tap("Profile", "#lbPanel");
    check("✏️ Profile has Delete my account", await shown("#nmDelBtn") && /Delete my account/.test(await page.textContent("#nmDelBtn")));
    await page.evaluate(() => window.closeNameModal());
    await page.click("#tabCards"); await page.click("#hdrAvatar");
    const menu = await page.evaluate(() => document.getElementById("moreMenu").innerText);
    check("the menu has Privacy & Safety and Sign Out", /Privacy & Safety/i.test(menu) && /Sign Out/i.test(menu), menu);
    await tap("Privacy & Safety", "#moreMenu"); await page.waitForTimeout(200);
    const safe = await page.evaluate(() => [...document.querySelectorAll(".open")].map((e) => e.innerText).join("\n"));
    check("Privacy & Safety has blocked players, the AI switch and 📸 Photo credits", /block/i.test(safe) && /\bAI\b/.test(safe) && /Photo credits/i.test(safe), safe.slice(0, 400));
    check("no page errors", errors.length === 0, errors.join("\n"));
  } catch (e) { failures++; console.error("  ✗ the walk stopped: " + e.message.split("\n").slice(0, 4).join(" ")); }
  finally { await browser.close(); server.close(); }
}
if (failures) { console.error(`\ncheck:reviewpath — ${failures} failure(s)`); process.exit(1); }
console.log("\ncheck:reviewpath — the App Review steps work as written.");
