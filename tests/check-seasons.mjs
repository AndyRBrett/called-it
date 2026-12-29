// check:seasons — 2027 leaderboard seasons (`// seasons:start … :end`).
//
// Guards: how a card date maps to its season (2-month default, every length a
// host can pick, month ends and leap years, 2026 as its own year-long season),
// paging back and forth, a season's own rows, when a season counts as over,
// champions (ties share, nobody at 0 points), the running season's race line, your season's recap, the hall's season awards, the Share card's season line, TV mode's season panel, the season race chart, your season rival, the Hall of Champions, the once-per-phone season-end
// card, 2027's season art (badges, the Hall's trophy, Season 1's TV intro), a room's plan (a new length never re-cuts a finished season), where a
// host's change starts, and the wiring: Season is the default tab, only the season's rows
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
check("the season bar keeps its own classes (.lb-season is the seasonal theme's mascot)", /className="lb-szn"/.test(blk) && !/"lb-season[-"]/.test(blk));

const store = {};
const localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
const ctx = vm.createContext({ console: { log() {}, warn() {}, error: console.error }, Object, Array, String, Math, Number, JSON, Date, isNaN, parseInt, isFinite, localStorage, USER_ID: "" });
vm.runInContext(SCORING, ctx);
vm.runInContext(blk, ctx);
const S = (d, m) => ctx.seasonOf(d, m);
const pick = (s) => s && { id: s.id, start: s.start, end: s.end, label: s.label, short: s.short };

// A card leaves EVENTS after a month and scores from the archive from then on.
// The same picks have to be worth the same, or a finished season's totals (and
// its champion) would move.
{
  const D = "2027-01-16", row = (user_id, pick, method = "", confidence = 0) => ({ user_id, nickname: user_id, promotion: "ufc", event_date: D, event_name: "Card", f1: "Ana Ruiz", f2: "Bea Cole", pick, method, confidence });
  const rows = [row("dog", "Ana Ruiz", "KO/TKO", 1), row("fav", "Bea Cole")], odds = { f1: 260, f2: -320 };
  const total = () => ctx.boardStandings(rows, {}).map((u) => u.user_id + " " + ctx.userPts(u)).sort().join("|");
  const belt = () => { const x = ctx.computeBeltLineage(rows); return x && x.reigns && x.reigns.map((r) => r.name).join(); };
  vm.runInContext(`var RESULTS_ARCHIVE = {}, EVENTS = [], lbScope = "all", MAIN_CARD_BOUTS = 5, DAY_MS = 864e5, FIGHTER_ALIASES = {};`, ctx);
  ctx.EVENTS = [{ id: "x", date: D, name: "Card", fights: [{ f1: { n: "Ana Ruiz" }, f2: { n: "Bea Cole" }, odds, winner: "Ana Ruiz", method: "KO/TKO", state: "post", lbl: "Main Event" }] }];
  const live = total(), liveBelt = belt();
  ctx.EVENTS = []; ctx.RESULTS_ARCHIVE = { [D]: { name: "Card", fights: [{ f1: "Ana Ruiz", f2: "Bea Cole", winner: "Ana Ruiz", method: "KO/TKO", lbl: "Main Event", odds }] } };
  check("a card is worth the same once it moves to the archive, underdog bonus included", total() === live && /^dog [3-9]/.test(live), live + " / " + total());
  check("...on the belt's scorer too", belt() === liveBelt && ctx.pickPts(rows[0], ctx._findFightResult(D, "Bea Cole", "Ana Ruiz")) === Number(live.split("|")[0].split(" ")[1]));
}

// Which season a card date is in.
{
  check("Dec 2026 is the 2026 season", JSON.stringify(pick(S("2026-12-12", 2))) === JSON.stringify({ id: "2026", start: "2026-01-01", end: "2026-12-31", label: "2026 season", short: "2026" }));
  check("2026 is one season whatever the length", S("2026-03-01", 1).id === "2026" && S("2026-03-01", 6).id === "2026");
  const s1 = S("2027-01-01", 2);
  check("Jan 1 2027 starts Season 1", s1.id === "2027-01-01_2m" && s1.start === "2027-01-01" && s1.end === "2027-02-28" && s1.label === "Season 1 · Jan–Feb 2027" && s1.short === "S1 2027");
  check("Feb 28 2027 is still Season 1", S("2027-02-28", 2).id === "2027-01-01_2m");
  check("Mar 1 2027 is Season 2", S("2027-03-01", 2).id === "2027-03-01_2m" && S("2027-03-01", 2).end === "2027-04-30");
  check("Dec 2027 is Season 6", S("2027-12-31", 2).id === "2027-11-01_2m" && S("2027-12-31", 2).label === "Season 6 · Nov–Dec 2027");
  check("a leap year's February ends on the 29th", S("2028-02-10", 2).end === "2028-02-29" && S("2028-02-10", 1).end === "2028-02-29");
  check("1-month seasons", S("2027-07-04", 1).id === "2027-07-01_1m" && S("2027-07-04", 1).label === "Season 7 · Jul 2027" && S("2027-07-04", 1).end === "2027-07-31");
  check("3-month seasons", S("2027-07-04", 3).id === "2027-07-01_3m" && S("2027-07-04", 3).label === "Season 3 · Jul–Sep 2027" && S("2027-07-04", 3).start === "2027-07-01" && S("2027-07-04", 3).end === "2027-09-30");
  check("4- and 6-month seasons", S("2027-05-01", 4).id === "2027-05-01_4m" && S("2027-12-01", 6).id === "2027-07-01_6m" && S("2027-12-01", 6).short === "S2 2027" && S("2027-12-01", 6).end === "2027-12-31");
  check("a 12-month season is the year", S("2027-08-08", 12).id === "2027" && S("2027-08-08", 12).label === "2027 season");
  check("an unknown length falls back to 2 months", S("2027-03-01", 5).id === "2027-03-01_2m" && S("2027-03-01", null).id === "2027-03-01_2m");
  check("a bad date has no season", S("", 2) === null && S("soon", 2) === null);
  check("room length: valid kept, else 2", ctx.seasonMonths({ season_months: 3 }) === 3 && ctx.seasonMonths({ season_months: 5 }) === 2 && ctx.seasonMonths(null) === 2);
}

// A room's plan: a new length never re-cuts a finished season.
{
  const P = (cuts, m) => ctx.seasonPlan({ season_months: m, season_cuts: cuts });
  check("no cuts: one plan from 2027 at the room's length", JSON.stringify(P([], 3)) === JSON.stringify([{ from: "2027-01-01", months: 3 }]) && JSON.stringify(ctx.seasonPlan(null)) === JSON.stringify([{ from: "2027-01-01", months: 2 }]));
  check("cuts are sorted, bad ones dropped, a repeated month keeps the last", JSON.stringify(P([{ from: "2027-05-01", months: 1 }, { from: "2027-03-15", months: 3 }, { from: "2027-01-01", months: 5 }, { from: "2027-05-01", months: 3 }, "x"], 2)) === JSON.stringify([{ from: "2027-01-01", months: 2 }, { from: "2027-05-01", months: 3 }]));
  check("the plan always starts in 2027", P([{ from: "2027-03-01", months: 1 }], 2)[0].from === "2027-01-01" && P([{ from: "2026-01-01", months: 1 }], 4).length === 1);
  check("the length now is the newest cut's", ctx.seasonMonths({ season_months: 2, season_cuts: [{ from: "2027-01-01", months: 2 }, { from: "2027-05-01", months: 6 }] }) === 6);
  const plan = P([{ from: "2027-01-01", months: 2 }, { from: "2027-05-01", months: 3 }], 3);
  check("finished seasons keep their dates and ids", S("2027-02-10", plan).id === "2027-01-01_2m" && S("2027-04-10", plan).id === "2027-03-01_2m" && S("2027-04-10", plan).label === "Season 2 · Mar–Apr 2027");
  check("the new length runs from its cut", S("2027-06-10", plan).id === "2027-05-01_3m" && S("2027-06-10", plan).label === "Season 3 · May–Jul 2027" && S("2027-11-30", plan).id === "2027-11-01_3m");
  check("and across the year", S("2028-01-05", plan).id === "2027-11-01_3m" && S("2028-01-05", plan).label === "Season 5 · Nov 2027–Jan 2028" && S("2028-02-05", plan).short === "S1 2028");
  check("paging steps over the cut", ctx.seasonBefore(S("2027-05-02", plan), plan).id === "2027-03-01_2m" && ctx.seasonAfter(S("2027-04-02", plan), plan).id === "2027-05-01_3m");
  const short = P([{ from: "2027-01-01", months: 6 }, { from: "2027-04-01", months: 1 }], 6);
  check("a cut inside a season cuts it short", S("2027-02-01", short).end === "2027-03-31" && S("2027-02-01", short).months === 3 && S("2027-04-09", short).label === "Season 2 · Apr 2027");
  check("a year-long season under a plan is still the year", S("2028-06-01", P([{ from: "2027-01-01", months: 2 }, { from: "2028-01-01", months: 12 }], 12)).id === "2028");
}

