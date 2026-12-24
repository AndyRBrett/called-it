// check:aibudget — the app's own monthly AI budget (0048).
//
//   1. the database: what a call costs, the month and day limits, no two calls
//      taking the last of it, and no client role able to touch any of it.
//   2. ai-breakdown, room-recap and announcer-voice against that database:
//      every paid call takes first, the real cost replaces the hold, and with
//      the budget gone no provider is called and the player gets a message the
//      app already has.
//   3. nothing else in the repo spends on an AI key without a cap.
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { transform } from "esbuild";
import { PGlite } from "@electric-sql/pglite";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
let failures = 0;
const check = (name, ok, extra = "") => { if (ok) console.log("  ✓ " + name); else { failures++; console.error("  ✗ " + name + (extra ? "\n      " + extra : "")); } };

// ── 1. The database ─────────────────────────────────────────────────────────
const db = new PGlite();
await db.exec("create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls; grant usage on schema public to anon, authenticated, service_role;");
const sql = readFileSync(join(ROOT, "supabase/migrations/0048_ai_budget.sql"), "utf8");
await db.exec(sql);
await db.exec(sql);   // safe to apply twice
const one = async (q) => Object.values((await db.query(q)).rows[0] ?? {})[0];
const num = async (q) => Number(await one(q));
const clear = (cap = "null", share = 0.25) => db.exec(`delete from ai_spend; update ai_budget set month_usd = ${cap}, day_share = ${share};`);
const spent = () => num("select coalesce(sum(micros), 0) from ai_spend");
const TODAY = "(now() at time zone 'utc')::date";
const take = (micros, fn = "ai-breakdown") => one(`select ai_spend_take('${fn}', ${micros})::text`);

console.log("the database");
check("no budget set: nothing is refused, and it is recorded", (await one("select month_usd from ai_budget")) === null && (await take(9_000_000_000)) !== null && (await spent()) === 9_000_000_000);
const price = (m, ...a) => num(`select ai_price_micros('${m}', ${a.join(",")})`);
check("prices: Haiku 4.5, 1M in + 1M out = $6", (await price("claude-haiku-4-5-20251001", 1e6, 1e6, 0, 0, 0)) === 6_000_000);
check("prices: Sonnet 5.5 with cache and 3 searches", (await price("claude-sonnet-5-5", 10_000, 1_000, 100_000, 10_000, 3)) === 20_000 + 10_000 + 20_000 + 25_000 + 30_000);
check("prices: the roast's Grok", (await price("grok-4.20-0309-non-reasoning", 1e6, 1e6, 0, 0, 0)) === 3_750_000);
check("prices: an unknown model costs the most, never nothing", (await price("something-new", 1e6, 1e6, 0, 0, 0)) === 60_000_000);
check("prices: missing or negative counts are zero", (await price("claude-sonnet-5-5", "null", -5, "null", 0, "null")) === 0);

await clear(20);
check("a day may spend a quarter of the month: $5 of $20", (await take(5_000_000)) !== null && (await take(1)) === null);
await clear(20);
const firstOfMonth = (await one(`select extract(day from ${TODAY})::int`)) === 1;
if (!firstOfMonth) {
  await db.exec(`insert into ai_spend values (${TODAY} - 1, 'ai-breakdown', 12000000, 9)`);
  check("…of what the month has left: $2 after $12", (await take(2_000_000)) !== null && (await take(1)) === null);
}
await clear(20);
await db.exec(`insert into ai_spend values ((date_trunc('month', ${TODAY}) - interval '1 day')::date, 'ai-breakdown', 20000000, 9)`);
check("last month's spending doesn't count", (await take(5_000_000)) !== null);
await clear(0);
check("a budget of 0 switches paid AI off", (await take(1)) === null);
await clear(20);
await Promise.all(Array.from({ length: 30 }, () => take(1_000_000)));
check("thirty calls at once can't pass the limit", (await spent()) === 5_000_000, String(await spent()));
await clear(20);
let day = await take(250_000);
await db.query(`select ai_spend_settle('${day}', 'ai-breakdown', 250000, 'claude-sonnet-5-5', 1000, 100)`);
check("the real cost replaces the hold", (await spent()) === 3_000);
day = await take(30_000);
await db.query(`select ai_spend_settle('${day}', 'ai-breakdown', 30000, 'claude-sonnet-5-5')`);
check("a refused call gives its hold back", (await spent()) === 3_000);
check("calls are counted", (await num("select sum(calls) from ai_spend")) === 2);
check("a bad call is refused", (await take("null")) === null && (await take(-1)) === null && (await take(1, "")) === null);
for (const role of ["anon", "authenticated"]) {
  let open = [];
  for (const q of ["select * from ai_budget", "update ai_budget set month_usd = 999", "select * from ai_spend", "delete from ai_spend", "select ai_spend_take('x', 1)",
    `select ai_spend_settle(${TODAY}, 'ai-breakdown', 1, 'x')`, "select ai_price_micros('x', 1, 1, 1, 1, 1)"]) {
    try { await db.exec(`set role ${role}`); await db.query(q); open.push(q); } catch { /* denied, as it should be */ } finally { await db.exec("reset role"); }
  }
  check(`${role} can't read, change or spend it`, !open.length, open.join("; "));
}

