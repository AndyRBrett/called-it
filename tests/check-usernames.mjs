// check:usernames: one player name per account (0050, `// names:start … :end`).
//
// Guards: two accounts holding one name, whatever the capitals or spaces; a pick
// refused over a name, or saved under somebody else's, by an older copy of the
// app; a name from before the rules lost before its owner changes it; a deleted
// account's name staying taken; a guest using names up; the app and the database
// disagreeing on a rule; and the sheet losing what a player typed.
import { readFileSync, existsSync } from "node:fs";
import { join, dirname, extname } from "node:path";
import { fileURLToPath } from "node:url";
import http from "node:http";
import vm from "node:vm";
import { PGlite } from "@electric-sql/pglite";
import { launchChromium } from "./lib/browser.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
let failures = 0;
const check = (name, cond, extra = "") => cond ? console.log("  ✓ " + name) : (failures++, console.error("  ✗ " + name + (extra ? "\n      " + extra : "")));
const html = readFileSync(join(ROOT, "index.html"), "utf8");
const between = (a, b) => html.slice(html.indexOf(a), html.indexOf(b));

// --- the database ------------------------------------------------------------------
const db = new PGlite();
const id = (n) => `${n}`.repeat(8) + "-1111-4111-8111-111111111111";
const [A, B, C, D, E, G, OLD] = [1, 2, 3, 4, 5, 6, 7].map(id);
{
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
    create table auth.users (id uuid primary key);
    grant usage on schema auth, public to anon, authenticated, service_role;
    grant execute on function auth.uid(), auth.jwt() to anon, authenticated, service_role;
    create table public.picks (id bigserial primary key, created_at timestamptz default now(), user_id text, nickname text, event_date text default '2027-01-16', f1 text, pick text, promotion text default 'ufc',
      updated_at timestamptz default now(), unique (user_id, event_date, f1));
    alter table public.picks enable row level security;
    create policy picks_select on public.picks for select using (true);
    grant select, insert, update, delete on public.picks to authenticated, service_role;
    grant usage on sequence public.picks_id_seq to authenticated, service_role;
    create table public.push_subs (user_id text primary key, nickname text);
    grant all on public.push_subs to service_role;
    create table public.legacy_pick_ids (old_id text primary key, user_id text);
  `);
  const mig = (f) => readFileSync(join(ROOT, "supabase/migrations", f), "utf8");
  await db.exec(mig("0015_picks_require_account.sql")); await db.exec(mig("0003_challenges.sql"));
  await db.exec("grant all on public.challenges to service_role");
  await db.exec(mig("0039_text_filter.sql").split("drop trigger if exists text_filter")[0]);
  await db.exec(`create trigger text_filter before insert or update on public.picks for each row execute function public.refuse_objectionable('nickname')`);
  for (const u of [A, B, C, D, E, G, OLD]) await db.query(`insert into auth.users values ($1)`, [u]);
  // From before the rules: one letter, a $, two letters, and an old phone of B's under the same name as B.
  await db.exec(`insert into picks (user_id, nickname, f1, created_at, updated_at) values
    ('${A}','🥊 Older','x','2026-01-01','2026-01-01'), ('${A}','🦂 JP$o','y','2026-02-01','2026-02-01'),
    ('${B}','🦍 T','x','2026-02-01','2026-03-01'), ('${OLD}','🦍 T','x','2026-01-01','2026-04-01');
    insert into legacy_pick_ids values ('${OLD}','${B}');`);
  await db.exec(mig("0050_player_names.sql")); await db.exec(mig("0014_delete_account.sql")); await db.exec(mig("0050_player_names.sql"));   // re-runnable
}
const as = async (uid, sql, params, { guest = false, role = "authenticated" } = {}) => {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub','${uid || ""}',false), set_config('request.jwt.claims','${JSON.stringify({ sub: uid, is_anonymous: guest, role, iat: Math.floor(Date.now() / 1000) + 60 })}',false); set role ${role};`);
  try { return (await db.query(sql, params)).rows; } finally { await db.exec("reset role; select set_config('request.jwt.claims','',false), set_config('request.jwt.claim.sub','',false)"); }
};
const refused = async (p) => { try { await p; return false; } catch { return true; } };
const claim = async (uid, n, o) => (await as(uid, `select public.claim_name($1) r`, [n], o))[0].r;
const ask = async (uid, n, o) => (await as(uid, `select public.check_name($1) r`, [n], o))[0].r;
const held = async (uid) => (await db.query(`select name from player_names where user_id=$1`, [uid])).rows[0]?.name ?? null;
let bout = 0;
const pick = async (uid, nick, o) => (await as(uid, `insert into picks (user_id, nickname, f1, pick) values ($1,$2,$3,'x') on conflict (user_id,event_date,f1) do update set nickname=excluded.nickname returning nickname`, [uid, nick, "b" + ++bout], o))[0].nickname;

