// check:mystery — the daily mystery fighter (`// mystery:start … :end`) and
// season calls (`// season-calls:start … :end`), both on migration 0043.
//
// What could go wrong: two phones with different puzzles, one that changes
// halfway, clues that name the answer, the same fighter every week, a score
// that can be sent twice or read by a stranger, a season call a roommate can
// read before the season starts, or one made after it has.
import vm from "node:vm";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(join(ROOT, "index.html"), "utf8");
let failures = 0;
const check = (name, cond, extra = "") => cond ? console.log("  ✓ " + name) : (failures++, console.error("  ✗ " + name + (extra ? "\n      " + extra : "")));
const block = (n) => {
  const a = html.indexOf("// " + n + ":start"), b = html.indexOf("// " + n + ":end");
  if (a < 0 || b < 0) { console.error("  ✗ block " + n + " not found"); process.exit(1); }
  return html.slice(a, b);
};
const mf = block("mystery"), sc = block("season-calls");
check("names and facts go in as text", !/innerHTML/.test(mf + sc));
check("bragging rights only: no betting words", !/\b(bet|bets|betting|wager|payout|bookie)\b|\$\d/i.test(mf + sc));

// ------------------------------------------------------------------ the app
const mk = (tag) => {
  const e = { tag, className: "", children: [], attrs: {}, hidden: false, appendChild(c) { this.children.push(c); return c; }, setAttribute(k, v) { this.attrs[k] = v; }, classList: { add() {}, remove() {} } };
  Object.defineProperty(e, "textContent", { get() { return (this._t || "") + this.children.map((c) => " " + c.textContent).join(""); }, set(v) { this._t = String(v); this.children = []; } });
  return e;
};
const find = (e, p) => (p(e) ? [e] : []).concat(...e.children.map((c) => find(c, p)));
const press = (e, label) => { const b = find(e, (x) => x.tag === "button" && !x.disabled && x.textContent.includes(label))[0]; if (!b) throw new Error("no button " + label); b.onclick(); };
let now = Date.parse("2026-12-28T18:00:00Z"), email = "a@b.c", asked = [], answer = () => Promise.resolve([]);
class Clock extends Date { constructor(...a) { a.length ? super(...a) : super(now); } static now() { return now; } }
const phone = (stats, ranks) => {
  const store = {}, body = mk("div"), bg = mk("div");
  const ctx = vm.createContext({ Spoiler: { raw: null },
    console: { log() {}, warn() {}, error: console.error }, Object, Array, String, Math, Number, JSON, Date: Clock, Promise, isNaN, parseInt, parseFloat, isFinite, DAY_MS: 864e5,
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem(k, v) { store[k] = String(v); } }, navigator: {}, location: { origin: "https://x.test", pathname: "/a/" },
    document: { createElement: mk, createTextNode: (t) => ({ textContent: t, children: [] }), getElementById: (i) => (i === "mfBody" ? body : i === "mfBg" ? bg : null),
      querySelector: () => find(body, (x) => /(^| )(mf-nm|new)( |$)/.test(x.className || ""))[0] || null },
    USER_ID: "me", userName: "🥊 Andy", RANKINGS: ranks, FIGHTER_STATS: stats, EVENTS: [], RESULTS_ARCHIVE: {}, FIGHTER_ALIASES: {}, MAIN_CARD_BOUTS: 5, lbScope: "all", _commRows: [],
    _sessEmail: () => email, _roomRpc: (f, a) => { asked.push([f, a]); return answer(f, a); }, dqSync() {}, lockScroll() {}, unlockScroll() {}, toast(m) { ctx.said = m; }, _photoInto() {},
    _dqDay: (t) => Math.floor(t / 864e5), picksLocked: (ev) => !!ev.started, _fzTodayET: () => new Date(now).toISOString().slice(0, 10), roomStripSync() { ctx.synced = (ctx.synced || 0) + 1; }, loadLeaderboard() {}, _lbPanelOpen: () => false,
  });
  vm.runInContext(readFileSync(join(ROOT, "scoring.js"), "utf8") + ";" + /function _ageFromDob[\s\S]*?\n}/.exec(html)[0] + `;function _htEl(tag,cls,txt){var e=document.createElement(tag);if(cls)e.className=cls;if(txt!=null)e.textContent=txt;return e;}\n`
    + /function _mmWho[\s\S]*?\n}/.exec(html)[0] + /function mmNames[\s\S]*?\n}/.exec(html)[0] + block("seasons") + mf + sc, ctx);
  ctx.body = body; ctx.store = store;
  return ctx;
};
// The shipped data: every clue has to read well with real rows.
const real = vm.createContext({});
vm.runInContext(readFileSync(join(ROOT, "data.js"), "utf8") + readFileSync(join(ROOT, "fighter-stats.js"), "utf8"), real);
const A = phone(real.FIGHTER_STATS, real.RANKINGS), B = phone(real.FIGHTER_STATS, real.RANKINGS);
const day = Math.floor(now / 864e5), run = Array.from({ length: 60 }, (_, i) => A.mfPuzzle(day + i));
check("every day has a puzzle: eight names, the answer among them, five clues", run.every((q) => q && new Set(q.names).size === 8 && q.names.includes(q.ans) && q.clues.length === 5 && q.clues.every((c) => c && !/undefined|null|NaN/.test(c))));
check("...the same on every phone", JSON.stringify(run) === JSON.stringify(Array.from({ length: 60 }, (_, i) => B.mfPuzzle(day + i))));
check("no clue names the answer", run.every((q) => !q.clues.some((c) => c.includes(q.ans))));
check("the names are one size: everyone in the running could be it", run.every((q) => { const h = q.names.map((n) => A._mfInches(real.FIGHTER_STATS[n].ht)); return Math.max(...h) - Math.min(...h) <= 10; }));
check("nobody comes round twice in a month (at most one slip in two)", run.filter((q, i) => run.slice(Math.max(0, i - 30), i).some((p) => p.ans === q.ans)).length <= 1, run.map((q) => q.ans).join());
const less = { ...real.RANKINGS }; delete less[run.find((q) => q.ans !== run[5].ans).names.find((n) => n !== run[5].ans)];
const C = phone(real.FIGHTER_STATS, less);
check("one ranking change leaves nearly every day's answer alone", run.filter((q, i) => C.mfPuzzle(day + i).ans === q.ans).length >= 50);

