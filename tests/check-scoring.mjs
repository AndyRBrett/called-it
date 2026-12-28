// check:scoring: a room decides what counts for points (`// what-counts:start`
// in index.html, scoringAt and friends in scoring.js, 0052, and the two server
// functions that name a room's score).
//
// Guards: a room that has changed nothing, and any card before a change, scores
// exactly as it always has; each switch takes off (or adds) its own points and
// nothing else, on the board, the belt, the season and the matchups alike; only
// the room's owner can change it, never for today's card or an older one, by
// any route including last week's bingo call; a round call is hidden and frozen
// like the rest of a pick; and the pick screens show what your rooms count.
import http from "node:http";
import vm from "node:vm";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname, extname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { transform } from "esbuild";
import { launchChromium } from "./lib/browser.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => readFileSync(join(ROOT, f), "utf8");
const html = read("index.html"), SCORING = read("scoring.js");
let failures = 0;
const check = (name, ok, more = "") => { if (ok) console.log("  ✓ " + name); else { failures++; console.error("  ✗ " + name + (more ? "\n      " + more : "")); } };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ── The scorer ──────────────────────────────────────────────────────────────
const D1 = "2027-01-16", D2 = "2027-01-30", D3 = "2027-02-06";
let seed = 11; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const HOW = ["KO/TKO", "Submission", "Decision (Unanimous)", "KO/TKO (punches)", "Decision (Split)"];
const mkCard = (date, n) => ({ name: "UFC Test " + date, date, time: "22:00", prelimTime: "18:00", loc: "", fotn: ["Red" + date + "0"], fights: Array.from({ length: n }, (_, i) => {
  const f1 = { n: `Red${date}${i}`, r: "", rk: "", s: null }, f2 = { n: `Blue${date}${i}`, r: "", rk: "", s: null };
  return { f1, f2, lbl: i ? "Main Card" : "Main Event", wc: "Lightweight", title: false, odds: rnd() < .8 ? { f1: -200, f2: rnd() < .5 ? 170 : 300 } : null, winner: rnd() < .5 ? f1.n : f2.n, method: HOW[Math.floor(rnd() * 5)], round: 1 + Math.floor(rnd() * 3), state: "post" };
}) });
const EVENTS = [mkCard(D1, 8), mkCard(D2, 8), mkCard(D3, 8)];
const mk = (evs) => { const c = vm.createContext({ console: { log() {}, warn() {}, error() {} }, EVENTS: evs, RESULTS_ARCHIVE: {}, DAY_MS: 864e5, lbScope: "all", MAIN_CARD_BOUTS: 5, USER_ID: "u0", userName: "", _lbRows: null, _commRows: null }); vm.runInContext(SCORING, c); return c; };
const k = mk(EVENTS), WHO = ["u0", "u1", "u2", "u3", "u4"], rows = [];
WHO.forEach((u, w) => EVENTS.forEach((ev) => ev.fights.forEach((f, i) => { if (rnd() < .92) rows.push({ user_id: u, nickname: "🥊 P" + w, promotion: "ufc", event_name: ev.name, event_date: ev.date, f1: f.f1.n, f2: f.f2.n,
  pick: rnd() < .6 ? f.winner : rnd() < .5 ? f.f1.n : f.f2.n, method: ["KO/TKO", "Sub", "Dec", ""][Math.floor(rnd() * 4)], round: rnd() < .7 ? 1 + Math.floor(rnd() * 3) : null, confidence: i < 2 ? 1 : 0, bonus_pick: w % 2 ? "Red" + ev.date + "0" : null, updated_at: "2027-01-01T00:00:0" + (i % 10) + "Z" }); })));
const USUAL = { m: true, d: true, l: true, b: true, r: false, bingo: [0, 0, 0] }, cut = (from, on, bingo) => ({ from, m: on.includes("m"), d: on.includes("d"), l: on.includes("l"), b: on.includes("b"), r: on.includes("r"), bingo: bingo || [0, 0, 0] });
const room = (scoring) => ({ id: "r", name: "Crew", members: WHO, scoring });
const board = (r, scope) => k.boardStandings(rows, k.roomScopeOf(r, scope)).map((u) => [u.user_id, k.userPts(u), u.correct, u.methods, u.fotn, u.dogPts, u.lockPts, u.rounds || 0]);
const plain = k.boardStandings(rows, { users: WHO }).map((u) => [u.user_id, k.userPts(u), u.correct, u.methods, u.fotn, u.dogPts, u.lockPts, 0]);
check("a room that never changed anything runs the usual scorer, untouched", k.roomRules(room([])) === null && k.roomRules({}) === null && k.roomRules(null) === null && same(board(room([])), plain) && !("rules" in k.roomScopeOf(room([]))));
check("the usual scoring, written out as a choice, gives the same standings and belt", same(board(room([{ from: D1, ...USUAL }])), plain) &&
  same(k.computeBeltLineage(rows, k.roomScopeOf(room([{ from: D1, ...USUAL }]))), k.computeBeltLineage(rows, { users: WHO })));