check("everyone keeps the name they have, whatever the rules say", (await held(A)) === "JP$o" && (await held(B)) === "T" && (await held(OLD)) === null);
check("...and saves picks under it", (await pick(A, "🦂 JP$o")) === "🦂 JP$o" && (await pick(B, "🦍 T")) === "🦍 T");
check("nobody else gets it, capitals or not", (await ask(C, "t")).why === "taken" && (await ask(C, "jp$O")).why === "taken");
const first = await claim(C, "Alex");
check("a free name is held on the spot", first.why === null && first.held === true && (await held(C)) === "Alex");
const same = await Promise.all(["Alex", "ALEX", " alex ", "al ex", "a\u200blex", "ＡＬＥＸ"].map((n) => ask(D, n)));
check("capitals, spaces, invisible and wide letters are the same name", same.every((r) => r.why === "taken" && !!r.try) && same[0].try === "Alex2", JSON.stringify(same));
check("look-alike letters from another alphabet are refused", (await claim(D, "Аlex")).why === "chars" && (await claim(D, "Αlex")).why === "chars");
check("the other account is refused, and offered one that is free", (await claim(D, "aLEX")).why === "taken" && (await claim(D, "Alex2")).held === true);
check("the index itself holds one owner", await refused(db.query(`insert into player_names (user_id,name,key) values ('z','Alex','alex')`)));

// A copy of the app from before this: it writes whatever name the phone has.
check("an old copy can't pick under somebody else's name", (await pick(D, "🐺 Alex")) === "🐺 Alex2");
check("an old copy's rename to a free name counts", (await pick(D, "🐺 Dana")) === "🐺 Dana" && (await held(D)) === "Dana");
check("...tidied to the rules", (await pick(D, "🐺 José  Big Mike")) === "🐺 Jose_Big_Mike");
check("another phone still on the old name doesn't undo a rename", (await claim(D, "Dee_1")).held && (await pick(D, "🐺 Dana")) === "🐺 Dee_1" && (await held(D)) === "Dee_1");
check("renaming frees the old name for anyone", (await claim(E, "dana")).held === true);
check("...and its owner can't take it back while it's someone's", (await claim(D, "Dana")).why === "taken");
check("a first pick with a taken name goes through with a number", (await pick(G, "🔥 Alex")) === "🔥 Alex2" && (await held(G)) === "Alex2");
check("a pick from an old copy is never refused over a rule", (await pick(G, "🔥 admin")) === "🔥 Alex2" && (await pick(G, "🔥 é")) === "🔥 Alex2");
check("the old copy's own check says taken, and lets the rest be tidied", (await as(E, `select nickname_taken('ALEX','2027-01-01') a, nickname_taken('Admin','') b, nickname_taken('Big Mike','') c, nickname_taken('dana','') d`)).map((r) => [r.a, r.b, r.c, r.d].join())[0] === "true,true,false,false");

check("changing an old-style name lets it go, and its owner can have it back", (await claim(B, "Tee")).held && (await ask(C, "T")).why === "short" && (await claim(B, "T")).held && (await held(B)) === "T");
await as(B, `update picks set nickname='🦍 T' where user_id=$1`, [B]);
check("a new spelling of your own name is yours", (await claim(C, "ALEX")).held && (await held(C)) === "ALEX" && (await pick(C, "🥊 Alex")) === "🥊 ALEX");

const guest = { guest: true }, F = id(8);
await db.query(`insert into auth.users values ($1)`, [F]);
check("a guest can check a name but holds none", (await claim(F, "Newbie", guest)).held === false && (await held(F)) === null && (await claim(F, "alex", guest)).why === "taken");
check("no one writes the table, and each reads only their own row", await refused(as(C, `update player_names set name='x'`)) && await refused(as(C, `insert into player_names values ('q','q','q')`)) &&
  (await as(C, `select * from player_names`)).length === 1 && await refused(as("", `select * from player_names`, [], { role: "anon" })) && await refused(as("", `select public.claim_name('Zed')`, [], { role: "anon" })));

