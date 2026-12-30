// check:guest: trying a room before signing in (`// try-room:start … :end`, 0042).
//
// Someone with an invite link can call a card with no account. The ways that
// could go wrong: a guest's pick reaching the server, the link giving away who
// is in the room or what they picked, a short code being guessable through it,
// or the room lost at sign-in. Picking without an account is check:play-first.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname, extname } from "node:path";
import { fileURLToPath } from "node:url";
import http from "node:http";
import { PGlite } from "@electric-sql/pglite";
import { launchChromium } from "./lib/browser.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
let failures = 0;
const check = (name, cond, extra = "") => cond ? console.log("  ✓ " + name) : (failures++, console.error("  ✗ " + name + (extra ? "\n      " + extra : "")));
const html = readFileSync(join(ROOT, "index.html"), "utf8");
const blk = html.slice(html.indexOf("// try-room:start"), html.indexOf("// try-room:end"));
check("a room's name goes in as text (no innerHTML)", blk.length > 1000 && !/innerHTML/.test(blk));

// ------------------------------------------------------------- the database
const db = new PGlite();
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth;
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
  create table auth.users (id uuid primary key, email text, created_at timestamptz default now(), is_anonymous boolean default false);
  create table auth.identities (id bigserial primary key, user_id uuid not null references auth.users(id) on delete cascade);
  create table auth.sessions (id uuid primary key, user_id uuid, created_at timestamptz default now());
  grant usage on schema auth to anon, authenticated, service_role;
  grant execute on function auth.uid(), auth.jwt() to anon, authenticated, service_role;
`);
const DIR = join(ROOT, "supabase", "migrations");
for (const f of readdirSync(DIR).filter((x) => /^\d{4}_.+\.sql$/.test(x)).sort()) await db.exec(readFileSync(join(DIR, f), "utf8"));
await db.exec("grant select, insert, update, delete on public.picks to authenticated; grant select on public.rooms, public.room_members to authenticated;");
const id = (n) => `${String(n).repeat(8)}-0000-4000-8000-000000000000`, A = id(1), B = id(2), G = id(3), R = "aaaaaaaa-0000-4000-8000-000000000001", OLD = "aaaaaaaa-0000-4000-8000-000000000002";
await db.exec(`
  insert into auth.users (id, email) values ('${A}', 'a@x.test'), ('${B}', 'b@x.test');
  insert into auth.users (id, is_anonymous) values ('${G}', true);
  insert into rooms (id, name, code, owner_id, pass, pass_expires) values ('${R}', 'Garage Crew', 'ABCDEFGHJK', '${A}', 'PASS23', now() + interval '1 day'), ('${OLD}', 'Old Room', 'ABC123', '${A}', null, null);
  insert into room_members (room_id, user_id) values ('${R}', '${A}'), ('${R}', '${B}'), ('${OLD}', '${A}');
  alter table picks disable trigger user;
  insert into picks (user_id, nickname, event_date, event_name, f1, f2, pick) values ('${A}', 'Ann', '2026-08-01', 'Old', 'P Q', 'R S', 'P Q');