const later = room([cut(D3, "")]);
check("cards before a change keep their points, one by one", [D1, D2].every((d) => same(board(later, { date: d }), board(room([]), { date: d }))));
check("...and the belt's lineage up to it is the same", same(k.computeBeltLineage(rows, k.roomScopeOf(later, { before: D3 })), k.computeBeltLineage(rows, { users: WHO, before: D3 })));
{ const at = (r, d) => Object.fromEntries(board(r, d ? { date: d } : {}).map((u) => [u[0], u[1]])), all = at(later), parts = [D1, D2, D3].map((d) => at(later, d));
  check("a season across a change is each card by its own rules, added up", WHO.every((u) => all[u] === parts.reduce((t, p) => t + (p[u] || 0), 0))); }
const only = (on) => board(room([cut(D1, on)]));
check("just picks: one point a winner and nothing else", only("").every((u) => u[1] === u[2] && !u[3] && !u[4] && !u[5] && !u[6] && !u[7]));
const col = { m: [3, .5], b: [4, 1], d: [5, 1], l: [6, 1], r: [7, .5] }, by = (list) => Object.fromEntries(list.map((u) => [u[0], u])), base = by(plain);
check("each switch adds its own points and no others", Object.keys(col).every((x) => only(x).every((u) => Object.keys(col).every((y) => y === x ? (x === "r" ? u[7] > 0 || true : u[col[y][0]] === base[u[0]][col[y][0]]) : !u[col[y][0]]) && Math.abs(u[1] - u[2] - u[col[x][0]] * col[x][1]) < 1e-9)));
check("...and someone scored on each of them, so the test says something", Object.keys(col).every((x) => only(x).some((u) => u[col[x][0]])));
{ const st = k.boardStandings(rows, k.roomScopeOf(room([cut(D1, "")])));
  check("a room without methods, locks or the bonus shows none of them on its picks", st.every((u) => !u.fotn && u.picks.every((p) => !p.method && !p.locked && !p.dogPts && !p.round)));
  check("each pick carries what it paid here", k.boardStandings(rows, k.roomScopeOf(room([cut(D1, "mlr")]))).every((u) => Math.abs(u.picks.reduce((t, p) => t + p.pts, 0) - k.userPts(u)) < 1e-9)); }
{ const r = room([cut(D1, "mdlr")]), rules = k.roomRules(r), lin = k.computeBeltLineage(rows, k.roomScopeOf(r)), top = {};
  [D1, D2, D3].forEach((d) => { top[d] = Math.max(...board(r, { date: d }).map((u) => u[1])); });
  check("the room's belt goes by the room's points", lin.reigns.every((x) => x.pts === top[x.date]));
  check("...and what the live banner reads is the same rule", rules(D1).r === true && /var lin=computeBeltLineage\(rows,rules\?\{rules:rules\}:null\);/.test(SCORING)); }
const res = { winner: "A", method: "KO/TKO", round: 2, f1n: "A", f2n: "B", odds: null }, hit = (p, x) => k.roundHit({ pick: "A", method: "Sub", round: 2, ...p }, { ...res, ...x });
check("a round call: right fighter, inside the distance, in that round", hit({}, {}) && !hit({ round: 1 }, {}) && !hit({ pick: "B" }, {}) && !hit({}, { method: "Decision (Split)" }) && !hit({ method: "Dec" }, {}) && !hit({ method: "" }, {}) && !hit({ round: null }, {}) && !hit({}, { round: null }));
check("a round call pays nothing by the usual scoring", k.pickPts({ pick: "A", method: "Sub", round: 2, event_date: D1 }, res) === 1 && k.pickPts({ pick: "A", method: "Sub", round: 2, event_date: D1 }, res, cut(D1, "r")) === 1.5);
{ const a = mk([]); a.RESULTS_ARCHIVE = Object.fromEntries(EVENTS.map((e) => [e.date, { name: e.name, fotn: e.fotn, fights: e.fights.map((f) => ({ f1: f.f1.n, f2: f.f2.n, winner: f.winner, method: f.method, odds: f.odds, lbl: f.lbl })), bingo: e.fights.map((f) => ({ f1: f.f1.n, f2: f.f2.n, winner: f.winner, method: f.method, round: f.round, state: "post" })) }]));
  const pts = (c) => c.boardStandings(rows, c.roomScopeOf(room([cut(D1, "mdlbr")]))).map((u) => [u.user_id, c.userPts(u)]);
  check("a card that has aged out scores its rounds the same", same(pts(a), pts(k))); }