const chal = async (from, fn, to, tn) => (await as("", `insert into challenges (challenger_id,challenger_name,target_id,target_name,event_date,event_name) values ($1,$2,$3,$4,'2027-01-16','Card') returning challenger_name a, target_name b`, [from, fn, to, tn], { role: "service_role" }))[0];
const c1 = await chal(C, "🥊 T", B, "🦍 Somebody");
check("a challenge carries both players' own names", c1.a === "🥊 ALEX" && c1.b === "🦍 T", JSON.stringify(c1));
check("so does a phone signed up for notifications", (await as("", `insert into push_subs values ($1,'🥊 T') returning nickname`, [C], { role: "service_role" }))[0].nickname === "🥊 ALEX");

await as(C, `select public.delete_my_account()`);
check("deleting an account frees its name", (await held(C)) === null && (await claim(E, "Alex")).held === true);
await db.query(`delete from auth.users where id=$1`, [G]);
check("...however the login goes", (await held(G)) === null);

// --- the app says what the database says ---------------------------------------------
{
  const ctx = vm.createContext({});
  vm.runInContext(between("// text-filter:start", "// text-filter:end") + between("// names:start", "// names:end"), ctx);
  const slur = "avttre".replace(/[a-z]/g, (c) => String.fromCharCode((c.charCodeAt(0) - 84) % 26 + 97));
  const names = ["", "a", "ab", "abc", "Alex", "a.b", "a_b-c.d", "...", "___", "a b", "é_le", "Аlex", "🥊abc", "x".repeat(20), "x".repeat(21), "jp$o", "admin", "4dm1n", "TheAdmin99", "Badminton", "Called_It", "calledit2",
    "FightBot", "f1ghtb0t", "Support", "support_1", "Supporter", "mod", "Modest", "Mods", "Moderator", "official.alex", "UFC", "ufc_fan", "Rizin", "null", "123", "007", "Team", "TeamAlex", slur, slur.split("").join("_"), "Big_Dan"];
  const bad = [];
  for (const n of names) { const s = (await db.query(`select public.name_problem($1) p`, [n])).rows[0].p, j = ctx.nameProblem(n); if (s !== j) bad.push(`${n}: db ${s}, app ${j}`); }
  check(`the app and the database agree on ${names.length} names`, !bad.length, bad.join("\n      "));
  const want = { admin: "reserved", "4dm1n": "reserved", Badminton: null, Called_It: "reserved", Supporter: null, "a b": "chars", ab: "short", ["x".repeat(21)]: "long", 123: null, "...": "chars", ufc_fan: null, [slur]: "words" };
  check("the rules themselves", Object.entries(want).every(([n, w]) => ctx.nameProblem(n) === w), JSON.stringify(Object.keys(want).map((n) => ctx.nameProblem(n))));
}

