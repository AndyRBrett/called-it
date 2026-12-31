// check:night — "Your night", the push each player gets the morning after a
// card (send-reminders' nightDue and nightNotes, send-push's night-* type).
//
// Guards: it goes out once, from 11 AM ET the next day and only when every
// result is in; its points and places are the board's own; it speaks only of
// the player's own room; it never names a fighter, because people with
// spoilers off get it too; a push that fails is tried again and one that went
// isn't; only our own functions may send the type, and the Fight results
// switch turns it off. The real function runs under a fake clock.
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { transform } from "esbuild";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
let failures = 0;
const check = (name, ok, more) => { if (ok) console.log("  ✓ " + name); else { failures++; console.error("  ✗ " + name + (more ? " " + more : "")); } };
const SB = "https://sb.test", D = "2026-11-14";
const ENV = { CRON_SECRET: "s", SUPABASE_URL: SB, SB_ANON_KEY: "anon", SB_SERVICE_ROLE_KEY: "svc" };
const RealDate = Date; let NOW = 0;
class FakeDate extends RealDate { constructor(...a) { super(...(a.length ? a : [NOW])); } static now() { return NOW; } }

const bout = (a, b, w, method, odds, lbl) => ({ f1: { n: a, r: "" }, f2: { n: b, r: "" }, winner: w, method, round: 1, lbl, wc: "LW", state: w ? "post" : "", odds });
const FIGHTS = [bout("Ann One", "Bea Two", "Ann One", "KO/TKO", { f1: 160, f2: -190 }, "Main Event"), bout("Cat Three", "Dee Four", "Dee Four", "Decision (Unanimous)", { f1: -120, f2: 100 }, "Co-Main"), bout("Eve Five", "Fay Six", "Eve Five", "Submission", { f1: -300, f2: 240 }, "Main Card")];
const data = (fights) => `var EVENTS=[{name:"UFC Fight Night: One vs. Two", date:"${D}", loc:"", time:"20:00", prelimTime:"17:00", fights:${JSON.stringify(fights)}}];\nvar RESULTS_ARCHIVE={};\nvar RANKINGS={};\n`;
const pick = (uid, who, i, side, method = "", confidence = 0) => ({ user_id: uid, nickname: who, event_date: D, f1: FIGHTS[i].f1.n, f2: FIGHTS[i].f2.n, pick: side ? FIGHTS[i].f2.n : FIGHTS[i].f1.n, method, confidence, bonus_pick: null, promotion: "ufc" });
// Ana: all three, the method and an underdog. Bo: two. Cy: one. Di: none right, in no room.
const PICKS = [pick("ana", "🥊 Ana", 0, 0, "KO/TKO"), pick("ana", "🥊 Ana", 1, 1), pick("ana", "🥊 Ana", 2, 0),
  pick("bo", "🐻 Bo", 1, 1), pick("bo", "🐻 Bo", 2, 0), pick("cy", "🦊 Cy", 2, 0), pick("di", "🐍 Di", 2, 1)];
const DB = { picks: PICKS, rooms: [{ id: "r1", name: "Garage Crew" }, { id: "r2", name: "Work" }],
  room_members: ["ana", "bo", "cy", "zed"].map((u) => ({ room_id: "r1", user_id: u })).concat(["ana", "zed"].map((u) => ({ room_id: "r2", user_id: u }))),
  room_matchups: [{ room_id: "r1", user_a: "ana", user_b: "bo" }, { room_id: "r1", user_a: "cy", user_b: null }] };
let log = [], pushes = [], js = data(FIGHTS), failFor = "", reads = 0;
globalThis.fetch = async (url, init) => {
  url = String(url);
  if (/data\.js/.test(url)) return new Response(js, { status: 200 });
  const t = /\/rest\/v1\/([\w/]+)/.exec(url);
  if (t && t[1] === "notif_log") { if (init && init.method === "POST") { log.push(JSON.parse(init.body).type); return new Response("", { status: 201 }); } return new Response(JSON.stringify(log.map((type) => ({ type }))), { status: 200 }); }
  if (t && DB[t[1]] && !(init && init.method)) { if (t[1] === "picks" && /nickname/.test(url)) reads++; return new Response(JSON.stringify(DB[t[1]]), { status: 200 }); }
  if (/functions\/v1\/send-push/.test(url)) { const b = JSON.parse(init.body); if (/^night-/.test(b.type)) { if (b.type === "night-" + failFor) return new Response("{}", { status: 429 }); pushes.push(b); log.push(b.type); } return new Response(JSON.stringify({ sent: 1 }), { status: 200 }); }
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
  NOW = RealDate.parse(iso); globalThis.Date = FakeDate; pushes = [];
  try { return (await (await handler(new Request("https://fn/x", { method: "POST", headers: { Authorization: "Bearer s" } }))).json()).night; } finally { globalThis.Date = RealDate; }
};