const q = A.mfToday().q, wrong = q.names.filter((n) => n !== q.ans);
A.mfOpen();
check("it opens on one clue and eight names", A.body.textContent.includes(q.clues[0]) && !A.body.textContent.includes(q.clues[1]) && find(A.body, (x) => /dq-b/.test(x.className)).length === 8);
press(A.body, "Another clue");
check("another clue costs one", A.body.textContent.includes(q.clues[1]) && A.mfToday().tries.length === 1);
press(A.body, wrong[0]);
check("a wrong name is crossed out and brings the next clue", A.body.textContent.includes("✗ " + wrong[0]) && A.body.textContent.includes(q.clues[2]) && find(A.body, (x) => x.disabled).length === 1);
A.FIGHTER_STATS = {}; A.RANKINGS = {};
check("a data update halfway changes nothing", JSON.stringify(A.mfToday().q) === JSON.stringify(q));
asked = []; answer = () => Promise.resolve(true);
press(A.body, q.ans);
await new Promise((r) => setTimeout(r, 5));
check("naming them ends it on the clue you're on", A.mfScore(A.mfToday()) === 3 && /Got it on clue 3 of 5/.test(A.body.textContent) && A.body.textContent.includes(q.ans));
check("...and the score goes up once, by clue, with your own date and no name in it", asked.filter((x) => x[0] === "save_mystery").length === 1 && JSON.stringify(asked.find((x) => x[0] === "save_mystery")[1]) === '{"p_day":"2026-12-28","p_clues":3}' && JSON.parse(A.store.ufc_mystery).sent === true);
A.mfTry(wrong[1]); A.mfOpen();
check("no more guesses once it's over, and it isn't sent again", A.mfToday().tries.length === 3 && asked.filter((x) => x[0] === "save_mystery").length === 1);
check("what you share gives nothing away", A.mfShareText(A.mfToday()) === "🕵️ Called It! Mystery fighter, Dec 28\n⬜🟥🟩 Got it on clue 3 of 5" && !q.names.some((n) => A.mfShareText(A.mfToday()).includes(n)));
for (let i = 0; i < 5; i++) B.mfTry(wrong[i]);
check("five wrong names and it's over: a miss is 0", B.mfDone(B.mfToday()) && B.mfScore(B.mfToday()) === 0 && B.mfToday().tries.length === 5);
const D = phone(real.FIGHTER_STATS, real.RANKINGS); for (let i = 0; i < 9; i++) D.mfTry("");
check("the last clue can't be skipped", D.mfToday().tries.length === 4 && !D.mfDone(D.mfToday()));
now += 864e5;
check("a new day is a new puzzle", D.mfToday().tries.length === 0 && D.mfToday().q.ans !== q.ans);
now -= 864e5;
const rows = [{ user_id: "r", day: "2026-12-28", clues: 2 }, { user_id: "r", day: "2026-12-27", clues: 0 }, { user_id: "c", day: "2026-12-28", clues: 0 }, { user_id: "z", day: "2026-12-26", clues: 1 }, { user_id: "me", day: "2026-12-28", clues: 3 }];
const list = A.mfBoard(rows, "2026-12-28", { r: "🐺 Riley", c: "Casey" }, "me");
check("friends: fewest clues today first, a miss after them, then who hasn't played", list.map((p) => p.name).join() === "Riley,You,Casey,A friend" && list[0].got === 1 && list[0].of === 2 && list[3].today === null, JSON.stringify(list));
const shown = () => find(A.body, (x) => x.tag === "li" && x.className === "me").map((x) => x.textContent).join();
A._mf.rows = rows.slice(0, 1); A.mfRender(); const mine0 = shown(); A._mf.rows = [...rows.slice(0, 1), { user_id: "me", day: "2026-12-28", clues: 5 }]; A.mfRender();
check("your own line is this phone's score until the account has one, then the account's", /Clue 3/.test(mine0) && /Clue 5/.test(shown()), mine0 + " / " + shown());
email = ""; asked = []; const G = phone(real.FIGHTER_STATS, real.RANKINGS); G.mfTry(q.ans); G.mfOpen();
check("signed out it's played on the phone and nothing is sent", G.mfDone(G.mfToday()) && !asked.length && /Sign in/.test(G.body.textContent));
email = "a@b.c";

