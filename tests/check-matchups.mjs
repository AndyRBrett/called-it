// check:matchups: room matchups (`// matchups:start … :end`, migration 0041).
//
// Each card pairs a room's players one against one. The ways that could go
// wrong: a result that disagrees with the standings, a finished result that
// moves, a pair re-drawn after people have seen it, the same two meeting every
// week, someone left out, a card drawn after it has started, anyone outside
// the room reading or drawing one, or a deleted account living on in it.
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
const mm = block("matchups");
check("names go in as text (no innerHTML)", !/innerHTML/.test(mm));
check("points and records only: no betting words", !/\b(bet|bets|betting|wager|stake|payout|odds|bookie)\b|\$\d/i.test(mm));

// ------------------------------------------------------------------ the app
const mk = (tag) => {
  const e = { tag, className: "", children: [], attrs: {}, hidden: false, appendChild(c) { this.children.push(c); return c; }, setAttribute(k, v) { this.attrs[k] = v; } };
  Object.defineProperty(e, "textContent", { get() { return (this._t || "") + this.children.map((c) => " " + c.textContent).join(""); }, set(v) { this._t = String(v); this.children = []; } });
  return e;
};
const live = mk("div");
let answer = () => Promise.resolve([]), asked = [];
class Clock extends Date { constructor(...a) { a.length ? super(...a) : super("2027-01-31T04:00:00Z"); } static now() { return Date.parse("2027-01-31T04:00:00Z") + shift; } }
let shift = 0;
const ctx = vm.createContext({
  console: { log() {}, warn() {}, error: console.error }, Object, Array, String, Math, Number, JSON, Date: Clock, Promise, isNaN, parseInt, isFinite, setInterval, clearInterval,
  localStorage: { getItem: () => null, setItem() {} }, USER_ID: "me", userName: "🥊 Andy", lbScope: "all", MAIN_CARD_BOUTS: 5, DAY_MS: 864e5, FIGHTER_ALIASES: {},
  document: { createElement: mk, getElementById: (i) => (i === "fnl-mm" ? live : null) }, _fzTodayET: () => "2027-01-30",
  _sessEmail: () => "a@b.c", roomStripSync() { ctx.__sync = (ctx.__sync || 0) + 1; }, loadLeaderboard() {}, _lbPanelOpen: () => false, _roomRpc: (f, a) => { asked.push([f, a]); return answer(); },
  picksLocked: (ev) => !!ev.started, _curRoom: () => ctx.room, roomStripRoom: () => null, fnEv: null, fnLive: false, _lbRows: []
});
vm.runInContext(readFileSync(join(ROOT, "scoring.js"), "utf8"), ctx);
vm.runInContext(block("seasons") + `;function _htEl(tag,cls,txt){var e=document.createElement(tag);if(cls)e.className=cls;if(txt!=null)e.textContent=txt;return e;}\n` + mm, ctx);
const bout = (a, b, winner, method = "KO/TKO", odds = null) => ({ f1: { n: a }, f2: { n: b }, winner, method, odds, state: winner ? "post" : "pre", lbl: "Main Card" });
const ago = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
ctx.RESULTS_ARCHIVE = { "2027-01-16": { name: "UFC Fight Night: One", fights: [
  { f1: "Ana Ruiz", f2: "Bea Cole", winner: "Ana Ruiz", method: "KO/TKO", odds: { f1: 260, f2: -320 } }, { f1: "Cara Dunn", f2: "Dee Fox", winner: "Dee Fox", method: "Decision (Unanimous)" }] } };
ctx.EVENTS = [
  { date: "2027-01-23", name: "UFC 336: Two", started: true, fights: [bout("Eve Gray", "Fay Hill", "Eve Gray"), bout("Gia Ives", "Hana Jo", "Gia Ives")] },
  { date: "2027-01-30", name: "UFC Fight Night: Three", started: true, fights: [bout("Isa Kerr", "Jo Lane", "Isa Kerr"), bout("Kim Lusk", "Lea Moon", "")] },
  { date: "2027-02-06", name: "UFC Fight Night: Four", started: false, fights: [bout("Mia Nash", "Noa Oaks", "")] }];
