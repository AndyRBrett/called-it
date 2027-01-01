// check:fight-day: the morning-of alert, to whoever still owes the card picks.
//
// Fall 2026: on half the cards somebody started too close to the bell and
// missed fights, because the only reminder came with under an hour to go. Now
// one goes out about six hours before the first bell, and only to a player with
// fights left to call. This runs the REAL send-reminders against a stubbed
// Supabase and reads who was told what.
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { transform } from "esbuild";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
let failures = 0;
const check = (name, cond, extra = "") => cond ? console.log("  ✓ " + name) : (failures++, console.error("  ✗ " + name + (extra ? "\n      " + extra : "")));
const id = (n) => `${String(n).repeat(8)}-0000-4000-8000-000000000000`, [DONE, SOME, NONE, IOS, TWO] = [1, 2, 3, 4, 5].map(id);
const D = "2027-01-16", bouts = [["Rosa Vega", "Mia Stone"], ["Kim Lane", "Eve Park"], ["Ana Cruz", "Joy Reed"], ["Lia Fox", "Uma Hart"]];
const card = (over = {}) => ({ name: "UFC 901: Vega vs. Stone", date: D, time: "20:00", prelimTime: "17:00", loc: "", tv: "", ...over,
  fights: (over.fights || bouts.map(([a, b], i) => ({ f1: { n: a, r: "" }, f2: { n: b, r: "" }, lbl: i ? "Prelim" : "Main Event", winner: "", state: "pre" }))) });
let events = [card()], at = 0, log = [], pushes = [], down = "", fail = false, handler = null, asked = 0;
const pick = (u, i, flip) => ({ user_id: u, f1: bouts[i][flip ? 1 : 0], f2: bouts[i][flip ? 0 : 1] });
let picks = [...bouts.map((_, i) => pick(DONE, i, i % 2)), pick(SOME, 0), pick(TWO, 3)];
const SB = "https://sb.test", ENV = { CRON_SECRET: "s", SUPABASE_URL: SB, SB_ANON_KEY: "anon", SB_SERVICE_ROLE_KEY: "svc" }, RealDate = Date, realFetch = globalThis.fetch;
class FakeDate extends RealDate { constructor(...a) { super(...(a.length ? a : [at])); } static now() { return at; } }
globalThis.Deno = { env: { get: (k) => ENV[k] }, serve: (h) => { handler = h; } };
globalThis.fetch = async (url, init) => {
  url = decodeURIComponent(String(url)); const js = (x, status = 200) => new Response(JSON.stringify(x), { status });
  if (/\/data\.js/.test(url)) return new Response("var EVENTS=" + JSON.stringify(events).replace(/"(\w+)":/g, "$1:") + ";", { status: 200 });
  if (/functions\/v1\/send-push/.test(url)) {
    const b = JSON.parse(init.body); if (!/^today-/.test(b.type)) return js({ sent: 0 });
    if (fail === b.include_user_ids[0]) return js({}, 503);
    if (log.some((x) => x.type === b.type && x.event_date === b.event_date)) return js({ sent: 0, skipped: true });
    log.push({ event_date: b.event_date, type: b.type }); pushes.push(b); return js({ sent: b.include_user_ids.length });
  }
  const today = /type=like\.today|push_subs|apns_devices|picks\?select=user_id,f1,f2&event_date/.test(url);
  if (today) { asked++; if (down && url.includes("/rest/v1/" + down)) return js({}, 500); }
  if (/notif_log\?.*like\.today/.test(url)) return js(log.filter((x) => url.includes("event_date=eq." + x.event_date)));
  if (/notif_log$/.test(url) && init?.method === "POST") { log.push(...JSON.parse(init.body).filter((x) => /^today/.test(x.type))); return js([], 201); }
  if (/push_subs/.test(url)) return js([DONE, SOME, SOME, NONE, TWO].map((user_id) => ({ user_id })));
  if (/apns_devices/.test(url)) return js([IOS, NONE].map((user_id) => ({ user_id })));
  if (/picks\?select=user_id,f1,f2&event_date/.test(url)) return js(picks);
  return js([]);
};
const { code } = await transform(readFileSync(join(ROOT, "supabase/functions/send-reminders/index.ts"), "utf8"), { loader: "ts", format: "esm" });
const mod = await import("data:text/javascript;base64," + Buffer.from(code.replace(/from "\.\.\/_shared\/([\w-]+\.js)"/g, (_m, x) => `from "${pathToFileURL(join(ROOT, "supabase/functions/_shared", x)).href}"`)).toString("base64"));
const run = async (iso) => {
  at = RealDate.parse(iso); pushes = []; asked = 0; globalThis.Date = FakeDate; const warn = console.warn; console.warn = () => {};
  try { return (await (await handler(new Request("https://fn/x", { method: "POST", headers: { Authorization: "Bearer s" } }))).json()).today; } finally { globalThis.Date = RealDate; console.warn = warn; }
};
const due = (ev, iso) => mod.todayDue(ev, Date.parse(iso));