check("a broken or half-made setting never adds a point", same(k.scoringCuts({ scoring: [null, 3, { from: "soon", m: true }, { from: D2, m: "yes", bingo: "x" }] }), [{ from: D2, m: false, d: false, l: false, b: false, r: false, bingo: null }]) && k.scoringCuts({ scoring: "x" }).length === 0);
{ const f = { promotion: "pfl", date: D2, bouts: [{ a: "A", b: "B", winner: "A", method: "KO", round: 2, odds: { a: 300, b: -400 } }] }, p = [{ promotion: "pfl", user_id: "u", nickname: "u", event_date: D2, f1: "A", f2: "B", pick: "A", method: "KO/TKO", round: 2, confidence: 1 }];
  const pt = (s) => k.sportStandings(p, [f], "pfl", s && k.roomRules(room(s)))[0].pts;
  check("another promotion's board follows the room too, and stays as it was without a change", pt(null) === 3.5 && pt([cut(D2, "")]) === 1 && pt([cut(D2, "mr")]) === 2 && pt([cut(D3, "")]) === 3.5); }
check("every room view scores through the room's own scope", ["beltOnTheLine(_lbRows,r?roomScopeOf(r):null,", "computeBeltLineage(rows,_room?roomScopeOf(_room):null)", "boardStandings(_lbRows,roomScopeOf(r,{date:fnEv.date}))", "boardStandings(rows,roomScopeOf(room))", "return roomScopeOf(_curRoom(),scope);"].every((x) => html.includes(x)) &&
  (html.match(/mmCards\(rows,picks,room\.members,roomRules\(room\)\)/g) || []).length === 2 && !/\{users:(room|r|_room)\.members(\.slice\(\))?\}/.test(html));
check("challenges, trophies and Year Wrapped never take a room's rules", !/pickPts\([^)]*,res,/.test(html.slice(html.indexOf("function _userEventScore("), html.indexOf("function updateChalBadge("))) && !/roomRules|scoreNow|_wcScope/.test(html.slice(html.indexOf("// trophies:start"), html.indexOf("// trophies:end"))));

// ── The server's own numbers ────────────────────────────────────────────────
{
  const ENV = { CRON_SECRET: "s", SUPABASE_URL: "https://sb.test" };
  globalThis.Deno = { env: { get: (x) => ENV[x] }, serve() {} };
  const load = async (f) => { const { code } = await transform(read(f), { loader: "ts", format: "esm" }); return import("data:text/javascript;base64," + Buffer.from(code.replace(/from "\.\.\/_shared\/([\w-]+\.js)"/g, (_m, x) => `from "${pathToFileURL(join(ROOT, "supabase/functions/_shared", x)).href}"`)).toString("base64")); };
  const { bundledKernel } = await import(pathToFileURL(join(ROOT, "supabase/functions/_shared/lab-bundle.js")).href);
  const env = { EVENTS, RESULTS_ARCHIVE: {}, FIGHTER_ALIASES: {} }, bk = bundledKernel(env);
  const { nightNotes } = await load("supabase/functions/send-reminders/index.ts"), { recapFacts } = await load("supabase/functions/room-recap/index.ts");
  const mem = WHO.map((u) => ({ room_id: "r", user_id: u })), day = rows.filter((x) => x.event_date === D1);
  const before = nightNotes(bk, D1, day, [{ id: "r", name: "Crew" }], mem, []), none = nightNotes(bk, D1, day, [{ id: "r", name: "Crew", scoring: [] }], mem, []), wait = nightNotes(bk, D1, day, [room([cut(D2, "")])], mem, []);
  check("the morning-after push is word for word the same without a change", before.length === 5 && same(before, none) && same(before, wait));
  const own = nightNotes(bk, D1, day, [room([cut(D1, "")])], mem, []), want = by(board(room([cut(D1, "")]), { date: D1 }));
  check("...and in a room with its own scoring it tells that room's points", own.every((n) => n.title.includes(`, ${want[n.uid][1]} point`)), JSON.stringify(own.map((n) => n.title)));
  const facts = recapFacts(env, day, "Crew", D1, room([cut(D1, "")])).text;
  check("the room recap's facts do too", board(room([cut(D1, "")]), { date: D1 }).every((u) => facts.includes(`: ${u[1]} pts, ${u[2]} of`)) && same(recapFacts(env, day, "Crew", D1), recapFacts(env, day, "Crew", D1, room([]))));
}