const N = { me: "🥊 Andy", r: "🐺 Riley", c: "Casey <b>x</b>", q: "🐻 Quinn" };
const pick = (u, d, f1, f2, p, method = "", confidence = 0) => ({ user_id: u, nickname: N[u] || u, promotion: "ufc", event_date: d, event_name: "", f1, f2, pick: p, method, confidence });
const rows = [
  pick("me", "2027-01-16", "Ana Ruiz", "Bea Cole", "Ana Ruiz"), pick("r", "2027-01-16", "Ana Ruiz", "Bea Cole", "Bea Cole"), pick("r", "2027-01-16", "Cara Dunn", "Dee Fox", "Dee Fox"),
  pick("c", "2027-01-16", "Cara Dunn", "Dee Fox", "Dee Fox"),
  pick("me", "2027-01-23", "Eve Gray", "Fay Hill", "Eve Gray"), pick("r", "2027-01-23", "Eve Gray", "Fay Hill", "Eve Gray"), pick("c", "2027-01-23", "Gia Ives", "Hana Jo", "Hana Jo"),
  pick("q", "2027-01-23", "Gia Ives", "Hana Jo", "Gia Ives"),
  pick("me", "2027-01-30", "Isa Kerr", "Jo Lane", "Isa Kerr"), pick("r", "2027-01-30", "Isa Kerr", "Jo Lane", "Jo Lane"),
  pick("zz", "2027-01-23", "Gia Ives", "Hana Jo", "Gia Ives")];