// Where a host's new length starts (the database checks the same thing).
{
  const src = html.slice(html.indexOf("function seasonChangeFrom("));
  vm.runInContext(src.slice(0, src.indexOf("\nfunction ", 10)), ctx);
  const room = (cuts, m = 2) => ({ season_months: m, season_cuts: cuts });
  check("before 2027 it starts with Season 1", ctx.seasonChangeFrom(room([]), "2026-12-14", 1) === "2027-01-01" && ctx.seasonChangeFrom(room([]), "2026-12-14", 6) === "2027-01-01");
  check("with the running season when it still takes in today", ctx.seasonChangeFrom(room([]), "2027-04-10", 3) === "2027-03-01" && ctx.seasonChangeFrom(room([]), "2027-03-10", 1) === "2027-03-01");
  check("else with the next season", ctx.seasonChangeFrom(room([]), "2027-04-10", 1) === "2027-05-01");
  const pend = room([{ from: "2027-01-01", months: 2 }, { from: "2027-05-01", months: 1 }], 1);
  check("a later change still waiting doesn't move the running season", ctx.seasonChangeFrom(pend, "2027-03-20", 3) === "2027-03-01" && ctx.seasonChangeFrom(pend, "2027-04-20", 1) === "2027-05-01");
}

// Paging.
{
  const s1 = S("2027-01-15", 2);
  check("before Season 1 2027 is the 2026 season", ctx.seasonBefore(s1, 2).id === "2026");
  check("before 2026 is 2025", ctx.seasonBefore(S("2026-05-05", 2), 2).id === "2025");
  check("after 2026 is Season 1 2027", ctx.seasonAfter(S("2026-12-31", 2), 2).id === "2027-01-01_2m");
  check("after Season 6 is next year's Season 1", ctx.seasonAfter(S("2027-12-01", 2), 2).id === "2028-01-01_2m" && ctx.seasonAfter(S("2027-12-01", 2), 2).label === "Season 1 · Jan–Feb 2028");
  check("before a 1-month March is February", ctx.seasonBefore(S("2027-03-09", 1), 1).id === "2027-02-01_1m");
}

// A season's own rows.
{
  const rows = [{ event_date: "2026-12-12" }, { event_date: "2027-01-10" }, { event_date: "2027-02-28" }, { event_date: "2027-03-01" }];
  const r = ctx.seasonRows(rows, S("2027-01-10", 2));
  check("only the season's cards", r.length === 2 && r[0].event_date === "2027-01-10" && r[1].event_date === "2027-02-28");
  check("no season keeps every row", ctx.seasonRows(rows, null).length === 4);
  const rng = ctx.seasonRange(rows, 2, "2027-03-05");
  check("the range runs from the first pick's season to now", rng.first.id === "2026" && rng.now.id === "2027-03-01_2m");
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
  check("an older pending card remains a blocker past the season boundary", !ctx.seasonFinal(y26, "2026-12-13", [open("2026-12-01"), done("2026-12-12")]) && !ctx.seasonFinal(y26, "2027-01-01", [open("2026-12-01"), done("2026-12-12")]));
  const s1 = S("2027-02-28", 2);
  check("a 2027 season cannot close early on a partial calendar", !ctx.seasonFinal(s1, "2027-02-20", [done("2027-02-16")]));
  check("a pending Feb 28 card blocks the March 1 rollover crown", !ctx.seasonFinal(s1, "2027-03-01", [done("2027-02-04"), open("2027-02-28")]));
  check("a pick on a missing card is not proof of a settled result", !ctx.seasonFinal(s1, "2027-03-01", [done("2027-02-04")], [{event_date:"2027-02-28"}]));
  check("rollover crowns once the result arrives, including a draw or no contest", ctx.seasonFinal(s1, "2027-03-02", [done("2027-02-04"), {date:"2027-02-28",fights:[{state:"post",winner:""}]}]));
  const old="2027-01-03";
  ctx.RESULTS_ARCHIVE = {[old]:{fights:[{winner:"A"}],bingo:[{winner:"A"},{state:"pre"}]}};
  check("a settled archive winner does not hide another unfinished bout", !ctx.seasonFinal(s1,"2027-03-02",[done("2027-02-28")],[{event_date:old}]));
  check("a newer settled live card supersedes a stale archive", ctx.seasonFinal(s1,"2027-03-02",[done(old),done("2027-02-28")],[{event_date:old}]));
  ctx.RESULTS_ARCHIVE[old].bingo[1].state="post";
  check("a settled archived card stays settled after leaving the live feed", ctx.seasonFinal(s1,"2027-03-02",[done("2027-02-28")],[{event_date:old}]));
  delete ctx.RESULTS_ARCHIVE;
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
  // The board row's line under a name: every part in points, adding up to the score.
  const row = u("A", 22, { decided: 26, methods: 5, dogPts: 1.5, lockPts: 4 }), parts = ctx.lbPointParts(row);
  check("a board row's parts are in points and add up to the score beside them", parts.join("|") === "22 of 26 right|+2.5 method|+1.5 underdog|+4 lock" &&
    parts.slice(1).reduce((n, t) => n + parseFloat(t), 22) === ctx.userPts(row) && ctx.lbPointParts(u("B", 3, { decided: 9, lockPts: -2 })).join("|") === "3 of 9 right|\u22122 lock");
  const lines = ctx.seasonEndLines([u("A", 9, { methods: 2 }), u("B", 7)], [u("A", 9, { methods: 2 })], "B");
  const t3 = { a: 3 };
  const rep = ctx.seasonEndLines([u("A", 9), u("B", 7)], [u("A", 9)], "B", t3);
  check("a repeat champion's card says which title it is", rep[0][0] === "🏆 Titles on this board" && rep[0][1] === 3 && ctx.seasonChampName(u("A", 9), t3) === "A (Title #3)");
  check("a first title stays plain", ctx.seasonChampName(u("B", 7), t3) === "B" && ctx.seasonChampName(u("A", 9), { a: 1 }) === "A" && ctx.seasonEndLines([u("A", 9)], [u("A", 9)], "A", { a: 1 })[0][0] === "Correct picks");
  check("the card lists picks, methods and where you finished", lines.length === 3 && lines[0][1] === 9 && lines[1][0] === "Methods called" && lines[2][0] === "You finished #2" && lines[2][1] === 7);
}