// ── 2. The functions, on that database ──────────────────────────────────────
console.log("the functions");
const SB = "https://sb.test", UID = "11111111-1111-1111-1111-111111111111", ROOM = "aaaaaaaa-0000-4000-8000-000000000001", DONE = "2026-11-07";
let ENV = {}, paid = [], dbDown = false, reply = null, claudeUsage = { input_tokens: 1000, output_tokens: 100 };
const json = (v, status = 200) => new Response(JSON.stringify(v), { status });
const fight = (a, b, winner) => ({ lbl: "Main Event", wc: "Lightweight", title: false, winner, method: winner ? "KO/TKO" : "", round: winner ? 1 : 0, state: winner ? "post" : "pre",
  f1: { n: a, r: "10-1-0", rk: "" }, f2: { n: b, r: "9-2-0", rk: "" } });
const dataJs = "var EVENTS=" + JSON.stringify([{ name: "UFC 1", date: DONE, fights: [fight("Ann Lee", "Bea Cole", "Ann Lee")] }]) + ";\nvar RESULTS_ARCHIVE={};\nvar FIGHTER_ALIASES={};\nvar RANKINGS={};\n";
globalThis.fetch = async (url, init = {}) => {
  url = String(url);
  const body = typeof init.body === "string" ? JSON.parse(init.body) : null;
  if (/anthropic\.com|x\.ai|openai\.com/.test(url)) {
    paid.push(url);
    // The hold is booked before the provider hears anything.
    if (!dbDown && !((await num("select coalesce(max(calls), 0) from ai_spend")) > 0)) failures++, console.error("  ✗ a paid call before its hold: " + url);
    if (reply) { const r = reply(url); if (r) return r; }
    if (url.includes("openai")) return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    if (url.includes("x.ai")) return json({ choices: [{ message: { content: "Big talk. — Joe" } }], usage: { prompt_tokens: 1000, completion_tokens: 100, total_tokens: 1300 } });
    return json({ content: [{ type: "text", text: "Ann took it." }], usage: claudeUsage });
  }
  if (url === SB + "/auth/v1/user") return json({ id: UID, email: "a@b.c", is_anonymous: false, created_at: "2026-12-23T00:00:00Z" });
  if (url.includes("/rpc/ai_quota_take")) return json(true);
  if (url.includes("/rpc/ai_spend_")) {
    if (dbDown) return json({}, 500);
    const fn = url.split("/rpc/")[1], keys = Object.keys(body);
    const { rows } = await db.query(`select ${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")})${fn === "ai_spend_take" ? "::text" : ""} as v`, keys.map((k) => body[k]));
    return json(fn === "ai_spend_take" ? rows[0].v : null);
  }
  if (url.includes("/rest/v1/room_members")) return json([{ user_id: UID }]);
  if (url.includes("/rest/v1/rooms")) return json([{ id: "r1", name: "Fight Club" }]);
  if (url.includes("/rpc/room_recap_store")) return json(true);
  if (url.includes("/rest/v1/picks")) return json([{ user_id: UID, nickname: "Al", event_date: DONE, f1: "Ann Lee", f2: "Bea Cole", pick: "Ann Lee", method: "", promotion: "ufc" }]);
  if (url.includes("/rest/v1/")) return json([]);
  if (url.includes("data.js")) return new Response(dataJs);
  if (url.includes("fighter-stats.js")) return new Response("var FIGHTER_STATS={};\n");
  return json({}, 404);
};
let handler = null;
globalThis.Deno = { env: { get: (k) => ENV[k] }, serve: (h) => { handler = h; } };
const srcs = {}, fns = {};
const base = { SUPABASE_URL: SB, SB_ANON_KEY: "anon", SB_SERVICE_ROLE_KEY: "svc", ANTHROPIC_API_KEY: "a", GROK_API_KEY: "g", ANNOUNCER_OPENAI_API_KEY: "o", ROOM_RECAP_ENABLED: "1", RETRY_BACKOFF_MS: "1", RATE_LIMIT: "1000", GLOBAL_RATE_LIMIT: "1000" };
for (const name of ["ai-breakdown", "room-recap", "announcer-voice"]) {
  ENV = { ...base };
  srcs[name] = readFileSync(join(ROOT, "supabase/functions", name, "index.ts"), "utf8");
  const { code } = await transform(srcs[name], { loader: "ts", format: "esm" });
  await import("data:text/javascript;base64," + Buffer.from(code.replace(/from "\.\.\/_shared\/([\w-]+\.js)"/g,
    (_m, f) => `from "${pathToFileURL(join(ROOT, "supabase/functions/_shared", f)).href}"`)).toString("base64"));
  fns[name] = handler;
}
const call = async (name, body) => {
  paid = [];
  const r = await fns[name](new Request("https://fn.test/" + name, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer tok.x.sig", "x-forwarded-for": "1.2.3.4" }, body: JSON.stringify(body) }));
  return { status: r.status, j: await r.json() };
};
const breakdown = { action: "breakdown", f1: { n: "Ann Lee" }, f2: { n: "Bea Cole" } }, parlay = { action: "parlay", event: "UFC 1", card: "Ann Lee vs Bea Cole" };
const roast = { action: "trash-talk", myNickname: "Al", targets: ["Bo"], persona: "Joe" };

await clear(20);
let r = await call("ai-breakdown", parlay);
check("a Claude call is booked at its real cost (Haiku: 1,000 in, 100 out)", r.status === 200 && paid.length === 1 && (await spent()) === 1_500, `${r.status} ${await spent()}`);
await clear(20);
r = await call("ai-breakdown", roast);
check("the roast is booked at Grok's cost, reasoning tokens included", r.status === 200 && paid.every((u) => u.includes("x.ai")) && (await spent()) === paid.length * 2_000, `${r.status} ${await spent()}`);
await clear(20);
claudeUsage = { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 10_000, cache_creation_input_tokens: 1000, server_tool_use: { web_search_requests: 2 } };
r = await call("ai-breakdown", breakdown);
check("a research call counts its cache and searches, at the research model's price", paid.length === 1 && (await spent()) === 2_000 + 1_000 + 2_000 + 2_500 + 20_000, `${paid.length} ${await spent()}`);
await clear(20);
claudeUsage = undefined;
await call("ai-breakdown", parlay);
check("a reply without usage keeps its hold", (await spent()) === 30_000);
claudeUsage = { input_tokens: 1000, output_tokens: 100 };
await clear(20);
reply = () => json({ error: { message: "no" } }, 400);
r = await call("ai-breakdown", parlay);
check("a call the provider refused costs nothing", r.status === 502 && (await spent()) === 0);
await clear(20);
reply = (u) => u.includes("x.ai") ? json({}, 400) : null;
r = await call("ai-breakdown", roast);
check("a roast that falls back to Claude books only Claude", r.status === 200 && r.j.fellBack === true && (await num("select sum(calls) from ai_spend")) >= 2 && (await spent()) === paid.filter((u) => u.includes("anthropic")).length * 1_500);
await clear(20);
reply = () => { throw new Error("cut off"); };
await call("ai-breakdown", parlay);
check("a call cut off half way keeps its hold, and so does each retry", paid.length === 3 && (await spent()) === 90_000 && (await num("select sum(calls) from ai_spend")) === 3);
for (const [what, end, cost] of [["then answered", () => null, 31_500], ["then refused", () => json({}, 400), 30_000]]) {
  await clear(20);
  let n = 0;
  reply = (u) => { if (++n === 1) throw new Error("cut off"); return end(u); };
  await call("ai-breakdown", parlay);
  check(`a lost attempt stays booked when the retry is ${what}`, paid.length === 2 && (await spent()) === cost, `${paid.length} ${await spent()}`);
}
await clear(20);
let tries = 0;
reply = () => (++tries === 1 ? json({}, 529) : null);
await call("ai-breakdown", parlay);
check("a retry after an error status uses the same hold", paid.length === 2 && (await spent()) === 1_500);
await clear(0.16);   // $0.04 a day: one 3-cent hold fits, a second doesn't
reply = () => { throw new Error("cut off"); };
await call("ai-breakdown", parlay);
check("no budget left for the retry: it isn't made", paid.length === 1 && (await spent()) === 30_000);
reply = null;

await clear(0);
for (const [what, body] of [["Ask", breakdown], ["Parlay Picks", parlay], ["the roast (no fallback either)", roast]]) {
  r = await call("ai-breakdown", body);
  check(`out of budget: ${what} says today's limit is used, and no provider is called`, r.status === 429 && r.j.error === "daily-cap" && !paid.length, `${r.status} ${JSON.stringify(r.j)}`);
}
r = await call("room-recap", { room: ROOM, date: DONE });
check("out of budget: a recap says busy, try tomorrow", r.status === 429 && r.j.error === "busy" && !paid.length, `${r.status} ${JSON.stringify(r.j)}`);
r = await call("announcer-voice", { date: DONE, f1: "Ann Lee", f2: "Bea Cole" });
check("out of budget: the announcer hands over to the browser's voice", r.status === 429 && r.j.error === "busy" && !paid.length, `${r.status} ${JSON.stringify(r.j)}`);
await clear(20);
r = await call("room-recap", { room: ROOM, date: DONE });
check("with budget, a recap is written and booked", r.status === 200 && paid.length === 1 && (await spent()) === 1_500, `${r.status} ${JSON.stringify(r.j)}`);
await clear(20);
r = await call("announcer-voice", { date: DONE, f1: "Ann Lee", f2: "Bea Cole" });
const voice = await spent();
check("with budget, a clip is made and booked at its length (a cent or two)", r.status === 200 && paid.length === 1 && voice > 1_000 && voice < 36_001, `${r.status} ${voice}`);

dbDown = true;
const warn = console.warn, err = console.error; console.warn = console.error = () => {};
let through = 0;
for (let i = 0; i < 200; i++) { r = await call("ai-breakdown", parlay); if (r.status === 200) through++; }
check("database unreachable: a bounded allowance, then it stops", through > 0 && through < 200 && r.status === 429 && r.j.error === "daily-cap", String(through));
dbDown = false; console.warn = warn; console.error = err;

// ── 3. No other way to spend ────────────────────────────────────────────────
console.log("nothing around it");
const block = (s) => s.slice(s.indexOf("// ---- The app's own monthly AI budget"), s.indexOf("// ---- end of the shared budget block"));
check("ai-breakdown and room-recap share the same budget code", block(srcs["ai-breakdown"]).length > 500 && block(srcs["ai-breakdown"]) === block(srcs["room-recap"]));
const paidHost = /api\.anthropic\.com|api\.x\.ai|api\.openai\.com|generativelanguage|elevenlabs/;
const spenders = readdirSync(join(ROOT, "supabase/functions")).filter((d) => { try { return paidHost.test(readFileSync(join(ROOT, "supabase/functions", d, "index.ts"), "utf8")); } catch { return false; } });
check("only those three functions call a paid AI provider", spenders.sort().join() === "ai-breakdown,announcer-voice,room-recap", spenders.join());
const flows = readdirSync(join(ROOT, ".github/workflows")).filter((f) => /ANTHROPIC_API_KEY|OPENAI_API_KEY|GROK_API_KEY|XAI_API_KEY/.test(readFileSync(join(ROOT, ".github/workflows", f), "utf8")));
check("only implement.yml is given an AI key", flows.join() === "implement.yml", flows.join());
const impl = readFileSync(join(ROOT, ".github/workflows/implement.yml"), "utf8");
check("…and its runs are capped by the month", /MAX_RUNS: "10"/.test(impl) && /\n {2}implement:\n {4}needs: budget\n/.test(impl) && /if \[ "\$used" -gt "\$MAX_RUNS" \]/.test(impl));

if (failures) { console.error(`\ncheck-ai-budget: ${failures} failure(s).`); process.exit(1); }
console.log("\ncheck-ai-budget: every paid AI call takes from the app's own budget first.");
process.exit(0);