const M = (event_date, user_a, user_b = null) => ({ event_date, user_a, user_b });
const drawn = [M("2027-01-16", "me", "r"), M("2027-01-16", "c", "q"), M("2027-01-23", "r", "me"), M("2027-01-23", "c", null), M("2027-01-30", "q", "me"), M("2027-01-30", "r", "c"), M("2027-02-06", "me", "r"), M("2027-02-06", "c", "q")];
const members = ["me", "r", "c", "q"], cards = ctx.mmCards(drawn, rows, members), card = (d) => cards.find((c) => c.date === d);
const pts = (d, u) => { const x = ctx.boardStandings(rows, { date: d, users: members }).find((y) => y.user_id === u); return x ? ctx.userPts(x) : null; };
check("a matchup's score is the board's own for that card, underdog bonus and all", card("2027-01-16").games[0].pa === pts("2027-01-16", "me") && card("2027-01-16").games[0].pb === pts("2027-01-16", "r") && pts("2027-01-16", "me") > 1, `${pts("2027-01-16", "me")} ${JSON.stringify(card("2027-01-16").games[0])}`);
check("more points wins, level is a draw", card("2027-01-16").games[0].res === "a" && card("2027-01-23").games[0].res === "d");
check("someone who made no picks loses to someone who did", card("2027-01-16").games[1].res === "a" && card("2027-01-16").games[1].pb === null);
check("facing the room: everyone else's average, never an outsider's", card("2027-01-23").games[1].pb === 1 && card("2027-01-23").games[1].res === "b", JSON.stringify(card("2027-01-23").games[1]));
check("...to one decimal, and that is the number to beat: level on screen is a draw", (() => {
  const crowd = Array.from({ length: 12 }, (_, i) => "p" + i), g = (d, u, p, m = "") => ({ ...pick(u, d, "Eve Gray", "Fay Hill", p, m), nickname: u });
  const rr = [g("2027-01-23", "me", "Eve Gray"), ...crowd.map((u, i) => g("2027-01-23", u, "Eve Gray", i ? "" : "KO/TKO"))];
  const m = ctx.mmCards([M("2027-01-23", "me", null), ...[0, 2, 4, 6, 8, 10].map((i) => M("2027-01-23", crowd[i], crowd[i + 1]))], rr, ["me", ...crowd])[0].games[0];
  return m.pa === 1 && m.pb === 1 && m.res === "d";
})());
check("a card still going has scores and no result, a card to come neither", card("2027-01-30").state === "live" && card("2027-01-30").games.every((g) => g.res === null) && card("2027-01-30").games[0].pb === 1 && card("2027-02-06").state === "pre" && card("2027-02-06").games[0].pa === null);
check("two no-shows don't count", ctx.mmCards([M("2027-01-16", "q", "z9")], rows, members)[0].games[0].res === null);
const S1 = ctx.seasonOf("2027-02-06", ctx.seasonPlan(null)), rec = ctx.mmRecords(cards, S1);
check("season records add up", ctx.mmRecText(rec.me) === "1-0-1" && ctx.mmRecText(rec.r) === "0-1-1" && ctx.mmRecText(rec.c) === "1-1" && ctx.mmRecText(rec.q) === "0-1", JSON.stringify(rec));
check("...and only that season's cards", Object.keys(ctx.mmRecords(cards, ctx.seasonOf("2027-03-06", ctx.seasonPlan(null)))).length === 0);
check("your series is told from your side, whoever was drawn first", JSON.stringify(ctx.mmSeries(cards, "me", "r")) === '{"w":1,"l":0,"d":1}' && JSON.stringify(ctx.mmSeries(cards, "r", "me")) === '{"w":0,"l":1,"d":1}' && ctx.mmSeriesText(ctx.mmSeries(cards, "r", "me"), "Andy") === "Andy leads 1-0-1.");
ctx.room = { id: "R", name: "Crew", members, season_months: 2 };
vm.runInContext(`_mm.room="R";_mm.rows=${JSON.stringify(drawn)};`, ctx);
const names = ctx.mmNames(rows), next = ctx.EVENTS[2], el = ctx.mmBoardEl(ctx.room, rows, names, next, S1, false), txt = el.textContent.replace(/\s+/g, " ");
check("the panel: yours first, the others, last card and the records", /You 1-0-1 vs 🐺 Riley 0-1-1/.test(txt) && /You lead 1-0-1\./.test(txt) && /Casey <b>x<\/b> vs Quinn/.test(txt) && /Season 1 records/.test(txt) && /Last card: you drew with Riley, 1 to 1\./.test(txt), txt);
check("a finished season shows its records, not the next card", /Season 1 records/.test(ctx.mmBoardEl(ctx.room, rows, names, next, S1, true).textContent) && !/Matchups · /.test(ctx.mmBoardEl(ctx.room, rows, names, next, S1, true).textContent));
check("another room's matchups never show", ctx.mmBoardEl({ ...ctx.room, id: "other" }, rows, names, next, S1, false) === null);
check("...and waits for their name: no \"You vs. New here\"", ctx.mmBrief(ctx.room, next, rows, {}) === null);
check("the home line names who you face", ctx.mmBrief(ctx.room, next, rows, names).name === "Riley" && ctx.mmBrief({ ...ctx.room, id: "x" }, next, rows, names) === null);
ctx.fnEv = ctx.EVENTS[1]; ctx._lbRows = rows; ctx.mmRenderLive();
check("the live line keeps score", !live.hidden && live.textContent.trim() === "🆚 You 1 · Quinn – Quinn has no picks on this card.", live.textContent);
ctx.fnEv = next; ctx.mmRenderLive();
check("...and waits for the card to start", live.hidden);
// Asking the server: once per room and card every five minutes.
asked = []; answer = () => Promise.resolve(drawn);
const r2 = { id: "R2", members: ["me", "r"] };
ctx.mmLoad(r2, next); ctx.mmLoad(r2, next); await new Promise((r) => setTimeout(r, 5)); ctx.mmLoad(r2, next);
check("one request per room and card, then a wait", asked.length === 1 && asked[0][0] === "room_matchups" && asked[0][1].p_room === "R2" && asked[0][1].p_date === next.date && ctx.mmRowsFor(r2).length === drawn.length, JSON.stringify(asked));
ctx.mmLoad({ id: "R2", members: ["me", "r", "c"] }, next);
check("someone joining asks again", asked.length === 2);
shift = 301000;
// Opened for the first time mid-card, with no room selected: Live asks by itself.
{
  const before = asked.length; answer = () => Promise.resolve([M("2027-01-30", "me", "r")]);
  ctx.room = null; ctx.roomStripRoom = () => ({ id: "R3", members: ["me", "r"] }); ctx.fnEv = ctx.EVENTS[1]; live.hidden = true; ctx.fnLive = true;
  ctx.mmRenderLive(); await new Promise((r) => setTimeout(r, 5));
  check("Live loads the matchup itself when nothing else has", asked.length === before + 1 && asked[before][1].p_room === "R3" && !live.hidden && /You 1 · Riley 0/.test(live.textContent), live.textContent);
  ctx.room = { id: "R", name: "Crew", members, season_months: 2 }; ctx.roomStripRoom = () => null; ctx.fnLive = false; asked.length = before;
}
answer = () => Promise.reject(new Error("Could not find the function public.room_matchups in the schema cache"));
await new Promise((r) => setTimeout(r, 5)); ctx.mmLoad(ctx.room, next); await new Promise((r) => setTimeout(r, 5)); ctx.mmLoad(r2, next);
check("a database without 0041: no matchups, and no more asking", asked.length === 3 && ctx.mmBoardEl(ctx.room, rows, names, next, S1, false) === null);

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
const DIR = join(ROOT, "supabase", "migrations"), files = readdirSync(DIR).filter((x) => /^\d{4}_.+\.sql$/.test(x)).sort();
for (const f of files) await db.exec(readFileSync(join(DIR, f), "utf8"));
await db.exec(readFileSync(join(DIR, files.find((f) => f.startsWith("0014"))), "utf8"));   // re-applied after 0041, as in production
await db.exec(readFileSync(join(DIR, files.find((f) => f.startsWith("0041"))), "utf8"));   // and it can run twice
const id = (n) => `${String(n).repeat(8)}-0000-4000-8000-000000000000`;
const U = [1, 2, 3, 4, 5, 6, 7].map(id), R = "aaaaaaaa-0000-4000-8000-000000000001", OUT = id(9);
const as = async (role, uid, sql, args = [], anonymous = false) => db.transaction(async (tx) => {
  await tx.query(`select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)`, [uid || "", uid ? JSON.stringify({ sub: uid, is_anonymous: anonymous }) : ""]);
  await tx.exec(`set local role ${role}`);
  return (await tx.query(sql, args)).rows;
});
const draw = (uid, d, anonymous) => as("authenticated", uid, "select * from room_matchups($1, $2)", [R, d], anonymous);
const on = (list, d) => list.filter((x) => x.event_date === d), people = (list) => list.flatMap((x) => [x.user_a, x.user_b]).filter(Boolean).sort();
const show = (list) => JSON.stringify(list.map((x) => [x.user_a, x.user_b]).sort());
for (const u of [...U, OUT]) await db.query("insert into auth.users (id, email) values ($1, 'p@x.test')", [u]);
await db.query("insert into rooms (id, name, code, owner_id) values ($1, 'Crew', 'AAAAAA', $2)", [R, U[0]]);
const join_ = (u) => db.query("insert into room_members (room_id, user_id) values ($1, $2)", [R, u]);
for (const u of U.slice(0, 5)) await join_(u);
const played = (u, d) => db.query("insert into picks (user_id, nickname, event_date, event_name, f1, f2, pick) values ($1, 'x', $2, 'c', 'A B', 'C D', 'A B')", [u, d]);
await db.exec("alter table picks disable trigger user");
for (const u of U.slice(0, 4)) await played(u, ago(-10));
await played(U[4], ago(-200));   // hasn't played in months
const D1 = ago(9);
let a = await draw(U[0], D1);
check("the first look draws the card: everyone who still plays, each once", a.length === 2 && a.every((x) => x.user_b) && JSON.stringify(people(a)) === JSON.stringify(U.slice(0, 4)), JSON.stringify(a));
check("...and nobody else's look changes it", show(await draw(U[1], D1)) === show(a) && show(await draw(U[3], D1)) === show(a));
const five = await draw(U[4], D1);
check("a member who comes back is in too: odd one out, so they face the room", five.length === 3 && five.find((x) => !x.user_b).user_a === U[4] && show(five.filter((x) => x.user_b)) === show(a));
await join_(U[5]);
const six = await draw(U[5], D1);
check("the next one to join takes that spot", six.length === 3 && six.every((x) => x.user_b) && a.every((p) => six.some((x) => x.user_a === p.user_a && x.user_b === p.user_b)));
const gone = six.find((x) => [x.user_a, x.user_b].includes(U[5])), left = gone.user_a === U[5] ? gone.user_b : gone.user_a;
await db.query("delete from room_members where user_id = $1", [U[5]]);
check("someone leaving drops out of what the room reads", !people(await draw(U[0], ago(60))).includes(U[5]));
const back = await draw(left, D1);
check("...and before the card starts their opponent is drawn again", back.find((x) => !x.user_b).user_a === left && !people(back).includes(U[5]));
// Fewest meetings first: four players over six cards meet each other twice each.
await db.query("delete from room_matchups");
await db.query("delete from room_members where user_id = $1", [U[4]]);
let all = [];
for (let i = 0; i < 6; i++) all = await draw(U[0], ago(10 + i));
const met = {}; all.forEach((x) => { const k = [x.user_a, x.user_b].sort().join(); met[k] = (met[k] || 0) + 1; });
check("nobody keeps drawing the same friend: over six cards, four players each meet twice", all.length === 12 && Object.keys(met).length === 6 && Object.values(met).every((n) => n === 2), JSON.stringify(met));
await db.query("delete from room_matchups"); await db.query("delete from room_members where user_id = $1", [U[3]]);
for (let i = 0; i < 6; i++) all = await draw(U[0], ago(10 + i));
const solo = {}; all.filter((x) => !x.user_b).forEach((x) => { solo[x.user_a] = (solo[x.user_a] || 0) + 1; });
check("...and with three, facing the room goes round evenly", Object.values(solo).join() === "2,2,2", JSON.stringify(solo));
// When it can't be drawn.
check("a card over, or too far off, isn't drawn", on(await draw(U[0], ago(-3)), ago(-3)).length === 0 && on(await draw(U[0], ago(50)), ago(50)).length === 0 && (await draw(U[0], "soon")).length === all.length);
const D2 = ago(20);
await db.query("insert into card_bells (event_date, first_bell, last_bell) values ($1, now() - interval '1 minute', now() + interval '3 hours')", [D2]);
check("nor one that has started", on(await draw(U[0], D2), D2).length === 0);
await db.query("update card_bells set first_bell = now() + interval '1 hour' where event_date = $1", [D2]);
const before = on(await draw(U[0], D2), D2);
await db.query("update card_bells set first_bell = now() - interval '1 minute' where event_date = $1", [D2]);
await join_(U[6]);
check("...and once it has, a newcomer changes nothing", before.length === 2 && show(on(await draw(U[6], D2), D2)) === show(before));
// Who can ask.
const n0 = (await db.query("select count(*)::int as n from room_matchups")).rows[0].n;
check("an outsider reads nothing and draws nothing", (await draw(OUT, ago(30))).length === 0 && (await db.query("select count(*)::int as n from room_matchups")).rows[0].n === n0);
check("nor an anonymous session of a member's", (await draw(U[0], ago(30), true)).length === 0);
const refused = (p) => p.then(() => false, () => true);
check("nor the public key", await refused(as("anon", null, "select * from room_matchups($1, null)", [R])));
check("the table itself is closed: no reading, no writing your own opponent", (await refused(as("authenticated", U[0], "select * from public.room_matchups"))) && (await refused(as("authenticated", U[0], "insert into public.room_matchups (room_id, event_date, user_a, user_b) values ($1, '2027-01-01', $2, $3)", [R, U[0], U[1]]))));
// Deleting an account.
await as("authenticated", U[1], "select delete_my_account()");
check("a deleted account is gone from every matchup, on either side", (await db.query("select 1 from room_matchups where user_a = $1 or user_b = $1", [U[1]])).rows.length === 0 && (await db.query("select 1 from room_matchups")).rows.length > 0);
check("...and its old session can't draw itself back in", (await draw(U[1], ago(12)).catch(() => [])).length === 0);
await db.query("delete from rooms where id = $1", [R]);
check("a deleted room takes its matchups with it", (await db.query("select 1 from room_matchups")).rows.length === 0);
await db.close();
if (failures) { console.error(`\ncheck-matchups: ${failures} check(s) failed.`); process.exit(1); }
console.log("\ncheck-matchups: everyone has someone to face, and the board keeps the score.");