// When. Nov 15 11:00 EST is 16:00 UTC.
check("due from 11 AM to 8 PM ET the next day, summer time too", !mod.nightDue(D, Date.parse("2026-11-15T15:59:00Z")) && mod.nightDue(D, Date.parse("2026-11-15T16:01:00Z")) && !mod.nightDue(D, Date.parse("2026-11-16T01:01:00Z")) && mod.nightDue("2026-07-11", Date.parse("2026-07-12T15:01:00Z")));
await at("2026-11-15T05:00:00Z"); check("nothing the same night", !pushes.length);
js = data([bout("Ann One", "Bea Two", "", "", {}, "Main Event"), ...FIGHTS.slice(1)]);
await at("2026-11-15T16:02:00Z"); check("nothing while a result is still to come, and it isn't marked done", !pushes.length && !log.some((t) => /^night/.test(t)));

// What it says.
js = data(FIGHTS); failFor = "cy";
await at("2026-11-15T16:04:00Z");
const by = Object.fromEntries(pushes.map((p) => [p.include_user_ids.join(), p]));
check("one push a player, to that player alone", pushes.length === 3 && by.ana && by.bo && by.di && pushes.every((p) => p.type === "night-" + p.include_user_ids[0] && p.event_date === D && p.url === "./"));
check("your score is the board's: 3 right + method + underdog bonus", by.ana && by.ana.title === "🌅 Your night: 3 of 3, 4 points", by.ana && by.ana.title);
check("winning your room, and your matchup", by.ana && by.ana.body === "You won the night in Garage Crew. You beat Bo 4 to 2. Your recap is ready.", by.ana && by.ana.body);
check("the other side of it", by.bo && by.bo.title === "🌅 Your night: 2 of 2, 2 points" && by.bo.body === "2nd of 3 in Garage Crew. Ana beat you 4 to 2. Your recap is ready.", by.bo && by.bo.body);
check("no room: just the score", by.di && by.di.title === "🌅 Your night: 0 of 1, 0 points" && by.di.body === "Your recap is ready.", by.di && JSON.stringify(by.di));
check("no fighter is named: spoilers off gets it too", pushes.every((p) => !p.safe_title && !FIGHTS.some((f) => [f.f1.n, f.f2.n].some((n) => (p.title + p.body).includes(n.split(" ")[1])))));

// Once.
check("a push that failed leaves the card open", !log.includes("night-done"));
failFor = ""; await at("2026-11-15T16:06:00Z");
check("the next run sends only the one that failed, then closes the card", pushes.length === 1 && pushes[0].include_user_ids[0] === "cy" && /^3rd of 3 in Garage Crew\. Your recap/.test(pushes[0].body) && log.includes("night-done"), JSON.stringify(pushes));
reads = 0; await at("2026-11-15T16:08:00Z"); check("after that, nothing is sent or even read", !pushes.length && reads === 0);

