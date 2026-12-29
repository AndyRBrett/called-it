// check:spoiler — spoiler-free mode (spoiler.js, `// spoiler-ui:start` in
// index.html, 0053, send-push's heldForSpoilers).
//
// The main guard is a mirror: the same card is played twice with every result
// the other way round (winner, method, round, the corner order that lists the
// winner first, records, form, ranks, who has a punishment to do, the trash
// talk about it). With the mode on, every screen must read exactly the same
// both times, or something on it depends on who won. Then: off changes nothing
// at all, "I've watched it" brings the night back, a phone's choice reaches the
// account and never another's, and the server holds only the alerts that give
// a result away, for the right people, never "card starting".
import http from "node:http";
import vm from "node:vm";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { launchChromium } from "./lib/browser.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => readFileSync(join(ROOT, f), "utf8");
const html = read("index.html"), SRC = read("spoiler.js");
let failures = 0;
const check = (name, ok, more = "") => { if (ok) console.log("  ✓ " + name); else { failures++; console.error("  ✗ " + name + (more ? "\n      " + more : "")); } };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ── The night, and the same night the other way round ───────────────────────
const OLD = "2027-01-02", D = "2027-01-16", NEXT = "2027-01-30", RZ = "2027-01-15", NOW = "2027-01-17T18:00:00Z";
const NAMES = ["Rosa Vega", "Mia Stone", "Ana Cruz", "Eve Park", "Kim Lane", "Joy Reed", "Lia Ford", "Zoe Hart", "Una Webb", "Ivy Cole"];
const ST = (n, i) => ({ slpm: 3 + i / 10, acc: 45, td: 1.5, tdd: 60, stn: i % 2 ? "Orthodox" : "Southpaw", dob: "Jan 0" + (1 + i % 9) + ", 199" + i % 10, ht: "5' " + (4 + i % 6) + "\"", rch: 66 + i + "\"", fetched_at: "2027-01-16T00:00:00Z" });
function night(flip, promoFlip = flip) {
  const pre = { w: 10, l: 2 }, stats = {}, ranks = {};
  const card = (date, name, decided, fl) => ({ name, date, venue: "Arena", loc: "Houston", slug: "X_" + date, tv: "TV", time: "21:00", prelimTime: "19:00", fights: Array.from({ length: 5 }, (_, i) => {
    let a = NAMES[i * 2], b = NAMES[i * 2 + 1];
    const aw = (i % 2 === 0) !== fl;
    if (decided && !aw) [a, b] = [b, a];               // the results table lists the winner first
    return { lbl: i ? (i === 1 ? "Co-Main" : "Main Card") : "Main Event", wc: "Lightweight", title: !i, rematch: false, odds: a === NAMES[i * 2] ? { f1: 160, f2: -190 } : { f1: -190, f2: 160 },
      winner: decided ? a : "", method: decided ? (fl ? "KO/TKO" : "Decision (Unanimous)") : "", round: decided ? (fl ? 1 : 3) : null, state: decided ? "post" : "pre", f1: { n: a, r: "", rk: "", s: null }, f2: { n: b, r: "", rk: "", s: null } };
  }) });
  const EVENTS = [card(OLD, "UFC Fight Night: Vega vs. Stone", true, false), card(D, "UFC 400: Vega vs. Stone 2", true, flip), card(NEXT, "UFC Fight Night: Cruz vs. Park", false, false)];
  const won = {}; EVENTS[1].fights.forEach((f) => { won[f.f1.n] = true; won[f.f2.n] = false; });
  NAMES.forEach((n, i) => {
    const rival = NAMES[i ^ 1], w = won[n], first = (i >> 1) % 2 === 0 ? i % 2 === 0 : i % 2 === 1;
    stats[n] = { ...ST(n, i), rec: `${pre.w + w}-${pre.l + !w}-0`, ko: 2 + (w && flip ? 1 : 0), sub: 1, opp: [rival, rival, "Old Rival"],
      res: [(w ? "W " : "L ") + (flip ? "KO/TKO R1 2027" : "U-Dec R3 2027"), (first ? "W" : "L") + " U-Dec R3 2027", "W Sub R1 2025"], form: [{ r: w ? "W" : "L", m: flip ? "KO" : "Dec" }, { r: first ? "W" : "L", m: "Dec" }, { r: "W", m: "Sub" }] };
    ranks[n] = 1 + i + (w ? 0 : 1);
  });
  // One whose page has the new record but not the new fight, as happens.
  stats[NAMES[8]].opp = ["Old Rival"]; stats[NAMES[8]].res = ["W Sub R1 2025"]; stats[NAMES[8]].form = [{ r: "W", m: "Sub" }];
  EVENTS.forEach((e) => e.fights.forEach((f) => [f.f1, f.f2].forEach((x) => { x.r = stats[x.n].rec; x.rk = x.n === EVENTS[1].fights[0].winner ? "C" : ""; })));
  const flat = (e) => e.fights.map((f) => ({ f1: f.f1.n, f2: f.f2.n, lbl: f.lbl, method: f.method, winner: f.winner, odds: f.odds, round: f.round, state: f.state, title: f.title, wc: f.wc }));
  const RESULTS_ARCHIVE = Object.fromEntries(EVENTS.slice(0, 2).map((e) => [e.date, { name: e.name, fights: flat(e), bingo: flat(e), fotn: [e.fights[2].winner] }]));
  const bouts = Array.from({ length: 4 }, (_, i) => { let a = "Taro " + "ABCD"[i], b = "Kenji " + "WXYZ"[i]; const aw = (i % 2 === 0) !== promoFlip; if (!aw) [a, b] = [b, a];
    return { a, b, label: i ? "" : "Main Event", division: "Featherweight", title: false, odds: null, winner: a, method: promoFlip ? "KO/TKO" : "Submission", round: promoFlip ? 1 : 2, aRecord: "21-0", bRecord: "18-3", aForm: [{ r: "W", m: "KO" }], bForm: [{ r: "L", m: "KO" }] }; });
  const feed = { ...JSON.parse(read("events-extra.json")), events: [{ promotion: "rizin", name: "RIZIN 60", date: RZ, venue: "Arena", location: "Tokyo", broadcast: "", bouts }] };
  const won0 = EVENTS[1].fights[0].winner;
  const intel = { events: { UFC_NEXT: { name: EVENTS[2].name, date: NEXT, items: [
    { title: `After beating the field, ${won0} looks ahead to Cruz vs. Park`, url: "https://example.com/a", source: "Example", kind: "article", published: "2027-01-17T09:00:00Z", fighters: ["Ana Cruz"], blurb: "" },
    { title: "Ana Cruz on her next fight", url: "https://example.com/b", source: "Example", kind: "article", published: "2027-01-10T09:00:00Z", fighters: ["Ana Cruz"], blurb: "" }] } } };
  return { EVENTS, RESULTS_ARCHIVE, FIGHTER_STATS: stats, RANKINGS: ranks, feed, intel, won0 };
}
const DATA = ["EVENTS", "RESULTS_ARCHIVE", "FIGHTER_STATS", "RANKINGS"];
const run = (n, st, now = NOW) => {
  const store = st ? { ufc_spoiler: JSON.stringify(st) } : {}, t = Date.parse(now);
  class At extends Date { constructor(...a) { super(...(a.length ? a : [t])); } static now() { return t; } }
  const c = vm.createContext({ console, Date: At, localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); } }, ...JSON.parse(JSON.stringify(n)) });
  c.window = c; vm.runInContext(SRC, c); return { c, S: c.Spoiler, store, data: JSON.stringify(DATA.map((k) => c[k])) };
};
const ON = { on: true, since: "2027-01-15", seen: [] }, A = night(false), B = night(true);