// ------------------------------------------------------------- season calls
const card = (date, started) => ({ date, name: "UFC", started, fights: [{ f1: { n: "A" }, f2: { n: "B" }, winner: "" }] });
const plan = A.seasonPlan(null), T = (today, evs, arch = {}) => A.scTarget(plan, today, evs, arch);
const J16 = card("2027-01-16"), M6 = card("2027-03-06");
const dec = T("2026-12-24", [card("2026-12-12", true), J16], { "2026-12-05": {} });
check("with 2026 done, the room calls Season 1 before its first card", dec.open && dec.season.start === "2027-01-01" && dec.card.date === "2027-01-16");
check("still open in January, shut from the first bell on", T("2027-01-10", [J16]).open && !T("2027-01-17", [card("2027-01-16", true), card("2027-01-23"), M6]).open && T("2027-01-17", [card("2027-01-16", true), card("2027-01-23"), M6]).season.start === "2027-01-01");
check("...even once that card is only in the archive", !T("2027-02-01", [card("2027-02-06")], { "2027-01-16": {} }).open);
const mar = T("2027-02-27", [card("2027-02-20", true), M6], { "2027-01-16": {} });
check("a season with no cards left opens the next one", mar.open && mar.season.start === "2027-03-01");
const room = { id: "R", name: "Crew", members: ["me", "r", "c"] }, names = { r: "🐺 Riley", c: "Casey <b>x</b>" }, S = dec.season;
const load = async (rows_) => { answer = (f) => Promise.resolve(f === "room_season_calls" ? rows_ : true); A.scLoad(room, S, true); await new Promise((r) => setTimeout(r, 5)); };
const panel = (open = true, fin = null) => A.scBoardEl(room, S, open, J16, names, fin);
await load([{ user_id: "r", champ: null, last: null, open: true }]);
let el = panel();
check("it waits as one line, so the standings stay near the top", /Who wins Season 1\?/.test(el.textContent) && /1 of 3 called/.test(el.textContent) && find(el, (x) => x.tag === "button").length === 1);
press(el, "Call it"); el = panel();
check("two taps: who wins, then who comes last", /Call Season 1/.test(el.textContent) && /Who wins it\?/.test(el.textContent) && /Sealed until the first card starts, Jan 16\./.test(el.textContent));
asked = []; press(el, "Riley"); el = panel();
check("...the winner can't also be last, and nothing is sent yet", /And who comes last\?/.test(el.textContent) && !find(el, (x) => x.tag === "button" && /Riley/.test(x.textContent)).length && !asked.length);
answer = (f) => Promise.resolve(f === "room_season_calls" ? [{ user_id: "me", champ: "r", last: "c", open: true }, { user_id: "r", champ: null, last: null, open: true }] : true);
press(el, "Casey"); await new Promise((r) => setTimeout(r, 10)); el = panel();
check("...then it's sealed, and you see your own", JSON.stringify(asked[0]) === '["call_season",{"p_room":"R","p_season":"2027-01-01","p_champ":"r","p_last":"c"}]' && /Riley to win Season 1/.test(el.textContent) && /Casey <b>x<\/b> last · 2 of 3 called · sealed until Jan 16/.test(el.textContent));
press(el, "Change"); check("it can be changed until then", /Who wins it\?/.test(panel().textContent) && /Keep my call/.test(panel().textContent)); press(panel(), "Keep my call");
check("with no one else's name known yet there's no call to offer", A.scBoardEl(room, { ...S }, true, J16, {}, null) !== null && (() => { const was = A._sc.rows; A._sc.rows = []; const e = A.scBoardEl(room, S, true, J16, {}, null); A._sc.rows = was; return e === null; })());
check("a room of one has nobody to call", A.scBoardEl({ ...room, members: ["me"] }, S, true, J16, names, null) === null);
await load([{ user_id: "me", champ: "r", last: "c", open: false }, { user_id: "r", champ: "me", last: "c", open: false }, { user_id: "c", champ: "r", last: "me", open: false }]);
check("once it starts, everyone's are open", /Who called Season 1\?/.test(panel(false).textContent) && /You 🏆 Riley · last: Casey/.test(panel(false).textContent) && /Riley 🏆 You/.test(panel(false).textContent) && !/✅/.test(panel(false).textContent));
const end = panel(false, { champs: ["r"], last: "c" }).textContent;
check("at the end the right ones are ticked, best call first", /You ✅ Riley · ✅ last: Casey.*Casey <b>x<\/b> ✅ Riley · last: You.*Riley 🏆 You · ✅ last: Casey/.test(end), end);
check("another room's calls never show", A.scBoardEl({ ...room, id: "other" }, S, true, J16, names, null) === null);
answer = () => Promise.reject(new Error("Could not find the function public.room_season_calls in the schema cache")); A._sc.key = ""; A.scLoad(room, S, true); await new Promise((r) => setTimeout(r, 5));
check("before 0043 is applied it asks once and shows nothing", A._sc.off === true && panel() === null);

