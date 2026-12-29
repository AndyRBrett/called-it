// check:signal: a weak or missing signal never leaves a screen waiting for ever,
// says "none" when it means "didn't load", or loses the board you had.
//
// League sat on "Loading picks..." for as long as a request hung (minutes, at a
// venue), Challenges read "No challenges yet" and Rooms showed no rooms when
// they had failed to load, and My Cards never opened. Now a read gives up after
// NET_WAIT_MS, each of those says it didn't load with a way to try again, and
// the last board and rooms this account loaded are kept on the phone. That copy
// must never reach another account, a signed-out phone, or hold a password.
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

const ME = "11111111-1111-4111-8111-111111111111", PAL = "22222222-2222-4222-8222-222222222222", OTHER = "33333333-3333-4333-8333-333333333333";
const NOW = "2027-03-20T18:00:00Z", b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const token = (id) => b64({ alg: "HS256" }) + "." + b64({ sub: id, email: "demo@example.com", is_anonymous: false, exp: Math.floor(Date.parse(NOW) / 1000) + 3600, role: "authenticated" }) + ".x";
const session = (id) => JSON.stringify({ user_id: id, email: "demo@example.com", access_token: token(id), refresh_token: "r", expires_at: Math.floor(Date.parse(NOW) / 1000) + 3600 });
const pick = (id, nick, date, f1, f2, who) => ({ user_id: id, nickname: nick, event_name: "Card " + date, event_date: date, f1, f2, pick: who, method: "", confidence: 0, round: null, updated_at: date + "T12:00:00Z", bonus_pick: null });
const ROWS = [["2027-03-06", "Rosa Vega", "Mia Stone"], ["2027-03-13", "Kim Lane", "Eve Park"]].flatMap(([d, a, b]) => [pick(ME, "🥊 Demo", d, a, b, a), pick(PAL, "🐺 Riley", d, a, b, b)]);
const ROOM = { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", name: "Garage Crew", code: "ABCD2345", owner_id: ME, pass: "SECRETPW", pass_expires: "2027-03-21T18:00:00Z", show_picks: false, season_months: 12, season_cuts: [], scoring: [], room_members: [{ user_id: ME }, { user_id: PAL }] };

let net = "ok";   // ok | hang | down
const errors = [];
const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
async function phone() {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block", reducedMotion: "reduce" });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  await page.clock.setSystemTime(new Date(NOW));
  await page.route((u) => !u.href.startsWith(base), async (rt) => {
    const rq = rt.request(), u = new URL(rq.url());
    if (!u.host.endsWith("supabase.co")) return rt.abort();
    if (rq.method() === "OPTIONS") return rt.fulfill({ status: 204, headers: cors });
    if (net === "hang") return;                      // no answer, no error
    if (net === "down") return rt.fulfill({ status: 500, headers: cors, body: "{}" });
    const j = (b) => rt.fulfill({ status: 200, headers: { ...cors, "content-type": "application/json" }, body: JSON.stringify(b) });
    if (u.pathname.endsWith("/rest/v1/rooms")) return j([ROOM]);
    if (u.pathname.endsWith("/rpc/my_invite")) return j({ code: "ABCD2345XY", joined: 0 });
    if (u.pathname.endsWith("/rest/v1/picks")) {
      const cut = (u.searchParams.get("event_date") || "").split(".");
      return j(ROWS.filter((r) => cut[0] === "lt" ? r.event_date < cut[1] : cut[0] === "gte" ? r.event_date >= cut[1] : true).sort((a, b) => b.updated_at.localeCompare(a.updated_at)));
    }
    return j([]);
  });
  await page.addInitScript(([s]) => {
    if (sessionStorage.getItem("_s")) return;
    sessionStorage.setItem("_s", "1");
    for (const [k, v] of Object.entries({ ufc_whatsnew_seen: "9999", ufc_name: "🥊 Demo", ufc_sb_session: s, ufc_terms: JSON.stringify({ v: "2026-12-18", at: "2026-12-20" }), ufc_wrapped_seen: "2027", ufc_season_shown: "{}", ufc_howto_seen: "1" })) localStorage.setItem(k, v);
  }, [session(ME)]);
  const load = async () => {
    await page.goto(base + "/index.html", { waitUntil: "load", timeout: 20000 });
    await page.evaluate(() => { NET_WAIT_MS = 5000; });   // the wait itself is checked on the source
  };
  return { ctx, page, load };
}
const names = (page) => page.evaluate(() => [...document.querySelectorAll("#lbBody .lb-name-txt")].map((e) => e.textContent).sort().join());
const text = (page, sel) => page.evaluate((s) => (document.querySelector(s) || {}).textContent || "", sel);
const has = (page, sel, re, ms = 9000) => page.waitForFunction(([s, r]) => new RegExp(r).test((document.querySelector(s) || {}).textContent || ""), [sel, re], { timeout: ms }).then(() => true, () => false);

const BOTH = ["🐺 Riley", "🥊 Demo"].sort().join();
try {
  const html = readFileSync(join(ROOT, "index.html"), "utf8");
  const wait = +(html.match(/var NET_WAIT_MS=(\d+);/) || [])[1];
  check("a read gives up between 10 and 20 seconds", wait >= 10000 && wait <= 20000, String(wait));

  // --- a phone that has loaded nothing yet, on a signal that never answers ---
  net = "hang";
  const cold = await phone();
  await cold.load();
  await cold.page.evaluate(() => { openLeaderboard(); });
  check("with nothing kept, League says it's loading", /Loading picks/.test(await text(cold.page, "#lbBody")));
  await cold.page.evaluate(() => { openRoomSheet(); });
  check("Rooms says it's loading, not that you have none", /Loading your rooms/.test(await text(cold.page, "#roomList")), await text(cold.page, "#roomList"));
  check("League then says it didn't load, with a way to try again", await has(cold.page, "#lbBody", "didn't load.*Try again"), await text(cold.page, "#lbBody"));
  check("...and so does Rooms", await has(cold.page, "#roomList", "Your rooms didn't load.*Try again"), await text(cold.page, "#roomList"));
  await cold.page.evaluate(() => { closeRoomSheet(); openChallengeInbox(); });
  check("Challenges never says there are none when it couldn't look", await has(cold.page, "#chalList", "Your challenges didn't load.*Try again") && !/No challenges yet/.test(await text(cold.page, "#chalList")), await text(cold.page, "#chalList"));
  await cold.page.evaluate(() => { closeChalSheet(); closeLeaderboard(); openInvite(); });
  check("Invite stops waiting and offers another try", await has(cold.page, "#inviteShareBtn", "Try again"), await text(cold.page, "#inviteShareBtn"));
  net = "ok";
  await cold.page.evaluate(() => { document.getElementById("inviteShareBtn").click(); });
  check("...and one tap brings the link once the signal is back", await cold.page.waitForFunction(() => /ABCD2345XY/.test(document.getElementById("inviteLink").value) && !document.getElementById("inviteShareBtn").disabled, null, { timeout: 9000 }).then(() => true, () => false));
  await cold.page.evaluate(() => { closeInvite(); openChallengeInbox(); });
  check("Challenges says none only once it has looked", await has(cold.page, "#chalList", "No challenges yet|Pick one fight"), await text(cold.page, "#chalList"));
  await cold.ctx.close();

  // --- a phone that loaded a board earlier ---
  net = "ok";
  const { ctx, page, load } = await phone();
  await load();
  await page.evaluate(() => { openLeaderboard(); });
  await page.waitForFunction(() => document.querySelectorAll("#lbBody .lb-row").length === 2, null, { timeout: 9000 }).catch(() => {});
  check("the board loads", await names(page) === BOTH, await names(page));
  const kept = await page.evaluate(() => ({ picks: localStorage.getItem("ufc_kept_picks") || "", rooms: localStorage.getItem("ufc_kept_rooms") || "" }));
  check("the picks and the rooms are kept for next time", kept.picks.includes("Rosa Vega") && kept.rooms.includes("Garage Crew"));
  check("a room's password is never kept", !kept.rooms.includes("SECRETPW"), kept.rooms);

  // Opened again: at once, from memory, and left alone when nothing changed.
  const again = await page.evaluate(async () => {
    closeLeaderboard(); openLeaderboard();
    const at0 = document.querySelectorAll("#lbBody .lb-row").length, first = document.querySelector("#lbBody .lb-row");
    await new Promise((r) => setTimeout(r, 900));
    return { at0, same: document.querySelector("#lbBody .lb-row") === first, note: !!document.getElementById("lbNote") };
  });
  check("opening League again shows the board at once", again.at0 === 2, JSON.stringify(again));
  check("...and doesn't redraw it when nothing moved", again.same && !again.note, JSON.stringify(again));

  net = "hang";
  await load();
  const quick = await page.evaluate(() => { openLeaderboard(); return { rows: document.querySelectorAll("#lbBody .lb-row").length, room: _rooms.map((r) => r.name).join(), shared: !!_lbRows, late: typeof _lbLate }; });
  check("reopened with no signal, League opens on the last board at once", quick.rows === 2 && quick.room === "Garage Crew", JSON.stringify(quick));
  check("that copy feeds no other screen and crowns nobody", !quick.shared && quick.late === "function", JSON.stringify(quick));
  check("it says the signal is slow and when the board is from", await has(page, "#lbNote", "Slow signal, still loading. This board is from 1?\\d:\\d\\d", 4500), await text(page, "#lbNote"));
  check("then that it couldn't update, with a way to try again", await has(page, "#lbNote", "Couldn't update.*Try again"), await text(page, "#lbNote"));
  check("the board stays up", await names(page) === BOTH, await names(page));
  await page.evaluate(() => { openMyCards(); });
  await page.waitForSelector("#mc-overlay.open", { timeout: 9000 }).catch(() => {});
  check("My Cards opens from the same copy", await page.evaluate(() => document.getElementById("mc-overlay").classList.contains("open")));
  await page.evaluate(() => { closeMyCards(); });
  net = "ok";
  // What the app does by itself every 30 seconds; the first may still wait behind a dead request.
  for (let i = 0; i < 6 && !(await page.evaluate(() => !!_lbRows)); i++) { await page.evaluate(() => { fetchCommunityPicks(); }); await page.waitForTimeout(1500); }
  check("back on a signal, the fresh board takes over and the note goes", await page.evaluate(() => !!_lbRows && !document.getElementById("lbNote")) && await names(page) === BOTH);

  // Whose copy it is.
  net = "hang";
  const other = await page.evaluate((id) => { const was = USER_ID; USER_ID = id; const r = { p: _keptPicks(), r: _keptRooms().length }; USER_ID = was; _keep.read = null; return r; }, OTHER);
  check("another account never sees it", other.p === null && other.r === 0, JSON.stringify(other));
  // Someone else signs in while the picks are on their way: those rows are the first account's.
  const swap = await page.evaluate(async (id) => {
    const was = USER_ID, fetchAll = _sbFetchAll, copy = localStorage.getItem("ufc_kept_picks"), go = [];
    localStorage.removeItem("ufc_kept_picks"); Object.assign(_keep, { sig: "", at: 0, read: null }); _pickStore.stale = true;
    window._sbFetchAll = () => new Promise((r) => go.push(r));
    const read = loadPickRows(), row = JSON.parse(copy).rows[0], cols = PICKS_COLS.split(",");
    USER_ID = id; go.forEach((r) => r([Object.fromEntries(cols.map((c, i) => [c, row[i]]))])); await read;
    const saved = localStorage.getItem("ufc_kept_picks");
    USER_ID = was; window._sbFetchAll = fetchAll; localStorage.setItem("ufc_kept_picks", copy); Object.assign(_keep, { sig: "", read: null }); _pickStore.stale = true;
    return saved;
  }, OTHER);
  check("picks on their way when the account changes are never kept for the new one", swap === null, String(swap).slice(0, 120));
  const out = await page.evaluate(() => { const s = localStorage.getItem("ufc_sb_session"), j = JSON.parse(s); localStorage.setItem("ufc_sb_session", JSON.stringify({ user_id: j.user_id, lost_email: j.email })); const r = { p: _keptPicks(), r: _keptRooms().length }; localStorage.setItem("ufc_sb_session", s); return r; });
  check("nor does a phone whose sign-in ran out", out.p === null && out.r === 0, JSON.stringify(out));
  const old = await page.evaluate(() => { const k = "ufc_kept_picks", s = localStorage.getItem(k), j = JSON.parse(s); j.at -= 31 * 864e5; localStorage.setItem(k, JSON.stringify(j)); _keep.read = null; const r = _keptPicks(); localStorage.setItem(k, "{broken"); const b = _keptPicks(); localStorage.setItem(k, s); return { r, b }; });
  check("a month-old or damaged copy is ignored", old.r === null && old.b === null, JSON.stringify(old));
  const gone = await page.evaluate(() => { _clearOwnStorage(SIGN_OUT_KEEP); return Object.keys(localStorage).filter((k) => /kept/.test(k)); });
  check("signing out clears it", gone.length === 0, gone.join());
  await ctx.close();
  check("no script errors", errors.length === 0, errors.join(" | "));
} finally { await browser.close(); server.close(); }
if (failures) { console.error(`\ncheck-signal: ${failures} problem(s)`); process.exit(1); }
console.log("\ncheck-signal: OK");
