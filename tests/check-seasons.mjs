// check:seasons — 2027 leaderboard seasons (`// seasons:start … :end`).
//
// Guards: how a card date maps to its season (2-month default, every length a
// host can pick, month ends and leap years, 2026 as its own year-long season),
// paging back and forth, a season's own rows, when a season counts as over,
// champions (ties share, nobody at 0 points), the once-per-phone season-end
// card, and the wiring: Season is the default tab, only the season's rows
// score it, the belt keeps every row, and trash talk never asks for "season".
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(join(ROOT, "index.html"), "utf8");
const SCORING = readFileSync(join(ROOT, "scoring.js"), "utf8");
const MIG = readFileSync(join(ROOT, "supabase/migrations/0036_room_season_length.sql"), "utf8");
let failures = 0;
const check = (name, ok) => { if (ok) console.log("  ✓ " + name); else { failures++; console.error("  ✗ " + name); } };
const a = html.indexOf("// seasons:start"), b = html.indexOf("// seasons:end");
if (a < 0 || b < 0) { console.error("  ✗ block seasons not found"); process.exit(1); }
const blk = html.slice(a, b);
check("text only (no innerHTML)", !/innerHTML/.test(blk));

const store = {};
const localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
const ctx = vm.createContext({ console: { log() {}, warn() {}, error: console.error }, Object, Array, String, Math, Number, JSON, Date, isNaN, parseInt, isFinite, localStorage, USER_ID: "" });
vm.runInContext(SCORING, ctx);
vm.runInContext(blk, ctx);
const S = (d, m) => ctx.seasonOf(d, m);
const pick = (s) => s && { id: s.id, start: s.start, end: s.end, label: s.label, short: s.short };

// Which season a card date is in.
{
  check("Dec 2026 is the 2026 season", JSON.stringify(pick(S("2026-12-12", 2))) === JSON.stringify({ id: "2026", start: "2026-01-01", end: "2026-12-31", label: "2026 season", short: "2026" }));
  check("2026 is one season whatever the length", S("2026-03-01", 1).id === "2026" && S("2026-03-01", 6).id === "2026");
  const s1 = S("2027-01-01", 2);
  check("Jan 1 2027 starts Season 1", s1.id === "2027-2m-1" && s1.start === "2027-01-01" && s1.end === "2027-02-28" && s1.label === "Season 1 · Jan–Feb 2027" && s1.short === "S1 2027");
  check("Feb 28 2027 is still Season 1", S("2027-02-28", 2).id === "2027-2m-1");
  check("Mar 1 2027 is Season 2", S("2027-03-01", 2).id === "2027-2m-2" && S("2027-03-01", 2).end === "2027-04-30");
  check("Dec 2027 is Season 6", S("2027-12-31", 2).id === "2027-2m-6" && S("2027-12-31", 2).label === "Season 6 · Nov–Dec 2027");
  check("a leap year's February ends on the 29th", S("2028-02-10", 2).end === "2028-02-29" && S("2028-02-10", 1).end === "2028-02-29");
  check("1-month seasons", S("2027-07-04", 1).id === "2027-1m-7" && S("2027-07-04", 1).label === "Season 7 · Jul 2027" && S("2027-07-04", 1).end === "2027-07-31");
  check("3-month seasons", S("2027-07-04", 3).id === "2027-3m-3" && S("2027-07-04", 3).start === "2027-07-01" && S("2027-07-04", 3).end === "2027-09-30");
  check("4- and 6-month seasons", S("2027-05-01", 4).id === "2027-4m-2" && S("2027-12-01", 6).id === "2027-6m-2" && S("2027-12-01", 6).end === "2027-12-31");
  check("a 12-month season is the year", S("2027-08-08", 12).id === "2027" && S("2027-08-08", 12).label === "2027 season");
  check("an unknown length falls back to 2 months", S("2027-03-01", 5).id === "2027-2m-2" && S("2027-03-01", null).id === "2027-2m-2");
  check("a bad date has no season", S("", 2) === null && S("soon", 2) === null);
  check("room length: valid kept, else 2", ctx.seasonMonths({ season_months: 3 }) === 3 && ctx.seasonMonths({ season_months: 5 }) === 2 && ctx.seasonMonths(null) === 2);
}

// Paging.
{
  const s1 = S("2027-01-15", 2);
  check("before Season 1 2027 is the 2026 season", ctx.seasonBefore(s1, 2).id === "2026");
  check("before 2026 is 2025", ctx.seasonBefore(S("2026-05-05", 2), 2).id === "2025");
  check("after 2026 is Season 1 2027", ctx.seasonAfter(S("2026-12-31", 2), 2).id === "2027-2m-1");
  check("after Season 6 is next year's Season 1", ctx.seasonAfter(S("2027-12-01", 2), 2).id === "2028-2m-1");
  check("before a 1-month March is February", ctx.seasonBefore(S("2027-03-09", 1), 1).id === "2027-1m-2");
}

