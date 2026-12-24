// check:circle: boards are private to people who share a room (0040).
//
// Before it, anyone with the app's public key could read every player's name,
// picks and record, and every challenge. This builds the whole database from
// the migrations in PGlite and reads it as each kind of caller, then holds the
// app's half: it never reads picks before its session is ready, never falls
// back to the anon key, and drops its copy when the reader or the roster
// changes. (The push half is check:pushauth's.)
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
let failures = 0;
const check = (name, cond, extra = "") => cond ? console.log("  ✓ " + name) : (failures++, console.error("  ✗ " + name + (extra ? "\n      " + extra : "")));

const db = new PGlite();
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth;
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create function auth.jwt() returns jsonb language sql stable as
    $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
  create table auth.users (id uuid primary key, email text, created_at timestamptz default now(), is_anonymous boolean default false);
  create table auth.identities (id bigserial primary key, user_id uuid not null references auth.users(id) on delete cascade);
  grant usage on schema auth to anon, authenticated, service_role;
  grant execute on function auth.uid(), auth.jwt() to anon, authenticated, service_role;
`);
const DIR = join(ROOT, "supabase", "migrations");
for (const f of readdirSync(DIR).filter((x) => /^\d{4}_.+\.sql$/.test(x)).sort()) await db.exec(readFileSync(join(DIR, f), "utf8"));
await db.exec(`grant select on public.picks, public.challenges to anon, authenticated; grant insert, update, delete on public.picks to authenticated;`);

const id = (n) => `${String(n).repeat(8)}-0000-4000-8000-000000000000`;
const A = id(1), B = id(2), C = id(3), S = id(4), OLD = id(5), G = id(6);   // Ann, Bob, Cy (both rooms), a stranger, Bob's old phone, an anonymous guest
const R1 = "aaaaaaaa-0000-4000-8000-000000000001", R2 = "aaaaaaaa-0000-4000-8000-000000000002";
const as = async (role, uid, sql, args = [], anonymous = false) => db.transaction(async (tx) => {
  await tx.query(`select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)`,
    [uid || "", uid ? JSON.stringify({ sub: uid, is_anonymous: anonymous }) : ""]);
  await tx.exec(`set local role ${role}`);
  return (await tx.query(sql, args)).rows;
});
const ok = (p) => p.then(() => true, () => false);

await db.exec(`
  insert into auth.users (id, email) values ('${A}','a@x.test'),('${B}','b@x.test'),('${C}','c@x.test'),('${S}','s@x.test');
  insert into auth.users (id, is_anonymous) values ('${OLD}', true), ('${G}', true);
  insert into rooms (id, name, code, owner_id) values ('${R1}','The Originals','AAAAAA','${A}'), ('${R2}','Work','BBBBBB','${C}');
  insert into room_members (room_id, user_id) values ('${R1}','${A}'),('${R1}','${B}'),('${R1}','${C}'),('${R2}','${C}'),('${R2}','${S}');
  delete from room_members where user_id = '${S}';
  insert into legacy_pick_ids (old_id, user_id) values ('${OLD}','${B}');
  alter table picks disable trigger user;
  insert into picks (user_id, nickname, event_date, event_name, f1, f2, pick) values
    ('${A}','Ann','2026-08-01','Old','P Q','R S','P Q'), ('${B}','Bob','2026-08-01','Old','P Q','R S','R S'),
    ('${C}','Cy','2026-08-01','Old','P Q','R S','R S'), ('${S}','Stranger','2026-08-01','Old','P Q','R S','P Q'),
    ('${OLD}','Bob','2026-06-14','Older','T U','V W','T U'), ('${G}','Guest','2026-08-01','Old','P Q','R S','P Q'),
    ('${B}','Bob','2099-01-01','Next','M N','O P','M N'), ('${S}','Stranger','2099-01-01','Next','M N','O P','M N');
  alter table picks enable trigger user;
  insert into challenges (challenger_id, challenger_name, target_id, target_name, event_date, event_name) values
    ('${A}','Ann','${B}','Bob','2026-08-01','Old'), ('${A}','Ann','${OLD}','Bob','2026-06-14','Older'), ('${S}','Stranger','${G}','Guest','2026-08-01','Old');