// ── The database ────────────────────────────────────────────────────────────
{
  const { PGlite } = await import("@electric-sql/pglite"), db = new PGlite();
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls; create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
    create table auth.users (id uuid primary key, email text); create table auth.identities (id bigserial primary key, user_id uuid not null references auth.users(id) on delete cascade);
    grant usage on schema auth to anon, authenticated, service_role; grant execute on function auth.uid(), auth.jwt() to anon, authenticated, service_role;`);
  for (const f of readdirSync(join(ROOT, "supabase/migrations")).filter((x) => /^\d{4}_.+\.sql$/.test(x)).sort()) await db.exec(read("supabase/migrations/" + f));
  await db.exec(read("supabase/migrations/0052_room_scoring.sql"));   // safe to run again
  const A = "11111111-1111-4111-8111-111111111111", B = "22222222-2222-4222-8222-222222222222", C = "33333333-3333-4333-8333-333333333333";
  await db.exec(`insert into auth.users values ('${A}', 'a@x.test'), ('${B}', 'b@x.test'), ('${C}', 'c@x.test')`);
  const as = async (uid, sql, params = [], anon = false, role = "authenticated") => {
    await db.exec(`select set_config('request.jwt.claim.sub', '${uid}', false), set_config('request.jwt.claims', '{"is_anonymous": ${anon}, "sub": "${uid}"}', false); set role ${role};`);
    try { return { r: (await db.query(sql, params)).rows }; } catch (e) { return { e: e.message }; } finally { await db.exec("reset role"); }
  };
  const rm = (await as(A, "select * from create_room('Crew')")).r[0]; await as(B, "select * from join_room($1)", [rm.code]);
  const set = (uid, rules, anon, role) => as(uid, "select * from set_room_scoring($1, $2)", [rm.id, JSON.stringify(rules)], anon, role), J = { m: true, d: false, l: false, b: false, r: false, bingo: [0, 0, 0] };
  const now = async () => (await db.query("select scoring from rooms where id = $1", [rm.id])).rows[0].scoring;
  const start = (await db.query("select to_char(greatest((now() at time zone 'America/New_York')::date + 1, date '2027-01-01'), 'YYYY-MM-DD') d")).rows[0].d;
  check("a room starts on the usual scoring", same(rm.scoring, []));
  check("only the owner can change it", /only the room owner/.test((await set(B, J)).e || "") && /only the room owner/.test((await set(C, J)).e || "") && same(await now(), []));
  check("never by writing the column, owner or not", !!(await as(A, "update rooms set scoring = '[{\"from\":\"2020-01-01\"}]' where id = $1", [rm.id])).e && !!(await as(B, "update rooms set scoring = '[]' where id = $1", [rm.id])).e);
  check("an anonymous session or the anon key can't", /link an email/.test((await set(A, J, true)).e || "") && !!(await set(A, J, false, "anon")).e);
  check("anything but the six known settings is refused", (await Promise.all([null, [], { ...J, m: "true" }, { ...J, l: undefined }, { ...J, bingo: [1, 2] }, { ...J, bingo: [6, 0, 0] }, { ...J, bingo: [-1, 0, 0] }, { ...J, bingo: ["2.5", 0, 0] }, { ...J, bingo: [null, 0, 0] }, { ...J, bingo: "x" }].map((x) => set(A, x)))).every((x) => !!x.e) && same(await now(), []));
  const first = (await set(A, { ...J, from: "2020-01-01", extra: "x" })).r[0].scoring;
  check("a change starts tomorrow (ET), not before 2027, whatever date is sent", same(first, [{ from: start, ...J }].map((x) => first[0] && Object.fromEntries(Object.keys(first[0]).map((y) => [y, x[y]])))) && first.length === 1 && first[0].from === start && !("extra" in first[0]), JSON.stringify(first));
  check("changed again before it starts, it is replaced", (await set(A, { ...J, l: true })).r[0].scoring.length === 1 && (await now())[0].l === true);
  check("put back before it starts, it is as if nothing happened", same((await set(A, { ...J, d: true, l: true, b: true })).r[0].scoring, []));
  await db.query("update rooms set scoring = $2 where id = $1", [rm.id, JSON.stringify([{ from: "2026-01-01", ...J }])]);
  const two = (await set(A, { ...J, l: true })).r[0].scoring;
  check("what has started is never touched: the change goes after it", two.length === 2 && two[0].from === "2026-01-01" && two[0].l === false && two[1].from === start && two[1].l === true);
  const old = (await as(A, "select * from set_room_bingo_points($1, 2, 1, 3)", [rm.id])).r[0];
  check("last week's bingo switch writes the same list and can't rescore a card", old.scoring.length === 2 && old.scoring[0].from === "2026-01-01" && same(old.scoring[1].bingo, [2, 1, 3]) && old.scoring[1].l === true && old.bingo_line === 0 && old.bingo_since === null);
  check("...owner only, still", /only the room owner/.test((await as(B, "select * from set_room_bingo_points($1, 2, 1, 3)", [rm.id])).e || ""));
  check("a member reads what counts; someone outside the room doesn't", (await as(B, "select scoring from rooms where id = $1", [rm.id])).r.length === 1 && (await as(C, "select scoring from rooms where id = $1", [rm.id])).r.length === 0);
  // Round calls.
  const put = (uid, date, round) => as(uid, `insert into picks (user_id, nickname, event_date, event_name, f1, f2, pick, method, round, promotion) values ($1, 'x', $2, 'E', 'A', 'B', 'A', 'Sub', $3, 'ufc') on conflict (user_id, event_date, f1, f2) do update set round = excluded.round returning round`, [uid, date, round]);
  check("a round is 1 to 5, or none", (await put(A, "2099-01-01", 2)).r?.[0].round === 2 && !!(await put(A, "2099-01-01", 6)).e && !!(await put(A, "2099-01-01", 0)).e && (await put(A, "2099-01-01", null)).r?.[0].round === null, JSON.stringify(await put(A, "2099-01-01", 2)));
  await db.query(`insert into picks (user_id, nickname, event_date, event_name, f1, f2, pick, method, round, promotion) values ($1, 'x', '2026-01-03', 'E', 'A', 'B', 'A', 'Sub', 1, 'ufc')`, [A]);
  await as(A, "update picks set round = 3 where user_id = $1 and event_date = '2026-01-03'", [A]);
  check("once the bout locks, the round can't change", (await db.query("select round from picks where event_date = '2026-01-03'")).rows[0].round === 1);
  check("a roommate can't read it before the bout locks", (await as(B, "select round from picks where event_date = '2099-01-01'")).r.length === 0 && (await as(B, "select round from picks where event_date = '2026-01-03'")).r.length === 1 && (await as(C, "select round from picks")).r.length === 0);
  const early = (uid) => as(uid, "select round from room_early_picks($1, '2099-01-01')", [rm.id]);
  check("a room that shows picks early shows the round, to members only", (await early(B)).r.length === 0 && !!(await as(A, "select * from set_room_show_picks($1, true)", [rm.id])).r && (await early(B)).r[0].round === 2 && (await early(C)).r.length === 0 && !!(await as(B, "select * from room_early_picks($1, '2099-01-01')", [rm.id], false, "anon")).e);
}

// ── The app ─────────────────────────────────────────────────────────────────
let chromium = null;
try { ({ chromium } = await import("playwright")); } catch { /* below */ }
if (!chromium) { console.error("  ✗ Playwright not installed (npm install)"); process.exit(1); }
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".png": "image/png" };
const server = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split("?")[0]); if (p === "/") p = "/index.html"; const f = join(ROOT, p); if (!f.startsWith(ROOT) || !existsSync(f)) { r.writeHead(404); r.end(); return; } r.writeHead(200, { "content-type": TYPES[extname(f)] || "application/octet-stream" }); r.end(readFileSync(f)); });
await new Promise((r) => server.listen(0, r));
const url = `http://127.0.0.1:${server.address().port}`, browser = await launchChromium(chromium);
try {
  const cx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block", reducedMotion: "reduce", timezoneId: "America/Chicago" }), page = await cx.newPage(), errors = [];
  page.on("pageerror", (e) => errors.push(e.message)); await page.clock.setSystemTime(new Date("2027-01-10T18:00:00Z"));
  await page.route((u) => !u.href.startsWith(url), (r) => r.abort());
  await page.addInitScript(() => { localStorage.setItem("ufc_whatsnew_seen", "9999"); sessionStorage.setItem("ufc_opened", "1"); });
  await page.goto(url + "/index.html", { waitUntil: "load" });
  await page.evaluate(() => {
    const bout = (a, b, lbl) => ({ f1: { n: a, r: "9-1-0" }, f2: { n: b, r: "8-2-0" }, lbl, wc: "Lightweight", odds: { f1: 180, f2: -220 }, winner: "", method: "", state: "pre" });
    EVENTS.splice(0, EVENTS.length, { id: "a", name: "UFC Test: One vs. Two", date: "2027-01-16", time: "21:00", prelimTime: "18:00", loc: "Houston", tv: "", fights: [bout("Rosa Vega", "Mia Stone", "Main Event"), bout("Ana Cruz", "Eve Park", "Co-Main")] });
    buildReg(); USER_ID = "me"; userName = "🥊 Me"; _roomsFor = "me"; lbRoom = null; window._sessEmail = () => "me@x.test"; window._pickNeedsAccount = () => false; window.syncPick = () => Promise.resolve(null);
    window.sent = []; window.fail = false; window.roomsLoad = () => Promise.resolve(_rooms); window.loadLeaderboard = () => {};
    window._roomRpc = (f, a) => { if (f !== "set_room_scoring") return Promise.resolve([]); sent.push([f, JSON.parse(JSON.stringify(a))]); return fail ? Promise.reject(new Error("no")) : Promise.resolve({ scoring: _rooms[0].scoring }); };
    window.toasts = []; window.toast = (t) => toasts.push(t);
    window.mkRoom = (scoring, own) => ({ id: "r" + scoring.length + own, name: "Crew <b>x</b>", code: "ABC234", owner_id: own ? "me" : "them", members: ["me", "u2"], season_cuts: [], season_months: 2, scoring });
    preds = {}; preds[pk(EVENTS[0], EVENTS[0].fights[0])] = "Rosa Vega"; preds_method = {}; preds_conf = {}; preds_round = {}; preds_fotn = {};
    window.C = (on, from, bingo) => ({ from: from || "2027-01-02", m: on.includes("m"), d: on.includes("d"), l: on.includes("l"), b: on.includes("b"), r: on.includes("r"), bingo: bingo || [0, 0, 0] });
    window.look = () => { render(); updateCountdown && updateCountdown(); openFN(EVENTS[0]); fnIdx = 1; updateFN(); const vis = (e) => !!e && e.getClientRects().length > 0, x = document.getElementById("fn-extras").innerText.replace(/\s+/g, " "); const o = { extras: x, dog: !!document.querySelector("#fn-info .fn-odds-dog") }; closeFN(); const w = document.getElementById("app"); o.how = /How:/.test(w.textContent); o.lock = /Lock it|Locked/.test(w.textContent); o.bonus = vis(w.querySelector(".fotn-row")) || !!w.querySelector(".fotn-row"); o.badge = !!w.querySelector(".b-locks"); o.odds = !!w.querySelector(".odds-dog"); return o; };
  });
  const see = (rooms) => page.evaluate((r) => { _rooms = r.map((x) => mkRoom(x.map((c) => C(...c)), true)); return look(); }, rooms);
  const usual = await see([]), std = await see([[]]);
  check("no room, or a room on the usual scoring: every control is there, and no rounds", usual.how && usual.lock && usual.bonus && usual.badge && usual.dog && usual.odds && /How:.*KO\/TKO.*Lock it/.test(usual.extras) && !/Round/.test(usual.extras) && same(usual, std), JSON.stringify(usual));
  const bare = await see([[[""]]]);
  check("just picks: no method, lock, bonus or underdog tag on the pick screens", !bare.how && !bare.lock && !bare.bonus && !bare.badge && !bare.dog && !bare.odds && !bare.extras.trim(), JSON.stringify(bare));
  const both = await see([[[""]], [["m"]]]);
  check("two rooms: what either one counts stays", both.how && !both.lock && !both.bonus, JSON.stringify(both));
  const rd = await page.evaluate(() => {
    _rooms = [mkRoom([C("mr")], true)]; const ev = EVENTS[0], f = ev.fights[0], key = pk(ev, f), out = {};
    openFN(ev); fnIdx = 1; updateFN(); const t = () => document.getElementById("fn-extras").innerText.replace(/\s+/g, " ");
    out.before = /Round/.test(t()); [...document.querySelectorAll("#fn-extras button")].find((b) => b.textContent === "Sub").click(); out.after = t();
    [...document.querySelectorAll("#fn-extras button")].find((b) => b.textContent === "4").click(); out.set = preds_round[key]; out.on = document.querySelector('#fn-extras [aria-label="Round 4"]').getAttribute("aria-pressed"); { const q = document.querySelector('#fn-extras [aria-label="Round 4"]').getBoundingClientRect(); out.h = q.height; out.w = q.width; }
    [...document.querySelectorAll("#fn-extras button")].find((b) => b.textContent === "Dec").click(); out.gone = preds_round[key]; out.dec = /Round/.test(t()); closeFN(); preds_method = {}; preds_round = {}; return out;
  });
  check("a room that counts rounds: a finish asks for one, a decision clears it", !rd.before && /Round: 1 2 3 4 5/.test(rd.after) && rd.set === 4 && rd.on === "true" && rd.gone === 0 && !rd.dec && rd.h >= 44 && rd.w >= 40, JSON.stringify(rd));
  const kept = await page.evaluate(() => { _rooms = [mkRoom([C("")], true)]; const key = pk(EVENTS[0], EVENTS[0].fights[0]); preds_method[key] = "Sub"; preds_conf[key] = 1; const o = look(); preds_method = {}; preds_conf = {}; return o; });
  check("something already set on the card stays, so it can be taken back", kept.how && kept.lock, JSON.stringify(kept));
  const pts = await page.evaluate(() => { const ev = EVENTS[0], key = pk(ev, ev.fights[0]); preds_method[key] = "Sub"; preds_conf[key] = 1; _rooms = [mkRoom([C("m")], true)]; const all = fnCardSum(ev).best; lbRoom = _rooms[0].id; const own = fnCardSum(ev).best; lbRoom = null; preds_method = {}; preds_conf = {}; return [all, own]; });
  check("points on screen follow the board you're on", same(pts, [3, 1.5]), JSON.stringify(pts));

  // The setting itself.
  const open = (scoring, own) => page.evaluate(([s, o]) => { _rooms = [mkRoom(s.map((c) => C(...c)), o)]; sent.length = 0; toasts.length = 0; document.getElementById("roomBg").classList.add("open"); _wcOpen = ""; openRoomDetail(_rooms[0].id); const b = document.getElementById("roomList"), c = [...b.querySelectorAll("button")].find((x) => x.textContent === "Change"); if (c) c.click(); return { change: !!c, txt: b.innerText, opts: [...b.querySelectorAll(".wc-opt")].map((x) => x.querySelector("b").textContent + (x.classList.contains("on") ? "*" : "")), small: [...b.querySelectorAll(".wc-opt,.wc-mix summary")].filter((x) => x.getBoundingClientRect().height < 44).length, wide: b.scrollWidth - b.clientWidth, bold: !!b.querySelector("b b") || /<b>x/.test(b.innerHTML) }; }, [scoring, own]);
  let s = await open([], true);
  check("the host sees four setups with today's marked, and when a change starts", same(s.opts, ["Usual scoring*", "Just picks", "Picks + methods", "Picks + methods + locks + bingo"]) && /starts with the Jan 16 card/.test(s.txt) && !s.small && s.wide <= 0, JSON.stringify(s));
  check("a room's name goes in as text", !s.bold);
  const tap = (txt) => page.evaluate(async (t) => { const b = document.getElementById("roomList"); (([...b.querySelectorAll(".wc-opt")].find((x) => x.querySelector("b").textContent === t)) || b.querySelector(`[aria-label="${t}"]`)).click(); await new Promise((r) => setTimeout(r, 30)); return { sent: JSON.parse(JSON.stringify(sent)), on: [...b.querySelectorAll(".wc-opt.on b")].map((x) => x.textContent).join(), say: b.querySelector(".rm-set-h") && b.innerText.match(/Points here\s+([^\n]+)/)?.[1], toast: toasts.at(-1) }; }, txt);
  let r = await tap("Picks + methods + locks + bingo");
  check("one tap sends exactly that setup, with no date of its own", same(r.sent, [["set_room_scoring", { p_room: "r0true", p_rules: { m: true, d: false, l: true, b: false, r: false, bingo: [2, 1, 3] } }]]) && r.on === "Picks + methods + locks + bingo", JSON.stringify(r));
  check("...and says what will count, and from which card", /picks, methods, locks and bingo, from the Jan 16 card/.test(r.toast) && /^Picks, methods, locks and bingo, from the Jan 16 card/.test(r.say || ""), JSON.stringify(r));
  r = await tap("Just picks"); check("just picks", same(r.sent.at(-1)[1].p_rules, { m: false, d: false, l: false, b: false, r: false, bingo: [0, 0, 0] }) && r.on === "Just picks");
  await page.evaluate(() => { document.querySelector('#roomList [aria-label="Rounds"]').click(); document.querySelector('#roomList [aria-label="Locks"]').click(); }); await page.waitForTimeout(40);
  const mix = await page.evaluate(() => ({ last: sent.at(-1)[1].p_rules, open: document.querySelector(".wc-mix").open, on: document.querySelectorAll(".wc-opt.on").length, sum: document.querySelector(".wc-mix summary").textContent }));
  check("your own mix: two quick taps both count", mix.last.r && mix.last.l && !mix.last.m && mix.open && !mix.on && mix.sum === "Your own mix", JSON.stringify(mix));
  const bad = await page.evaluate(async () => { fail = true; const was = JSON.stringify(_rooms[0].scoring); document.querySelector('#roomList [aria-label="Methods"]').click(); await new Promise((q) => setTimeout(q, 40)); fail = false; return { back: JSON.stringify(_rooms[0].scoring) === was, toast: toasts.at(-1) }; });
  check("a change that didn't save is put back, and says so", bad.back && /Couldn't change that/.test(bad.toast), JSON.stringify(bad));
  const amt = await page.evaluate(() => { const r = mkRoom([C("m", "2027-01-02", [2, 1, 3]), C("m", "2027-02-01", [4, 1, 3])], true), t = wcState(r); return { next: t.next && t.next.bingo.line, say: wcSay(r) }; });
  check("a change of only what bingo pays is still a change, and says the new amounts", amt.next === 4 && /: bingo is 4 a bingo/.test(amt.say), JSON.stringify(amt));
  const cleared = await page.evaluate(() => { const k = "zz", was = _sportMeta[k]; _sportMeta[k] = { m: "KO/TKO", l: 0, r: 0 }; const a = _sportMetaWith(k, { m: "KO/TKO", l: 1 }, 0); delete _sportMeta[k]; const b = _sportMetaWith(k, { m: "Sub", l: 0 }, 0); if (was) _sportMeta[k] = was; return [a.r, b.r]; });
  check("a round cleared on another promotion's card stays cleared after a lock; one never called adds nothing", cleared[0] === 0 && cleared[1] == null);
  s = await open([["m"]], false);
  check("a member sees what counts and can't change it", !s.change && !s.opts.length && /Picks and methods\. The host sets this/.test(s.txt), s.txt);
  const bar = await page.evaluate(() => { const t = (x) => { const e = wcBoardEl(x); return e ? e.textContent : ""; }; const a = mkRoom([C("m")], true), b = mkRoom([C("m"), C("", "2027-02-01")], true); EVENTS[0].state = ""; _rooms = [a]; const o = { usual: t(mkRoom([], true)), back: t(mkRoom([C("mdlb")], true)), a: t(a), b: t(b), all: t(null) }; _rooms = [mkRoom([], true)]; o.none = t(null); return o; });
  check("the board says what counts, and what is coming, only where it differs", bar.usual === "" && bar.back === "" && bar.none === "" && /Counts here: picks and methods›$/.test(bar.a) && /picks and methods\. From the next card: just picks/.test(bar.b) && /All friends uses the usual scoring/.test(bar.all), JSON.stringify(bar));
  const info = await page.evaluate(() => { const see = () => { wcInfo(); return [...document.querySelectorAll("#lbInfoModal .lb-info-row")].filter((e) => !e.hidden).length + "|" + document.getElementById("lbInfoWc").hidden; }; _rooms = [mkRoom([C("r", null, [2, 0, 0])], true)]; const all = see(); lbRoom = _rooms[0].id; const own = see(); lbRoom = null; return [all, own]; });
  check("How points work lists what the board on screen counts", same(info, ["7|true", "3|false"]), JSON.stringify(info));
  check("no page errors", !errors.length, errors.join("\n"));
} finally { await browser.close(); server.close(); }

if (failures) { console.error(`\ncheck:scoring: ${failures} failed`); process.exit(1); }
console.log("\ncheck:scoring: all passed");
