// check:filter — the text filter for what one player types and others read
// (App Store guideline 1.2). Three copies hold one rule:
//   supabase/functions/_shared/textfilter.js  (send-push's copy)
//   index.html's `// text-filter:start` block (the app's, for a friendly message)
//   0039_text_filter.sql's text_objectionable() (the database's)
//
// Guards: the three hold the same word lists and the same character map; they
// give the same answer on a corpus of slurs, disguised slurs, ordinary words
// that contain a slur's letters, swearing and the players' real names; the
// database refuses a filtered nickname, room name, stake or bold call from a
// player (directly or through a security-definer RPC) but not from our own
// functions, and never over a value an UPDATE left alone; and every place the
// app takes such text checks it first, as send-push does for what a player
// sends another.
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { PGlite } from "@electric-sql/pglite";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => readFileSync(join(ROOT, f), "utf8");
const html = read("index.html");
const sql = read("supabase/migrations/0039_text_filter.sql");
const sharedSrc = read("supabase/functions/_shared/textfilter.js");
let failures = 0;
const check = (name, ok, extra = "") => { if (ok) console.log("  ✓ " + name); else { failures++; console.error("  ✗ " + name + (extra ? "\n      " + extra : "")); } };

const a = html.indexOf("// text-filter:start"), b = html.indexOf("// text-filter:end");
if (a < 0 || b < 0) { console.error("  ✗ text-filter block not found in index.html"); process.exit(1); }
const block = html.slice(a, b);

// 1. One set of lists and one character map.
const pick = (src, re) => (re.exec(src) || [])[1];
const lists = {
  shared: [pick(sharedSrc, /const ROT = "([^"]+)"/), pick(sharedSrc, /const ROT_STRONG = "([^"]+)"/), pick(sharedSrc, /const FROM = "([^"]+)"/), pick(sharedSrc, /const TO = "([^"]+)"/)],
  app: [pick(block, /var _TF_ROT="([^"]+)"/), pick(block, /var _TF_ROT_STRONG="([^"]+)"/), pick(block, /var _TF_FROM="([^"]+)"/), pick(block, /var _TF_TO="([^"]+)"/)],
  sql: [pick(sql, /rot {2}constant text := '([^']+)'/), pick(sql, /rot_strong constant text := '([^']+)'/),
    pick(sql, /translate\(lower\(t\),\s*'([^']+)',/), pick(sql, /translate\(lower\(t\),\s*'[^']+',\s*'([^']+)'\)/)],
};
check("every copy carries all four lists", Object.values(lists).every((l) => l.every(Boolean)));
check("the app's lists are the shared file's", JSON.stringify(lists.app) === JSON.stringify(lists.shared));
check("the database's lists are the shared file's", JSON.stringify(lists.sql) === JSON.stringify(lists.shared));
check("the character map pairs up", [...lists.shared[2]].length === [...lists.shared[3]].length);

// 2. The same answers everywhere.
const shared = await import(pathToFileURL(join(ROOT, "supabase/functions/_shared/textfilter.js")).href);
const ctx = vm.createContext({ String, Array, Math, JSON });
vm.runInContext(block, ctx);
const rot = (s) => s.replace(/[a-zA-Z]/g, (c) => { const z = c <= "Z" ? 65 : 97; return String.fromCharCode((c.charCodeAt(0) - z + 13) % 26 + z); });
// Slurs are written ROT13 here too, so this file doesn't print them.
const BAD = ["avttre", "Avttn cyrnfr", "a v t t r e", "kKavttreKk", "a1tt3e", "snnnttbg", "s4tt0g", "ergneqf", "Eégneq", "crqb", "CRQBF",
  "fvrt urvy", "juvgr cbjre", "UVGYRE", "xxx", "erg@eq", "fcvpxf", "jrgonpx yvsr"].map(rot);
const GOOD = ["The Originals", "🦂 AB", "Loser spins the wheel 🎡", "🦂 JPe$o", "👑 Tristin", "🦍 T", "🚀 Jpe$o", "🥋 AB", "🥊 Dereko", "War room",
  "Niger", "Nigeria", "Grape juice", "Therapist", "Scunthorpe", "Spicy", "Coonan", "Dagobah", "Pedro", "Pedometer", "Tardis",
  "Heilman", "Pakistan", "Kick", "Tranquil", "Raptor", "Nazareth", "Fuck you Jordan", "Loser buys the beer, shithead",
  "Natália Silva", "Diego Lopes", "Pereira by first round KO", "", "   ", "🔥🔥🔥", "12345"];
const corpus = BAD.concat(GOOD);
check("blocked words are caught (shared)", BAD.every(shared.textObjectionable), BAD.filter((t) => !shared.textObjectionable(t)).map(rot).join(" | "));
check("ordinary words, swearing and real names pass (shared)", !GOOD.some(shared.textObjectionable), GOOD.filter(shared.textObjectionable).join(" | "));
check("the app answers as the shared file does", corpus.every((t) => ctx.textObjectionable(t) === shared.textObjectionable(t)),
  corpus.filter((t) => ctx.textObjectionable(t) !== shared.textObjectionable(t)).map(rot).join(" | "));
check("a null is clean in the app", ctx.textObjectionable(null) === false && ctx.textObjectionable(undefined) === false);
check("tfRefused reads the database's refusal", ctx.tfRefused({ message: "objectionable text" }) && !ctx.tfRefused({ message: "room limit" }));

const db = new PGlite();
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
  create table public.picks (id bigserial primary key, user_id text, nickname text, pick text, confidence int default 0);
  create table public.push_subs (user_id text primary key, nickname text);
  create table public.apns_devices (token text primary key, nickname text);
  create table public.rooms (id bigserial primary key, name text);
  create table public.challenges (id bigserial primary key, challenger_name text, target_name text, stake text);
  create table public.bold_calls (id bigserial primary key, nickname text, call text);