// A season's own rows.
{
  const rows = [{ event_date: "2026-12-12" }, { event_date: "2027-01-10" }, { event_date: "2027-02-28" }, { event_date: "2027-03-01" }];
  const r = ctx.seasonRows(rows, S("2027-01-10", 2));
  check("only the season's cards", r.length === 2 && r[0].event_date === "2027-01-10" && r[1].event_date === "2027-02-28");
  check("no season keeps every row", ctx.seasonRows(rows, null).length === 4);
  const rng = ctx.seasonRange(rows, 2, "2027-03-05");
  check("the range runs from the first pick's season to now", rng.first.id === "2026" && rng.now.id === "2027-2m-2");
}

// When a season is over.
{
  const done = (date) => ({ date, fights: [{ winner: "A" }, { winner: "B" }] });
  const open = (date) => ({ date, fights: [{ winner: "A" }, { winner: "" }] });
  const y26 = S("2026-12-12", 2);
  check("past its last day it's over", ctx.seasonFinal(y26, "2027-01-02", []));
  check("mid-season it isn't", !ctx.seasonFinal(y26, "2026-10-01", [done("2026-09-20")]));
  check("the last card decided ends it early", ctx.seasonFinal(y26, "2026-12-13", [done("2026-12-12")]));
  check("a card still running doesn't", !ctx.seasonFinal(y26, "2026-12-13", [open("2026-12-12")]));
  check("a card still to come doesn't", !ctx.seasonFinal(y26, "2026-12-13", [done("2026-12-06"), open("2026-12-19")]));
  check("an old undecided card is ignored", ctx.seasonFinal(y26, "2026-12-13", [open("2026-12-01"), done("2026-12-12")]));
  check("no decided card in it, not over", !ctx.seasonFinal(y26, "2026-12-20", []));
  check("cards outside the season don't count", !ctx.seasonFinal(S("2027-02-01", 2), "2027-02-20", [done("2027-03-07")]));
}

// Champions.
{
  const u = (nickname, correct, extra = {}) => ({ nickname, user_id: nickname, correct, methods: 0, fotn: 0, ...extra });
  const one = ctx.seasonChampions([u("A", 9), u("B", 7)]);
  check("the leader is champion", one.length === 1 && one[0].nickname === "A");
  const tie = ctx.seasonChampions([u("A", 9), u("B", 8, { methods: 2 }), u("C", 3)]);
  check("a tie on points shares the title", tie.length === 2 && tie[1].nickname === "B");
  check("nobody is champion at 0 points", ctx.seasonChampions([u("A", 0), u("B", 0)]).length === 0);
  check("bingo points count toward the title", ctx.seasonChampions([u("A", 5), u("B", 4, { bingoPts: 2 })])[0].nickname === "B");
  const lines = ctx.seasonEndLines([u("A", 9, { methods: 2 }), u("B", 7)], [u("A", 9, { methods: 2 })], "B");
  check("the card lists picks, methods and where you finished", lines.length === 3 && lines[0][1] === 9 && lines[1][0] === "Methods called" && lines[2][0] === "You finished #2" && lines[2][1] === 7);
}

// Once per phone and board.
{
  check("unseen to start", !ctx.seasonEndSeen("2026|all"));
  ctx.seasonEndMark("2026|all");
  check("seen once marked", ctx.seasonEndSeen("2026|all") && !ctx.seasonEndSeen("2026|room-1"));
  for (let i = 0; i < 60; i++) ctx.seasonEndMark("k" + i);
  check("the record keeps at most 40 boards", Object.keys(JSON.parse(store.ufc_season_end)).length === 40);
  store.ufc_season_end = "{broken";
  check("a broken record reads as unseen", !ctx.seasonEndSeen("2026|all"));
}

