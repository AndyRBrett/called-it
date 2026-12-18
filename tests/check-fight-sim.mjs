// Guard: the Fight Sim must tell the model's story, not a different one.
//
// The sim replays a bout 5,000 times from the model's own win chance and each
// fighter's record. Its failure modes are quiet: a split that doesn't add up
// to 100, a finish in round 4 of a three-rounder, a KO artist who mostly wins
// on the cards, a different answer on every open, or a "story" whose ending
// contradicts its own last line. So this runs the real block in a sandbox and
// checks each of those, then checks the wiring (button, sheet, Escape, no
// innerHTML).
import { readFileSync, existsSync } from "node:fs";
import vm from "node:vm";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(join(ROOT, "index.html"), "utf8");

let failures = 0;
const fail = (m) => { console.error("  ✗ " + m); failures++; };
const check = (name, cond) => cond ? console.log("  ✓ " + name) : fail(name);

function block(name) {
  const a = html.indexOf(`// ${name}:start`), b = html.indexOf(`// ${name}:end`);
  if (a < 0 || b < 0) {
    console.error(`  ✗ index.html: no // ${name}:start … // ${name}:end block — renamed or removed?`);
    process.exit(1);
  }
  return html.slice(a, b);
}

const sim = block("fight-sim");
const ui = block("fight-sim-ui");
const ctx = { FIGHTER_STATS: {}, console };
vm.createContext(ctx);
vm.runInContext(sim + "\nthis.simFight=simFight;this.simProfile=simProfile;this.SIM_RUNS=SIM_RUNS;", ctx);

const form = (arr) => arr.map(([r, m]) => ({ r, m }));
const STATS = {
  "Kay Ohh": { rec: "20-2-0", ko: 16, sub: 1, slpm: 6.1, td: 0.3,
    res: ["W KO/TKO R1 2026", "W KO/TKO R2 2025", "W KO/TKO R1 2025", "L Dec R3 2024", "W KO/TKO R1 2024"],
    form: form([["W", "TKO"], ["W", "TKO"], ["W", "TKO"], ["L", "Dec"], ["W", "TKO"]]) },
  "Dee Cision": { rec: "15-6-0", ko: 1, sub: 1, slpm: 3.2, td: 0.8,
    res: ["W Dec R3 2026", "L KO/TKO R2 2025", "W Dec R3 2025", "L KO/TKO R1 2024"],
    form: form([["W", "Dec"], ["L", "TKO"], ["W", "Dec"], ["L", "TKO"]]) },
  "Gee Rappler": { rec: "18-3-0", ko: 2, sub: 12, slpm: 2.5, td: 4.2,
    res: ["W Sub R1 2026", "W Sub R2 2025", "W Dec R3 2025"],
    form: form([["W", "Sub"], ["W", "Sub"], ["W", "Dec"]]) },
};
const fight = (a, b, extra = {}) => ({ f1: { n: a }, f2: { n: b }, ...extra });
const run = (f, p1) => ctx.simFight(f, p1, STATS);

const a = run(fight("Kay Ohh", "Dee Cision"), 0.7);
const a2 = run(fight("Kay Ohh", "Dee Cision"), 0.7);
check("result exists for two fighters with records", !!a);
check("same bout, same answer (seeded, not random per open)", JSON.stringify(a) === JSON.stringify(a2));
check("runs is SIM_RUNS", a.runs === ctx.SIM_RUNS && ctx.SIM_RUNS >= 1000);
const near = (x, y) => Math.abs(x - y) <= 0.3;
check("win split adds to 100", near(a.win[0] + a.win[1], 100));
check("win split follows the model (70% ± 2)", Math.abs(a.win[0] - 70) <= 2);
for (const i of [0, 1]) {
  const h = a.how[i];
  check(`fighter ${i + 1}'s methods add to their win %`, near(h.ko + h.sub + h.dec, a.win[i]));
}
check("round histogram (distance + rounds) adds to 100", near(a.finishRound.reduce((s, x) => s + x, 0), 100));
check("three-rounder: no round past 3", a.rounds === 3 && a.finishRound.length === 4);
check("distance is the histogram's slot 0", a.distance === a.finishRound[0]);
check("KO artist wins mostly by KO", a.how[0].ko > a.how[0].dec && a.how[0].ko > a.how[0].sub);
check("decision fighter's wins lean decision", a.how[1].dec > a.how[1].sub);
const g = run(fight("Gee Rappler", "Dee Cision"), 0.6);
check("grappler wins mostly by submission", g.how[0].sub > g.how[0].ko);
check("top outcome belongs to a real side, method and round",
  [0, 1].includes(a.top.side) && ["ko", "sub", "dec"].includes(a.top.method) &&
  (a.top.method === "dec" ? a.top.round === 0 : a.top.round >= 1 && a.top.round <= a.rounds));
