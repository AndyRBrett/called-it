// check:rehearsal — a whole fight night on a copy, from picks to the morning after.
//
// The other gates hold one piece each. This runs the pieces together, the way a
// card does: the next card in data.js, a database built from the migrations,
// and the three functions a card depends on (send-reminders, check-results,
// send-push), unmodified, talking to that database through its REST rules, on a
// clock that walks from the afternoon before the bell to noon the next day.
// Nothing leaves this process: the push services are counters.
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { transform } from "esbuild";
import { PGlite } from "@electric-sql/pglite";
import vm from "node:vm";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
let failures = 0;
const check = (name, ok, more = "") => ok ? console.log("  ✓ " + name) : (failures++, console.error("  ✗ " + name + (more ? "\n      " + more : "")));
const read = (f) => readFileSync(join(ROOT, f), "utf8");

// ── The clock. The database reads the same one: now() becomes sim_now(). ────
const RealDate = Date; let NOW = 0;
globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [NOW])); } static now() { return NOW; } };
const et = (date, hm, plusDays = 0) => {           // an ET wall time in January or July, as ms
  const [h, m] = hm.split(":").map(Number), noon = new RealDate(date + "T17:00:00Z");
  const off = 17 - Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "2-digit", hourCycle: "h23" }).format(noon));
  return RealDate.parse(date + "T00:00:00Z") + (plusDays * 24 + h + off) * 3600e3 + m * 6e4;
};

// ── The database ────────────────────────────────────────────────────────────
const db = new PGlite();
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth;
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
  create table auth.users (id uuid primary key, email text, created_at timestamptz default now(), is_anonymous boolean default false);
  create table auth.identities (id bigserial primary key, user_id uuid not null references auth.users(id) on delete cascade);
  create table public.sim_clock (t timestamptz not null); insert into public.sim_clock values ('2026-01-01');
  create function public.sim_now() returns timestamptz language sql stable security definer as $$ select t from public.sim_clock $$;
  grant usage on schema auth to anon, authenticated, service_role;
  grant execute on function auth.uid(), auth.jwt(), public.sim_now() to anon, authenticated, service_role;