// ── The data gate ───────────────────────────────────────────────────────────
{
  const raw = JSON.stringify(DATA.map((k) => A[k]));
  check("the fixture's two nights really differ", JSON.stringify(DATA.map((k) => B[k])) !== raw && A.won0 !== B.won0);
  check("off (nothing saved, switched off, or a broken save): the data is left exactly as it came", [null, { on: false, since: "2027-01-15", seen: [] }, { on: true }, { on: "yes", since: "x" }, 7].every((s) => run(A, s).data === raw));
  const a = run(A, ON), b = run(B, ON);
  check("on: what's left of the card is the same whoever won, down to the last field", a.data === b.data, (() => { let i = 0; while (i < a.data.length && a.data[i] === b.data[i]) i++; return a.data.slice(i - 120, i + 60) + " | " + b.data.slice(i - 120, i + 60); })());
  check("...the card before it keeps its results, and its archive", a.c.EVENTS[0].fights.every((f) => f.winner) && !!a.c.RESULTS_ARCHIVE[OLD] && !a.c.RESULTS_ARCHIVE[D]);
  check("...and the main event reads in the order of the card's own title", a.c.EVENTS[1].fights[0].f1.n === "Rosa Vega" && a.c.EVENTS[1].fights[0].odds.f1 === 160);
  check("...no record, rank or crown moves on their next card either", a.c.EVENTS[2].fights.every((f) => !f.f1.r && !f.f1.rk && !f.f2.rk) && !a.c.RANKINGS["Rosa Vega"]);
  check("...nor a run of form that has grown by one", a.c.FIGHTER_STATS["Mia Stone"].opp.length === 2 && a.c.FIGHTER_STATS["Mia Stone"].form.length === 2 && !("rec" in a.c.FIGHTER_STATS["Mia Stone"]));
  check("another promotion's card: the same, whoever won", same(a.S.feed(JSON.parse(JSON.stringify(A.feed))), b.S.feed(JSON.parse(JSON.stringify(B.feed)))) && !/KO\/TKO|Submission|21-0/.test(JSON.stringify(a.S.feed(JSON.parse(JSON.stringify(A.feed))).events)));
  const it = a.S.intel(JSON.parse(JSON.stringify(A.intel))).events.UFC_NEXT.items;
  check("Fight Week links: none from the day of the card on, even under the next card", it.length === 1 && /on her next fight/.test(it[0].title));
  check("watched: the whole card is back as it came", run(A, { ...ON, seen: ["ufc|" + D] }).data === raw);
  check("watching one promotion's card says nothing about another's", run(A, { ...ON, seen: ["rizin|" + D] }).data === a.data);
  check("a card from before the switch went on isn't hidden", run(A, { ...ON, since: "2027-01-17" }).data === raw);
  check("two weeks on, a card opens up by itself", run(A, ON, "2027-01-30T18:00:00Z").S.hidden("ufc", D) && !run(A, ON, "2027-01-31T18:00:00Z").S.hidden("ufc", D));
  check("...another promotion's after six days, while it is still listed", run(A, ON, "2027-01-21T18:00:00Z").S.hidden("rizin", RZ) && !run(A, ON, "2027-01-22T18:00:00Z").S.hidden("rizin", RZ));
  check("switching it on covers last night's card, by US Eastern dates", run(A, null, "2027-01-17T14:00:00Z").S.firstDay() === D && run(A, null, "2027-01-17T03:00:00Z").S.firstDay() === "2027-01-15");
  check("a card with no result yet is left alone (you can still pick it)", same(run({ ...A, EVENTS: [A.EVENTS[2]] }, { ...ON, since: NEXT, seen: [] }, "2027-01-30T12:00:00Z").c.EVENTS[0], A.EVENTS[2]));
}