// First bell 17:00 ET = 22:00Z in January.
check("due from six hours before the first bell to ninety minutes before it", !due(card(), D + "T15:59:00Z") && due(card(), D + "T16:00:00Z") && due(card(), D + "T20:29:00Z") && !due(card(), D + "T20:30:00Z"));
check("...counted from the early prelims where a card has them", due(card({ earlyPrelimTime: "16:00" }), D + "T15:00:00Z") && !due(card(), D + "T15:00:00Z"));
check("...never before 10 AM Eastern, and a card too early in the day gets none", !due(card({ prelimTime: "13:00" }), D + "T14:59:00Z") && due(card({ prelimTime: "13:00" }), D + "T15:00:00Z") && ["11:00", "15:00", "15:59"].every((h) => !due(card({ prelimTime: "10:00", time: "13:00" }), D + "T" + h + ":00Z")));
check("...in summer time too, and not for a card with no times yet", due({ ...card(), date: "2027-07-10" }, "2027-07-10T15:00:00Z") && !due(card({ time: "TBD", prelimTime: "" }), D + "T16:00:00Z"));

await run(D + "T14:00:00Z"); check("before its time it asks nothing and sends nothing", !pushes.length && !asked);
for (down of ["push_subs", "apns_devices", "picks", "notif_log"]) { const r = await run(D + "T16:05:00Z"); check(`${down} can't be read: nobody is told`, !pushes.length && !!r?.error, JSON.stringify(r)); }
down = ""; fail = TWO; let r = await run(D + "T16:10:00Z");
const by = () => Object.fromEntries(pushes.map((p) => [p.include_user_ids.join(), /(You haven't|\d of)/.exec(p.body)[1]])), is = (o) => JSON.stringify(Object.entries(by()).sort()) === JSON.stringify(Object.entries(o).sort());
check("everyone who owes picks is told how many, on the web and on an iPhone, once each", is({ [NONE]: "You haven't", [IOS]: "You haven't", [SOME]: "3 of" }) && pushes.every((p) => p.type === "today-" + p.include_user_ids[0]), JSON.stringify(by()));
// Between the two runs somebody already told picks one more fight.
fail = false; picks = [...picks, pick(NONE, 0)]; r = await run(D + "T16:15:00Z");
check("...one that failed is tried again, and only that one, though another has picked since", is({ [TWO]: "3 of" }) && r.done, JSON.stringify([by(), r]));
check("nobody with every fight called is ever told, whichever way round the names were", !JSON.stringify(pushes).includes(DONE));
check("it says how many are left and when, in points' words only", pushes[0].title === "🥊 UFC 901 is today" && pushes[0].body === "First bell 5pm ET. 3 of 4 fights still need your pick." && !/\$|bet|odds/i.test(pushes[0].body), JSON.stringify(pushes[0]));
check("...or that you haven't started", mod.todayCopy(card(), 4, 4).body === "First bell 5pm ET. You haven't picked yet: 4 fights to call." && /1 of 4 fights still needs your pick/.test(mod.todayCopy(card(), 1, 4).body));
picks = [...picks, pick(SOME, 1)];
await run(D + "T17:00:00Z"); check("once a card, even if you pick one and the count changes", !pushes.length);
log = []; events = [card({ fights: [...card().fights, { f1: { n: "TBD" }, f2: { n: "Nia Holt" }, lbl: "Prelim", winner: "", state: "pre" }] })]; picks = bouts.map((_, i) => pick(DONE, i));
await run(D + "T16:00:00Z"); check("a fight with no opponent yet isn't one you owe", pushes.length === 4 && pushes.every((p) => /: 4 fights to call/.test(p.body)), JSON.stringify(by()));

const sp = readFileSync(join(ROOT, "supabase/functions/send-push/index.ts"), "utf8");
const fn = async (name) => { const a = sp.indexOf(`export function ${name}(`), { code: c } = await transform(sp.slice(a, sp.indexOf("\n}", a) + 2), { loader: "ts", format: "esm" }); return (await import("data:text/javascript;base64," + Buffer.from(c).toString("base64")))[name]; };
const [kind, tap] = [await fn("notifKind"), await fn("tapKind")];
check("the Card starting switch turns it off, and a tap opens that card's picks", kind("today-" + SOME) === "start" && tap("today-" + SOME, D) === "go:card:" + D);
check("only the server can send one", new RegExp(/const SERVICE_ONLY = \/(.+)\/;/.exec(sp)[1]).test("today-" + SOME) && new RegExp(/const TYPE_RE = \/(.+)\/;/.exec(sp)[1]).test("today-" + SOME));
globalThis.fetch = realFetch;
console.log(failures ? `check:fight-day: ${failures} failed.` : "check:fight-day: all good.");
process.exit(failures ? 1 : 0);