`);
const who = async (role, uid, anonymous) => [...new Set((await as(role, uid, `select user_id from picks where event_date < '2027-01-01'`, [], anonymous)).map((r) => r.user_id))].sort();
const same = (a, b) => JSON.stringify(a) === JSON.stringify([...b].sort());

check("the public key reads nobody's picks", (await who("anon", null)).length === 0);
check("...and no challenges", (await as("anon", null, `select 1 from challenges`)).length === 0);
check("...nor who has picked a card", (await as("anon", null, `select * from card_picked_bouts('2099-01-01')`)).length === 0);
check("an anonymous phone reads only its own picks", same(await who("authenticated", G, true), [G]));
check("a signed-in player with no room reads only their own", same(await who("authenticated", S), [S]));
check("a roommate's record is theirs to see, with the old phone's history, and nobody else's", same(await who("authenticated", A), [A, B, C, OLD]));
check("the player whose old phone it was sees it too", (await who("authenticated", B)).includes(OLD));
check("a roommate's pick still hides until the bout locks (0017)",
  (await as("authenticated", A, `select 1 from picks where event_date = '2099-01-01'`)).length === 0
  && (await as("authenticated", B, `select 1 from picks where event_date = '2099-01-01'`)).length === 1);
check("who has picked the next card: roommates only, never a stranger",
  same((await as("authenticated", A, `select distinct user_id from card_picked_bouts('2099-01-01')`)).map((r) => r.user_id), [B]));
check("a token that still says anonymous sees no roommates (it is renewed first)", same(await who("authenticated", A, true), [A]));
const chals = async (uid) => (await as("authenticated", uid, `select 1 from challenges`)).length;
check("challenges: the two players and their roommates, nobody else", (await chals(A)) === 2 && (await chals(C)) === 2 && (await chals(S)) === 1);
const dare = (from, to, anonymous = false) => ok(as("authenticated", from,
  `insert into challenges (challenger_id, challenger_name, target_id, target_name, event_date, event_name) values ($1,'x',$2,'y','2099-01-01','Next')`, [from, to], anonymous));
check("a roommate can be challenged", await dare(A, B));
check("...a stranger can't", !(await dare(A, S)) && !(await dare(S, A)));
check("...and not from an anonymous phone", !(await dare(G, A, true)));
// 0044: a challenge starts pending, and only the terms are the sender's to set.
check("a sender can't file a challenge already answered or settled",
  !(await ok(as("authenticated", A, `insert into challenges (challenger_id, challenger_name, target_id, target_name, event_date, event_name, status) values ($1,'x',$2,'y','2099-01-01','Next','accepted')`, [A, B])))
  && !(await ok(as("authenticated", A, `insert into challenges (challenger_id, challenger_name, target_id, target_name, event_date, event_name, paid_at) values ($1,'x',$2,'y','2099-01-01','Next',now())`, [A, B]))));
check("...or a wall of text", !(await ok(as("authenticated", A, `insert into challenges (challenger_id, challenger_name, target_id, target_name, event_date, event_name, stake) values ($1,'x',$2,'y','2099-01-01','Next',$3)`, [A, B, "x".repeat(201)])))
  && !(await ok(as("authenticated", A, `insert into picks (user_id, nickname, event_date, event_name, f1, f2, pick) values ($1,'Ann','2099-01-01','Next',$2,'O P','O P')`, [A, "x".repeat(81)]))));
// Turning notifications off deletes your own row, which it has to be able to find.
{
  await db.exec(`insert into push_subs (user_id, endpoint, p256dh, auth) values ('${A}','https://push/a','k','s'), ('${C}','https://push/c','k','s')`);
  const del = (uid, whose) => as("authenticated", uid, `delete from push_subs where user_id = $1 returning user_id`, [whose]);
  check("notifications off: your own subscription goes, nobody else's", (await del(A, C)).length === 0 && (await del(A, A)).length === 1
    && (await db.query(`select 1 from push_subs where user_id = '${C}'`)).rows.length === 1);
  check("...and a phone reads neither push keys nor anyone else's row",
    !(await ok(as("authenticated", C, `select auth from push_subs`))) && (await as("authenticated", A, `select endpoint from push_subs`)).length === 0
    && !(await ok(as("anon", null, `select endpoint from push_subs`))) && !(await ok(as("authenticated", A, `select 1 from notif_log`))));
}
check("nobody can read or write the old-phone list", !(await ok(as("authenticated", A, `select * from legacy_pick_ids`)))
  && !(await ok(as("authenticated", S, `insert into legacy_pick_ids values ($1, $2)`, [A, S]))));
await as("authenticated", B, `delete from room_members where user_id = $1`, [B]);
check("leaving the room closes the door both ways, old phone included", same(await who("authenticated", A), [A, C]) && same(await who("authenticated", B), [B, OLD]));
check("our own functions still read everything", (await as("service_role", null, `select 1 from picks`)).length === 8);
await db.exec(`delete from auth.users where id = '${B}'`);
check("deleting an account takes its old-phone mapping with it", (await db.query(`select 1 from legacy_pick_ids`)).rows.length === 0);

// Test the fresh migration chain, then re-apply 0014 as an existing project would.
{
  const SHARED = id(7), OLD_SHARED = id(8), SOLO = id(9), OLD_SOLO = id(0);
  await db.exec(`
    create table public.dnd_delete_fixture (
      host_id uuid primary key references auth.users(id) on delete cascade,
      title text not null
    );
    create table public.picks_backup_delete_fixture as select * from public.picks with no data;
    insert into auth.users (id, email) values ('${SHARED}','shared@x.test'), ('${SOLO}','solo@x.test');
    insert into public.dnd_delete_fixture values ('${SHARED}','D&D campaign');
    insert into public.legacy_pick_ids (old_id, user_id) values
      ('${OLD_SHARED}','${SHARED}'), ('${OLD_SOLO}','${SOLO}');
    alter table picks disable trigger user;
    insert into picks (user_id, nickname, event_date, event_name, f1, f2, pick)
      select u, 'Same nickname', '2020-01-04', 'Old card', 'P Q', 'R S', 'P Q'
      from unnest(array['${SHARED}','${OLD_SHARED}','${SOLO}','${OLD_SOLO}']) as ids(u);
    alter table picks enable trigger user;
    insert into public.picks_backup_delete_fixture select * from picks;
  `);
  const rowsFor = async (table, ids) =>
    (await db.query(`select count(*)::int as n from ${table} where user_id = any($1::text[])`, [ids])).rows[0].n;
  const deleteAs = async uid => (await as("authenticated", uid, "select public.delete_my_account() as result"))[0].result;
  const shared = await deleteAs(SHARED);
  check("a D&D player deletes both Called It! pick IDs, keeping the shared login",
    shared.picks === 2 && shared.login === 0
    && await rowsFor("picks", [SHARED, OLD_SHARED]) === 0
    && await rowsFor("picks_backup_delete_fixture", [SHARED, OLD_SHARED]) === 0
    && await rowsFor("legacy_pick_ids", [SHARED]) === 0);
  check("the retained login and D&D campaign are untouched",
    (await db.query("select 1 from auth.users where id = $1", [SHARED])).rows.length === 1
    && (await db.query("select title from public.dnd_delete_fixture where host_id = $1", [SHARED])).rows[0]?.title === "D&D campaign");
  check("another account and its same-nickname old phone stay intact",
    await rowsFor("picks", [SOLO, OLD_SOLO]) === 2
    && await rowsFor("picks_backup_delete_fixture", [SOLO, OLD_SOLO]) === 2
    && await rowsFor("legacy_pick_ids", [SOLO]) === 1);
  await db.exec(readFileSync(join(DIR, "0014_delete_account.sql"), "utf8"));
  const solo = await deleteAs(SOLO);
  check("re-applying 0014 preserves old-phone cleanup and the Called It!-only login delete",
    solo.picks === 2 && solo.login === 1
    && await rowsFor("picks", [SOLO, OLD_SOLO]) === 0
    && await rowsFor("picks_backup_delete_fixture", [SOLO, OLD_SOLO]) === 0
    && await rowsFor("legacy_pick_ids", [SOLO]) === 0);
}

// The app's half.
const html = readFileSync(join(ROOT, "index.html"), "utf8");
const fn = (n) => { const i = html.indexOf("function " + n + "("); return html.slice(i, html.indexOf("\n}", i) + 2); };
const all = fn("_sbFetchAll");
check("reads wait for the session, and for a token that knows the account",
  /Promise\.resolve\(_authReady\)[\s\S]*_ensureFreshToken\)\.then\(_accountToken\)\.then\(function\(\)\{return page\(/.test(all));
check("a refused token is renewed before the retry, never swapped for the public key",
  /status===401&&!retried\)\{_sbToken=null;return _refreshSession\(\)/.test(all) && /status===401&&!retried\)\{_sbToken=null;return _refreshSession\(\)/.test(fn("_cardPickedBouts")));
check("the kept picks are dropped when the reader changes", /if\(st\.who!==who\)\{st\.stale=true;st\.past=null;\}/.test(fn("loadPickRows")));
check("...and when someone joins or leaves a room", /if\(moved\)\{\s*_picksPastStale\(\);fetchCommunityPicks\(\);/.test(fn("roomsLoad")));
{
  // A room ends: neither side may read the other's missing picks as a forfeit.
  const src = fn("_chalUnread") + fn("resolveChallenge");
  const run = (me, rooms, sig, picks) => new Function("USER_ID", "_rooms", "_circleSig", "_sessEmail", "_chalEvLocked", "_lbBaseName", "_findFightResult", "_lbRows", "_userFightPick", "_userEventScore", "_eventFinished", "pickPts",
    src + `;return ["fight","card"].map(function(k){return resolveChallenge({status:"accepted",challenger_id:"A",target_id:"B",challenger_name:"a",target_name:"b",event_date:"2026-01-01",f1:k==="fight"?"x":"",f2:k==="fight"?"y":""});});`)(
    me, rooms, sig, () => "e@x", () => true, (n) => n, () => ({}), [], (n) => picks[n] ?? null, (n) => ({ pts: picks[n] || 0, resolved: picks[n] == null ? 0 : 1 }), () => true, (p) => p);
  const both = [{ members: ["A", "B"] }], kinds = (rs) => rs.map((r) => r.kind + ":" + (r.winner || "")).join();
  check("a finished challenge between roommates still has its winner, and a no-show still forfeits",
    kinds(run("A", both, "A,B", { a: 2, b: 1 })) === "decided:a,decided:a" && kinds(run("A", both, "A,B", { a: 2 })) === "decided:a,decided:a" && kinds(run("B", both, "A,B", { a: 2 })) === "decided:a,decided:a");
  check("...once they share no room, neither side claims the win", kinds(run("A", [], "", { a: 2 })) === "void:,void:" && kinds(run("B", [], "", { b: 1 })) === "void:,void:");
  check("...and nothing is decided before the rooms load", kinds(run("A", [], null, { a: 2 })) === "open:,open:");
}
{
  // A refused nudge says why. It read "Nudge sent" and used up one of the day's three.
  const said = async (reply) => {
    const toasts = [], store = {};
    const ctx = { nudgeCount: () => 0, _setNudgeCount: (u, n) => { store[u] = n; }, toast: (m) => toasts.push(m), _triggerPush: () => Promise.resolve(reply), _todayStr: () => "d", _displayBase: (n) => n, userName: "me", USER_ID: "A", MAX_NUDGES_PER_DAY: 3 };
    new Function(...Object.keys(ctx), fn("sendNudge") + `;sendNudge({name:"Card"},{user_id:"B",name:"Bo",done:0,total:5},null);`)(...Object.values(ctx));
    await new Promise((r) => setTimeout(r, 0));
    return toasts.join() + "|" + (store.B ?? 0);
  };
  check("a nudge the server refuses says why and costs nothing", (await said({ error: "Social pushes unlock after picking 2 cards" })) === "🔒 Nudges unlock once you've picked 2 cards|0"
    && (await said({ error: "Only people in your rooms can hear from you" })) === "You can only nudge people in your rooms|0" && /didn't send/.test(await said({ error: "x" })));
  check("...and one that went through still counts", (await said({ sent: 1 })) === "Nudge sent 👀 (2 left today)|1");
}
check("no board calls itself Everyone", !/"Everyone"/.test(["_syncRoomBtn", "renderRoomSheet", "loadLeaderboard"].map(fn).join("")) && !/👥 Everyone/.test(html));
const lab = readFileSync(join(ROOT, "lab.html"), "utf8");
check("the Lab says how to get your picks back when its sign-in has expired", /L\.noSession/.test(lab));

if (failures) { console.error(`\ncheck:circle: ${failures} failure(s).`); process.exit(1); }
console.log("\ncheck:circle: boards, picks and challenges stay with the people you share a room with.");