// ── The database ────────────────────────────────────────────────────────────
{
  const { PGlite } = await import("@electric-sql/pglite"), db = new PGlite();
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls; create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
    create table auth.users (id uuid primary key, email text); create table auth.identities (id bigserial primary key, user_id uuid not null references auth.users(id) on delete cascade);
    grant usage on schema auth to anon, authenticated, service_role; grant execute on function auth.uid(), auth.jwt() to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to service_role;`);
  for (const f of readdirSync(join(ROOT, "supabase/migrations")).filter((x) => /^\d{4}_.+\.sql$/.test(x)).sort()) await db.exec(read("supabase/migrations/" + f));
  await db.exec(read("supabase/migrations/0053_spoiler_free.sql"));   // safe to run again
  const U = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333"];
  await db.exec(`insert into auth.users values ${U.map((u, i) => `('${u}', '${i}@x.test')`).join()}`);
  const as = async (uid, sql, params = [], role = "authenticated") => {
    await db.exec(`select set_config('request.jwt.claim.sub', '${uid}', false); set role ${role};`);
    try { return { r: (await db.query(sql, params)).rows }; } catch (e) { return { e: e.message }; } finally { await db.exec("reset role"); }
  };
  const day = async (n) => (await db.query(`select to_char((now() at time zone 'America/New_York')::date + ${n}, 'YYYY-MM-DD') d`)).rows[0].d;
  const [t0, y1, y20] = [await day(0), await day(-1), await day(-20)], set = async (u, since, seen = []) => { const x = await as(u, "select set_spoiler_free($1, $2) r", [since, seen]); return x.e ? x : x.r[0].r; };
  const held = async () => (await as(U[0], "select * from spoiler_held() x", [], "service_role")).r.map((x) => x.x).sort();
  const bell = (d, promo, ago) => promo === "ufc" ? db.query(`insert into card_bells values ($1, now() - $2::interval, now(), now())`, [d, ago]) : db.query(`insert into sport_card_bells values ($1, $2, now() - $3::interval, now())`, [promo, d, ago]);
  check("off by default, and nobody is held", (await db.query("select column_default, is_nullable from information_schema.columns where column_name = 'spoiler_since'")).rows[0].column_default === null && !(await held()).length);
  const r1 = await set(U[0], y1);
  check("switching it on saves the start date and an empty list", r1.since === y1 && same(r1.seen, []));
  check("...and leaves the notification switches and follows alone", (await db.query("select notif_off, follows from user_prefs where user_id = $1", [U[0]])).rows.every((x) => !x.notif_off.length && !x.follows.length));
  check("no card under way: nothing is held", !(await held()).length);
  await bell(t0, "ufc", "-1 hour"); check("a card that hasn't started holds nothing", !(await held()).length);
  await bell(y1, "ufc", "10 hours"); await set(U[1], t0);
  check("a started, unwatched card holds for the one hiding it, not for someone who started later", same(await held(), [U[0]]));
  await bell(y1, "rizin", "12 hours"); await set(U[0], y1, ["ufc|" + y1]);
  check("watching one card leaves another promotion's still held", same(await held(), [U[0]]));
  const both = await set(U[0], y1, ["rizin|" + y1]);
  check("a second phone's list is joined to the first's, not written over it", both.seen.slice().sort().join() === ["rizin|" + y1, "ufc|" + y1].join() && !(await held()).length);
  check("...and a later start date from another phone doesn't move it", (await set(U[0], t0)).since === y1);
  check("nobody can hide further back than a month", (await set(U[2], "2001-01-01")).since === await day(-30));
  { const d7 = await day(-7), d6 = await day(-6); await set(U[2], d7); await db.query("delete from card_bells"); await db.query("delete from sport_card_bells"); await bell(d7, "rizin", "168 hours");
    const gone = (await held()).length; await bell(d6, "rizin", "144 hours"); check("...and another promotion's after six days, so nothing is held that can't be marked watched", !gone && same(await held(), [U[2]])); }
  await bell(y20, "ufc", "480 hours"); await db.query("delete from card_bells where event_date <> $1", [y20]); await db.query("delete from sport_card_bells");
  check("a card older than two weeks is let go", !(await held()).length);
  check("off clears both", same(await set(U[0], null, ["ufc|" + y1]), { since: null, seen: [] }));
  check("nonsense in the list is dropped, a flood of it refused", same((await set(U[0], y1, ["<b>", "ufc|x", "ufc|" + y1, "ufc|" + y1])).seen, ["ufc|" + y1]) && !!(await set(U[0], y1, Array(61).fill("ufc|" + y1))).e &&
    !!(await as(U[0], "update user_prefs set spoiler_seen = array['a,b<script>'] where user_id = $1", [U[0]])).e);
  check("nobody can read or change another player's", !(await as(U[1], "select 1 from user_prefs where user_id = $1", [U[0]])).r.length && !(await as(U[1], "update user_prefs set spoiler_since = null where user_id = $1 returning 1", [U[0]])).r.length);
  check("who is a card behind is for the server alone, and a phone with no account can't write", !!(await as(U[0], "select * from spoiler_held()")).e && !!(await as("", "select * from spoiler_held()", [], "anon")).e && !!(await as("", "select set_spoiler_free(null, '{}')", [], "anon")).e);
  await db.close();
}

// ── Every screen ────────────────────────────────────────────────────────────
let chromium; try { ({ chromium } = await import("playwright")); } catch {}
if (!chromium) { console.error("  ✗ Playwright not installed (npm install)"); process.exit(1); }
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".png": "image/png" };
const server = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split("?")[0]); if (p === "/") p = "/index.html"; const f = join(ROOT, p); if (!f.startsWith(ROOT) || !existsSync(f)) { r.writeHead(404); r.end(); return; } r.writeHead(200, { "content-type": TYPES[extname(f)] || "application/octet-stream" }); r.end(readFileSync(f)); });
await new Promise((r) => server.listen(0, r));
const url = `http://127.0.0.1:${server.address().port}`, browser = await launchChromium(chromium);
const ME = "11111111-1111-4111-8111-111111111111", P = [[ME, "🥊 Demo"], ["22222222-2222-4222-8222-222222222222", "🐺 Riley"], ["33333333-3333-4333-8333-333333333333", "🔥 Casey"]];
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url"), TOK = b64({ alg: "HS256" }) + "." + b64({ sub: ME, email: "demo@x.test", is_anonymous: false, exp: Math.floor(Date.parse(NOW) / 1e3) + 86400, role: "authenticated" }) + ".x";
const room = { id: "r1111111-1111-4111-8111-111111111111", name: "Garage", code: "ABCD23", owner_id: ME, pass: null, pass_expires: null, show_picks: true, season_months: 2, season_cuts: [], scoring: [], room_members: P.map((p) => ({ user_id: p[0] })) };
const HOW = ["KO/TKO", "Sub", "Dec"];
const rows = [OLD, D, NEXT].flatMap((d) => P.flatMap(([u, n], w) => (d === NEXT && w ? [] : [0, 1, 2, 3, 4]).map((i) => ({ user_id: u, nickname: n, promotion: "ufc", event_date: d, event_name: "UFC", f1: NAMES[i * 2], f2: NAMES[i * 2 + 1], pick: NAMES[i * 2 + (i + w) % 2], method: HOW[(i + w) % 3], confidence: i < 2 ? 1 : 0, round: null, bonus_pick: null, updated_at: "2027-01-01T0" + w + ":00:00Z" }))))
  .concat(P.flatMap(([u, n], w) => [0, 1, 2, 3].map((i) => ({ user_id: u, nickname: n, promotion: "rizin", event_date: RZ, event_name: "RIZIN 60", f1: "Taro " + "ABCD"[i], f2: "Kenji " + "WXYZ"[i], pick: (i + w) % 2 ? "Taro " + "ABCD"[i] : "Kenji " + "WXYZ"[i], method: "KO/TKO", confidence: 0, round: null, updated_at: "2027-01-01T00:00:00Z" }))));
async function app(n, flip, st, prefs, slow = 0) {
  const ch = (id, a, b, f, marks) => ({ id, event_date: D, challenger_id: P[a][0], challenger_name: P[a][1], target_id: P[b][0], target_name: P[b][1], f1: f ? NAMES[0] : null, f2: f ? NAMES[1] : null, stake: "Loser spins the wheel 🎡", status: "accepted", created_at: "2027-01-14T10:00:00Z", responded_at: "2027-01-14T11:00:00Z", marks });
  const db = { picks: rows, rooms: [room], user_prefs: prefs || [], roast_inbox: [{ id: "1", recipient_id: ME, title: "🐺 Riley", body: `You backed the loser, not ${n.won0}`, created_at: "2027-01-17T06:00:00Z", seen_at: null }],
    challenges: [ch("c1111111-1111-4111-8111-111111111111", 0, 1, true, [{ user_id: P[flip ? 1 : 0][0], spin: "10 Pushups", spun_at: "2027-01-17T08:00:00Z", done_at: "2027-01-17T09:00:00Z" }]), ch("c2111111-1111-4111-8111-111111111111", 2, 0, false, [])] };
  const cx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block", reducedMotion: "reduce", timezoneId: "America/Chicago" }), page = await cx.newPage(), errors = [], calls = [], asked = [];
  page.on("pageerror", (e) => errors.push(e.message)); await page.clock.setSystemTime(new Date(NOW));
  await page.route((u) => !u.href.startsWith(url), async (rt) => {
    const rq = rt.request(), u = new URL(rq.url()), cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
    if (u.host === "api.github.com" || /action=parse/.test(u.search)) asked.push(u.href);
    if (!u.host.endsWith("supabase.co")) return rt.abort();
    if (rq.method() === "OPTIONS") return rt.fulfill({ status: 204, headers: cors });
    calls.push([u.pathname, rq.postData()]);
    if (slow && /spoiler_since/.test(u.search)) await new Promise((r) => setTimeout(r, slow));
    const j = (b) => rt.fulfill({ status: 200, headers: { ...cors, "content-type": "application/json" }, body: JSON.stringify(b) });
    if (/^\/auth\/v1\/user/.test(u.pathname)) return j({ id: ME, email: "demo@x.test" });
    if (/^\/auth\/v1\//.test(u.pathname)) return j({ access_token: TOK, refresh_token: "r", expires_in: 86400, user: { id: ME, email: "demo@x.test", is_anonymous: false } });
    if (/ai-breakdown/.test(u.pathname)) return j({ breakdown: "ok" });
    if (/rpc\/set_spoiler_free/.test(u.pathname)) { const b = JSON.parse(rq.postData()); db.user_prefs = [{ user_id: ME, spoiler_since: b.p_since, spoiler_seen: b.p_seen }]; return j({ since: b.p_since, seen: b.p_seen }); }
    const t = (/^\/rest\/v1\/(\w+)$/.exec(u.pathname) || [])[1];
    if (!t || rq.method() !== "GET") return j([]);
    let out = db[t] || [];
    for (const [k, ops] of ["event_date", "user_id", "promotion", "created_at"].map((k) => [k, u.searchParams.getAll(k)])) for (const op of ops) {
      const m = /^(lt|gte|eq)\.(.+)$/.exec(op); if (m) out = out.filter((x) => { const v = k === "created_at" ? Date.parse(x[k]) : x[k], w = k === "created_at" ? Date.parse(m[2]) : m[2]; return m[1] === "lt" ? v < w : m[1] === "gte" ? v >= w : v === w; }); }
    return j(Number((rq.headers().range || "0").split("-")[0]) ? [] : out);
  });
  await page.route(url + "/data.js*", (rt) => rt.fulfill({ contentType: "text/javascript", body: `var GENERATED_AT="17 Jan 2027 5:56 PM UTC",FIGHTER_ESPN={},FIGHTER_ALIASES={};` + DATA.map((k) => `var ${k}=${JSON.stringify(n[k])};`).join("") }));
  await page.route(url + "/fighter-stats.js*", (rt) => rt.fulfill({ contentType: "text/javascript", body: "" }));
  await page.route(url + "/events-extra.json*", (rt) => rt.fulfill({ contentType: "application/json", body: JSON.stringify(n.feed) }));
  await page.route(url + "/intel.json*", (rt) => rt.fulfill({ contentType: "application/json", body: JSON.stringify(n.intel) }));
  await page.addInitScript(([st, tok, me]) => {
    if (sessionStorage.getItem("_seeded")) return; sessionStorage.setItem("_seeded", "1"); sessionStorage.setItem("ufc_opened", "1");
    const s = { ufc_whatsnew_seen: "9999", ufc_howto_seen: "1", ufc_name: "🥊 Demo", ufc_wrapped_seen: "2099", ufc_season_shown: "{}", ufc_recap_seen: "2099-01-01", ufc_replay_seen: "2099-01-01", ufc_ai_consent: "1", ufc_user_id: me,
      ufc_sb_session: JSON.stringify({ user_id: me, email: "demo@x.test", access_token: tok, refresh_token: "r", expires_at: 4102444800 }) };
    if (st) s.ufc_spoiler = JSON.stringify(st);
    for (const k in s) localStorage.setItem(k, s[k]);
  }, [st, TOK, ME]);
  // The first time the loading screen lets go: was a result there to be seen?
  if (slow) await page.addInitScript(() => { const t = setInterval(() => { const b = document.getElementById("boot"); if (window._bootOff && (!b || b.classList.contains("bye"))) { clearInterval(t); if (!sessionStorage.first) sessionStorage.first = boutDecided(EVENTS[1].fights[0]) ? "seen" : "hidden"; } }, 5); });
  await page.goto(url + "/index.html", { waitUntil: "load" }); await page.waitForFunction(() => window._commRows && _challenges.length && _sportFeed, null, { timeout: 15000 }); await page.waitForTimeout(1500);
  return { cx, page, errors, calls, asked, db };
}
// All the text on the page, shown or not, with its labels and the class names
// that colour a row by its result. Clocks tick, so digits standing alone go.
const readAll = (page) => page.evaluate(() => {
  const out = [], w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let x;
  while ((x = w.nextNode())) { const p = x.parentElement, t = x.textContent.trim(); if (t && !/^(SCRIPT|STYLE)$/.test(p.tagName) && !/^\d\d?$/.test(t) && !p.closest("#cd-timer")) out.push(t); }
  document.querySelectorAll("[aria-label],[title],[alt]").forEach((e) => ["aria-label", "title", "alt"].forEach((k) => e.getAttribute(k) && out.push(k + "=" + e.getAttribute(k))));
  document.querySelectorAll("body *").forEach((e) => { const c = e.className; if (typeof c === "string" && /win|loss|lose|right|wrong|hit|miss|lbc-/i.test(c)) out.push("class=" + c); });
  return out;
});
const TOUR = [["home", ""], ["whole card", "document.querySelectorAll('.more-btn').forEach(b=>b.click())"], ["activity", "renderActivityFeed();toggleActivityFeed()"],
  ...["season", "current", "all"].map((m) => ["board, " + m, `goTab('league');setLbMode(document.querySelector('.lb-modebar .ftab[data-lbmode="${m}"]'))`]), ["board rows", "document.querySelectorAll('#lbBody .lb-row').forEach(r=>r.click())"], ["room board", `selectRoom("${room.id}")`],
  ["challenges", "openChallengeInbox()"], ["picks", "closeChalSheet();closeLeaderboard();goTab('picks')"], ["My Cards", "closePicksSheet();openMyCards()"], ["a friend's page", "closeMyCards();openFriend(_frRows().find(p=>p.user_id!==USER_ID).nickname)"], ["who picked who", `openWhoPicked("${D}")`], ["Live", "closeFriends();goTab('live')"], ["the card's own pick screen", `closeSpoiler();openFN(EVENTS.find(e=>e.date==="${D}"))`],
  ["a fighter", "if(_isOpen('spoilerBg'))closeSpoiler();openFighter({n:'Rosa Vega'})"], ["a fighter with half a page", "openFighter({n:'Una Webb'})"], ["search", "closeModal();focusSearch();{const i=document.getElementById('fighterSearch');i.value='vega';i.dispatchEvent(new Event('input',{bubbles:true}));}"],
  ["Wrapped", "closeSearch();openWrapped()"], ["what FightBot is told", `closeWrapped();document.title=JSON.stringify([_botLeague(),_buildCardSummary(EVENTS.find(e=>e.date==="${D}")),_aiFightContext("vega stone webb",NAMES0),_botFightData(),resolvedPicks,_challenges])`.replace("NAMES0", JSON.stringify(NAMES))],
  ["menu", "openMoreMenu()"], ["RIZIN", "closeMoreMenu();setSport('rizin')"], ["RIZIN's board", "goTab('league')"], ["RIZIN rows", "document.querySelectorAll('#lbBody [role=button]').forEach(r=>r.click())"], ["RIZIN picks", "closeLeaderboard();goTab('picks')"]];
const LAB = ["home", "week", "party", "iq", "model", "matchup"];
async function tour(page, errors) {
  const seen = {};
  for (const [name, js] of TOUR) { if (js) await page.evaluate(js); await page.waitForTimeout(js.includes("goTab") || js.includes("select") ? 700 : 350); seen[name] = (await readAll(page)).concat(await page.title()); }
  for (const t of LAB) { await page.goto(url + "/lab.html#" + t); await page.waitForTimeout(700); seen["Fight Lab, " + t] = await readAll(page); }
  if (errors.length) seen.errors = errors.slice();
  return seen;
}
try {
  const [a, b, off, none] = await Promise.all([app(A, false, ON, [{ user_id: ME, spoiler_since: ON.since, spoiler_seen: [] }]), app(B, true, ON, [{ user_id: ME, spoiler_since: ON.since, spoiler_seen: [] }]), app(A, false, null), app(A, false, null)]);
  const [sa, sb, so] = await Promise.all([tour(a.page, a.errors), tour(b.page, b.errors), tour(off.page, off.errors)]);
  check("no script errors on the way round", !sa.errors && !sb.errors && !so.errors, String(sa.errors || sb.errors || so.errors));
  for (const k of Object.keys(sa)) { const x = sa[k].join("\n"), y = sb[k].join("\n"); check(`hidden, ${k}: reads the same whoever won`, x === y, x === y ? "" : sa[k].filter((t) => !sb[k].includes(t)).slice(0, 6).join(" · ") + "  vs  " + sb[k].filter((t) => !sa[k].includes(t)).slice(0, 6).join(" · ")); }
  check("the tour sees results at all: with the mode off the same screens do say who won", so["board, season"].join() !== sa["board, season"].join() && /beat|✓|class=.*(win|hit)/i.test(so["My Cards"].join("\n") + so.picks.join("\n")) && /You backed the loser/.test(so.home.join("\n")) && !/You backed the loser/.test(sa.home.join("\n")));
  check("off, the new switch says so and nothing else on Home mentions it", !/results hidden|Not counting/.test(so.home.join("\n")) && so.home.includes("Spoiler-free"));
  check("on, Home says which cards are hidden and the board says what it isn't counting", /2 cards: results hidden/.test(sa.home.join("\n")) && /Not counting UFC 400 yet/.test(sa["board, season"].join("\n")) && /Not counting RIZIN 60 yet/.test(sa["RIZIN's board"].join("\n")));
  check("the live polls never ask for a hidden card", !a.asked.length, a.asked.join());

  // FightBot, the switch and "I've watched it", on the phone left at home.
  await none.page.evaluate(() => { closeTrashSheet(); closeLeaderboard(); openSpoiler(); }); await none.page.click("#spoilerBody [role=switch]"); await none.page.waitForTimeout(3200);
  const on = await none.page.evaluate(() => ({ st: Spoiler.state(), strip: document.getElementById("spStrip").textContent, dead: !boutDecided(EVENTS[1].fights[0]), chip: (openMoreMenu(), closeMoreMenu(), document.querySelector("#spoilerBtn span").dataset.now) }));
  check("one tap turns it on, last night's card included, and tells the account", on.st.on && on.st.since === D && !on.st.dirty && on.st.uid === ME && /UFC 400: results hidden/.test(on.strip) && on.dead && on.chip === "On" && none.db.user_prefs[0].spoiler_since === D, JSON.stringify(on));
  await none.page.evaluate(() => _aiFetch(JSON.stringify({ action: "guide", question: "who won?" }))); await none.page.waitForTimeout(200);
  check("FightBot is told not to look anything up", none.calls.some(([p, x]) => /ai-breakdown/.test(p) && JSON.parse(x).hideResults === true));
  await none.page.evaluate(() => goTab("live")); await none.page.waitForTimeout(200);
  check("the Live tab asks before it shows anything", await none.page.evaluate(() => _isOpen("spoilerBg") && !_isOpen("fnMode")));
  await none.page.click("#spoilerBody .sp-card button"); await none.page.waitForTimeout(3600);
  const back = await none.page.evaluate(() => ({ st: Spoiler.state(), won: EVENTS[1].fights[0].winner, up: _isOpen("recap-overlay") || _isOpen("rp"), strip: document.getElementById("spStrip").hidden, txt: document.getElementById("recap-overlay").textContent }));
  check("“I've watched it”: the results are back, the night opens, the strip goes", back.won === A.won0 && back.up && back.strip && /UFC 400/.test(back.txt) && back.st.on && back.st.seen.includes("ufc|" + D) && none.db.user_prefs[0].spoiler_seen.includes("ufc|" + D), JSON.stringify({ ...back, txt: back.txt.slice(0, 80) }));

  // Another phone, and another player.
  const other = await app(A, false, null, [{ user_id: ME, spoiler_since: ON.since, spoiler_seen: [] }], 700); await other.page.waitForTimeout(3000);
  check("a second phone takes the account's choice and hides the card too", await other.page.evaluate(() => Spoiler.state().on && !boutDecided(EVENTS[1].fights[0])));
  check("...before its loading screen lets go, so no result is ever on screen", await other.page.evaluate(() => sessionStorage.first) === "hidden", await other.page.evaluate(() => sessionStorage.first));
  const lent = await app(A, false, { ...ON, uid: "99999999-9999-4999-8999-999999999999", dirty: true }, []); await lent.page.waitForTimeout(3000);
  check("a choice someone else left on this phone never goes to this account, and lets go", !lent.calls.some(([p]) => /set_spoiler_free/.test(p)) && await lent.page.evaluate(() => !Spoiler.state().on && boutDecided(EVENTS[1].fights[0])));
  const late = await app(A, false, { ...ON, uid: ME, dirty: true }, []); await late.page.waitForTimeout(1200);
  check("a change made offline goes up later instead of being undone", late.calls.some(([p]) => /set_spoiler_free/.test(p)) && await late.page.evaluate(() => Spoiler.state().on && !Spoiler.state().dirty));
} finally { await browser.close(); server.close(); }

// ── Where else a result arrives ─────────────────────────────────────────────
check("both live polls skip a hidden card", (html.match(/return !Spoiler\.hidden\("ufc",ev\.date\)&&evMs>=now-36\*HOUR_MS/g) || []).length === 2);
const push = read("supabase/functions/send-push/index.ts"), ai = read("supabase/functions/ai-breakdown/index.ts");
check("only result and trash talk alerts are ever held, never a card starting", /SPOILER_KINDS = new Set\(\["result", "roast"\]\)/.test(push));
check("FightBot's server looks nothing up when asked not to", /const webSearch = !hideResults && /.test(ai) && /hideResults === true/.test(ai));
check("the reminders and pick locks know nothing about it", !/spoiler_(held|since|seen)|Spoiler\./.test(read("supabase/functions/send-reminders/index.ts") + read("scoring.js")));
check("sw.js, the page and the Lab ask for the same spoiler.js", new Set([...html.matchAll(/spoiler\.js\?v=([\w-]+)/g), ...read("lab.html").matchAll(/spoiler\.js\?v=([\w-]+)/g), ...read("sw.js").matchAll(/spoiler\.js\?v=([\w-]+)/g)].map((m) => m[1])).size === 1);
check("privacy.html says it", /spoiler-free mode/.test(read("privacy.html")));

if (failures) { console.error(`\n${failures} spoiler-free check(s) failed`); process.exit(1); }
console.log("\nSpoiler-free checks passed");