`);
const DIR = join(ROOT, "supabase", "migrations");
for (const f of readdirSync(DIR).filter((x) => /^\d{4}_.+\.sql$/.test(x)).sort())
  await db.exec(readFileSync(join(DIR, f), "utf8").replace(/(?<![\w.])now\(\)/g, "public.sim_now()"));
await db.exec(`grant select, insert, update, delete on all tables in schema public to service_role; grant usage on all sequences in schema public to service_role; grant execute on all functions in schema public to service_role;
  grant select, insert, update, delete on public.picks to authenticated;`);
const goto = async (t) => { NOW = t; await db.query(`update sim_clock set t = $1::timestamptz`, [new RealDate(t).toISOString()]); };

// PostgREST, as far as these functions use it, as the caller's own role.
const SB = "https://sb.test", ANON = "anon-key", SVC = "service-key", tokens = new Map();
const COL = /^[a-z_][a-z0-9_]*$/, ident = (c) => { if (!COL.test(c)) throw new Error("bad column " + c); return `"${c}"`; };
async function rest(url, init) {
  const u = new URL(url), h = new Headers(init.headers), bearer = (h.get("Authorization") || "").replace(/^Bearer /, "");
  const uid = tokens.get(bearer), role = bearer === SVC ? "service_role" : uid ? "authenticated" : "anon";
  const path = u.pathname.replace("/rest/v1/", ""), method = init.method || "GET", prefer = h.get("Prefer") || "";
  const args = [], arg = (v) => "$" + args.push(v);
  const as = (sql) => db.transaction(async (tx) => {
    await tx.query(`select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)`, [uid || "", uid ? JSON.stringify({ sub: uid, is_anonymous: false }) : ""]);
    await tx.exec(`set local role ${role}`);
    return (await tx.query(sql, args)).rows;
  });
  const json = (v, status = 200) => new Response(status === 204 || v === null ? null : JSON.stringify(v), { status });
  try {
    if (path.startsWith("rpc/")) {
      const b = JSON.parse(init.body || "{}"), names = Object.keys(b);
      const r = await as(`select to_json(${ident(path.slice(4))}(${names.map((n) => `${ident(n)} => ${arg(b[n])}`).join(", ")}))::text as v`);
      return json(JSON.parse(r[0].v));
    }
    const table = ident(path), where = [];
    for (const [k, v] of u.searchParams) {
      if (["select", "order", "limit", "on_conflict"].includes(k)) continue;
      if (k === "or") { where.push("(" + v.slice(1, -1).split(",").map((p) => { const [c, , ...x] = p.split("."); return `${ident(c)}::text = ${arg(x.join("."))}`; }).join(" or ") + ")"); continue; }
      const [, op, val] = /^(\w+)\.(.*)$/s.exec(v), c = ident(k);
      if (op === "in") where.push(`${c}::text = any(${arg(val.slice(1, -1).split(",").map((x) => x.replace(/^"|"$/g, "")))}::text[])`);
      else if (op === "cs") where.push(`${c} @> ${arg(val)}`);
      else if (op === "like") where.push(`${c} like ${arg(val.replace(/\*/g, "%"))}`);
      else where.push(`${c} ${{ eq: "=", neq: "<>", gte: ">=", lte: "<=", lt: "<", gt: ">" }[op]} ${arg(val)}`);
    }
    const w = where.length ? " where " + where.join(" and ") : "";
    if (method === "GET") {
      const order = u.searchParams.get("order"), [from, to] = (h.get("Range") || "").split("-").map(Number), limit = u.searchParams.get("limit");
      const rows = await as(`select to_json(x)::text as j from (select ${u.searchParams.get("select").split(",").map(ident).join(", ")} from ${table}${w}` +
        (order ? " order by " + order.split(",").map((o) => { const [c, d] = o.split("."); return ident(c) + (d === "desc" ? " desc" : ""); }).join(", ") : "") +
        (h.get("Range") ? ` limit ${to - from + 1} offset ${from}` : limit ? ` limit ${Number(limit)}` : "") + ") x");
      return json(rows.map((r) => JSON.parse(r.j)));
    }
    if (method === "DELETE") { await as(`delete from ${table}${w}`); return json(null, 204); }
    const body = JSON.parse(init.body), list = Array.isArray(body) ? body : [body], cols = Object.keys(list[0]);
    if (method === "PATCH") { await as(`update ${table} set ${cols.map((c) => `${ident(c)} = ${arg(body[c])}`).join(", ")}${w}`); return json(null, 204); }
    const conflict = u.searchParams.get("on_conflict");
    const back = await as(`insert into ${table} (${cols.map(ident).join(", ")}) values ${list.map((r) => "(" + cols.map((c) => arg(r[c])).join(", ") + ")").join(", ")}` +
      (/merge-duplicates/.test(prefer) ? ` on conflict (${conflict.split(",").map(ident).join(", ")}) do update set ${cols.map((c) => `${ident(c)} = excluded.${ident(c)}`).join(", ")}` : /ignore-duplicates/.test(prefer) ? " on conflict do nothing" : "") +
      (/return=representation/.test(prefer) ? " returning *" : ""));
    return json(/return=representation/.test(prefer) ? back : null, 201);
  } catch (e) { if (process.env.DEBUG) console.error(path, method, e.message); return json({ message: e.message }, /permission denied|row-level/.test(e.message) ? 403 : 400); }
}

// ── The card: the next one in data.js, results wiped, replayed as data.js and
// as the Wikipedia page the results reader parses. ──────────────────────────
const data = {}; vm.createContext(data); vm.runInContext(read("data.js"), data);
const cards = JSON.parse(JSON.stringify(data.EVENTS)).filter((e) => e.fights.length >= 6 && e.prelimTime && e.time).sort((a, b) => a.date < b.date ? -1 : 1);
const src0 = cards.find((e) => !e.fights.some((f) => f.winner)) || cards[cards.length - 1];
const D = "2027-01-16";                      // the clock is ours, so the date is fixed
const EV = { ...src0, date: D, fights: src0.fights.map((f) => ({ ...f, f1: { ...f.f1 }, f2: { ...f.f2 }, winner: "", method: "", round: null, state: "" })) };
let bonuses = null;                          // the post-fight bonus winners, once posted
let shown = new Map();                       // bout index -> what each source shows: {wiki, data}
const jsNow = () => {
  const fights = EV.fights.flatMap((f, i) => { const r = shown.get(i); return r?.gone ? [] : [r?.data ? { ...f, winner: r.res.w === 0 ? "" : r.res.w === 1 ? f.f1.n : f.f2.n, method: r.res.m, round: r.res.r, state: "post" } : f]; });
  // scrape.py's layout: a card's own fields are bare keys, which send-reminders reads by pattern.
  const { name, date, loc, time, prelimTime, earlyPrelimTime, slug } = EV, head = Object.entries({ name, date, loc, time, prelimTime, earlyPrelimTime, slug }).filter(([, v]) => v).map(([k, v]) => `${k}:${JSON.stringify(v)}`).join(", ") + (bonuses ? `, fotn:${JSON.stringify(bonuses)}` : "");
  return `var EVENTS=[{${head}, fights:${JSON.stringify(fights)}}];\nvar RESULTS_ARCHIVE={};\nvar RANKINGS={};\n`;
};
const wikiNow = () => EV.fights.map((f, i) => {
  const r = shown.get(i); if (r?.gone) return "";
  const [a, b] = r?.res.w === 2 ? [f.f2.n, f.f1.n] : [f.f1.n, f.f2.n];
  return `{{MMAevent bout\n|${f.wc}\n|[[${a}]]\n|${r?.wiki && r.res.w ? "def." : "vs."}\n|[[${b}]]\n|${r?.wiki ? r.res.wm : ""}\n|${r?.wiki ? r.res.r : ""}\n|${r?.wiki ? "2:00" : ""}\n|\n}}`;
}).join("\n");

// ── The network ─────────────────────────────────────────────────────────────
let phone = [], unexpected = [];             // every push that reached a push service
globalThis.__webpush = { setVapidDetails() {}, sendNotification: async (sub, payload) => { phone.push({ to: sub.endpoint.split("/").pop(), at: NOW, ...JSON.parse(payload) }); } };
const ENV = { CRON_SECRET: "cron", SUPABASE_URL: SB, SB_ANON_KEY: ANON, SB_SERVICE_ROLE_KEY: SVC, VAPID_PRIVATE_KEY: "k", VAPID_PUBLIC_KEY: "k", VAPID_SUBJECT: "mailto:x@x.test" };
const fns = {};
globalThis.fetch = async (url, init = {}) => {
  url = String(url);
  if (url.startsWith(SB + "/rest/v1/")) return rest(url, init);
  if (url.startsWith(SB + "/functions/v1/")) return fns[url.split("/").pop()](new Request(url, init));
  if (/\/data\.js/.test(url)) return new Response(jsNow());
  if (/events-extra\.json/.test(url)) return new Response(JSON.stringify({ ...JSON.parse(read("events-extra.json")), events: [] }));
  if (/en\.wikipedia\.org\/w\/api\.php/.test(url)) return new Response(JSON.stringify({ parse: { wikitext: { "*": wikiNow() } } }));
  if (/fighter-stats\.js|\.json|\.js(\?|$)/.test(url)) return new Response("", { status: 404 });
  unexpected.push(url); return new Response("", { status: 404 });
};
for (const f of ["send-push", "send-reminders", "check-results"]) {
  globalThis.Deno = { env: { get: (k) => ENV[k] }, serve: (h) => { fns[f] = h; } };
  const { code } = await transform(read(`supabase/functions/${f}/index.ts`).replace(/^import webpush from "npm:web-push@[\d.]+";$/m, "const webpush = globalThis.__webpush;"), { loader: "ts", format: "esm" });
  await import("data:text/javascript;base64," + Buffer.from(code.replace(/from "\.\.\/_shared\/([\w-]+\.js)"/g, (_m, x) => `from "${pathToFileURL(join(ROOT, "supabase/functions/_shared", x)).href}"`)).toString("base64"));
}
const cron = async (f) => { const r = await fns[f](new Request("https://fn/" + f, { method: "POST", headers: { Authorization: "Bearer cron" } })); const j = await r.json(); if (!r.ok) check(`${f} answers`, false, JSON.stringify(j)); return j; };
const tick = async (t) => { await goto(t); const a = await cron("send-reminders"), b = await cron("check-results"); return { a, b }; };

// ── The players ─────────────────────────────────────────────────────────────
const P = Object.fromEntries(["Ann", "Bo", "Cy", "Dee"].map((n, i) => [n, { n, id: `${String(i + 1).repeat(8)}-0000-4000-8000-000000000000`, jwt: "jwt-" + n }]));
await goto(et(D, "12:00", -1));
for (const p of Object.values(P)) {
  tokens.set(p.jwt, p.id);
  await db.query(`insert into auth.users (id, email) values ($1, $2)`, [p.id, p.n + "@x.test"]);
  await db.query(`insert into push_subs (user_id, nickname, endpoint, p256dh, auth, live_results) values ($1, $2, $3, 'k', 's', $4)`, [p.id, "🥊 " + p.n, "https://web.push.apple.com/" + p.n, p.n === "Bo"]);
}
await db.exec(`insert into rooms (id, name, code, owner_id) values ('aaaaaaaa-0000-4000-8000-000000000001', 'Garage Crew', 'AAAAAA', '${P.Ann.id}');
  insert into room_members (room_id, user_id) select 'aaaaaaaa-0000-4000-8000-000000000001', u from unnest(array['${P.Ann.id}','${P.Bo.id}','${P.Cy.id}']) u on conflict do nothing`);
const api = (p, path, method = "GET", body, prefer) => globalThis.fetch(`${SB}/rest/v1/${path}`, { method, headers: { Authorization: "Bearer " + p.jwt, ...(prefer ? { Prefer: prefer } : {}) }, body: body && JSON.stringify(body) });
const pick = (p, i, side, extra = {}) => { const f = EV.fights[i]; return api(p, "picks?on_conflict=user_id,event_date,f1,f2", "POST", { user_id: p.id, nickname: "🥊 " + p.n, event_date: D, event_name: EV.name, f1: f.f1.n, f2: f.f2.n, pick: side === 1 ? f.f1.n : f.f2.n, method: "", confidence: 0, promotion: "ufc", ...extra }, "resolution=merge-duplicates,return=minimal"); };
const saved = async (p, i) => (await db.query(`select pick, method, confidence from picks where user_id = $1 and f1 = $2`, [p.id, EV.fights[i].f1.n])).rows[0];
const got = (title) => phone.filter((x) => title.test(x.title));

const N = EV.fights.length, isMain = (i) => /^(Main Event|Co-Main|Main Card)$/.test(EV.fights[i].lbl), last = N - 1;
console.log(`Rehearsing ${EV.name}: ${N} bouts, prelims ${EV.prelimTime}, main card ${EV.time} ET`);

// 1. The day before: everyone picks. Ann takes corner 1 every time, Bo corner 2,
//    Cy half and half, Dee only the main event.
await tick(et(D, "15:00", -1));
let allSaved = true;
for (let i = 0; i < N; i++) {
  allSaved &&= (await pick(P.Ann, i, 1, i === 0 ? { method: "KO/TKO" } : {})).ok && (await pick(P.Bo, i, 2)).ok && (await pick(P.Cy, i, i % 2 ? 1 : 2)).ok;
}
allSaved &&= (await pick(P.Dee, 0, 2, { bonus_pick: EV.fights[1].f2.n })).ok;
check(`every pick saves (${3 * N + 1})`, allSaved && (await db.query(`select 1 from picks`)).rows.length === 3 * N + 1);
const reads = async (p, who) => (await (await api(p, `picks?select=f1&user_id=eq.${who.id}`)).json()).length;
check("nobody sees a roommate's pick before its fight locks, and everybody sees their own", (await reads(P.Ann, P.Bo)) === 0 && (await reads(P.Bo, P.Bo)) === N);

const bell = et(D, EV.prelimTime), mainBell = et(D, EV.time);
// 2. Fight day: a bout falls out hours before the bell. Its pickers hear once.
phone = [];
shown.set(last, { gone: true });
await tick(bell - 6 * 3600e3); await tick(bell - 6 * 3600e3 + 12e4);
check("a fight that falls off the card: one alert to each of the three who picked it", got(/is off the card/).length === 3 && new Set(got(/is off the card/).map((x) => x.to)).size === 3 && !got(/is off the card/).some((x) => x.to === "Dee"), JSON.stringify(phone.map((x) => [x.to, x.title])));

// 3. The hour before the prelims, and before the main card.
phone = [];
for (let t = bell - 70 * 6e4; t < bell; t += 10 * 6e4) await tick(t);
check("the prelims reminder reaches all four phones, once, inside the last hour", got(/Prelims/).length === 4 && got(/Prelims/).every((x) => x.at >= bell - 60 * 6e4 && x.at < bell), JSON.stringify(got(/Prelims/)));

// 4. The bell. Walk the card opener first: each bout is decided 25 minutes
//    after the one before, on Wikipedia, and in data.js a while later.
const order = [...Array(N - 1).keys()].reverse();      // data.js lists the main event first
const RES = order.map((i, n) => i === order[2] ? { w: 0, m: "No Contest", wm: "No Contest (accidental eye poke)", r: 1 } : { w: i === 0 || n % 3 ? 1 : 2, m: "KO/TKO", wm: "KO (punch)", r: 2 });
const opener = order[0], closer = order[order.length - 1];
await tick(bell + 6 * 6e4);
const before = await saved(P.Ann, opener);
await pick(P.Ann, opener, 2);
check("after the bell the opener can't be changed", (await saved(P.Ann, opener)).pick === before.pick && before.pick === EV.fights[opener].f1.n);
await pick(P.Ann, closer, 1, { method: "KO/TKO", confidence: 1 });
check("...and the main event still can", (await saved(P.Ann, closer)).confidence === 1);
check("...a roommate's locked pick is on show, the rest still hidden", (await reads(P.Ann, P.Bo)) >= 1 && (await reads(P.Ann, P.Bo)) < N - 1, String(await reads(P.Ann, P.Bo)));
check("...and a player outside the room sees none of it", (await reads(P.Dee, P.Bo)) === 0);

phone = []; let lateOk = true, earlyClaim = 0, hideOk = true;
for (let n = 0; n < order.length; n++) {
  const i = order[n], res = RES[n];
  let end = bell + (n + 1) * 25 * 6e4;
  if (isMain(i)) end = Math.max(end, mainBell + (n - order.findIndex(isMain) + 1) * 25 * 6e4);
  for (let t = NOW + 10 * 6e4; t < end - 4 * 6e4; t += 10 * 6e4) await tick(t);   // the crons don't sleep between fights
  // The bout under way is closed before its result exists.
  await tick(end - 4 * 6e4);
  if (n === order.length - 1) {
    const was = await saved(P.Dee, i); await pick(P.Dee, i, 1); lateOk &&= (await saved(P.Dee, i)).pick === was.pick;
  }
  shown.set(i, { res, wiki: n % 4 !== 3, data: false });       // every fourth result never makes Wikipedia in time
  for (const m of [0, 2, 4]) await tick(end + m * 6e4);
  shown.set(i, { res, wiki: n % 4 !== 3, data: true });
  for (const m of [6, 8, 14]) await tick(end + m * 6e4);
}
check("a pick made as the main event ends doesn't count", lateOk);
check("the main card reminder reaches all four phones, once", got(/Main Card/).length === 4, String(got(/Main Card/).length));

// 5. Results: one push for each pick on a decided fight, no more, no fewer.
const results = phone.filter((x) => /Your pick WON|Tough luck|Fight result is in/.test(x.title));
let want = 0; order.forEach((i, n) => { if (RES[n].w) want += 3 + (i === 0 ? 1 : 0); });
check(`one result push per pick on a decided fight (${want})`, results.length === want, `${results.length} sent`);
check("...spoiler-free for everyone who didn't ask for live results", results.every((x) => x.to === "Bo" ? /WON|Tough/.test(x.title) : /Fight result is in/.test(x.title) && !EV.fights.some((f) => (x.title + x.body).includes(f.f1.n) || (x.title + x.body).includes(f.f2.n))));
const boWon = order.filter((i, n) => RES[n].w === 2).length;
check("...and the right words for the one who did", results.filter((x) => x.to === "Bo" && /WON/.test(x.title)).length === boWon);
const lag = []; order.forEach((i, n) => { if (!RES[n].w) return; const f = EV.fights[i], x = results.find((y) => y.to === "Bo" && y.body.includes(f.f1.n) && y.body.includes(f.f2.n)); if (x) lag.push(x.at); });
check("...every decided fight reached Bo's phone by name", lag.length === order.filter((_, n) => RES[n].w).length);
check("every pick on the card is locked and on show to the room once it's over", (await reads(P.Ann, P.Bo)) === N);

// 6. The morning after, with the bonuses posted overnight (they pay from this date).
phone = []; bonuses = [EV.fights[1].f1.n, EV.fights[1].f2.n];
await tick(et(D, "10:50", 1)); check("nothing before 11 AM ET", !phone.length, JSON.stringify(phone.map((x) => x.title)));
await tick(et(D, "11:02", 1)); await tick(et(D, "11:04", 1));
const night = Object.fromEntries(phone.map((x) => [x.to, x]));
const decided = RES.filter((r) => r.w).length, annRight = RES.filter((r) => r.w === 1).length;
check("Your night goes to all four, once", phone.length === 4 && Object.keys(night).length === 4 && phone.every((x) => /Your night/.test(x.title)), JSON.stringify(phone.map((x) => [x.to, x.title])));
check("...with the right count for Ann and Bo", new RegExp(`: ${annRight} of ${decided},`).test(night.Ann?.title) && new RegExp(`: ${decided - annRight} of ${decided},`).test(night.Bo?.title), night.Ann?.title + " | " + night.Bo?.title);
check("...a place in the room for those in it, none for Dee", ["Ann", "Bo", "Cy"].every((n) => /Garage Crew/.test(night[n]?.body)) && !/Garage/.test(night.Dee?.body));
check("...and Dee's Bonus Pick pays a point, though the pick itself lost", /: 0 of 1, 1 point$/.test(night.Dee?.title), night.Dee?.title);
const log = (await db.query(`select event_date, type, count(*)::int n from notif_log group by 1, 2`)).rows;
check("nothing was sent twice, all night", log.every((r) => r.n === 1) && unexpected.length === 0, JSON.stringify(unexpected.slice(0, 3)));

console.log("\nWhat the phones showed the morning after:"); for (const x of phone) console.log(`  ${x.to}: ${x.title} / ${x.body}`);
if (failures) { console.error(`\ncheck:rehearsal: ${failures} failed`); process.exit(1); }
console.log("\ncheck:rehearsal: a whole card, from picks to the morning after.");
process.exit(0);