// --- the sheet ----------------------------------------------------------------------
let chromium = null;
try { ({ chromium } = await import("playwright")); } catch { /* below */ }
if (!chromium) { console.error("  ✗ Playwright not installed (npm install)"); process.exit(1); }
const types = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".png": "image/png", ".woff2": "font/woff2" };
const server = http.createServer((q, r) => { const f = join(ROOT, decodeURIComponent(q.url.split("?")[0]).replace(/\/$/, "/index.html")); if (!existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { "content-type": types[extname(f)] || "application/octet-stream" }); r.end(readFileSync(f)); });
await new Promise((r) => server.listen(0, r));
const base = `http://localhost:${server.address().port}`, browser = await launchChromium(chromium), errors = [];
try {
  const ctx = await browser.newContext({ viewport: { width: 375, height: 667 }, serviceWorkers: "block" }), page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route((u) => !u.href.startsWith(base), (r) => r.abort());
  await page.addInitScript(() => { localStorage.setItem("ufc_whatsnew_seen", "9999"); localStorage.setItem("ufc_wrapped_seen", "9999"); localStorage.setItem("ufc_season_shown", "{}"); localStorage.setItem("ufc_howto_seen", "1"); sessionStorage.setItem("ufc_opened", "1"); });
  await page.goto(base + "/index.html", { waitUntil: "load", timeout: 20000 });
  await page.waitForFunction(() => !document.getElementById("boot"), null, { timeout: 15000 });
  await page.evaluate(() => {
    window._asked = []; window._down = false; window._row = null; userName = "🥊 AB"; userEmoji = "🥊";
    _nameAsk = (claim, n) => { _asked.push([claim, n]); if (_down) return Promise.reject(new Error("offline"));
      const why = nameProblem(n) || (n.toLowerCase() === "alex" ? "taken" : null); return Promise.resolve(why ? { why, try: "Alex2" } : { why: null, name: n, held: claim }); };
    _heldName = () => Promise.resolve(window._row); syncAllPicks = () => {};
    openEditName();
  });
  const say = () => page.evaluate(() => { const e = document.getElementById("nmErr"); return [e.className.replace("nm-err on", "").trim(), e.textContent, Math.round(document.getElementById("nmBtn").getBoundingClientRect().top)]; });
  const type = async (t) => { await page.fill("#nmInput", ""); await page.type("#nmInput", t, { delay: 5 }); await page.waitForTimeout(450); return say(); };
  const s0 = await say(), yes = await type("Big Mike"), no = await type("Alex"), odd = await type("a$b"), res = await type("Admin");
  check("a space turns into an underscore as you type", (await type("Big Mike")) && await page.inputValue("#nmInput") === "Big_Mike" && yes[0] === "ok" && /Big_Mike is available/.test(yes[1]), JSON.stringify(yes));
  check("taken, not allowed and reserved each say so", no[0] === "bad" && /taken/.test(no[1]) && /Use letters/.test(odd[1]) && /reserved/.test(res[1]), JSON.stringify([no, odd, res]));
  check("the button never moves while the answer changes", new Set([s0, yes, no, odd, res].map((x) => x[2])).size === 1 && !(await page.evaluate(() => { _nameNo({ why: "taken", try: "W".repeat(16) + "99" }); const e = document.getElementById("nmErr"); return e.scrollWidth > e.clientWidth; })), JSON.stringify([s0, yes, no, odd, res]));
  await type("Alex"); await page.click("#nmErr button"); await page.waitForTimeout(450);
  check("the free name it offers is one tap away", await page.inputValue("#nmInput") === "Alex2" && (await say())[0] === "ok");
  await page.evaluate(() => { _down = true; }); await type("Morgan"); await page.click("#nmBtn"); await page.waitForTimeout(100);
  const down = await page.evaluate(() => [document.getElementById("nmBg").classList.contains("open"), document.getElementById("nmInput").value, document.getElementById("nmErr").textContent, document.getElementById("nmBtn").disabled, userName]);
  check("a check that fails says so, keeps what was typed and changes nothing", down[0] && down[1] === "Morgan" && /Couldn't check/.test(down[2]) && !down[3] && down[4] === "🥊 AB", JSON.stringify(down));
  await page.evaluate(() => { _down = false; }); await page.click("#nmBtn"); await page.waitForTimeout(100);
  check("tapped again, it's saved", await page.evaluate(() => userName === "🥊 Morgan" && !document.getElementById("nmBg").classList.contains("open") && JSON.stringify(_asked.at(-1)) === '[true,"Morgan"]'));
  const emoji = await page.evaluate(async () => { const out = []; for (const n of ["T", "Big Mike"]) { userName = "🥊 " + n; openEditName(); _asked = []; document.querySelector('.nm-emoji-btn[data-e="🦁"]').click(); saveName(); await new Promise((r) => setTimeout(r, 30)); out.push(userName, _asked.length); } return out; });
  check("a new emoji on an old-style name asks nothing and keeps the name", emoji.join() === "🦁 T,0,🦁 Big Mike,0", emoji.join());
  const settle = await page.evaluate(async () => {
    const out = []; let said = ""; toast = (t) => { said = t; };
    for (const [row, nick] of [["AB", "🦁 Old"], [undefined, "🦁 Old"], [null, "🦁 Alex"], [null, "🦁 Free"]]) { window._row = row; userName = nick; said = ""; await _nameSettle(); out.push([userName, said]); }
    return out;
  });
  check("a phone goes by the name its account holds", settle[0][0] === "🦁 AB" && settle[0][1] === "" && settle[1][0] === "🦁 Old", JSON.stringify(settle));
  check("a name taken since is swapped for a free one, and the player is told", settle[2][0] === "🦁 Alex2" && /Alex is taken, so you're Alex2/.test(settle[2][1]) && settle[3][0] === "🦁 Free" && settle[3][1] === "", JSON.stringify(settle));
  check("no page errors", !errors.length, errors.join("\n      "));
  await ctx.close();
} finally { await browser.close(); server.close(); }
if (failures) { console.error(`\ncheck:usernames — ${failures} failure(s)`); process.exit(1); }
console.log("\ncheck:usernames — all good");