const five = run(fight("Kay Ohh", "Dee Cision", { title: true }), 0.7);
check("title fight: five rounds", five.rounds === 5 && five.finishRound.length === 6);
check("five-rounder finishes more than the same bout over three", 100 - five.distance > 100 - a.distance);
check("no stats → null", ctx.simFight(fight("Kay Ohh", "Nobody"), 0.5, STATS) === null);
check("bad win chance → null", run(fight("Kay Ohh", "Dee Cision"), 1) === null && run(fight("Kay Ohh", "Dee Cision"), NaN) === null);
const pico = ctx.simProfile({ rec: "15-5-0", ko: 1, sub: 0, res: ["W KO/TKO R1 2026", "W U-Dec 2026", "L KO/TKO R1 2025", "W DQ R1 2025"] });
check("finish share uses recorded UFC wins, includes a decision without a round, and excludes DQ", pico.ko === 0.5 && pico.sub === 0 && pico.dec === 0.5);
const noHistory = ctx.simProfile({ rec: "15-5-0", ko: 12, sub: 3, res: ["W R1 2026"] });
check("missing usable win history uses neutral method shares, not assumed decisions", near(noHistory.ko, 0.33) && noHistory.ko > 0 && noHistory.sub > 0 && noHistory.dec < 0.5);
const changedMethods = ctx.simFight(fight("Kay Ohh", "Dee Cision"), 0.7, {
  ...STATS, "Kay Ohh": { ...STATS["Kay Ohh"], res: ["W Dec R3 2026"] }
});
check("changing finish history changes KO estimates", changedMethods.how[0].ko < a.how[0].ko);
check("changing finish history never changes the sampled win split", JSON.stringify(changedMethods.win) === JSON.stringify(a.win));

// The story is one run; its last line names the winner and the method it ended by.
check("story has lines", Array.isArray(a.story) && a.story.length >= 2);
const lastLine = a.story[a.story.length - 1];
check("story's last line ends with a winner and a method",
  /(Ohh|Cision) by (KO\/TKO|submission|decision)\.$/.test(lastLine));
const story5 = five.story.join(" ");
const rMatch = story5.match(/R(\d) \d:\d\d/);
check("story's finish clock sits inside the bout", !rMatch || +rMatch[1] <= five.rounds);

// Wiring.
check("model row offers 🎲 Sim it", /className="sim-btn";sb\.textContent="🎲 Sim it"/.test(html));
check("the button doesn't also toggle the bout row", /sb\.onclick=function\(ev2\)\{if\(ev2\)ev2\.stopPropagation\(\);openSim\(fight,ev\);\}/.test(html));
check("sheet is a labelled modal dialog", /id="sim-panel" role="dialog" aria-modal="true" aria-labelledby="sim-heading"/.test(html));
check("Escape closes the sheet", /\["sim-overlay",function\(\)\{closeSim\(\);\}\]/.test(html));
check("sheet writes text only (no innerHTML)", !/innerHTML/.test(sim + ui));
check("sheet says it's for fun, not a pick", /For fun, not a pick\./.test(ui));

