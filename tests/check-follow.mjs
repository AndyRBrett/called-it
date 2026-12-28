// check:follow — following a fighter (`// follow:start` in index.html, 0051,
// send-reminders' followNotes and send-push's follow-* type).
//
// Guards: the list is the player's own and one tap changes one name; the first
// server run only takes note; a booking is told once, to the people who follow
// that fighter and nobody else, in one push a player a card; starring someone
// already booked says nothing; the day-of push keeps to its hours; a push that
// fails is tried again; no log row says who follows whom; only our own
// functions may send the type, and its switch turns it off.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { transform } from "esbuild";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(join(ROOT, "index.html"), "utf8"), scoring = readFileSync(join(ROOT, "scoring.js"), "utf8");
let failures = 0;
const check = (name, ok, more) => { if (ok) console.log("  ✓ " + name); else { failures++; console.error("  ✗ " + name + (more ? " " + more : "")); } };

// ── The server ──────────────────────────────────────────────────────────────
const SB = "https://sb.test", A = "11111111-1111-4111-8111-111111111111", B = "22222222-2222-4222-8222-222222222222";
const ENV = { CRON_SECRET: "s", SUPABASE_URL: SB, SB_ANON_KEY: "anon", SB_SERVICE_ROLE_KEY: "svc" };
const RealDate = Date; let NOW = 0;
class FakeDate extends RealDate { constructor(...a) { super(...(a.length ? a : [NOW])); } static now() { return NOW; } }
const bout = (a, b, w = "") => ({ f1: { n: a, r: "" }, f2: { n: b, r: "" }, winner: w, method: "", lbl: "Main Card", wc: "LW", state: "" });
const card = (date, fights, prelimTime = "17:00") => ({ name: "UFC 400: One vs. Two", date, loc: "", time: "20:00", prelimTime, fights });
const data = (evs) => `var EVENTS=[${evs.map((e) => `{name:${JSON.stringify(e.name)}, date:"${e.date}", loc:"", time:"${e.time}", prelimTime:"${e.prelimTime}", fights:${JSON.stringify(e.fights)}}`).join(",")}];\nvar RESULTS_ARCHIVE={};\nvar RANKINGS={};\nvar FIGHTER_ALIASES={"Anne One":"Ann One"};\n`;
let js = "", people = [], log = [], pushes = [], failFor = "", noColumn = false, asked = "";
globalThis.fetch = async (url, init) => {
  url = String(url);
  if (/data\.js/.test(url)) return new Response(js, { status: 200 });
  if (/rest\/v1\/user_prefs/.test(url)) { asked = url; return noColumn ? new Response("{}", { status: 400 }) : new Response(JSON.stringify(people), { status: 200 }); }
  if (/rest\/v1\/notif_log/.test(url)) {
    if (init && init.method === "POST") { log.push(...[].concat(JSON.parse(init.body))); return new Response("", { status: 201 }); }
    return new Response(JSON.stringify(/booked/.test(url) ? log.filter((x) => /^(booked|follow-day)-/.test(x.type)) : []), { status: 200 });
  }
  if (/functions\/v1\/send-push/.test(url)) {
    const b = JSON.parse(init.body); if (!/^follow-/.test(b.type)) return new Response('{"sent":0}', { status: 200 });
    if (b.include_user_ids[0] === failFor) return new Response("{}", { status: 429 });
    if (log.some((x) => x.event_date === b.event_date && x.type === b.type)) return new Response('{"sent":0,"skipped":true}', { status: 200 });
    log.push({ event_date: b.event_date, type: b.type }); pushes.push(b); return new Response('{"sent":1}', { status: 200 });
  }
  return new Response("[]", { status: 200 });
};
let handler = null;
globalThis.Deno = { env: { get: (k) => ENV[k] }, serve: (h) => { handler = h; } };
const load = async (f) => {
  const { code } = await transform(readFileSync(join(ROOT, f), "utf8"), { loader: "ts", format: "esm" });
  return "data:text/javascript;base64," + Buffer.from(code.replace(/from "\.\.\/_shared\/([\w-]+\.js)"/g, (_m, x) => `from "${pathToFileURL(join(ROOT, "supabase/functions/_shared", x)).href}"`)).toString("base64");
};
const mod = await import(await load("supabase/functions/send-reminders/index.ts"));
const at = async (iso) => {
  NOW = RealDate.parse(iso); globalThis.Date = FakeDate; pushes = []; const warn = console.warn; console.warn = () => {};
  try { return (await (await handler(new Request("https://fn/x", { method: "POST", headers: { Authorization: "Bearer s" } }))).json()); } finally { globalThis.Date = RealDate; console.warn = warn; }
};
const D1 = "2027-01-16", D2 = "2027-01-30";
people = [{ user_id: A, follows: ["Ann One", "Cat Three"] }, { user_id: B, follows: ["Dee Four"] }];
js = data([card(D1, [bout("Ann One", "Bea Two")])]);
let r = await at("2027-01-02T18:00:00Z");
check("the first run only takes note of who is already booked", !pushes.length && r.follow.seeded === false && log.some((x) => x.type === "booked-seed") && log.some((x) => x.type === "booked-ann-one"), JSON.stringify(r.follow));
check("it asks only for players who follow someone", /follows=neq/.test(asked) && /select=user_id,follows/.test(asked));
await at("2027-01-02T18:05:00Z"); check("nothing new, nothing said, nothing logged again", !pushes.length && log.length === 3);
js = data([card(D1, [bout("Anne One", "Bea Two")]), card(D2, [bout("Cat Three", "Eve Five"), bout("Gil Six", "Hal Seven")])]);
await at("2027-01-03T18:00:00Z");
check("a new booking reaches the one who follows them, and only them", pushes.length === 1 && pushes[0].include_user_ids.join() === A && pushes[0].event_date === D2);
check("...in plain words", pushes[0]?.title === "⭐ Cat Three is booked" && pushes[0]?.body === "vs. Eve Five. UFC 400, Sat, Jan 30.", JSON.stringify(pushes[0]));
check("no log row names a fighter beside a player", !log.some((x) => /^follow-/.test(x.type) && /cat|three/i.test(x.type)));
await at("2027-01-03T18:05:00Z"); check("once", !pushes.length);
people[1].follows.push("Cat Three"); await at("2027-01-03T18:10:00Z"); check("starring someone already booked says nothing", !pushes.length);
js = data([card(D1, [bout("Ann One", "Bea Two"), bout("Dee Four", "Ivy Eight")]), card(D2, [bout("Cat Three", "Eve Five")])]);
failFor = B; r = await at("2027-01-04T18:00:00Z"); check("a push that fails leaves the booking unlogged", !r.follow.done && !log.some((x) => x.type === "booked-dee-four"));
failFor = ""; await at("2027-01-04T18:05:00Z"); check("...and goes out on the next run", pushes.length === 1 && pushes[0].include_user_ids.join() === B && log.some((x) => x.type === "booked-dee-four"));
people[0].follows.push("Jan Nine", "Kay Ten", "Lee Two");
js = data([card(D1, [bout("Ann One", "Bea Two"), bout("Dee Four", "Ivy Eight"), bout("Jan Nine", "Kay Ten"), bout("Lee Two", "Mia Four")]), card(D2, [bout("Cat Three", "Eve Five")])]);
await at("2027-01-05T18:00:00Z"); check("two at once is one push, and a fight between two of yours is one fight", pushes.length === 1 && /^⭐ 2 fights booked/.test(pushes[0].title) && (pushes[0].body.match(/ vs\. /g) || []).length === 2, JSON.stringify(pushes));
// The day: prelims 17:00 ET = 22:00 UTC, so due from 17:00 UTC.
await at("2027-01-16T16:55:00Z"); check("nothing before five hours out", !pushes.length);
r = await at("2027-01-16T17:05:00Z");
check("the day they fight: one push each", pushes.length === 2 && pushes.every((p) => p.type === "follow-day-" + p.include_user_ids[0]) && /3 fights today/.test(pushes[0].title) && pushes[1].title === "⭐ Dee Four fights today" && /starts at 5pm ET/.test(pushes[1].body), JSON.stringify(pushes));
await at("2027-01-16T19:00:00Z"); check("...once", !pushes.length);
check("a morning card isn't announced in the night, and never after its bell", !mod.followDayDue(card(D1, [], "08:00"), Date.parse("2027-01-16T09:00:00Z")) && !mod.followDayDue(card(D1, [], "08:00"), Date.parse("2027-01-16T15:30:00Z")) && !mod.followDayDue(card(D1, []), Date.parse("2027-01-16T22:01:00Z")));
noColumn = true; r = await at("2027-01-17T18:00:00Z"); check("before 0051 is applied the step is skipped and everything else still answers", r.follow.error && !pushes.length && typeof r.events === "number"); noColumn = false;
const src = readFileSync(join(ROOT, "supabase/functions/send-push/index.ts"), "utf8");
check("only our own functions may send it, and it has its own switch", new RegExp(src.match(/const SERVICE_ONLY = \/(.+)\/;/)[1]).test("follow-day-" + A) && new RegExp(src.match(/const TYPE_RE = \/(.+)\/;/)[1]).test(`follow-${A}-x1`) &&
  /if \(\/\^follow-\/\.test\(type\)\) return "follow";/.test(src) && /NOTIF_KINDS = \[[^\]]*"follow"/.test(src) && /\{k:"follow"/.test(html));

// ── The list ────────────────────────────────────────────────────────────────
{
  const { PGlite } = await import("@electric-sql/pglite");
  const db = new PGlite();
  await db.exec(`
    create role anon nologin; create role authenticated nologin;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to anon, authenticated; grant execute on function auth.uid() to anon, authenticated;
    grant usage on schema public to anon, authenticated;`);
  for (const m of ["0004_user_prefs.sql", "0019_notif_categories.sql", "0051_follow_fighters.sql", "0051_follow_fighters.sql"]) await db.exec(readFileSync(join(ROOT, "supabase/migrations", m), "utf8"));
  const as = async (role, uid, sql, params) => {
    await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${uid || ""}', false); set role ${role};`);
    try { return (await db.query(sql, params)).rows; } finally { await db.exec("reset role;"); }
  };
  const set = (uid, n, on) => as("authenticated", uid, "select public.set_follow($1, $2) r", [n, on]).then((x) => x[0].r.join("|"));
  const refused = async (p) => { try { await p; return false; } catch { return true; } };
  check("set_follow: adds, adds to it, and takes one off", await set(A, "Ann One", true) === "Ann One" && await set(A, "Jiří Two", true) === "Ann One|Jiří Two" && await set(A, "Ann One", true) === "Ann One|Jiří Two" && await set(A, "Ann One", false) === "Jiří Two");
  check("set_follow: off for someone you never followed is no error", await set(B, "Ann One", false) === "");
  check("set_follow: nobody else can read your list", (await as("authenticated", B, "select follows from user_prefs")).length === 1 && (await as("authenticated", B, `select follows from user_prefs where user_id = '${A}'`)).length === 0);
  check("set_follow: markup, an empty name and a very long one are refused", await refused(set(A, "<b>x</b>", true)) && await refused(set(A, " ", true)) && await refused(set(A, "x".repeat(61), true)));
  for (let i = 0; i < 29; i++) await set(A, "Fighter " + i, true);
  check("set_follow: 30 and no more, by the RPC or by hand", await refused(set(A, "One Too Many", true)) && await refused(as("authenticated", A, "update user_prefs set follows = array_append(follows, 'One Too Many')")));
  check("set_follow: guests' phones can keep a list, the anon key alone can't", await refused(as("anon", "", "select public.set_follow('Ann One', true)")));
  check("following leaves the notification settings alone", (await db.query(`select push, reminders, notif_off from user_prefs where user_id = $1`, [A])).rows[0].notif_off.length === 0);
}

// ── The app ─────────────────────────────────────────────────────────────────
const block = (n) => html.slice(html.indexOf(`// ${n}:start`), html.indexOf(`// ${n}:end`));
const fn = (src, name) => { const a = src.indexOf(`function ${name}(`); let i = src.indexOf("{", a), d = 0; for (; i < src.length; i++) { if (src[i] === "{") d++; else if (src[i] === "}" && --d === 0) return src.slice(a, i + 1); } };
const store = {}, sent = [], toasts = [];
const ctx = vm.createContext({
  spHides: () => false,
  console, JSON, Array, Date, Promise, encodeURIComponent, DAY_MS: 864e5, USER_ID: A, SUPABASE_URL: SB,
  localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); } },
  document: { getElementById: () => null }, toast: (t) => toasts.push(t), _pushOn: () => true, _sbHeaders: () => ({}), _authReady: Promise.resolve(), _accountToken: () => {}, curSport: () => "ufc",
  evConcluded: (e) => e.fights.every((f) => f.winner), boutDecided: (f) => !!f.winner, getRegIdx: () => 0, openFighter() {},
  EVENTS: [{ name: "Old", date: "2027-01-02", fights: [bout("Cat Three", "Zed", "Zed")] }, card(D1, [bout("Ann One", "Bea Two")])], FIGHTER_ALIASES: {}, _nmAlias: null,
  fetch: async (u, o) => { sent.push([u, o && o.body]); return { ok: true, json: async () => /select=follows/.test(u) ? [{ follows: ["Server Pick"] }] : JSON.parse(o.body).enabled ? ["Ann One"] : [] }; },
});
vm.runInContext(scoring.slice(scoring.indexOf("// fighter-names:start"), scoring.indexOf("// fighter-names:end")), ctx);
vm.runInContext(fn(html, "nextBoutOf") + block("follow"), ctx);
await ctx._followsLoad(); check("the account's list comes down on load", store.ufc_follows === '["Server Pick"]');
ctx.flipFollow("Ann One"); check("a tap follows at once, and says so", ctx.isFollowed("ann one") && /Following Ann One/.test(toasts[0]));
await new Promise((x) => setTimeout(x, 20));
check("only that one name goes up, and the account's list comes back", sent.some(([u, b]) => /set_follow/.test(u) && b === '{"fighter":"Ann One","enabled":true}') && store.ufc_follows === '["Ann One"]');
await ctx._followsLoad(); check("a slow read can't undo the tap", store.ufc_follows === '["Ann One"]');
store.ufc_follows = JSON.stringify(["Nobody Booked", "Cat Three", "Ann One"]);
const rowsNow = ctx.followRows(Date.parse("2027-01-06T12:00:00Z"));
check("where each stands: last week's result, the next fight, then the unbooked", rowsNow.map((x) => x.n + ":" + x.t).join("|") === "Cat Three:Lost, Jan 2|Ann One:Jan 16 vs. Two|Nobody Booked:No fight booked", JSON.stringify(rowsNow));
check("a result older than a week drops off home", !ctx.followRows(Date.parse("2027-01-12T12:00:00Z")).find((x) => x.n === "Cat Three").on);
store.ufc_follows = JSON.stringify(Array.from({ length: 30 }, (_, i) => "F " + i)); sent.length = 0; ctx.flipFollow("One More");
check("the 31st is refused with a reason, before it's sent", /30 fighters/.test(toasts.at(-1)) && !sent.length);
sent.length = 0; store.ufc_follows = "[]"; ctx.flipFollow("Ann One"); ctx.USER_ID = B; await new Promise((x) => setTimeout(x, 20));
check("a tap still waiting to go up when you sign in as someone else is never written to them", !sent.some(([u]) => /set_follow/.test(u))); ctx.USER_ID = A;
store.ufc_follows = "{bad"; check("a broken saved copy is an empty list, not a crash", ctx._follows().length === 0);
check("signing in as someone else starts from their list, not yours", /_followTouched=false;_followSeq\+\+;_followSet\(\[\]\);_spoilTouched=false;\}\s*_notifOffLoad\(\);_followsLoad\(\);/.test(html));
check("names reach the page as text", !/innerHTML/.test(block("follow")));
check("privacy.html says it", /fighters you follow/.test(readFileSync(join(ROOT, "privacy.html"), "utf8")));

if (failures) { console.error(`\n${failures} follow check(s) failed`); process.exit(1); }
console.log("\nFollowing a fighter checks passed");