// The race line on the running season's bar.
{
  const u = (nickname, correct, isMe = false) => ({ nickname, user_id: nickname, correct, methods: 0, fotn: 0, isMe });
  const s1 = S("2027-01-15", 2);
  const evs = [{ date: "2027-01-10", fights: [{ winner: "A" }] }, { date: "2027-01-24", fights: [{ winner: "" }] }, { date: "2027-02-14", fights: [{ winner: "" }] }, { date: "2027-03-07", fights: [{ winner: "" }] }];
  const R = (sorted, today = "2027-01-15") => ctx.seasonRaceText(s1, sorted, today, evs);
  check("chasing: your place, the gap and the cards left", R([u("A", 9), u("B", 6), u("C", 5, true)]) === "You're #3, 4 pts back · 2 cards left");
  check("leading: your margin over #2", R([u("C", 9, true), u("A", 8), u("B", 2)]) === "You lead by 1 pt · 2 cards left");
  check("level at the top", R([u("A", 7), u("C", 7, true)]) === "You're tied for the lead · 2 cards left");
  check("a card being fought today still counts, a decided one doesn't", R([u("A", 1)], "2027-01-24") === "2 cards left" && R([u("A", 1)], "2027-02-14") === "2 cards left");
  check("an older unresolved card stays in the race count", R([u("A",1)],"2027-02-20")==="2 cards left");
  check("a card that ran past midnight ET still counts the next day", R([u("A", 1)], "2027-01-25") === "2 cards left");
  check("everyone on 0: just the cards left", R([u("A", 0), u("C", 0, true)]) === "2 cards left");
  check("nothing left and not on the board: no line", ctx.seasonRaceText(s1,[u("A",3)],"2027-02-20",[]) === "");
  check("the bar shows it only for the running season", /if\(!fin&&season\.id===sNow\.id\)\{\s*var race=seasonRaceText\(/.test(blk));
}

// Your season: where you finished, your best night and your biggest upset.
{
  const lines = { "2027-01-10|Dog": 250, "2027-01-10|Fav": -300, "2027-02-14|Longshot": 400, "2027-02-14|Mild": 120 };
  ctx._wrLine = (d, f1, f2, pick) => (d + "|" + pick in lines ? lines[d + "|" + pick] : null);
  const pk = (evDate, evName, pick, result, extra = {}) => ({ evDate, evName, f1: pick, f2: "Opp", pick, result, methodCorrect: false, dogPts: 0, lockPts: 0, ...extra });
  const me = { nickname: "Me", user_id: "me", correct: 4, methods: 1, fotn: 0, picks: [
    pk("2027-01-10", "UFC 310: A vs. B", "Dog", true, { methodCorrect: true, dogPts: 1 }),
    pk("2027-01-10", "UFC 310: A vs. B", "Fav", true),
    pk("2027-02-14", "UFC Fight Night: Cole vs. Diaz", "Longshot", false),
    pk("2027-02-14", "UFC Fight Night: Cole vs. Diaz", "Mild", true),
    pk("2027-02-14", "UFC Fight Night: Cole vs. Diaz", "Late", null),
  ] };
  const sorted = [{ nickname: "A", user_id: "a", correct: 9, methods: 0, fotn: 0, picks: [] }, me];
  const r = ctx.seasonMine(sorted, "me");
  check("your finish on the board", r.rank === 2 && r.of === 2 && r.pts === 4.5);
  check("best night is the card that scored you most", r.best.date === "2027-01-10" && r.best.pts === 3.5 && ctx.seasonCardName(r.best) === "UFC 310");
  check("biggest upset is the longest-priced winner you called (a loss doesn't count)", r.upset.pick === "Dog" && r.upset.line === 250);
  check("a Fight Night goes by its headliners", ctx.seasonCardName({ name: "UFC Fight Night: Cole vs. Diaz" }) === "Cole vs. Diaz");
  check("the bar line", ctx.seasonMineText(r) === "Your season: #2 of 2 · best night UFC 310 (3.5 pts) · biggest upset Dog +250");
  check("not on the board: nothing", ctx.seasonMine(sorted, "x") === null && ctx.seasonMineText(null) === "" && ctx.seasonMine(sorted, "") === null);
  const lvl = [{ nickname: "A", user_id: "a", correct: 5, methods: 0, fotn: 0, picks: [] }, { nickname: "Me", user_id: "me", correct: 5, methods: 0, fotn: 0, picks: [] }, { nickname: "C", user_id: "c", correct: 2, methods: 0, fotn: 0, picks: [] }];
  check("level on points shares the place, like the board", ctx.seasonMineText(ctx.seasonMine(lvl, "me")) === "Your season: T1 of 3" && ctx.seasonMineText(ctx.seasonMine(lvl, "c")) === "Your season: #3 of 3");
  check("the season-end card ranks you the same way", ctx.seasonEndLines([lvl[0], lvl[2], { nickname: "Me", user_id: "me", correct: 2, methods: 0, fotn: 0, picks: [] }], [lvl[0]], "me").some((l) => l[0] === "You finished T2" && l[1] === 2));
  const bare = ctx.seasonMine([{ nickname: "Me", user_id: "me", correct: 0, methods: 0, fotn: 0, picks: [pk("2027-01-10", "UFC 310", "Fav", false)] }], "me");
  check("no points and no upset: just where you finished", bare.best === null && bare.upset === null && ctx.seasonMineText(bare) === "Your season: #1 of 1");
  const card = ctx.seasonEndLines(sorted, [sorted[0]], "me");
  check("the season-end card adds your best night and biggest upset", card.some((l) => l[0] === "Your best night · UFC 310" && l[1] === "3.5 pts") && card.some((l) => l[0] === "Your biggest upset · Dog" && l[1] === "+250"));
  check("the bar shows it on a finished season", /if\(fin\)\{\s*var mt=seasonMineText\(seasonMine\(sorted,/.test(blk));
  delete ctx._wrLine;
}

// Season awards in the hall.
{
  const lines = { "2027-01-10|Dog": 250, "2027-02-14|Longshot": 400 };
  ctx._wrLine = (d, f1, f2, pick) => (d + "|" + pick in lines ? lines[d + "|" + pick] : null);
  const pk = (evDate, evName, pick, result, extra = {}) => ({ evDate, evName, f1: pick, f2: "Opp", pick, result, methodCorrect: false, dogPts: 0, lockPts: 0, ...extra });
  const many = (n, ok, d = "2027-01-24", nm = "UFC 311") => Array.from({ length: n }, (_, i) => pk(d, nm, "F" + i, i < ok));
  const A = { nickname: "Ann", user_id: "a", correct: 6, methods: 0, fotn: 0, picks: [...many(8, 6), pk("2027-01-10", "UFC 310", "Dog", true, { dogPts: 1 })] };
  const B = { nickname: "Bo", user_id: "b", correct: 3, methods: 0, fotn: 0, picks: [pk("2027-02-14", "UFC Fight Night: Cole vs. Diaz", "Longshot", true, { dogPts: 2 }), ...many(3, 2, "2027-02-14", "UFC Fight Night: Cole vs. Diaz")] };
  const C = { nickname: "Cy", user_id: "c", correct: 0, methods: 0, fotn: 0, picks: many(6, 0) };
  const aw = ctx.seasonAwards([A, B, C]);
  check("best night, biggest upset and sharpest", aw.length === 3 && aw[0] === "🔥 Best night: Ann (UFC 311, 6 pts)" && aw[1] === "💣 Biggest upset: Bo (Longshot +400)" && aw[2] === "🎯 Sharpest: Ann (78%)");
  check("sharpest needs enough decided picks", !ctx.seasonAwards([B]).some((l) => l.startsWith("🎯")));
  check("nobody right, no awards", ctx.seasonAwards([C]).length === 0 && ctx.seasonAwards([]).length === 0);
  const tie = ctx.seasonAwards([{ ...A, nickname: "Top", picks: many(5, 4) }, { ...A, nickname: "Low", picks: many(5, 4) }]);
  check("a tie goes to whoever stands higher", tie.every((l) => l.includes("Top")));
  const close = ctx.seasonAwards([{ ...A, nickname: "Big", picks: many(49, 39) }, { ...A, nickname: "Small", picks: many(5, 4) }]);
  check("sharpest compares exact rates, not rounded ones", close.some((l) => l === "🎯 Sharpest: Small (80%)"));
  check("the hall shows each season's awards", /x\.awards&&x\.awards\.length/.test(blk) && /awards:seasonAwards\(sorted\)/.test(blk));
  delete ctx._wrLine;
}

// The Share card's season line.
{
  const u = (nickname, correct) => ({ nickname, user_id: nickname, correct, methods: 0, fotn: 0, picks: [] });
  const s1 = S("2027-01-15", 2);
  const L = (sorted, me, fin = false) => ctx.seasonShareLine(s1, sorted, me, fin);
  check("chasing: place and gap", L([u("A", 9), u("B", 6), u("C", 5)], "C") === "Season 1 · Jan–Feb 2027 · #3 of 3 · 4 pts back");
  check("leading: margin over #2", L([u("C", 9), u("A", 8)], "C") === "Season 1 · Jan–Feb 2027 · #1 of 2 · leading by 1 pt");
  check("level at the top", L([u("A", 7), u("C", 7)], "C") === "Season 1 · Jan–Feb 2027 · T1 of 2 · tied for the lead");
  check("a finished season says where you finished", ctx.seasonShareLine(S("2026-12-01", 2), [u("A", 9), u("C", 5)], "C", true) === "2026 season · finished #2 of 2");
  check("nobody scored yet, or you're not on the board: no line", L([u("A", 0), u("C", 0)], "C") === "" && L([u("A", 3)], "C") === "" && ctx.seasonShareText(null, "2027-01-15", "C") === "" && ctx.seasonShareText([], "2027-01-15", "C") === "");
  check("the Share card reads the All friends board, never a room's", /seasonShareLine\(s,boardStandings\(sr,\{\}\),me,/.test(blk) && /var plan=seasonPlan\(null\)/.test(blk));
  check("the Share card and Copy text both carry it", /buildShareImage\(ev,st\)/.test(html) && /if\(st\)lines\.push\("🏁 "\+st\)/.test(html));
}

// Between seasons: the finished season's bar points at the next one.
{
  const y26 = S("2026-12-14", 2);
  const evs = [{ date: "2026-12-12", name: "UFC 334" }, { date: "2027-01-24", name: "UFC 324: Gaethje vs. Pimblett" }, { date: "2027-01-10", name: "UFC Fight Night: Cole vs. Diaz" }, { date: "2027-03-07", name: "UFC 326" }];
  const K = (today, plan = 2, e = evs) => ctx.seasonKickoffText(y26, plan, today, e);
  check("counts down to Season 1 with its first card", K("2026-12-14") === "Up next: Season 1 · Jan–Feb 2027, from Jan 1 (in 18 days). Everyone starts at 0. First card: Cole vs. Diaz · Jan 10.");
  check("tomorrow and today", K("2026-12-31").includes("(tomorrow)") && ctx.seasonKickoffText(y26, 2, "2027-01-01", evs).includes("(today)"));
  check("no card on the schedule yet: no first card", K("2026-12-14", 2, []) === "Up next: Season 1 · Jan–Feb 2027, from Jan 1 (in 18 days). Everyone starts at 0.");
  check("the room's plan sets the next season", K("2026-12-14", 3).startsWith("Up next: Season 1 · Jan–Mar 2027"));
  check("a season already started gets no countdown", ctx.seasonKickoffText(y26, 2, "2027-01-05", evs) === "");
  check("the bar shows it only on the running season once it's final", /if\(fin&&season\.id===sNow\.id\)\{\s*var ko=seasonKickoffText\(/.test(blk));
}

// Once per phone and board.
{
  check("unseen to start", !ctx.seasonEndSeen("2026|all"));
  ctx.seasonEndMark("2026|all");
  check("seen once marked", ctx.seasonEndSeen("2026|all") && !ctx.seasonEndSeen("2026|room-1"));
  for (let i = 0; i < 60; i++) ctx.seasonEndMark("k" + i);
  check("the record keeps at most 40 boards", Object.keys(JSON.parse(store.ufc_season_shown)).length === 40);
  store.ufc_season_shown = "{broken";
  check("a broken record reads as unseen", !ctx.seasonEndSeen("2026|all"));
}

// The season-end check: which season, once, and only with a champion.
{
  const shown = [];
  const ectx = vm.createContext({ spHeld: () => [], console: { log() {}, warn() {}, error: console.error }, Object, Array, String, Math, Number, JSON, Date, isNaN, parseInt, isFinite,
    localStorage: { _s: {}, getItem(k) { return k in this._s ? this._s[k] : null; }, setItem(k, v) { this._s[k] = String(v); } },
    USER_ID: "B", RV_SHOW_MS: 3000, setTimeout,
    document: { getElementById: () => ({ hidden: true }) },
    EVENTS: [{ date: "2026-12-12", fights: [{ winner: "A" }] }] });
  vm.runInContext(SCORING, ectx);
  // Score a row per correct pick, so the test reads the season's rows only.
  vm.runInContext("boardStandings=function(rows){var m=Object.create(null),out=[];rows.forEach(function(p){if(!m[p.user_id]){m[p.user_id]={nickname:p.user_id,user_id:p.user_id,correct:0,methods:0,fotn:0};out.push(m[p.user_id]);}m[p.user_id].correct++;});return out.sort(function(a,b){return b.correct-a.correct;});};", ectx);
  vm.runInContext(blk, ectx);
  vm.runInContext("seasonEndShow=function(s,sorted,champs,board,me,titles){__shown.push([s.id,champs.map(function(u){return u.nickname;}).join('+'),board,me,JSON.stringify(titles)]);return true;};", Object.assign(ectx, { __shown: shown }));
  const rows = [{ user_id: "A", event_date: "2026-11-01" }, { user_id: "A", event_date: "2026-12-12" }, { user_id: "B", event_date: "2026-12-12" },
    { user_id: "B", event_date: "2025-12-06" }, { user_id: "B", event_date: "2025-11-06" }, { user_id: "B", event_date: "2025-10-06" }];
  check("the 2026 season ends the night its last card finishes", ectx.seasonEndCheck(rows, null, null, 2, "2026-12-13") && shown.length === 1 && shown[0][0] === "2026" && shown[0][1] === "A" && shown[0][2] === "All friends");
  check("the card counts the board's titles up to that season", shown[0][4] === JSON.stringify({ a: 1, b: 1 }));
  check("and only once on this phone", !ectx.seasonEndCheck(rows, null, null, 2, "2026-12-14") && shown.length === 1);
  check("a room gets its own card", ectx.seasonEndCheck(rows, { id: "room-1", name: "Crew", members: ["A", "B"] }, null, 2, "2026-12-20") && shown[1][2] === "Crew");
  check("Season 1 2027 looks back at 2026 within 30 days", (() => { delete ectx.localStorage._s.ufc_season_shown; return ectx.seasonEndCheck(rows, null, null, 2, "2027-01-20") && shown[2][0] === "2026"; })());
  check("but not after 30 days", (() => { delete ectx.localStorage._s.ufc_season_shown; return !ectx.seasonEndCheck(rows, null, null, 2, "2027-02-05"); })());
  check("no card for a season nobody picked", (() => { delete ectx.localStorage._s.ufc_season_shown; return !ectx.seasonEndCheck(rows, null, null, 2, "2027-03-10"); })());
  const rollover=[{user_id:"A",event_date:"2027-01-10"},{user_id:"A",event_date:"2027-02-28"}];
  ectx.EVENTS=[{date:"2027-01-10",fights:[{winner:"A"}]},{date:"2027-02-28",fights:[{winner:""}]}];
  const before=shown.length;
  const H=()=>ectx.seasonHistory(rollover,2,"2027-03-01",rr=>ectx.boardStandings(rr),ectx.EVENTS,"A");
  check("an unfinished season enters neither the reveal nor the Hall",!ectx.seasonEndCheck(rollover,null,null,2,"2027-03-01")&&H().length===0&&shown.length===before&&!ectx.seasonEndSeen("2027-01-01_2m|all"));
  ectx.EVENTS[1].fights[0].winner="A";
  check("the same result settles the Hall and releases the reveal exactly once",ectx.seasonEndCheck(rollover,null,null,2,"2027-03-01")&&H()[0].champs[0].nickname==="A"&&shown.length===before+1&&!ectx.seasonEndCheck(rollover,null,null,2,"2027-03-02"));

}

// The Hall of Champions.
{
  const score = (sr) => {
    const m = Object.create(null), out = [];
    sr.forEach((p) => { if (!m[p.user_id]) { m[p.user_id] = { nickname: p.user_id, user_id: p.user_id, correct: 0, methods: 0, fotn: 0 }; out.push(m[p.user_id]); } m[p.user_id].correct += p.w || 0; });
    return out.sort((a, b) => b.correct - a.correct);
  };
  const r = (u, d, w) => ({ user_id: u, event_date: d, w });
  const rows = [r("A", "2026-06-01", 5), r("B", "2026-06-01", 3), r("C", "2026-06-01", 3),
    r("A", "2027-01-10", 2), r("B", "2027-01-10", 4),
    r("A", "2027-03-07", 3), r("B", "2027-03-07", 3),
    r("A", "2027-05-02", 9)];
  const evs = [{ date: "2027-05-02", fights: [{ winner: "" }] }, { date: "2027-03-07", fights: [{ winner: "A" }] }, { date: "2027-01-10", fights: [{ winner: "A" }] }];
  const h = ctx.seasonHistory(rows, 2, "2027-05-10", score, evs, "C");
  check("the hall lists finished seasons, newest first, and skips the running one", h.map((x) => x.season.id).join() === "2027-03-01_2m,2027-01-01_2m,2026");
  check("a shared title lists both champions", h[0].champs.map((u) => u.nickname).join() === "A,B" && h[0].pts === 3 && !h[0].runnerUp);
  check("the runner-up is the next score down", h[1].champs[0].nickname === "B" && h[1].runnerUp.nickname === "A" && h[2].runnerUp.nickname === "B");
  check("where you finished, and nothing in seasons you sat out", h[2].mine === 3 && h[0].mine === 0 && h[2].players === 3);
  const t = ctx.seasonTitles(h);
  check("most titles first, a tie going to the latest winner", t.map((x) => x.nickname + x.titles).join() === "A2,B2");
  const neg = ctx.seasonHistory([r("A", "2027-01-10", 2), r("B", "2027-01-10", 0)], 2, "2027-05-10", score, evs, "B");
  check("a runner-up on 0 points still counts", neg[0].runnerUp && neg[0].runnerUp.nickname === "B" && neg[0].mine === 2);
  const two = [{ season: {}, champs: [{ user_id: "u1", nickname: "Sam" }] }, { season: {}, champs: [{ user_id: "u2", nickname: "sam" }] }, { season: {}, champs: [{ user_id: "u3", nickname: "Kim" }] }];
  check("a player who won under two ids is one title holder", ctx.seasonTitles(two).map((x) => x.key + x.titles).join() === "sam2,kim1");
  check("nobody picked: an empty hall", ctx.seasonHistory([], 2, "2027-05-10", score, evs, "A").length === 0);
  check("a 0-point season crowns nobody", ctx.seasonHistory([r("A", "2027-01-10", 0)], 2, "2027-05-10", score, evs, "A").length === 0);
  const plan = ctx.seasonPlan({ season_cuts: [{ from: "2027-01-01", months: 2 }, { from: "2027-03-01", months: 1 }] });
  check("the hall follows the room's plan", ctx.seasonHistory(rows, plan, "2027-05-10", score, evs, "").map((x) => x.season.id).join() === "2027-03-01_1m,2027-01-01_2m,2026");
}

// TV mode's season panel.
{
  const tctx = vm.createContext({ console: { log() {}, warn() {}, error: console.error }, Object, Array, String, Math, Number, JSON, Date, isNaN, parseInt, isFinite, USER_ID: "" });
  vm.runInContext(SCORING, tctx);
  // One point per row, so the test reads which rows each board scores.
  vm.runInContext("boardStandings=function(rows,o){var m=Object.create(null),out=[];rows.forEach(function(p){if(o&&o.users&&o.users.indexOf(p.user_id)<0)return;if(!m[p.user_id]){m[p.user_id]={nickname:'N'+p.user_id,user_id:p.user_id,correct:0,methods:0,fotn:0};out.push(m[p.user_id]);}m[p.user_id].correct++;});return out.map(function(u,i){return {u:u,i:i};}).sort(function(a,b){return b.u.correct-a.u.correct||a.i-b.i;}).map(function(x){return x.u;});};", tctx);
  vm.runInContext(blk, tctx);
  const r = (u, d, n = 1) => Array.from({ length: n }, () => ({ user_id: u, event_date: d }));
  // Before tonight (Feb 7): A 3, B 2, C 1. Tonight: C 3, B 1. Now C 4, A 3, B 3.
  const rows = [...r("A", "2027-01-10", 3), ...r("B", "2027-01-10", 2), ...r("C", "2027-01-24", 1), ...r("C", "2027-02-07", 3), ...r("B", "2027-02-07", 1),
    ...r("A", "2026-12-12", 9), ...r("D", "2027-01-10", 1)];
  const evs = [{ date: "2027-01-10", fights: [{ winner: "A" }] }, { date: "2027-01-24", fights: [{ winner: "C" }] }, { date: "2027-02-07", fights: [{}] }, { date: "2027-02-21", fights: [{}] }, { date: "2027-03-07", fights: [{}] }];
  const t = tctx.seasonTvRows(rows, null, null, "2027-02-07", "D", 3, "2027-02-07", evs);
  check("the season tonight's card counts toward", t && t.season.label === "Season 1 · Jan–Feb 2027" && t.of === 4);
  check("only the season's rows, ranked like the board (ties share)", t.rows.map((x) => x.nickname + (x.tied ? "=T" : "=") + x.rank + ":" + x.pts).join() === "NC=1:4,NA=T2:3,NB=T2:3");
  check("arrows against the standings before tonight", t.rows.map((x) => x.move).join() === "2,-1,0" && tctx.seasonTvMove(2) === "▲2" && tctx.seasonTvMove(-1) === "▼1" && tctx.seasonTvMove(0) === "");
  check("your own row under the top when you're lower", t.mine && t.mine.nickname === "ND" && t.mine.rank === 4 && t.mine.me && !t.rows.some((x) => x.me));
  check("cards left, and the season's last card", tctx.seasonTvFoot(t) === "Ends Feb 28 · 2 cards left" && t.last === false);
  const missing = tctx.seasonTvRows(rows, null, null, "2027-02-07", "D", 3, "2027-02-07", evs.slice(1));
  check("the TV and Season bar both count an older card with missing results",
    missing.left === 3 && tctx.seasonRaceText(t.season, [], "2027-02-07", evs.slice(1), rows) === "3 cards left");
  const last = tctx.seasonTvRows(rows, null, null, "2027-02-21", "", 3, "2027-02-21", evs);
  check("last scheduled TV card does not promise a championship before finalization", last.last === true && tctx.seasonTvFoot(last).startsWith("Last scheduled card · Season ends Feb 28") && !/title is decided/.test(tctx.seasonTvFoot(last)));
  const room = tctx.seasonTvRows(rows, { members: ["A", "B"], season_cuts: [{ from: "2027-01-01", months: 1 }] }, null, "2027-02-07", "", 5, "2027-02-07", evs);
  check("a room: its own members under its own plan", room.season.label === "Season 2 · Feb 2027" && room.rows.map((x) => x.nickname + x.rank).join() === "NB1" && room.rows[0].move === 0);
  const pre = tctx.seasonTvRows(rows, null, null, "2026-12-12", "", 5, "2026-12-12", evs);
  check("before 2027 the year is the season", pre.season.label === "2026 season" && pre.rows[0].nickname === "NA" && pre.rows[0].move === 0);
  check("nothing to show: no panel", tctx.seasonTvRows([], null, null, "2027-02-07", "", 5, "2027-02-07", evs) === null && tctx.seasonTvRows(null, null, null, "2027-02-07") === null && tctx.seasonTvRows(rows, null, null, "") === null);
  let applied = null;
  tctx.roomBingoApply = (st, rws, rm, rule, range) => { applied = applied || []; applied.push(range.start + ">" + range.end); return st; };
  tctx.seasonTvRows(rows, { members: ["A", "B", "C"] }, { line: 2 }, "2027-02-07", "", 5, "2027-02-07", evs);
  check("room bingo counts inside the season, and before tonight for the arrows", applied && applied.join() === "2027-01-01>2027-02-28,2027-01-01>2027-02-06");
  const tvb = html.slice(html.indexOf("// tv-mode:start"), html.indexOf("// tv-mode:end"));
  check("TV mode renders it, text only, live and on toggle", /function tvRenderSeason\(\)/.test(tvb) && /fnRenderRoomLead\(fnFights\[fnIdx\]\);\s*tvRenderSeason\(\);/.test(tvb) && /tvRenderSeason\(\);\}catch\(e\)\{console\.warn\("\[tv season\]"/.test(html) && !/innerHTML/.test(tvb));
  check("the panel sits after the stakes, outside the lead + stakes rule", /id="fnl-stakes"><\/div>\s*<section class="fnl-szn" id="fnl-szn"/.test(html));
}

// The season race chart.
{
  const rctx = vm.createContext({ console: { log() {}, warn() {}, error: console.error }, Object, Array, String, Math, Number, JSON, Date, isNaN, parseInt, isFinite, localStorage, USER_ID: "" });
  vm.runInContext(SCORING, rctx);
  vm.runInContext(blk, rctx);
  const score = (rr) => {
    const m = Object.create(null), out = [];
    rr.forEach((p) => { if (!m[p.user_id]) { m[p.user_id] = { nickname: "N" + p.user_id, user_id: p.user_id, correct: 0, methods: 0, fotn: 0 }; out.push(m[p.user_id]); } m[p.user_id].correct += p.n || 0; });
    return out;
  };
  const r = (u, d, n) => ({ user_id: u, event_date: d, n });
  const s = rctx.seasonOf("2027-01-10", 2);
  // Jan 10: A 3, B 1. Jan 24: B 4, A 0. Feb 7 (no points yet for anyone). Feb 21 is after today.
  const rows = [r("A", "2027-01-10", 3), r("B", "2027-01-10", 1), r("C", "2027-01-10", 0), r("D", "2027-01-10", 0), r("B", "2027-01-24", 4), r("A", "2027-01-24", 0),
    r("C", "2027-02-07", 0), r("A", "2027-02-21", 9), r("A", "2026-12-12", 9)];
  const sr = rctx.seasonRaceSeries(rows, s, score, "2027-02-10", 1, "C");
  check("one step per card up to today that moved the totals", sr && sr.dates.join() === "2027-01-10,2027-01-24");
  check("running totals per line, the board's top n plus your own", sr.lines.map((l) => l.nickname + ":" + l.pts.join("/") + (l.me ? "*" : "")).join() === "NB:1/5,NC:0/0*" && sr.max === 5);
  check("the leader and who has led the longest", rctx.seasonRaceSay(rctx.seasonRaceSeries(rows, s, score, "2027-02-10", 5, "")) === "NB leads with 5 pts after 2 cards");
  const tie = [r("A", "2027-01-10", 2), r("B", "2027-01-10", 1), r("A", "2027-01-24", 1), r("B", "2027-01-24", 1), r("A", "2027-02-07", 0), r("B", "2027-02-07", 1)];
  check("level at the top, and a lead held across cards", rctx.seasonRaceSay(rctx.seasonRaceSeries(tie, s, score, "2027-02-10", 5, "")) === "NA & NB are level on 3 pts after 3 cards · NA has led after 2 of them");
  const swap = [r("A", "2027-01-10", 2), r("B", "2027-01-10", 1), r("A", "2027-01-24", -1), r("B", "2027-01-24", 1)];
  const sw = rctx.seasonRaceSeries(swap, s, score, "2027-02-10", 5, "");
  check("a card that swaps the order without changing the sum is still a step", sw && sw.dates.join() === "2027-01-10,2027-01-24" && sw.lines.map((l) => l.nickname + ":" + l.pts.join("/")).join() === "NB:1/2,NA:2/1" && sw.min === 0);
  // X leads after the first two cards, then falls to the bottom; only A and B are drawn.
  const fall = [r("X", "2027-01-10", 5), r("A", "2027-01-10", 1), r("B", "2027-01-10", 0), r("X", "2027-01-24", 0), r("A", "2027-01-24", 1), r("B", "2027-01-24", 2),
    r("X", "2027-02-07", -5), r("A", "2027-02-07", 2), r("B", "2027-02-07", 0)];
  const fs = rctx.seasonRaceSeries(fall, s, score, "2027-02-10", 2, "");
  check("lead history comes from the whole board, not just the lines drawn", fs.lines.map((l) => l.nickname).join() === "NA,NB" && rctx.seasonRaceSay(fs) === "NA leads with 4 pts after 3 cards · NX has led after 2 of them");
  check("under two cards: no chart", rctx.seasonRaceSeries(rows, s, score, "2027-01-20", 5, "") === null && rctx.seasonRaceSeries([r("A", "2027-01-10", 0), r("A", "2027-01-24", 0)], s, score, "2027-02-10", 5, "") === null);
  check("no scorer or season: no chart", rctx.seasonRaceSeries(rows, null, score, "2027-02-10") === null && rctx.seasonRaceSeries(rows, s, null, "2027-02-10") === null);
  let ends = [];
  rctx.seasonRaceSeries(rows, s, (rr, end) => { ends.push(end); return score(rr); }, "2027-02-10", 5, "");
  check("each step is scored up to that card (room bingo's range)", ends.join() === "2027-01-10,2027-01-24,2027-02-07");
  check("the chart is built from SVG elements, never markup", /function seasonRaceEl\(sr\)/.test(blk) && /createElementNS\(NS,tag\)/.test(blk) && /localStorage\.setItem\(SEASON_RACE_KEY/.test(blk));
  const lbb = html.slice(html.indexOf("function loadLeaderboard("));
  check("the board draws it under the Season bar with its own scorer", /seasonRaceSeries\(_boardRows,_season,function\(rr,end\)\{\s*var st=boardStandings\(rr,roomScope\(\{date:null,mainCard:lbScope==="main"\}\)\);/.test(lbb) && /\{start:_season\.start,end:end\}/.test(lbb));
  check("reduced motion skips the draw-in", /@media \(prefers-reduced-motion:reduce\)\{\.lb-race-l\{animation:none/.test(html));
}

// Your season rival.
{
  const vctx = vm.createContext({ console: { log() {}, warn() {}, error: console.error }, Object, Array, String, Math, Number, JSON, Date, isNaN, parseInt, isFinite, localStorage, USER_ID: "" });
  vm.runInContext(SCORING, vctx);
  vm.runInContext(blk, vctx);
  const P = (d, f1, f2, pick, result, outcome) => ({ evDate: d, f1, f2, pick, result, outcome: outcome || null });
  const U = (id, correct, picks) => ({ user_id: id, nickname: "N" + id, correct, methods: 0, fotn: 0, picks });
  const board = [
    U("A", 5, [P("2027-01-10", "Jon Jones", "Tom Aspinall", "Tom Aspinall", true), P("2027-01-10", "Ali", "Bo", "Ali", false), P("2027-01-24", "Cy", "Di", "Cy", true), P("2027-01-24", "Ed", "Fy", "Ed", true), P("2027-01-24", "Gu", "Ha", "Gu", null), P("2027-01-24", "Io", "Ju", "Io", false, "draw")]),
    U("ME", 3, [P("2027-01-10", "Tom Aspinall", "Jon Jones", "Jon Jones", false), P("2027-01-10", "Ali", "Bo", "Bo", true), P("2027-01-24", "Cy", "Di", "Cy", true), P("2027-01-24", "Ed", "Fy", "Fy", false), P("2027-01-24", "Gu", "Ha", "Ha", null), P("2027-01-24", "Io", "Ju", "Ju", false, "draw")]),
    U("C", 1, [P("2027-01-10", "Ali", "Bo", "Ali", false)])
  ];
  const r = vctx.seasonRival(board, "ME");
  check("your rival is the player just above you, with the gap", r && r.nickname === "NA" && r.ahead === true && r.gap === 2);
  check("split calls: decided fights on opposite sides (either corner order), draws and pending left out", r.split.n === 3 && r.split.me === 1 && r.split.them === 2 && r.same === 1);
  check("the rival line", vctx.seasonRivalText(r) === "Your rival: NA, 2 pts ahead. You've split on 3 fights: NA called 2, you 1.");
  const lead = vctx.seasonRival(board, "A");
  check("leading: the one right behind you is chasing", lead.nickname === "NME" && lead.ahead === false && vctx.seasonRivalText(lead) === "Chasing you: NME, 2 pts back. You've split on 3 fights: you called 2, NME 1.");
  const level = vctx.seasonRival([U("X", 2, [P("2027-01-10", "Ali", "Bo", "Ali", true)]), U("ME", 2, [P("2027-01-10", "Ali", "Bo", "Ali", true)])], "ME");
  check("level on points, every call the same", vctx.seasonRivalText(level) === "Your rival: level with NX. You've picked the same side on every fight you both called.");
  check("nobody to show: not on the board, alone, or nothing decided", vctx.seasonRival(board, "ZZ") === null && vctx.seasonRival([U("ME", 0, [])], "ME") === null && vctx.seasonRival(board, "") === null
    && vctx.seasonRival([U("X", 0, [P("2027-01-10", "Ali", "Bo", "Ali", null)]), U("ME", 0, [])], "ME") === null && vctx.seasonRivalText(null) === "");
  vctx.setNameAliases({ "Nicole Caliari": "Nicolle Caliari" });
  const alias = vctx.seasonRival([U("X", 1, [P("2027-01-10", "Nicolle Caliari", "Ana Ruiz", "Nicolle Caliari", true)]), U("ME", 0, [P("2027-01-10", "Ana Ruiz", "Nicole Caliari", "Ana Ruiz", false)])], "ME");
  check("another spelling of the same fighter is the same bout", alias.split.n === 1 && alias.split.them === 1);
  const lbb = html.slice(html.indexOf("function loadLeaderboard("));
  check("the Season board shows it under the race, text only", /seasonRivalText\(seasonRival\(sorted,/.test(lbb) && /_rvE\.textContent="🎯 "\+_rvT/.test(lbb));
}

// ▲/▼ on the Season board: places moved on the latest card.
{
  const pts = { "2027-01-10": { A: 3, B: 1, C: 2 }, "2027-01-24": { A: 3, B: 5, C: 2 } };
  const score = (rr, end) => Object.entries(pts[end] || {}).map(([k, p]) => ({ user_id: k, nickname: k, correct: p, methods: 0, fotn: 0 }));
  const rows = [{ user_id: "A", event_date: "2027-01-10" }, { user_id: "B", event_date: "2027-01-24" }];
  const sr = ctx.seasonRaceSeries(rows, ctx.seasonOf("2027-01-10", 2), score, "2027-02-01", 5, "A");
  check("B climbs from 3rd to 1st, A and C each slip a place", sr && sr.moves.B === 2 && sr.moves.A === -1 && sr.moves.C === -1 && sr.last === "2027-01-24" && sr.since === "2027-01-10");
  const tie = { "2027-01-10": { A: 3, B: 1 }, "2027-01-24": { A: 3, B: 3 } };
  const sr2 = ctx.seasonRaceSeries(rows, ctx.seasonOf("2027-01-10", 2), (rr, end) => Object.entries(tie[end] || {}).map(([k, p]) => ({ user_id: k, nickname: k, correct: p, methods: 0, fotn: 0 })), "2027-02-01", 5, "A");
  check("drawing level shares the place: B moves up, A holds", sr2 && sr2.moves.B === 1 && !("A" in sr2.moves));
  const fn = blk.slice(blk.indexOf("function seasonMoveEl("), blk.indexOf("function seasonMoveEl(") + 800);
  check("the chip is text only", /e\.textContent=\(d>0\?"▲":"▼"\)\+Math\.abs\(d\)/.test(fn) && !/innerHTML/.test(fn));
  const lb = html.slice(html.indexOf("function loadLeaderboard("));
  check("each Season row gets its chip from the race above", /if\(_season&&_race\)\{var _mv=seasonMoveEl\(_race,u\.user_id\);if\(_mv\)nameLine\.appendChild\(_mv\);/.test(lb));
  // 🔥 the top scorer of the latest card.
  check("B banked the most on the latest card (+4)", sr.hot && sr.hot.gain === 4 && sr.hot.ids.join() === "B");
  check("a draw on the last card's gain is shared", sr2.hot.gain === 2 && sr2.hot.ids.join() === "B");
  const both = { "2027-01-10": { A: 3, B: 1 }, "2027-01-24": { A: 5, B: 3 } };
  const sr3 = ctx.seasonRaceSeries(rows, ctx.seasonOf("2027-01-10", 2), (rr, end) => Object.entries(both[end] || {}).map(([k, p]) => ({ user_id: k, nickname: k, correct: p, methods: 0, fotn: 0 })), "2027-02-01", 5, "A");
  check("level scorers share the 🔥", sr3.hot.gain === 2 && sr3.hot.ids.slice().sort().join() === "A,B");
  // One name under two user_ids: the scorer keeps the id with more picks, so
  // the kept id can switch on the latest card. Its earlier points still count.
  const dedupe = (rr) => {
    const by = {};
    rr.forEach(r => { const u = by[r.user_id] || (by[r.user_id] = { user_id: r.user_id, nickname: r.nick, correct: 0, methods: 0, fotn: 0, n: 0 }); u.n++; u.correct += r.win ? 1 : 0; });
    const keep = {};
    Object.values(by).forEach(u => { const k = keep[u.nickname]; if (!k || u.n > k.n) keep[u.nickname] = u; });
    return Object.values(keep);
  };
  const R = (id, nick, d, win) => ({ user_id: id, nick, event_date: d, win });
  const swap = [R("S1", "Sam", "2027-01-10", 1), R("S1", "Sam", "2027-01-10", 1), R("S1", "Sam", "2027-01-10", 1), R("S2", "Sam", "2027-01-10", 1), R("S2", "Sam", "2027-01-10", 1),
    R("A", "Al", "2027-01-10", 1), R("S2", "Sam", "2027-01-24", 1), R("S2", "Sam", "2027-01-24", 1), R("A", "Al", "2027-01-24", 1), R("A", "Al", "2027-01-24", 1), R("A", "Al", "2027-01-24", 1)];
  const sr4 = ctx.seasonRaceSeries(swap, ctx.seasonOf("2027-01-10", 2), (rr) => dedupe(rr), "2027-02-01", 5, "A");
  check("a kept id that switches on the latest card counts only that card's points", sr4 && sr4.hot.ids.join() === "A" && sr4.hot.gain === 3);
  const hf = blk.slice(blk.indexOf("function seasonHotEl("), blk.indexOf("function seasonHotEl(") + 700);
  check("the ⚡ chip is text only", /e\.textContent="⚡\+"\+g/.test(hf) && !/innerHTML/.test(hf));
  check("each Season row gets its ⚡ from the same race", /var _hot=seasonHotEl\(_race,u\.user_id\);if\(_hot\)metaLine\.appendChild\(_hot\);/.test(lb));
}

// The season kickoff card: a new season's first two weeks, once per board.
{
  const shown = [];
  const kctx = vm.createContext({ console: { log() {}, warn() {}, error: console.error }, Object, Array, String, Math, Number, JSON, Date, isNaN, parseInt, isFinite,
    localStorage: { _s: {}, getItem(k) { return k in this._s ? this._s[k] : null; }, setItem(k, v) { this._s[k] = String(v); } },
    USER_ID: "A", RV_SHOW_MS: 3000, setTimeout,
    document: { getElementById: () => ({ hidden: true }) },
    EVENTS: [{ date: "2026-12-12", fights: [{ winner: "A" }] }, { date: "2027-01-10", name: "UFC Fight Night: Lee vs Kim", fights: [{ winner: "A" }] },
      { date: "2027-01-24", name: "UFC 320: Big vs Bigger", fights: [{ winner: "" }] }, { date: "2027-02-07", fights: [] }, { date: "2027-03-07", fights: [] }] });
  vm.runInContext(SCORING, kctx);
  vm.runInContext("boardStandings=function(rows){var m=Object.create(null),out=[];rows.forEach(function(p){if(!m[p.user_id]){m[p.user_id]={nickname:p.user_id,user_id:p.user_id,correct:0,methods:0,fotn:0};out.push(m[p.user_id]);}m[p.user_id].correct++;});return out.sort(function(a,b){return b.correct-a.correct;});};", kctx);
  vm.runInContext(blk, kctx);
  vm.runInContext("seasonKickoffShow=function(c){__shown.push(c);return true;};", Object.assign(kctx, { __shown: shown }));
  const rows = [{ user_id: "A", event_date: "2026-11-01" }, { user_id: "A", event_date: "2026-12-12" }, { user_id: "B", event_date: "2026-12-12" }, { user_id: "A", event_date: "2027-01-10" }];
  const K = (r, room, today) => kctx.seasonKickoffCard(r, room, null, 2, today, kctx.EVENTS, "A");
  const c = K(rows, null, "2027-01-05");
  check("Season 1 opens with a kickoff card", c && c.stamp === "🚀 Season 1 is on" && c.key === "kick|2027-01-01_2m|all");
  check("everyone starts at 0 before the first card", c && /All friends · Everyone starts at 0$/.test(c.pick) && c.pts === 0);
  check("it names the defending champ from the season before", c && c.lines[0][0] === "🏆 Defending champ · 2026" && c.lines[0][1] === "A");
  check("the next card, the calendar and the end date", c && c.lines[1][0] === "Next card · Jan 10" && c.lines[1][1] === "Lee vs Kim" && c.lines[2][1] === 3 && c.lines[3][0] === "Season ends" && c.lines[3][1] === "Feb 28");
  const tonight = K(rows, null, "2027-01-10");
  check("on fight night the next card is Tonight", tonight && tonight.lines[1][0] === "Tonight");
  const later = K(rows, null, "2027-01-12");
  check("after a card it's a fresh board with your points", later && /Fresh board since Jan 1$/.test(later.pick) && later.pts > 0 && later.lines[1][1] === "UFC 320");
  check("a room's card names the room and gets its own key", (() => { const r = K(rows, { id: "room-1", name: "Crew", members: ["A", "B"] }, "2027-01-05"); return r && r.key === "kick|2027-01-01_2m|room-1" && / · Crew · /.test(r.pick); })());
  check("a room counts only its own members' picks", !K(rows, { id: "room-2", name: "New", members: ["C"] }, "2027-01-05") && (() => { const r = K(rows.concat([{ user_id: "C", event_date: "2026-10-01" }]), { id: "room-2", name: "New", members: ["C"] }, "2027-01-12"); return r && /Everyone starts at 0$/.test(r.pick); })());
  check("only in the first 14 days", K(rows, null, "2027-01-15") && !K(rows, null, "2027-01-16"));
  check("never for the 2026 season", !K(rows, null, "2026-12-20"));
  check("not on a board with no picks from before the season", !K([{ user_id: "A", event_date: "2027-01-10" }], null, "2027-01-12"));
  check("no defending champ until the old season is final", (() => { const r = K([{ user_id: "A", event_date: "2027-01-10" }, { user_id: "A", event_date: "2027-03-01" }], null, "2027-03-05"); return r && !/Defending/.test(r.lines[0][0]); })());
  check("shown once per phone and board", kctx.seasonKickoffCheck(rows, null, null, 2, "2027-01-05") && shown.length === 1 && !kctx.seasonKickoffCheck(rows, null, null, 2, "2027-01-06") && shown.length === 1);
  const lb = html.slice(html.indexOf("function loadLeaderboard("));
  check("the kickoff waits for the champion's card", /if\(!seasonEndCheck\(_boardRows,_room,_bgRuleLb,_seasonM,_today\)\)seasonKickoffCheck\(_boardRows,_room,_bgRuleLb,_seasonM,_today\)/.test(lb));
  const show = blk.slice(blk.indexOf("function seasonKickoffShow("), blk.indexOf("function seasonKickoffCheck("));
  check("the kickoff card is text only", show.length > 50 && !/innerHTML/.test(show) && /el\.className="rv rv-kick"/.test(show));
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
  check("🏆 on the season bar swaps in the hall, scored like the board", /mkB\("🏆","Hall of Champions"/.test(blk) && /if\(_season&&lbSeasonHall\)/.test(lb) && /seasonHistory\(_boardRows,_seasonM,_today,/.test(lb) && /seasonBoardStandings\(sr,_room,_bgRuleLb,s,_boardRows\)/.test(lb) && /seasonBoardStandings\(sr2,room,rule,s2,rows\)/.test(blk) && /if\(lbScope==="main"\)toggleLbScope/.test(blk));
  check("title holders wear 👑 ×N on the Season board, from the same hall", /seasonTitles\(_hist\)\.forEach\(function\(t\)\{if\(t\.key\)_titleN\[t\.key\]=t\.titles;\}\)/.test(lb) && /_titleN\[seasonWho\(u\)\]/.test(lb) && /tc\.textContent="👑 ×"\+_tN/.test(lb) && /if\(_season\)\{/.test(lb));
  check("the hall closes on paging, a new board or another tab", (blk.match(/lbSeasonHall=false;lbSeasonAt=/g) || []).length >= 3 && /lbSeasonHall=false;\}/.test(lb) && /if\(lbMode!=="season"\)lbSeasonHall=false;/.test(lb));
  check("trash talk never asks for a season", /lbMode==="season"\?"all":lbMode/.test(html));
  check("the room's length is read from the rooms table", /season_months,season_cuts,room_members\(user_id\)/.test(html) && /season_months:seasonMonths\(r\),season_cuts:Array\.isArray\(r\.season_cuts\)/.test(html));
  check("the host's picker calls set_room_season_months", /_roomRpc\("set_room_season_months",\{p_room:id,p_months:months,p_from:from\}\)/.test(html) && /from=seasonChangeFrom\(r,today,months\)/.test(html) && /aria-label","Season length"/.test(html));
  check("the database takes only the lengths the app offers", /season_months in \(1,\s*2,\s*3,\s*4,\s*6,\s*12\)/.test(MIG) && /jsonb_typeof\(season_cuts\) = 'array'/.test(MIG) && /pf = cs and t - cs < p_months\) or pf = ne/.test(MIG) && /\[1,2,3,4,6,12\]/.test(blk));
}

// 2027's season art: a badge for each 2-month season, the Hall's trophy, and
// Season 1's once-per-phone TV intro. Art sits beside the label, never instead.
{
  const B = (d, plan) => ctx.seasonBadge(ctx.seasonOf(d, plan));
  check("each 2027 two-month season gets its own badge", ["2027-01-10", "2027-03-10", "2027-05-10", "2027-07-10", "2027-09-10", "2027-11-10"].map((d) => B(d, 2)).join() === [1, 2, 3, 4, 5, 6].map((n) => "season-art/s" + n + "-2027.svg").join());
  check("no badge for 2026, 2028 or another length", B("2026-12-12", 2) === null && B("2028-01-10", 2) === null && B("2027-01-10", 1) === null && B("2027-01-10", 3) === null && B("2027-01-10", 12) === null && ctx.seasonBadge(null) === null);
  const shifted = ctx.seasonPlan({ season_cuts: [{ from: "2027-01-01", months: 1 }, { from: "2027-02-01", months: 2 }] });
  check("a season whose number and months disagree gets none", B("2027-02-10", shifted) === null);
  const mk = (tag) => ({ tag, className: "", textContent: "", children: [], attrs: {}, parentNode: null,
    setAttribute(k, v) { this.attrs[k] = v; }, appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
    replaceChild(n, o) { const i = this.children.indexOf(o); this.children[i] = n; n.parentNode = this; } });
  ctx.document = { createElement: mk, createTextNode: (t) => ({ tag: "#text", textContent: t }) };
  const el = mk("div");
  ctx.seasonNameInto(el, ctx.seasonOf("2027-01-10", 2), "🏁");
  const [img, txt] = el.children;
  check("the badge is decorative and the label stays text", el.children.length === 2 && img.tag === "img" && img.alt === "" && img.attrs["aria-hidden"] === "true" && img.src === "season-art/s1-2027.svg" && txt.textContent === "Season 1 · Jan–Feb 2027");
  img.onerror();
  check("a missing badge falls back to the mark", el.children[0].textContent === "🏁 " && el.children[1].textContent === "Season 1 · Jan–Feb 2027");
  const plain = mk("div");
  ctx.seasonNameInto(plain, ctx.seasonOf("2026-06-01", 2), "🏁");
  check("no badge: the mark and the label as before", plain.children.length === 0 && plain.textContent === "🏁 2026 season");
  delete store.ufc_szn_intro;
  check("Season 1's intro is due once on this phone, and only for Season 1", ctx.seasonIntroDue(ctx.seasonOf("2027-01-10", 2)) && !ctx.seasonIntroDue(ctx.seasonOf("2027-03-10", 2)) && !ctx.seasonIntroDue(ctx.seasonOf("2027-01-10", 1)) && !ctx.seasonIntroDue(null));
  store.ufc_szn_intro = "2027-01-01_2m";
  check("once seen, never again (not on reload or reconnect)", !ctx.seasonIntroDue(ctx.seasonOf("2027-01-10", 2)));
  delete store.ufc_szn_intro;
  const intro = blk.slice(blk.indexOf("function seasonIntro("), blk.indexOf("function seasonHallEl("));
  check("the intro marks itself seen before it shows, wears the season's own badge, and always closes", /localStorage\.setItem\(SEASON_INTRO_KEY,s\.id\)[\s\S]*i\.src=seasonBadge\(s\)/.test(intro) && /timer=setTimeout\(close,5000\)/.test(intro) && /box\.onclick=close/.test(intro) && !/video/.test(intro));
  check("the intro plays inside the fullscreen TV element, mounted before it is marked seen", /getElementById\("fnMode"\);if\(host&&box\.parentNode!==host\)host\.appendChild\(box\)[\s\S]*localStorage\.setItem\(SEASON_INTRO_KEY/.test(intro));
  const tvb2 = html.slice(html.indexOf("function tvRenderSeason()"), html.indexOf("// seasons:start"));
  check("the bar, the Hall and TV mode wear the badge; the Hall wears the trophy", /className="lb-szn-n";seasonNameInto\(n,season,"🏁"\)/.test(blk) && /className="lb-hall-s";seasonNameInto\(a,x\.season,""\)/.test(blk) && /seasonArtInto\(h,"season-art\/hall-trophy\.svg","szn-trophy","🏆","Hall of Champions · "\+boardName\)/.test(blk) && /seasonNameInto\(hd,t\.season,"🏁"\)/.test(tvb2) && /seasonIntro\(t\.season\)/.test(tvb2));
  check("the intro's stage is in the page", /<div id="szn-intro" class="szn-intro"[^>]*hidden><\/div>/.test(html));
}

if (failures) { console.error(`\ncheck:seasons: ${failures} failing`); process.exit(1); }
console.log("\ncheck:seasons: ok");
