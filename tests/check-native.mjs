// Guard: the App Store build's native hooks in index.html (// native:start … :end).
//
// The iOS app (native/, Capacitor) loads this same page with window.Capacitor
// injected. Its push has to go through Capacitor's PushNotifications plugin,
// because Web Push doesn't exist in an app's web view, and everything about it
// has to stay invisible to a browser. This boots the real app headlessly twice:
//   - as a browser: no native path runs, push still means the service worker;
//   - with a fake Capacitor bridge: the bell asks iOS, registers the APNs token
//     with send-push as platform "ios", a tapped notification routes like
//     sw.js's notificationclick, and switching push off forgets the device.
// The server half (send-push's APNs path) is check:pushauth's.
/* global EVENTS, buildReg, render, SPORT:writable, userName:writable, USER_ID:writable, _rooms:writable, _roomsFor:writable, _mm, preds:writable, pk, roomStripSync, roomsLoad, _nativeRoomSent:writable, _nativeApp, espnLiveRefresh, _espnPhotoUrl, enablePush, _prefsGranted, _syncLivePref, togglePush -- page globals, used inside page.evaluate */
import http from "node:http";
import { readFileSync, existsSync, statSync } from "node:fs";
import { join, dirname, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { launchChromium } from "./lib/browser.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
let failures = 0;
const check = (name, cond) => cond ? console.log("  ✓ " + name) : (failures++, console.error("  ✗ " + name));

const html = readFileSync(join(ROOT, "index.html"), "utf8");
check("the native code sits in one marked block", /\/\/ native:start[\s\S]+\/\/ native:end/.test(html));
check("the store build's roast asks for the filtered roast (store: true), the web's doesn't",
  /action:"trash-talk"[^\n]*store:\(typeof _nativeApp==="function"&&_nativeApp\(\)\)\|\|undefined/.test(html));
const outside = html.replace(/\/\/ native:start[\s\S]+?\/\/ native:end/, "");
check("every hook outside the block survives being lifted without it (typeof guard)",
  !/[^"]_nativeApp\(\)/.test(outside.replace(/typeof _nativeApp==="function"&&_nativeApp\(\)/g, "")));

// The App Store build leaves ESPN out (its feeds are unlicensed): no live
// round and clock, no headshots. The website keeps both.
const fnBody = (name) => { const i = html.indexOf("function " + name + "("); return i < 0 ? "" : html.slice(i, html.indexOf("\n}", i)); };
check("the iPhone app never asks ESPN for the live round (espnLiveRefresh returns first)",
  /^function espnLiveRefresh\(ev\)\{\n(?:\s*\/\/[^\n]*\n)*\s*if\(typeof _nativeApp==="function"&&_nativeApp\(\)\)return;/.test(fnBody("espnLiveRefresh")));
check("...nor draws an ESPN headshot (_espnPhotoUrl is null)",
  /^function _espnPhotoUrl\(name\)\{\n(?:\s*\/\/[^\n]*\n)*\s*if\(typeof _nativeApp==="function"&&_nativeApp\(\)\)return null;/.test(fnBody("_espnPhotoUrl")));
check("...and nothing else builds an ESPN address", (html.match(/espncdn\.com\/combiner|ESPN_LIVE_URL\+/g) || []).length === 2);

// Invite links open the app (Universal Links), and only invite links: the
// D&D app lives on the same host. The site file (copied to the
// andyrbrett.github.io repo), the entitlement and SceneDelegate's AppLink
// have to agree.
const swift = readFileSync(join(ROOT, "native/ios/App/App/SceneDelegate.swift"), "utf8");
const ent = readFileSync(join(ROOT, "native/ios/App/App/App.entitlements"), "utf8");
const capId = JSON.parse(readFileSync(join(ROOT, "native/capacitor.config.json"), "utf8")).appId;
let aasa = null;
try { aasa = JSON.parse(readFileSync(join(ROOT, "docs/redirect-stub/.well-known/apple-app-site-association"), "utf8")); } catch { /* checked below */ }
check("the app claims andyrbrett.github.io for links (associated-domains)",
  /<key>com\.apple\.developer\.associated-domains<\/key>\s*<array>\s*<string>applinks:andyrbrett\.github\.io<\/string>\s*<\/array>/.test(ent));
const details = aasa && aasa.applinks && aasa.applinks.details || [];
check("apple-app-site-association names this app, and only it", details.length === 1 &&
  JSON.stringify(details[0].appIDs) === JSON.stringify([`TW4356L9M7.${capId}`]));
const comps = details[0] && details[0].components || [];
check("...and only invite links on /called-it/ or the old /ufc-dashboard/ (?join= or ?ref=), never a wildcard path",
  comps.length > 0 && comps.every((c) => /^\/(called-it|ufc-dashboard)\/(index\.html)?$/.test(c["/"]) &&
    c["?"] && Object.keys(c["?"]).length === 1 && /^(join|ref)$/.test(Object.keys(c["?"])[0]) && !c.exclude));
check("the app loads a link that opened it into the web view (capacitorSceneOpenUniversalLink)",
  /forName: \.capacitorSceneOpenUniversalLink/.test(swift) && /web\.load\(URLRequest\(url: page\)\)/.test(swift));
check("...only on andyrbrett.github.io under /called-it/, checked after resolving \"..\"",
  /static let host = "andyrbrett\.github\.io"/.test(swift) && /url\.host\?\.lowercased\(\) == host/.test(swift) &&
    /page\.standardized\.path == "\/called-it" \|\| page\.standardized\.path\.hasPrefix\("\/called-it\/"\)/.test(swift));

// The 18+ check fails closed: only Apple's plain "the law doesn't apply here"
// and a 18+ range open the app inside declaredAgeRange; every error is
// unconfirmed (Try again).
const ageFn = (() => { const i = swift.indexOf("private static func declaredAgeRange("); return i < 0 ? "" : swift.slice(i, swift.indexOf("\n    }\n", i)); })();
check("the age check opens the app only on eligibility false or an 18+ range",
  (ageFn.match(/return \.allowed/g) || []).length === 2 &&
    /if let eligible = try\? await service\.isEligibleForAgeFeatures, !eligible \{\s*return \.allowed/.test(ageFn) &&
    /lower >= 18 \{ return \.allowed \}/.test(ageFn));
check("...and every error Apple returns is unconfirmed, never the app",
  /\} catch \{[^}]*return \.unconfirmed\s*\}/.test(ageFn) && !/catch[^{]*\{[^}]*return \.allowed/.test(ageFn));

// The widget's room line: one shape, one app group, compiled into both the app
// and the widget. A group named in only one entitlement gives the widget an
// empty folder and no error, so this holds the three spellings together.
const read = (f) => readFileSync(join(ROOT, "native/ios/App", f), "utf8");
const snap = read("CalledItWidget/RoomSnapshot.swift"), pbx = read("App.xcodeproj/project.pbxproj"), wid = read("CalledItWidget/CalledItWidget.swift");
const group = (snap.match(/static let group = "(group\.[\w.]+)"/) || [])[1];
const groupIn = (e) => new RegExp("<key>com\\.apple\\.security\\.application-groups</key>\\s*<array>\\s*<string>" + String(group).replace(/\./g, "\\.") + "</string>\\s*</array>").test(e);
check("the app and its widget claim the same app group, the one the code opens", !!group && groupIn(ent) && groupIn(read("CalledItWidget/CalledItWidget.entitlements")));
check("...the widget is signed with it in Debug and Release", (pbx.match(/CODE_SIGN_ENTITLEMENTS = CalledItWidget\/CalledItWidget\.entitlements;/g) || []).length === 2);
check("...and the snapshot is compiled into both targets", (pbx.match(/RoomSnapshot\.swift in Sources \*\/,/g) || []).length === 2);
check("the app registers its RoomWidget plugin", /let bridge = CalledItBridgeViewController\(\)/.test(swift) && /registerPluginInstance\(RoomWidgetPlugin\(\)\)/.test(read("App/RoomWidgetPlugin.swift")));
check("the widget shows a room only beside the card it's about", /room\.date == card\.date/.test(wid));
const snapFields = [...snap.matchAll(/^ {4}let (\w+): (?:String|Int)$/gm)].map((m) => m[1]).sort().join();

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".png": "image/png", ".css": "text/css" };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split("?")[0]);
  if (p.endsWith("/")) p += "index.html";
  const f = join(ROOT, p);
  if (!f.startsWith(ROOT) || !existsSync(f) || statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "Content-Type": TYPES[extname(f)] || "application/octet-stream" });
  res.end(readFileSync(f));
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}/`;
const browser = await launchChromium(chromium);
const UID = "11111111-2222-4333-8444-555555555555";
const TOKEN = "abcdef".repeat(11).slice(0, 64);
// A made-up session token, built here rather than written out so the secret
// scanner (gitleaks) has no literal to mistake for a real one.
const b64 = (o) => Buffer.from(typeof o === "string" ? o : JSON.stringify(o)).toString("base64url");
const FAKE_JWT = [b64({ alg: "HS256" }), b64({ sub: "u" }), b64("signature-signature-signature")].join(".");

async function boot(native) {
  const page = await browser.newPage();
  const posts = [], deletes = [], errs = [];
  page.on("pageerror", (e) => errs.push(String(e)));
  await page.route(/supabase\.co/, async (route) => {
    const r = route.request(), u = r.url();
    if (u.includes("/functions/v1/send-push")) { posts.push(JSON.parse(r.postData() || "{}")); return route.fulfill({ status: 200, contentType: "application/json", body: '{"ok":true}' }); }
    if (u.includes("/rest/v1/apns_devices") && r.method() === "DELETE") { deletes.push(u); return route.fulfill({ status: 204, body: "" }); }
    if (u.includes("/auth/v1/")) {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
        access_token: FAKE_JWT, refresh_token: "r",
        expires_in: 3600, user: { id: UID, is_anonymous: true } }) });
    }
    return route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
  });
  if (native) {
    await page.addInitScript((tok) => {
      const L = {};
      window.__cap = { calls: [], room: [], L, granted: false };
      window.Capacitor = { isNativePlatform: () => true, getPlatform: () => "ios", Plugins: { PushNotifications: {
        addListener: (ev, fn) => { L[ev] = fn; return Promise.resolve({ remove() {} }); },
        checkPermissions: () => Promise.resolve({ receive: window.__cap.granted ? "granted" : "prompt" }),
        requestPermissions: () => { window.__cap.calls.push("ask"); window.__cap.granted = true; return Promise.resolve({ receive: "granted" }); },
        register: () => { window.__cap.calls.push("register"); setTimeout(() => L.registration && L.registration({ value: tok }), 10); return Promise.resolve(); },
        unregister: () => { window.__cap.calls.push("unregister"); return Promise.resolve(); },
      }, RoomWidget: {
        set: (o) => { window.__cap.room.push(JSON.parse(o.json)); return Promise.resolve({ saved: true }); },
        clear: () => { window.__cap.room.push(null); return Promise.resolve({ saved: true }); },
      } } };
    }, TOKEN);
  }
  await page.goto(base, { waitUntil: "load" });
  await page.waitForFunction(() => typeof enablePush === "function" && typeof _nativeApp === "function");
  await page.waitForTimeout(1500);
  return { page, posts, deletes, errs };
}

try {
  // ── A browser: nothing native happens ──────────────────────────────────
  {
    const { page, posts, errs } = await boot(false);
    check("in a browser _nativeApp() is false", (await page.evaluate(() => _nativeApp())) === false);
    await page.evaluate(() => { window.__nativeHit = false; window._nativeEnablePush = () => { window.__nativeHit = true; }; });
    await page.evaluate(() => { try { enablePush(); } catch { /* headless has no Notification */ } });
    await page.waitForTimeout(300);
    check("...the bell never takes the native path", (await page.evaluate(() => window.__nativeHit)) === false);
    check("...and no iPhone registration is ever sent", !posts.some((p) => p.platform === "ios"));
    check("...and the website still uses ESPN's headshots", (await page.evaluate(() => { const m = window.FIGHTER_ESPN || {}; const k = Object.keys(m)[0]; return !k || /espncdn/.test(_espnPhotoUrl(k) || ""); })));
    check("...and the page boots without errors", errs.length === 0);
    await page.close();
  }

  // ── The iOS shell ──────────────────────────────────────────────────────
  {
    const { page, posts, deletes, errs } = await boot(true);
    check("in the iOS shell _nativeApp() is true and the plugin's four listeners are attached",
      (await page.evaluate(() => _nativeApp())) === true &&
      (await page.evaluate(() => Object.keys(window.__cap.L).sort().join())) === "pushNotificationActionPerformed,pushNotificationReceived,registration,registrationError");
    check("...and the page boots without errors", errs.length === 0);
    check("...no ESPN headshot or live-round request in the iPhone app",
      (await page.evaluate(() => { let hit = false; const f = window.fetch; window.fetch = (u, o) => { if (/espn/.test(String(u))) hit = true; return f(u, o); };
        try { espnLiveRefresh({ date: "2026-12-19" }); } finally { window.fetch = f; }
        return !hit && _espnPhotoUrl(Object.keys(window.FIGHTER_ESPN || { x: 1 })[0]) === null; })));
    check("nothing registers before the user turns push on", !posts.some((p) => p.type === "register"));

    await page.evaluate(() => enablePush());
    await page.waitForFunction(() => localStorage.getItem("ufc_push") === "1", null, { timeout: 5000 }).catch(() => {});
    const reg = posts.find((p) => p.type === "register");
    check("the bell asks iOS, then registers the APNs token with send-push as platform \"ios\", as this user",
      (await page.evaluate(() => window.__cap.calls.slice(0, 2).join())) === "ask,register" &&
      !!reg && reg.platform === "ios" && reg.apns_token === TOKEN && reg.user_id === UID && !("endpoint" in reg));
    check("...push is then on, the token remembered, and prefs see the permission",
      (await page.evaluate(() => [localStorage.getItem("ufc_push"), localStorage.getItem("ufc_apns_token"), _prefsGranted()].join())) === `1,${TOKEN},true`);

    // A launch with push on re-registers (the refresh path the web runs through
    // _ensurePushFresh), carrying a changed live-results choice.
    posts.length = 0;
    await page.evaluate(() => { localStorage.setItem("ufc_live_results", "1"); _syncLivePref(); });
    await page.waitForTimeout(400);
    check("a preference change re-registers the same token with the new live-results choice",
      posts.some((p) => p.type === "register" && p.platform === "ios" && p.apns_token === TOKEN && p.live_results === true));

    // Taps: routed exactly as sw.js's notificationclick routes them.
    await page.evaluate(() => { window.__routed = []; window._routeTap = (k, m, s) => { window.__routed.push([k, m, s]); }; });
    const tap = (data) => page.evaluate((d) => window.__cap.L.pushNotificationActionPerformed({ notification: { data: d } }), data);
    await tap({ kind: "challenge", url: "./?inbox=1", title: "⚔️ Bob challenged you!", fullMessage: "Whole card — Dinner" });
    await tap({ title: "🎤 Joe Rogan (via Bob)", fullMessage: "Nice pick. — Joe Rogan" });
    await tap({ title: "🥊 UFC 333 — Main Card", fullMessage: "" });
    const routed = await page.evaluate(() => window.__routed);
    check("a tapped challenge opens the challenge inbox", JSON.stringify(routed[0]) === JSON.stringify(["challenge", "Whole card — Dinner", ""]));
    check("a tapped roast opens the sheet, crediting the sender from its title", JSON.stringify(routed[1]) === JSON.stringify(["", "Nice pick. — Joe Rogan", "Bob"]));
    check("a tap with nothing to show just opens the app", routed.length === 2);

    // The widget's room line: what the home screen's strip says, and no more.
    const room = await page.evaluate(async () => {
      const day = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
      const bout = (a, b) => ({ f1: { n: a, r: "9-1-0" }, f2: { n: b, r: "8-2-0" }, lbl: "Main Card", wc: "Lightweight", odds: null, winner: "", method: "", state: "pre" });
      EVENTS.splice(0, EVENTS.length, { id: "w", name: "Card One", date: day(5), time: "21:00", prelimTime: "18:00", loc: "Houston", tv: "", fights: [bout("Rosa Vega", "Mia Stone"), bout("Ana Cruz", "Eve Park")] });
      buildReg(); render(); SPORT = "ufc"; userName = "🥊 Andy"; USER_ID = "me-1";
      window._sessEmail = () => "a@b.c"; window.roomsRefreshForBoard = window.mmLoad = () => {}; window.pickSendState = () => null;
      window._cardPickedBouts = () => Promise.resolve([{ user_id: "u-2", nickname: "🦊 Riley", f1: "Rosa Vega", f2: "Mia Stone" }]);
      _rooms = [{ id: "r-1", name: "Garage Crew", code: "ABCDEFGHJK", owner_id: "me-1", members: ["me-1", "u-2"], season_months: 6, season_cuts: [] }]; _roomsFor = "me-1";
      _mm.room = "r-1"; _mm.rows = [{ event_date: day(5), user_a: "u-2", user_b: "me-1" }];
      preds = {}; preds[pk(EVENTS[0], EVENTS[0].fights[0])] = "Mia Stone";
      const cap = window.__cap; cap.room = []; _nativeRoomSent = null;
      const wait = () => new Promise((ok) => setTimeout(ok, 80));
      roomStripSync(); await wait(); roomStripSync(); roomStripSync(); await wait();
      const first = cap.room.slice();
      preds[pk(EVENTS[0], EVENTS[0].fights[1])] = "Ana Cruz"; roomStripSync();
      const second = cap.room.slice();
      window._sessEmail = () => null; await roomsLoad();
      return { day: day(5), first, second, end: cap.room.slice(-1)[0], fields: Object.keys(first[0] || {}).sort().join() };
    });
    check("the widget is told the room, who you face and how many you've picked, once per change", room.first.length === 1 && room.second.length === 2 &&
      JSON.stringify(room.second[1]) === JSON.stringify({ v: 1, date: room.day, room: "Garage Crew", picked: 2, total: 2, foe: "Riley", record: "" }) && room.first[0].picked === 1);
    check("...with exactly the fields the widget reads, and no pick, id or email", room.fields === snapFields && !/Vega|Stone|Cruz|Park|me-1|u-2|r-1|ABCDEF|@/.test(JSON.stringify(room.second)));
    check("...and signing out clears it", room.end === null);

    await page.evaluate(() => togglePush());
    await page.waitForTimeout(400);
    check("switching push off unregisters with iOS, deletes this device's row and forgets the token",
      (await page.evaluate(() => window.__cap.calls.includes("unregister"))) &&
      deletes.length === 1 && deletes[0].includes("token=eq." + TOKEN) &&
      (await page.evaluate(() => [localStorage.getItem("ufc_push"), localStorage.getItem("ufc_apns_token")].join())) === "0,");
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
}

if (failures) { console.error(`\ncheck:native — ${failures} failed`); process.exit(1); }
console.log("\ncheck:native — the iOS shell's push and taps work, and a browser never sees them");