// Dot's art: badge atop the sheet, the sting once per phone, the still for
// reduced motion, and the files actually shipped to Pages.
function artRun(calm, store = {}) {
  const made = [];
  const el = (tag) => { const e = { tag, children: [], attrs: {}, className: "", setAttribute(k, v) { this.attrs[k] = v; }, appendChild(c) { this.children.push(c); c.parentNode = this; return c; }, removeChild(c) { this.children = this.children.filter((x) => x !== c); c.parentNode = null; }, set textContent(v) { this.children = []; } }; if (tag === "video") e.play = () => ({ catch() {} }); made.push(e); return e; };
  const c = { document: { createElement: el }, localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } }, window: { matchMedia: () => ({ matches: calm }) }, setTimeout: () => 1, clearTimeout() {} };
  vm.createContext(c);
  vm.runInContext(ui + "\nthis.simStingEl=simStingEl;this.simBadgeEl=simBadgeEl;", c);
  return { c, made, store };
}
{
  const { c, store } = artRun(false);
  const first = c.simStingEl(), again = c.simStingEl();
  check("sting: plays the first time a sim opens, as Dot's mp4 with the still as poster", first && first.children[0].tag === "video" && first.children[0].src === "sim-art/fight-sim-sting.mp4" && first.children[0].poster === "sim-art/fight-sim-poster.png" && first.children[0].muted === true);
  check("sting: once per phone, never again", again === null && store.ufc_sim_sting === "1");
  check("sting: labelled for screen readers as a simulation, not a pick", first.attrs.role === "img" && first.attrs["aria-label"] === "Fight Sim: simulation, not a pick");
  const calm = artRun(true).c.simStingEl();
  check("sting: reduced motion gets the still, no video", calm && calm.children.length === 1 && calm.children[0].tag === "img" && calm.children[0].src === "sim-art/fight-sim-poster.png");
  const b = c.simBadgeEl();
  check("badge: decorative, from sim-art/", b.src === "sim-art/badge.svg" && b.alt === "" && b.attrs["aria-hidden"] === "true");
}
check("the sheet opens with the sting, or the badge once it's played", /var sting=simStingEl\(\);body\.appendChild\(sting\|\|simBadgeEl\(\)\);/.test(ui));
check("the art ships to Pages", /"sim-art"/.test(readFileSync(join(ROOT, "scripts/site_files.py"), "utf8")) && ["badge.svg", "fight-sim-sting.mp4", "fight-sim-poster.png"].every((f) => existsSync(join(ROOT, "sim-art", f))));