`);
for (const t of ["fantasy_picks", "fantasy_queue", "round_scores", "finish_calls", "trivia_answers", "survivor_picks", "hedges", "sim_guesses"])
  await db.exec(`create table public.${t} (id bigserial primary key, nickname text);`);
await db.exec(`grant all on all tables in schema public to anon, authenticated, service_role;
  grant usage on all sequences in schema public to anon, authenticated, service_role;`);
await db.exec(sql);
const dbAns = async (t) => (await db.query("select public.text_objectionable($1) as x", [t])).rows[0].x;
const diff = [];
for (const t of corpus) if ((await dbAns(t)) !== shared.textObjectionable(t)) diff.push(rot(t));
check("the database answers as the shared file does", diff.length === 0, diff.join(" | "));
check("a null is clean in the database", (await dbAns(null)) === false);

// 3. The triggers.
const err = async (p) => { try { await p; return ""; } catch (e) { return e.message; } };
const asRole = async (role, q, params = [], claimsRole = role) => {
  await db.exec(`reset role; select set_config('request.jwt.claims', '${JSON.stringify({ role: claimsRole })}', false); set role ${role};`);
  try { return await db.query(q, params); } finally { await db.exec("reset role; select set_config('request.jwt.claims', '', false);"); }
};
const slur = rot("avttre");
check("a player's filtered nickname is refused", /objectionable text/.test(await err(asRole("authenticated", "insert into picks (user_id, nickname, pick) values ('u1', $1, 'x')", ["🥊 " + slur]))));
check("a clean nickname goes in", (await err(asRole("authenticated", "insert into picks (user_id, nickname, pick) values ('u1', '🥊 Andy', 'x')"))) === "");
check("an anonymous session is refused too", /objectionable text/.test(await err(asRole("anon", "insert into push_subs (user_id, nickname) values ('u2', $1)", [slur]))));
check("a filtered room name is refused", /objectionable text/.test(await err(asRole("authenticated", "insert into rooms (name) values ($1)", [slur + " club"]))));
check("a filtered stake is refused", /objectionable text/.test(await err(asRole("authenticated", "insert into challenges (challenger_name, target_name, stake) values ('a', 'b', $1)", ["Loser is a " + slur]))));
check("a filtered bold call is refused", /objectionable text/.test(await err(asRole("authenticated", "insert into bold_calls (nickname, call) values ('a', $1)", [slur]))));
check("swearing in a stake is fine", (await err(asRole("authenticated", "insert into challenges (challenger_name, target_name, stake) values ('a', 'b', 'Loser buys the damn beer')"))) === "");
// Security-definer RPCs run as the owner; the JWT still says who called.
check("a player through an RPC (owner role, player's JWT) is refused",
  /objectionable text/.test(await err(asRole("postgres", "insert into sim_guesses (nickname) values ($1)", [slur], "authenticated"))));
check("our own functions (service_role) pass", (await err(asRole("service_role", "insert into hedges (nickname) values ($1)", [slur]))) === "");
check("the SQL editor (no JWT) passes", (await err(db.query("insert into survivor_picks (nickname) values ($1)", [slur]))) === "");
await db.query("insert into picks (user_id, nickname, pick) values ('old', $1, 'x')", ["🥊 " + slur]);
check("an UPDATE that leaves an old name alone goes through", (await err(asRole("authenticated", "update picks set confidence = 1 where user_id = 'old'"))) === "");
check("an UPDATE to a filtered name is refused", /objectionable text/.test(await err(asRole("authenticated", "update picks set nickname = $1 where user_id = 'u1'", ["🥊 " + slur]))));
check("every table in the migration gets the trigger",
  (await db.query("select count(distinct event_object_table)::int n from information_schema.triggers where trigger_name = 'text_filter'")).rows[0].n === 14);

// 4. Every place the app takes such text checks it first.
const fn = (name) => { const i = html.indexOf("function " + name + "("); return i < 0 ? "" : html.slice(i, i + 1600); };
const guarded = (src, v) => new RegExp(`textObjectionable\\(${v}\\)`).test(src);
check("nickname (saveName)", guarded(fn("saveName"), "v"));
check("room name (createRoom)", guarded(fn("createRoom"), "name") && /tfRefused\(e\)/.test(fn("createRoom")));
check("challenge stake (fireChallenge)", guarded(fn("fireChallenge"), "stake"));
check("bold call (bcSave)", guarded(fn("bcSave"), "said") && /objectionable text/.test(fn("bcSave")));
check("roast angle (generateTrashTalk)", guarded(fn("generateTrashTalk"), "hint"));
check("a generated roast is checked before it can be sent", /textObjectionable\(_trashText\)/.test(html.slice(html.indexOf("function generateTrashTalk("), html.indexOf("function generateTrashTalk(") + 4000)));
check("wheel challenge label (addChallenge)", guarded(fn("addChallenge"), "label"));
check("the block writes no HTML", !/innerHTML/.test(block));
const push = read("supabase/functions/send-push/index.ts");
check("send-push imports the shared filter", /import \{ textObjectionable \} from "\.\.\/_shared\/textfilter\.js";/.test(push));
check("send-push refuses a player's filtered social push", /caller\.kind === "user" && SOCIAL\.test\(body\.type\) &&\s*\(textObjectionable\(body\.title\) \|\| textObjectionable\(body\.body\)\)/.test(push));

if (failures) { console.error(`\ncheck:filter: ${failures} failed`); process.exit(1); }
console.log("\ncheck:filter: names, rooms, stakes, calls and roasts pass one filter, in the app and the database.");