// --------------------------------------------------------------- the database
const DIR = join(ROOT, "supabase", "migrations"), files = readdirSync(DIR).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort();
const db = new PGlite();
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth;
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
  create table auth.users (id uuid primary key, email text);
  create table auth.identities (id bigserial primary key, user_id uuid not null references auth.users(id) on delete cascade);
  grant usage on schema auth to anon, authenticated, service_role; grant execute on function auth.uid(), auth.jwt() to anon, authenticated, service_role;`);
for (const f of files) await db.exec(readFileSync(join(DIR, f), "utf8"));
await db.exec(readFileSync(join(DIR, files.find((f) => f.startsWith("0043"))), "utf8"));   // and it can run twice
const id = (n) => `${String(n).repeat(8)}-0000-4000-8000-000000000000`;
const U = [1, 2, 3].map(id), OUT = id(9), R = "aaaaaaaa-0000-4000-8000-000000000001";
const as = (role, uid, sql, args = [], anonymous = false) => db.transaction(async (tx) => {
  await tx.query(`select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)`, [uid || "", uid ? JSON.stringify({ sub: uid, is_anonymous: anonymous }) : ""]);
  await tx.exec(`set local role ${role}`);
  return (await tx.query(sql, args)).rows;
});
const refused = (p, re = /./) => p.then(() => false, (e) => re.test(e.message));
for (const u of [...U, OUT]) await db.query("insert into auth.users (id, email) values ($1, 'p@x.test')", [u]);
await db.query("insert into rooms (id, name, code, owner_id) values ($1, 'Crew', 'AAAAAA', $2)", [R, U[0]]);
for (const u of U) await db.query("insert into room_members (room_id, user_id) values ($1, $2)", [R, u]);
const iso = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10), today = iso(0);
const save = (u, d, c, anon) => as("authenticated", u, "select save_mystery($1, $2)", [d, c], anon), read = (u) => as("authenticated", u, "select * from circle_mystery($1)", [today]);
await save(U[0], today, 2); await save(U[0], today, 1); await save(U[1], iso(-1), 0);
check("the first score of the day stands", (await read(U[0])).find((x) => x.user_id === U[0]).clues === 2);
check("roommates read each other's, a stranger reads nobody's", (await read(U[1])).length === 2 && (await read(OUT)).length === 0);
check("only today's, only 0 to 5, only an email account", await refused(save(U[2], iso(-3), 2), /not today/) && await refused(save(U[2], iso(5), 2), /not today/) && await refused(save(U[2], today, 6), /no such score/) && await refused(save(U[2], today, 1, true), /link an email/));
await db.query("insert into mystery_scores values ($1, $2, 1), ($1, $3, 1)", [U[2], iso(-60), iso(-9)]); await save(U[2], today, 4);
check("scores older than 40 days go", (await db.query("select day from mystery_scores where user_id = $1 order by day", [U[2]])).rows.map((x) => x.day).join() === [iso(-9), today].join());
check("...and the board reads one week", !(await read(U[0])).some((x) => x.day < iso(-6)));
const d0 = new Date(); const SN = new Date(Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth() + 1, 1)).toISOString().slice(0, 10), first = new Date(Date.parse(SN) + 5 * 864e5).toISOString().slice(0, 10);
await db.query("insert into card_bells (event_date, first_bell, last_bell) values ($1, now() + interval '5 days', now() + interval '6 days')", [first]);
const call = (u, c, l = null, s = SN, r = R) => as("authenticated", u, "select call_season($1, $2, $3, $4)", [r, s, c, l]), calls = (u) => as("authenticated", u, "select * from room_season_calls($1, $2)", [R, SN]);
await call(U[0], U[1], U[2]); await call(U[1], U[1], U[0]); await call(U[1], U[0], U[2]);
let seen = await calls(U[0]);
check("before it starts you read your own call and only who else has one", seen.length === 2 && seen.find((x) => x.user_id === U[0]).champ === U[1] && seen.find((x) => x.user_id === U[1]).champ === null && seen.find((x) => x.user_id === U[1]).last === null && seen.every((x) => x.open));
check("people in the room only, two different ones, a real season", await refused(call(U[2], OUT), /not in this room/) && await refused(call(U[2], U[0], U[0]), /two people/) && await refused(call(U[2], U[0], null, "2020-01-01"), /no such season/) && await refused(call(OUT, U[0]), /not in this room/) && (await calls(OUT)).length === 0);
await db.query("update card_bells set first_bell = now() - interval '1 minute' where event_date = $1", [first]);
seen = await calls(U[2]);
check("from the first bell they're open to the room, and closed to changes", seen.length === 2 && seen.every((x) => x.champ && !x.open) && await refused(call(U[2], U[0]), /season started/) && await refused(call(U[1], U[2]), /season started/));
check("the tables themselves are closed, and so is the public key", await refused(as("authenticated", U[0], "select * from mystery_scores")) && await refused(as("authenticated", U[0], "select * from season_calls")) && await refused(as("authenticated", U[0], "insert into season_calls (room_id, season, user_id, champ) values ($1, $2, $3, $3)", [R, SN, U[0]])) && await refused(as("anon", null, "select * from circle_mystery($1)", [today])) && await refused(as("anon", null, "select * from room_season_calls($1, $2)", [R, SN])));
await as("authenticated", U[2], "select delete_my_account()");
check("a deleted account is gone from both, and from calls that named it", (await db.query("select 1 from mystery_scores where user_id = $1", [U[2]])).rows.length === 0 && (await db.query("select 1 from season_calls where $1 in (user_id, champ, last)", [U[2]])).rows.length === 0);
await db.query("delete from rooms where id = $1", [R]);
check("calls go with their room", (await db.query("select 1 from season_calls")).rows.length === 0);
await db.close();
if (failures) { console.error(`\ncheck-mystery: ${failures} check(s) failed.`); process.exit(1); }
console.log("\ncheck-mystery: one puzzle a day for everyone, and season calls stay sealed.");