`);
const as = async (role, uid, sql, args = [], anonymous = true) => db.transaction(async (tx) => {
  await tx.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)", [uid || "", uid ? JSON.stringify({ sub: uid, is_anonymous: anonymous }) : ""]);
  await tx.exec(`set local role ${role}`);
  return (await tx.query(sql, args)).rows;
});
const peek = (code, role = "authenticated", uid = G) => as(role, uid, "select * from peek_room($1)", [code]);
check("an invite code gives the room's name and how many are in it, and nothing else", JSON.stringify(await peek("ABCDEFGHJK")) === '[{"name":"Garage Crew","players":2}]', JSON.stringify(await peek("ABCDEFGHJK")));
check("a wrong code says nothing", (await peek("ZZZZZZZZZZ")).length === 0);
check("nor does an old short code or a room password, which could be guessed", (await peek("ABC123")).length === 0 && (await peek("PASS23")).length === 0 && (await peek("%")).length === 0 && (await peek(null)).length === 0);
check("the public key can't ask", await peek("ABCDEFGHJK", "anon", null).then(() => false, () => true));
check("the guest still reads no roster, no room and nobody's picks", (await as("authenticated", G, "select 1 from rooms")).length === 0 && (await as("authenticated", G, "select 1 from room_members")).length === 0 && (await as("authenticated", G, "select 1 from picks")).length === 0 && (await as("authenticated", G, "select * from card_picked_bouts('2026-08-01')")).length === 0);
check("...and can't write a pick or join without an email", (await as("authenticated", G, "insert into picks (user_id, nickname, event_date, event_name, f1, f2, pick) values ($1, 'x', '2099-01-01', 'c', 'A B', 'C D', 'A B')", [G]).then(() => false, () => true)) && (await as("authenticated", G, "select * from join_room('ABCDEFGHJK')").then(() => false, () => true)));
await db.close();

// ------------------------------------------------------------------ the app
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
  const page = await ctx.newPage(), errors = [], sent = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route((u) => !u.href.startsWith(base), (r) => {
    const q = r.request(); if (/\/rest\/v1\/picks/.test(q.url()) && q.method() !== "GET") sent.push(q.method() + " " + q.url());
    return r.abort();
  });
  await page.addInitScript(() => { localStorage.setItem("ufc_whatsnew_seen", "9999"); });
  await page.goto(base + "/index.html", { waitUntil: "load", timeout: 20000 });
  const setup = () => page.evaluate(() => {
    const day = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
    const bout = (a, b, lbl) => ({ f1: { n: a, r: "9-1-0" }, f2: { n: b, r: "8-2-0" }, lbl, wc: "Lightweight", odds: null, winner: "", method: "", state: "pre" });
    EVENTS.splice(0, EVENTS.length, { id: "g", name: "Card One", date: day(5), time: "21:00", prelimTime: "18:00", loc: "Houston", tv: "", fights: [bout("Rosa Vega", "Mia Stone", "Main Event"), bout("Ana Cruz", "Eve Park", "Co-Main")] });
    buildReg(); render(); SPORT = "ufc"; _authReady = Promise.resolve(); USER_ID = "anon-1"; userName = ""; preds = {}; preds_method = {}; preds_conf = {};
    window.__peek = []; window._roomApi = (p, o) => { window.__peek.push([p, o && o.body]); return Promise.resolve([{ name: "Garage <b>Crew</b>", players: 4 }]); };
    window.__open = () => [...document.querySelectorAll(".open")].map((e) => e.id);
    window.__clear = () => document.querySelectorAll(".open").forEach((e) => e.classList.remove("open"));
    window.__idx = (i) => FIGHTS.findIndex((x) => x.fight === EVENTS[0].fights[i]);
  });
  await setup();
  let s = await page.evaluate(() => [_tryOn(), guestCta()]);
  check("without an invite, a guest is trying no room", s[0] === false && s[1] === "Save my picks", JSON.stringify(s));
  s = await page.evaluate(async () => { localStorage.setItem("ufc_room_join", "ABCDEFGHJK"); await tryOffer("ABCDEFGHJK"); return { o: __open(), t: document.getElementById("tryTitle").textContent, b: document.getElementById("tryBody").textContent, asked: __peek }; });
  check("an invite link opens a welcome: the room, how many are in it, and the next card", s.o.join() === "tryBg" && s.t === "Join Garage <b>Crew</b>" && /4 friends/.test(s.b) && /Card One/.test(s.b), JSON.stringify(s));
  check("...saying where the picks stay, that it's for points, and the age", /stay on this phone until you sign in/.test(s.b) && /points only/.test(s.b) && /18 and up/.test(s.b));
  s = await page.evaluate(() => { closeTry(); return { g: _tryOn(), j: localStorage.getItem("ufc_room_join") }; });
  check("closing it leaves nothing on and doesn't come back by itself", !s.g && s.j === null);
  s = await page.evaluate(async () => {
    __peek = []; await tryOffer("ABC123"); const t = document.getElementById("tryTitle").textContent, asked = __peek.length; closeTry();
    await tryOffer("ABCDEFGHJK"); document.querySelector("#tryBody .nm-btn").click();
    const o = __open(); pick(__idx(0), 0); pick(__idx(1), 1); setPickMethod(EVENTS[0], EVENTS[0].fights[0], "Sub"); toggleLock(EVENTS[0], EVENTS[0].fights[0]);
    return { t, asked, o, open: __open(), picks: Object.values(preds), m: Object.values(preds_method), l: Object.values(preds_conf), kept: Object.keys(JSON.parse(localStorage.getItem("ufc_guest")).mine).length };
  });
  check("an old short code gets the welcome without a name, and asks nothing", s.t === "You've been invited" && s.asked === 0);
  check("Make my picks opens the card, and picks, methods and locks all work with no sign-in", s.o.join() === "picksSheet" && s.open.join() === "picksSheet" && s.picks.join() === "Rosa Vega,Eve Park" && s.m.join() === "Sub" && s.l.join() === "1" && s.kept === 2, JSON.stringify(s));
  s = await page.evaluate(() => { closePicksSheet(); openFN(EVENTS[0]); fnDone(true); const t = ["fnDoneBody", "fnDoneFoot"].map((i) => document.getElementById(i).textContent).join(" "); closeFN(); roomStripSync(); const b = document.getElementById("roomStrip"); return { t, strip: b.hidden ? "" : b.textContent, bot: document.getElementById("botStrip").hidden }; });
  check("…with one strip on the home screen: FightBot steps aside for the room", s.bot === true);
  check("the end of the card says it's only on this phone, and how to put it on the board", /On this phone only so far/.test(s.t) && /Join Garage <b>Crew<\/b>/.test(s.t), s.t);
  check("so does the home screen", /2 of 2 picked, on this phone only/.test(s.strip), s.strip);
  s = await page.evaluate(() => { userName = "🥊 Old Name"; syncAllPicks(); syncPick(EVENTS[0], EVENTS[0].fights[0], true); userName = ""; window.curSport = () => "rizin"; const other = _pickNeedsAccount(null); __clear(); window.curSport = () => "ufc"; return other; });
  await page.waitForTimeout(150);
  check("nothing a guest does writes a pick to the server, even with a name saved", sent.length === 0, sent.join("\n      "));
  check("the other sports still ask for an email", s === true);
  s = await page.evaluate(() => { const e = boardPrivateEl(); return e.textContent; });
  const bare = await page.evaluate(() => {
    const was = preds, box = document.getElementById("roomStrip"), look = () => { box._sig = ""; roomStripSync(); const b = box.querySelector(".cd-cta"), c = getComputedStyle(box); return b ? Math.round(b.offsetWidth - (box.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight))) : "none"; };
    const some = look(); preds = {}; const none = look(); preds = was; look(); return { some, none };
  });
  check("the strip's Join button fills its row, and before a first pick the countdown's own button is the only one", Math.abs(bare.some) <= 1 && bare.none === "none", JSON.stringify(bare));
  check("League says how to open the room's board, and shows no one", /board opens when you sign in/.test(s) && /Join Garage/.test(s), s);
  s = await page.evaluate(() => { trySignIn(); return { o: __open(), t: document.getElementById("acctTitle").textContent, d: document.getElementById("acctDesc").textContent, tick: document.getElementById("acctAgree").checked }; });
  check("joining goes through the usual sign-in, Terms tick and all", s.o.includes("acctBg") && s.t === "Join Garage <b>Crew</b>" && /picks go with you/.test(s.d) && s.tick === false, JSON.stringify(s));
  s = await page.evaluate(async () => {
    closeAcct(); const asGuest = JSON.stringify([_guest, _try]), was = preds; const g = ["ufc_guest", "ufc_try_room"].map((k) => localStorage.getItem(k));
    window._roomApi = () => Promise.resolve([{ name: "Second Crew", players: 2 }]);
    await tryOffer("BBBBBBBBBB"); document.querySelector("#tryBody .ht-alt").click();
    const t = document.getElementById("acctTitle").textContent; guestEnd(); const joins = localStorage.getItem("ufc_room_join");
    closeAcct(); [_guest, _try] = JSON.parse(asGuest); localStorage.setItem("ufc_guest", g[0]); localStorage.setItem("ufc_try_room", g[1]); preds = was; localStorage.removeItem("ufc_room_join"); window._pp = null;
    return { t, joins };
  });
  check("signing in from another room's invite joins that room, not the one being tried", s.t === "Join Second Crew" && s.joins === "BBBBBBBBBB", JSON.stringify(s));
  s = await page.evaluate(() => {
    closeAcct(); window._pp = null; EVENTS[0].fights[1].winner = "Ana Cruz"; EVENTS[0].fights[1].state = "post";
    const order = []; window._sessEmail = () => "a@b.c"; window._roomsAfterSignIn = () => order.push("join " + localStorage.getItem("ufc_room_join") + " trying=" + _tryOn()); window.syncAllPicks = () => order.push("send " + Object.values(preds).join()); window.checkName = (cb) => { order.push("name"); userName = "🥊 New"; cb(); };
    window._restoreMyPicks = window._prefsLoad = window._recordTerms = window._notifOffLoad = window.fetchCommunityPicks = window._claimInvite = () => {};
    _postSignIn("anon-1", "a@b.c");
    return new Promise((r) => setTimeout(() => r({ order, left: localStorage.getItem("ufc_guest") || localStorage.getItem("ufc_try_room"), picks: Object.values(preds) }), 300));
  });
  check("signing in joins that room, asks a new player's name, then sends the picks", s.order[0] === "join ABCDEFGHJK trying=false" && s.order.includes("name") && s.order.some((x) => x === "send Rosa Vega") && s.left === null, JSON.stringify(s));
  check("...without the pick whose fight was already over", s.picks.join() === "Rosa Vega", JSON.stringify(s.picks));
  check("no page errors", errors.length === 0, errors.join("\n      "));
} catch (e) { check("the browser run finished", false, e.stack); }
finally { await browser.close(); server.close(); }
if (failures) { console.error(`\ncheck-guest: ${failures} check(s) failed.`); process.exit(1); }
console.log("\ncheck-guest: a guest plays on their own phone, and sees nobody until they join.");