// The season-end check: which season, once, and only with a champion.
{
  const shown = [];
  const ectx = vm.createContext({ console: { log() {}, warn() {}, error: console.error }, Object, Array, String, Math, Number, JSON, Date, isNaN, parseInt, isFinite,
    localStorage: { _s: {}, getItem(k) { return k in this._s ? this._s[k] : null; }, setItem(k, v) { this._s[k] = String(v); } },
    USER_ID: "B", RV_SHOW_MS: 3000, setTimeout,
    document: { getElementById: () => ({ hidden: true }) },
    EVENTS: [{ date: "2026-12-12", fights: [{ winner: "A" }] }] });
  vm.runInContext(SCORING, ectx);
  // Score a row per correct pick, so the test reads the season's rows only.
  vm.runInContext("boardStandings=function(rows){var m=Object.create(null),out=[];rows.forEach(function(p){if(!m[p.user_id]){m[p.user_id]={nickname:p.user_id,user_id:p.user_id,correct:0,methods:0,fotn:0};out.push(m[p.user_id]);}m[p.user_id].correct++;});return out.sort(function(a,b){return b.correct-a.correct;});};", ectx);
  vm.runInContext(blk, ectx);
  vm.runInContext("seasonEndShow=function(s,sorted,champs,board,me){__shown.push([s.id,champs.map(function(u){return u.nickname;}).join('+'),board,me]);return true;};", Object.assign(ectx, { __shown: shown }));
  const rows = [{ user_id: "A", event_date: "2026-11-01" }, { user_id: "A", event_date: "2026-12-12" }, { user_id: "B", event_date: "2026-12-12" },
    { user_id: "B", event_date: "2025-12-06" }, { user_id: "B", event_date: "2025-11-06" }, { user_id: "B", event_date: "2025-10-06" }];
  check("the 2026 season ends the night its last card finishes", ectx.seasonEndCheck(rows, null, null, 2, "2026-12-13") && shown.length === 1 && shown[0][0] === "2026" && shown[0][1] === "A" && shown[0][2] === "Everyone");
  check("and only once on this phone", !ectx.seasonEndCheck(rows, null, null, 2, "2026-12-14") && shown.length === 1);
  check("a room gets its own card", ectx.seasonEndCheck(rows, { id: "room-1", name: "Crew", members: ["A", "B"] }, null, 2, "2026-12-20") && shown[1][2] === "Crew");
  check("Season 1 2027 looks back at 2026 within 30 days", (() => { delete ectx.localStorage._s.ufc_season_end; return ectx.seasonEndCheck(rows, null, null, 2, "2027-01-20") && shown[2][0] === "2026"; })());
  check("but not after 30 days", (() => { delete ectx.localStorage._s.ufc_season_end; return !ectx.seasonEndCheck(rows, null, null, 2, "2027-02-05"); })());
  check("no card for a season nobody picked", (() => { delete ectx.localStorage._s.ufc_season_end; return !ectx.seasonEndCheck(rows, null, null, 2, "2027-03-10"); })());
}

// Wiring.
{
  check("Season is the default tab", /localStorage\.getItem\("ufc_lb_mode"\)\|\|"season"/.test(html) && /data-lbmode="season"/.test(html));
  check("the Season tab comes before This Event", html.indexOf('data-lbmode="season"') < html.indexOf('data-lbmode="current"'));
  const lb = html.slice(html.indexOf("function loadLeaderboard("));
  check("the board scores only the season's rows", /_scoreRows=_season\?seasonRows\(_boardRows,_season\):_boardRows/.test(lb) && /boardStandings\(_scoreRows,/.test(lb));
  check("room bingo counts inside the season", /roomBingoApply\(sorted,_boardRows,_room,_bgRuleLb,[^)]*\{start:_season\.start,end:_season\.end\}/.test(lb));
  check("the belt still replays every row", !/computeBeltLineage\([^)]*seasonRows/.test(html));
  check("paged back, the live view still reads tonight's season", /_liveSorted=boardStandings\(seasonRows\(_boardRows,_ls\)/.test(lb) && /_fnPicksByFight=_fnIndexPicks\(_liveSorted\)/.test(lb) && (lb.match(/_lbSorted=_liveSorted/g) || []).length === 2 && !/_lbSorted=sorted/.test(lb.slice(0, lb.indexOf("\nfunction ", 10))));
  check("trash talk never asks for a season", /lbMode==="season"\?"all":lbMode/.test(html));
  check("the room's length is read from the rooms table", /season_months,room_members\(user_id\)/.test(html) && /season_months:seasonMonths\(r\)/.test(html));
  check("the host's picker calls set_room_season_months", /_roomRpc\("set_room_season_months",\{p_room:id,p_months:months\}\)/.test(html) && /aria-label","Season length"/.test(html));
  check("the database takes only the lengths the app offers", /season_months in \(1,\s*2,\s*3,\s*4,\s*6,\s*12\)/.test(MIG) && /\[1,2,3,4,6,12\]/.test(blk));
}

if (failures) { console.error(`\ncheck:seasons: ${failures} failing`); process.exit(1); }
console.log("\ncheck:seasons: ok");