// send-push.
const sp = readFileSync(join(ROOT, "supabase/functions/send-push/index.ts"), "utf8");
const re = (n) => new RegExp(new RegExp("const " + n + " = /(.+)/;").exec(sp)[1]);
check("send-push knows the type, and only our own functions may send it", re("TYPE_RE").test("night-0b1c-2d") && re("SERVICE_ONLY").test("night-0b1c-2d") && !re("SOCIAL").test("night-0b1c-2d") && !re("REBUILT").test("night-0b1c-2d"));
check("the Fight results switch turns it off", /\/\^\(result:\|night-\)\/\.test\(type\)\) return "result"/.test(sp) && /k:"result"[^}]*your score next day/.test(readFileSync(join(ROOT, "index.html"), "utf8")));
// Another promotion's card, in a gap between UFC ones.
const bouts = (n) => Array.from({ length: n }, (_, i) => ({ a: `Ann Alpha${String.fromCharCode(65 + i)}`, b: `Bea Bravo${String.fromCharCode(65 + i)}`, label: "", division: "Flyweight", title: i < 2, odds: null, winner: "", method: "", round: null }));
const feed = (n = 6, date = "2026-12-31") => ({ ...JSON.parse(readFileSync(join(ROOT, "events-extra.json"), "utf8")), events: [{ promotion: "rizin", name: "Super Rizin 6", date, venue: "Dome", location: "Nagoya", broadcast: "", bouts: bouts(n) }] });
const nudge = (iso, ufc = ["2026-12-12", "2027-01-16"], f = feed()) => mod.sportNudge(f, ufc, RealDate.parse(iso));
const one = nudge("2026-12-30T19:01:00Z");
check("a RIZIN card with no UFC near it: one reminder the afternoon before it locks", one && one.type === "sport-rizin" && one.event_date === "2026-12-31" && one.title === "🥊 Super Rizin 6: picks close at 9 PM ET" && one.body === "6 fights in Nagoya, 2 for a title. Get your picks in before they lock.", JSON.stringify(one));
check("...never earlier, never in the last hour, never after", !nudge("2026-12-30T18:59:00Z") && !nudge("2026-12-31T01:01:00Z") && !nudge("2026-12-31T03:00:00Z"));
check("...not with a UFC card within a week, nor for a handful of fights", !nudge("2026-12-30T20:00:00Z", ["2027-01-07"]) && !nudge("2026-12-30T20:00:00Z", ["2026-12-26"]) && !nudge("2026-12-30T20:00:00Z", [], feed(4)));
check("...only our own functions may send it, and Card starting turns it off", re("TYPE_RE").test("sport-rizin") && re("SERVICE_ONLY").test("sport-rizin") && !re("REBUILT").test("sport-rizin") && /\|sport-\.\+\)\$\/\.test\(type\)\) return "start"/.test(sp));
check("...and every card on the calendar is weighed, not just this week's", /sportNudge\(feed, parseEvents\(js\)/.test(readFileSync(join(ROOT, "supabase/functions/send-reminders/index.ts"), "utf8")));
// Your night on a RIZIN card: its own standings, from 11 AM ET once it's over.
{
  const done = feed(3, "2026-12-31"); done.events[0].bouts.forEach((b, i) => Object.assign(b, i === 2 ? { winner: "", method: "NC" } : { winner: b.a, method: i ? "Submission" : "KO/TKO", round: 1 }));
  const due = (iso, f = done) => mod.sportNightDue(f, RealDate.parse(iso)).length > 0, half = JSON.parse(JSON.stringify(done)); half.events[0].bouts[1].winner = half.events[0].bouts[1].method = "";
  check("RIZIN: due from 11 AM to 8 PM ET the day it finishes or the next, never at night", !due("2026-12-31T15:59:00Z") && due("2026-12-31T16:01:00Z") && !due("2027-01-01T01:30:00Z") && due("2027-01-01T16:01:00Z") && !due("2027-01-02T16:01:00Z"));
  check("...and only once every fight is settled, a no contest included", !due("2026-12-31T17:00:00Z", half) && !!due("2026-12-31T17:00:00Z"));
  const b = done.events[0].bouts, sp = (uid, who, i, side, method = "") => ({ user_id: uid, nickname: who, event_date: "2026-12-31", promotion: "rizin", f1: b[i].b, f2: b[i].a, pick: side ? b[i].b : b[i].a, method, confidence: 0, round: null });
  const RP = [sp("ana", "🥊 Ana", 0, 0, "KO/TKO"), sp("ana", "🥊 Ana", 1, 0), sp("ana", "🥊 Ana", 2, 0), sp("bo", "🐻 Bo", 0, 0), sp("bo", "🐻 Bo", 1, 1), sp("di", "🐍 Di", 0, 1)];
  const realF = globalThis.fetch, keep = DB.picks; let miss = "", asked = "";
  log = []; const out = [];
  globalThis.fetch = async (u, init) => {
    const url = String(u);
    if (/events-extra\.json/.test(url)) return new Response(JSON.stringify(done));
    if (/\/picks\?select=user_id,nickname/.test(url)) { asked = url; return new Response(JSON.stringify(/promotion=eq\.rizin/.test(url) ? RP : [])); }
    if (/send-push/.test(url)) { const p = JSON.parse(init.body); if (/^night-/.test(p.type)) { if (p.type.endsWith(miss || "none")) return new Response("{}", { status: 500 }); out.push(p); log.push(p.type); return new Response(JSON.stringify({ sent: 1 })); } }
    return realF(u, init);
  };
  miss = "di"; await at("2026-12-31T16:05:00Z");
  const to = Object.fromEntries(out.map((p) => [p.include_user_ids.join(), p]));
  check("...each player's own score and place in their room, no fighter named", out.length === 2 && to.ana && to.ana.type === "night-rizin-ana" && to.ana.event_date === "2026-12-31" && to.ana.title === "🌅 Super Rizin 6: 2 of 2, 2.5 points" && to.ana.body === "You won the night in Garage Crew. See who picked who in the app." && to.bo.title === "🌅 Super Rizin 6: 1 of 2, 1 point" && /^2nd of 2 in Garage Crew\./.test(to.bo.body) && !out.some((p) => /Alpha|Bravo/.test(p.title + p.body)), JSON.stringify(out));
  miss = ""; await at("2026-12-31T16:07:00Z");
  check("...one that failed is tried again, and no room is just the score", out.length === 3 && out[2].include_user_ids[0] === "di" && out[2].title === "🌅 Super Rizin 6: 0 of 1, 0 points" && out[2].body === "See who picked who in the app." && log.includes("night-rizin-done"), JSON.stringify(out[2]));
  asked = ""; await at("2027-01-01T16:07:00Z"); check("...then never again, the next morning included", out.length === 3 && !asked);
  // Two sports finished on one date: the second isn't stuck behind the first.
  const pfl = JSON.parse(JSON.stringify(done.events[0])); Object.assign(pfl, { promotion: "pfl", name: "PFL Finals" });
  if (!done.promotions.some((p) => p.id === "pfl")) done.promotions.push({ id: "pfl", name: "PFL" });
  done.events.push(pfl); RP.push(...RP.slice(0, 2).map((p) => ({ ...p, promotion: "pfl" }))); out.length = 0;
  const seenFetch = globalThis.fetch; globalThis.fetch = async (u, init) => /\/picks\?select=user_id,nickname/.test(String(u)) && /eq\.pfl/.test(String(u)) ? new Response(JSON.stringify(RP)) : seenFetch(u, init);
  await at("2026-12-31T17:07:00Z");
  check("...and a second sport on the same date gets its own", out.length === 1 && out[0].type === "night-pfl-ana" && /^🌅 PFL Finals: 2 of 2/.test(out[0].title), JSON.stringify(out));
  globalThis.fetch = realF; DB.picks = keep; log = [];
}
// A new player report reaches the moderators, once, and only them.
{
  const realF = globalThis.fetch, out = [];
  let open = [{ id: 7, kind: "roast", created_at: "2026-12-01T03:00:00+00:00" }, { id: 8, kind: "room", created_at: "2026-12-02T03:00:00+00:00" }], mods = [{ user_id: "mod-1" }], told = [{ type: "report-7" }];
  globalThis.fetch = async (u, init = {}) => {
    const url = String(u);
    if (/\/content_reports\?/.test(url)) { check("a report's text and names are never read", /select=id,kind,created_at&status=eq\.open/.test(url)); return new Response(JSON.stringify(open)); }
    if (/\/moderators\?/.test(url)) return new Response(JSON.stringify(mods));
    if (/\/notif_log\?select=type&type=like\.report-/.test(url)) return new Response(JSON.stringify(told));
    if (/send-push/.test(url)) { const b = JSON.parse(init.body); if (/^report-/.test(b.type)) { out.push([b, init.headers]); return new Response(JSON.stringify({ sent: 1 })); } }
    return realF(u, init);
  };
  await at("2026-12-02T15:00:00Z");
  check("the report nobody was told about goes to the moderator alone", out.length === 1 && out[0][0].type === "report-8" && out[0][0].event_date === "2026-12-02" && JSON.stringify(out[0][0].include_user_ids) === '["mod-1"]' && !!out[0][1]["X-Service-Key"], JSON.stringify(out));
  check("...and says only what kind of thing it is", out.length === 1 && out[0][0].title === "🚩 New player report" && /^Someone reported a room name\. Open Supabase/.test(out[0][0].body));
  const keep = open; open = Array.from({ length: 45 }, (_, i) => ({ id: i + 1, kind: "roast", created_at: "2026-12-02T03:00:00+00:00" })); told = []; out.length = 0;
  for (let i = 0; i < 3; i++) { await at("2026-12-02T15:01:00Z"); told = out.map((o) => ({ type: o[0].type })); }
  check("a backlog of 45 all gets through, 20 a run, each once", out.length === 45 && new Set(out.map((o) => o[0].type)).size === 45);
  open = keep; told = [];
  mods = []; out.length = 0; await at("2026-12-02T15:02:00Z");
  check("no moderator, no push: never a broadcast", !out.length);
  globalThis.fetch = realF;
  check("send-push takes a report only from our own functions", re("TYPE_RE").test("report-8") && re("SERVICE_ONLY").test("report-8") && !re("TYPE_RE").test("report-x") && !re("REBUILT").test("report-8") && !re("SOCIAL").test("report-8"));
}
if (failures) { console.error(`\ncheck-night: ${failures} failed`); process.exit(1); }
console.log("\ncheck-night: your night, once, the morning after.");