// 🎯 Sim Showdown: the room game on a card's main event.
{
  const sg = block("sim-guess");
  const rs = html.slice(html.indexOf("function _rsPair("), html.indexOf("function _rsLoad("));
  const rc = html.slice(html.indexOf("var RS_FIVE_ROUNDS="), html.indexOf("// The player's card for a bout as"));
  const c = { console, setInterval() {}, _fnNameShort: (n) => String(n || "").trim(), localStorage: { getItem: () => null, setItem() {} } };
  vm.createContext(c);
  vm.runInContext(readFileSync(join(ROOT, "scoring.js"), "utf8").match(/function boutDecided[^\n]*/)[0] + "\n" + rs + rc + sg +
    "\nthis.sgMainEvent=sgMainEvent;this.sgIsMain=sgIsMain;this.sgValid=sgValid;this.sgScore=sgScore;this.sgOpen=sgOpen;this.sgRoomIndex=sgRoomIndex;this.sgBoard=sgBoard;this.sgLabel=sgLabel;this.sgFresh=sgFresh;", c);
  const bout = (a, b, extra = {}) => ({ f1: { n: a }, f2: { n: b }, ...extra });
  const main = bout("Ann Lee", "Bea Cruz", { lbl: "Main Event" });
  const ev = { date: "2026-12-19", fights: [bout("Cy Do", "Di Ew", { lbl: "Co-Main" }), main] };
  check("showdown: the main event is the bout labelled so", c.sgMainEvent(ev) === main && c.sgIsMain(ev, bout("bea cruz", "ann lee")) && !c.sgIsMain(ev, ev.fights[0]));
  check("showdown: no label, the first bout", c.sgMainEvent({ fights: [ev.fights[0]] }) === ev.fights[0] && c.sgMainEvent(null) === null);
  check("showdown: a five-rounder takes rounds 1-5 and the distance (0), nothing else", [0, 1, 5].every((e) => c.sgValid(main, e)) && !c.sgValid(main, 6) && !c.sgValid(main, -1) && !c.sgValid(main, 1.5) && !c.sgValid(main, null) && !c.sgValid(bout("X Y", "Z W"), 4));
  const ko2 = { ...main, winner: "Ann Lee", method: "KO/TKO", round: 2 };
  const dec = { ...main, winner: "Bea Cruz", method: "Decision - Unanimous", round: 5 };
  const nc = { ...main, method: "No Contest", round: 1, state: "post" };
  check("showdown: the right round of a finish is 3, a wrong one 0", c.sgScore(ko2, 2) === 3 && c.sgScore(ko2, 3) === 0 && c.sgScore(ko2, 0) === 0);
  check("showdown: the distance on a decision is 2, a finish call on a decision 0", c.sgScore(dec, 0) === 2 && c.sgScore(dec, 5) === 0);
  check("showdown: a draw went the distance", c.sgScore({ ...main, method: "Draw - Split", round: 5, state: "post" }, 0) === 2);
  check("showdown: pending or a no contest scores nothing (null)", c.sgScore(main, 2) === null && c.sgScore(nc, 1) === null && c.sgScore(ko2, null) === null);
  check("showdown: open until ESPN's round 1, a bell or the result", c.sgOpen(main, null, 0) && c.sgOpen(main, { period: 0 }, 0) && !c.sgOpen(main, { period: 1 }, 0) && !c.sgOpen(main, { post: true }, 0) && !c.sgOpen(main, null, 1) && !c.sgOpen(ko2, null, 0));
  check("showdown: the bout's pick lock closes it with no live feed", !c.sgOpen(main, null, 0, true));
  check("showdown: the sheet passes the pick lock in", /fightLocked\(ev,f\)\);\n\}/.test(sg));
  check("showdown: an open sheet refreshes the room, the live feed and the latest result", /setInterval\(function\(\)\{[\s\S]*?var now=sgFresh\(cur\.ev,cur\.f\);[\s\S]*?espnLiveRefresh\(now\.ev\);[\s\S]*?sgRedraw\(now\.f,now\.ev\)/.test(sg));
  c.EVENTS = [{ date: "2026-12-19", fights: [ko2] }];
  check("showdown: the refresh reads the bout as the latest data has it", c.sgFresh ? c.sgFresh(ev, main).f === ko2 : false);
  const idx = c.sgRoomIndex([{ user_id: "u1", nickname: "🥊 Sam", f1: "Ann Lee", f2: "Bea Cruz", ending: 2 }, { user_id: "me", f1: "Ann Lee", f2: "Bea Cruz", ending: 0 }, { user_id: "u2", f1: "Ann Lee", f2: "Bea Cruz", ending: 9 }, { f1: "Ann Lee", f2: "Bea Cruz", ending: 1 }]);
  const entries = idx["ann lee|bea cruz"];
  check("showdown: the room index keeps real calls only, by bout", entries.length === 2 && entries[0].end === 2);
  const board = c.sgBoard(ko2, entries, 3, "me");
  check("showdown: my call comes from this phone, not my server row; best score first", board.length === 2 && board[0].name === "🥊 Sam" && board[0].pts === 3 && board[1].isMe && board[1].end === 3 && board[1].pts === 0);
  const pending = c.sgRoomIndex([
    { user_id: null, nickname: null, ending: null, f1: "Ann Lee", f2: "Bea Cruz" },
    { user_id: null, nickname: null, ending: null, f1: "Bea Cruz", f2: "Ann Lee" },
    { user_id: "me", nickname: "Me", ending: 0, f1: "Ann Lee", f2: "Bea Cruz" }
  ])["ann lee|bea cruz"];
  check("showdown: redacted calls count before lock but are never scored or listed", pending.filter((x) => x.user_id !== "me").length === 2 && c.sgBoard(ko2, pending, 0, "me").length === 1);
  check("showdown: labels read plainly", c.sgLabel(0) === "Distance" && c.sgLabel(3) === "Round 3");
  check("showdown: the sheet adds it on the main event only, built with DOM calls", /if\(ev&&typeof sgAttach==="function"\)sgAttach\(body,fight,ev\);/.test(ui) && /if\(!body\|\|!ev\|\|!sgIsMain\(ev,f\)\)\{_sg\.cur=null;return false;\}/.test(sg) && !/innerHTML/.test(sg));
  check("showdown: the button passes the card through", /openSim\(fight,ev\);/.test(html));
  check("showdown: others' calls stay hidden until it closes (only a count while open)", /var others=entries\?entries\.filter/.test(sg) && /if\(open\)\{[\s\S]*\}else\{\s*var list=sgBoard/.test(sg));
  check("showdown: never writes picks", !/preds\[|setPick|savePreds/.test(sg));
  const mig = readFileSync(join(ROOT, "supabase/migrations/0037_sim_guesses.sql"), "utf8");
  check("0037: writes only through guess_sim_end, refused after a bell, members-only reads", /revoke all on public\.sim_guesses from anon, authenticated;/.test(mig) && /raise exception 'bout started'/.test(mig) && /public\.is_room_member\(p_room\)/.test(mig));
  check("0037: the server closes calls at the bout's pick lock too", /if now\(\) >= public\.pick_lock_at\(p_date, a, b\)/.test(mig));
  const del = readFileSync(join(ROOT, "supabase/migrations/0014_delete_account.sql"), "utf8");
  check("0014: deleting an account removes its Sim Showdown calls", /'sim_guesses:user_id'/.test(del) && /'hedges', 'sim_guesses'[,\]]/.test(del));
  check("privacy.html names the calls", /Sim Showdown calls/.test(readFileSync(join(ROOT, "privacy.html"), "utf8")));
}

// Execute the production reader SQL as a signed-in caller against fake
// rooms and guesses. No hosted database, auth tokens, picks or live data.
{
  const { PGlite } = await import("@electric-sql/pglite");
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create function auth.uid() returns text language sql stable as
        $$ select current_setting('test.account_id', true) $$;
      create table room_members (room_id uuid, user_id text);
      create function public.is_room_member(r uuid) returns boolean
      language sql stable as $$ select exists (
         select 1 from room_members where room_id = r and user_id = auth.uid()
      ) $$;
      create table sim_guesses (
         user_id text, event_date text, f1 text, f2 text, ending smallint, nickname text
      );
      create table pick_locks (event_date text, a text, b text, lock_at timestamptz);
      create table round_bells (room_id uuid, event_date text, f1 text, f2 text);
      create table card_bells (event_date text, first_bell timestamptz);
      insert into room_members values
         ('00000000-0000-0000-0000-000000000001','me'),
         ('00000000-0000-0000-0000-000000000001','peer'),
         ('00000000-0000-0000-0000-000000000002','me');
      insert into sim_guesses values
         ('me','2099-01-01','Ann Lee','Bea Cruz',2,'Me'),
         ('peer','2099-01-01','Ann Lee','Bea Cruz',0,'Peer'),
         ('outsider','2099-01-01','Ann Lee','Bea Cruz',1,'Outsider');
      insert into card_bells values ('2099-01-01',now() - interval '1 hour');
      insert into round_bells values
         ('00000000-0000-0000-0000-000000000002','2099-01-01','Ann Lee','Bea Cruz');
      set test.account_id = 'me';
    `);
    await db.exec(readFileSync(join(ROOT, "supabase/migrations/0038_sim_guess_privacy.sql"), "utf8"));
    const read = () => db.query("select * from room_sim_guesses('00000000-0000-0000-0000-000000000001', '2099-01-01')");
    await db.exec("set role authenticated");
    let rows = (await read()).rows;
    check("0038: caller sees own guess and one fully redacted count row; card opener and another room's bell do not reveal it",
      rows.length === 2 && rows.some((r) => r.user_id === "me" && r.ending === 2) &&
      rows.some((r) => r.user_id === null && r.nickname === null && r.ending === null));
    await db.exec("set test.account_id = 'outsider'");
    check("0038: non-members see neither calls nor counts", (await read()).rows.length === 0);
    await db.exec("reset role; set test.account_id = 'me'; insert into pick_locks values ('2099-01-01','ann lee','bea cruz',now() - interval '1 minute'); set role authenticated");
    rows = (await read()).rows;
    check("0038: the exact bout's server lock reveals both room members, not outsiders",
      rows.length === 2 && rows.some((r) => r.user_id === "peer" && r.nickname === "Peer" && r.ending === 0));
    await db.exec("reset role; delete from pick_locks; insert into round_bells values ('00000000-0000-0000-0000-000000000001','2099-01-01','Ann Lee','Bea Cruz'); set role authenticated");
    check("0038: the same room's exact bout bell reveals its own calls",
      (await read()).rows.some((r) => r.user_id === "peer" && r.ending === 0));
  } finally {
    await db.close();
  }
}

if (failures) { console.error(`\n${failures} fight sim check(s) failed`); process.exit(1); }
console.log("\nFight sim checks passed");
