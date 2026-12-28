// check:bingo — Fight Night Bingo in FN Mode's live view
// (`// fn-bingo:start … :end`).
//
// Guards: a player's card is the same on every phone (seeded by their id and
// the card's date) and differs between players; a card has 16 different
// squares, never two from one group, and only squares the card can produce;
// squares mark from decided fights in the order they happened; the first full
// row, column or diagonal wins and ties share; every later line counts too,
// in the order it landed (double, triple, blackout) without moving the first
// bingo; "You …" squares read that
// player's own picks; the race is the selected room's members only; names are
// text.
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(join(ROOT, "index.html"), "utf8");
const SCORING = readFileSync(join(ROOT, "scoring.js"), "utf8");
let failures = 0;
const check = (name, ok) => { if (ok) console.log("  ✓ " + name); else { failures++; console.error("  ✗ " + name); } };
const a = html.indexOf("// fn-bingo:start"), b = html.indexOf("// fn-bingo:end");
if (a < 0 || b < 0) { console.error("  ✗ block fn-bingo not found"); process.exit(1); }
const blk = html.slice(a, b);
check("text only (no innerHTML)", !/innerHTML/.test(blk));
check("live view calls bingoRender", /bingoRender\(fnEv,fnFights\)/.test(html));
check("live view has the bingo panel", /id="fnl-bingo-body"/.test(html));

const ctx = vm.createContext({ console: { log() {}, warn() {}, error: console.error }, Object, Array, String, Math, isFinite, Number });
vm.runInContext(SCORING, ctx);
vm.runInContext("function pk(ev,fight){return ev.date+'|'+fight.f1.n+'|'+fight.f2.n;}\nfunction _fnNameShort(n){return String(n||'');}\n" + blk, ctx);

const bout = (lbl, wc, a1, a2, o1, o2, extra = {}) => ({ lbl, wc, title: false, odds: { f1: o1, f2: o2 }, f1: { n: a1 }, f2: { n: a2 }, winner: "", method: "", round: 0, state: "pre", ...extra });
// Listed main event first, like data.js; the live view reverses it.
const ev = { date: "2026-12-12", name: "UFC 999", fights: [
  bout("Main Event", "Lightweight", "Mains A", "Mains B", -150, 130),
  bout("Co-Main", "Light Heavyweight", "Co A", "Co B", -400, 300),
  bout("Main Card", "Women's Strawweight", "W A", "W B", 160, -190),
  bout("Main Card", "Heavyweight", "H A", "H B", -110, -110),
  bout("Main Card", "Welterweight", "M3 A", "M3 B", 250, -300),
  bout("Prelim", "Bantamweight", "P1 A", "P1 B", -200, 170),
  bout("Prelim", "Flyweight", "P2 A", "P2 B", -120, 100),
  bout("Prelim", "Featherweight", "P3 A", "P3 B", -250, 200),
  bout("Prelim", "Middleweight", "P4 A", "P4 B", 110, -130),
  bout("Early Prelim", "Lightweight", "E1 A", "E1 B", -160, 140),
  bout("Early Prelim", "Bantamweight", "E2 A", "E2 B", 120, -140),
  bout("Early Prelim", "Flyweight", "E3 A", "E3 B", -105, -115),
]};

// Cards
{
  const c1 = ctx.bingoCard("user-1", ev), c1b = ctx.bingoCard("user-1", ev), c2 = ctx.bingoCard("user-2", ev);
  check("a card has 16 squares", c1.length === 16);
  check("the same player draws the same card", JSON.stringify(c1) === JSON.stringify(c1b));
  check("another player draws another card", JSON.stringify(c1) !== JSON.stringify(c2));
  check("another card date draws another card", JSON.stringify(c1) !== JSON.stringify(ctx.bingoCard("user-1", { ...ev, date: "2026-12-19" })));
  let dupes = false, both = false, unavailable = false;
  const small = { date: "2026-12-12", fights: ev.fights.slice(2, 8).map((f) => ({ ...f, lbl: "Prelim" })) };
  for (let i = 0; i < 200; i++) {
    const c = ctx.bingoCard("u" + i, ev);
    if (new Set(c).size !== c.length) dupes = true;
    if (c.includes("mainfin") && c.includes("maindist")) both = true;
    const s = ctx.bingoCard("u" + i, small);
    if (s.some((id) => ["mainfin", "maindist", "cofin", "youmain", "epfin", "ko5", "dec6", "r1x3", "sub2"].includes(id))) unavailable = true;
  }
  check("no square twice on a card", !dupes);
  check("never both main-event squares on one card", !both);
  check("only squares the card can produce", !unavailable);
}

// Marks and lines, with a fixed card
{
  const fights = ev.fights.slice().reverse(); // early prelims first
  const set = (i, w, method, round) => { const f = fights[i]; f.winner = w === 1 ? f.f1.n : f.f2.n; f.method = method; f.round = round; f.state = "post"; };
  const x = { pickOf: () => "", nobody: () => false };
  const card = ["sub1", "r2", "split", "dog250", "ko3", "r3", "dec6", "fav300", "cofin", "mainko2", "hwfin", "wfin", "title", "you4", "youmain", "nobody"];
  let st = ctx.bingoState(card, fights, x);
  check("nothing marked before a fight ends", st.at.every((v) => v === 0) && st.bingoAt === 0 && st.away === 4);
  set(0, 1, "Submission", 2);           // fight 1: sub, round-2 finish
  set(1, 1, "Decision (Split)", 3);     // fight 2: split
  set(2, 2, "KO/TKO", 3);               // fight 3: E1 B (+140) KO R3
  st = ctx.bingoState(card, fights, x);
  check("a square marks at the fight that made it", st.at[0] === 1 && st.at[1] === 1 && st.at[2] === 2);
  check("a round-3 finish marks", st.at[5] === 3);
  check("an unfinished square stays open", st.at[4] === 0 && st.at[3] === 0);
  check("one away on the best line", st.away === 1);
  set(3, 1, "KO/TKO", 1); set(4, 2, "KO/TKO", 1);
  set(7, 1, "Decision (Unanimous)", 3); // M3 A, +250: an upset, the 6th result in
  st = ctx.bingoState(card, fights, x);
  check("3 KO/TKOs marks at the third", st.at[4] === 5);
  check("a mark counts results in, not card slots", st.at[3] === 6);
  check("a full top row is bingo at its last square", st.bingoAt === 6 && JSON.stringify(st.line) === "[0,1,2,3]" && st.away === 0);
}

// More than one line: every finished row, column and diagonal counts, in the
// order it landed, and the first bingo stays the first bingo.
{
  const fights = ev.fights.slice().reverse().map((f) => ({ ...f, winner: f.f1.n, method: "Decision (Unanimous)", round: 3, state: "post" }));
  const x = { pickOf: () => "", nobody: () => false }, base = ctx.BG_SQUARES.length;
  // Test squares that mark at a set fight (99 = never on a 12-fight card).
  const markAt = (k) => { const id = "t" + Math.random().toString(36).slice(2); ctx.BG_SQUARES.push({ id, t: id, hit: (d) => d.length >= k }); return id; };
  //  row 0 by fight 4, column 0 by fight 7, the rest never.
  const plan = [1, 2, 3, 4, 5, 99, 99, 99, 6, 99, 99, 99, 7, 99, 99, 99];
  const card = plan.map(markAt);
  let st = ctx.bingoState(card, fights, x);
  check("two lines count: the row, then the column", st.count === 2 && JSON.stringify(st.lines.map((l) => l.line)) === "[[0,1,2,3],[0,4,8,12]]" && st.lines[0].at === 4 && st.lines[1].at === 7);
  check("the first bingo is still the first line", st.bingoAt === 4 && JSON.stringify(st.line) === "[0,1,2,3]" && st.away === 0);
  check("the closest unfinished line (the other diagonal) is two away", st.nextAway === 2 && st.blackout === 0);
  check("callouts: DOUBLE BINGO", ctx.bingoCallout(st) === "DOUBLE BINGO");
  check("one line before the second lands is plain BINGO", ctx.bingoCallout(ctx.bingoState(card, fights.slice(0, 6), x)) === "BINGO" && ctx.bingoState(card, fights.slice(0, 6), x).count === 1);
  check("no bingo, no callout", ctx.bingoCallout(ctx.bingoState(card, fights.slice(0, 3), x)) === "" && ctx.bingoState(card, fights.slice(0, 3), x).count === 0);
  // Every square by fight 10: all 10 lines, and a blackout at the last mark.
  const all = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 2, 3, 4, 5, 6, 7].map(markAt);
  st = ctx.bingoState(all, fights, x);
  check("a full card is all 10 lines and a blackout", st.count === 10 && st.blackout === 10 && st.nextAway === 0 && ctx.bingoCallout(st) === "BLACKOUT");
  check("lines come in the order they landed", st.lines.every((l, i) => i === 0 || st.lines[i - 1].at <= l.at));
  check("callouts: TRIPLE, then ×n", ctx.bingoCallout({ bingoAt: 3, count: 3 }) === "TRIPLE BINGO" && ctx.bingoCallout({ bingoAt: 3, count: 5 }) === "BINGO ×5");
  ctx.BG_SQUARES.length = base;
}
// Extra lines only break ties: the earliest first bingo still leads.
check("the race keeps the earliest bingo first and breaks ties by lines",
  /if\(A!==B\)return A-B;\s*if\(\(a\.st\.count\|\|0\)!==\(b\.st\.count\|\|0\)\)return \(b\.st\.count\|\|0\)-\(a\.st\.count\|\|0\);/.test(blk));
check("every finished line lights up on your card", /mine\.st\.lines\|\|\[\]\)\.forEach/.test(blk));

// The race: room scoping, picks, ties
{
  const fights = ev.fights.slice().reverse().map((f, i) => ({ ...f, winner: f.f1.n, method: i % 2 ? "KO/TKO" : "Decision (Unanimous)", round: 1, state: "post" }));
  const picksAll = {};
  fights.forEach((f) => { picksAll["2026-12-12|" + f.f1.n + "|" + f.f2.n] = { f1: [{ user_id: "ann", nickname: "Ann" }], f2: [{ user_id: "bob", nickname: "Bob" }, { user_id: "zed", nickname: "Zed" }] }; });
  const nameOf = (u) => ({ ann: "Ann", bob: "Bob", zed: "Zed" })[u] || "";
  const everyone = ctx.bingoPlayers(ev, fights, picksAll, null, "me", {}, nameOf);
  check("everyone with a pick plays, and you", everyone.map((p) => p.uid).sort().join() === "ann,bob,me,zed");
  const room = ctx.bingoPlayers(ev, fights, picksAll, { members: ["me", "ann"] }, "me", {}, nameOf);
  check("a room's race is its members only", room.map((p) => p.uid).sort().join() === "ann,me");
  const ann = everyone.find((p) => p.uid === "ann"), bob = everyone.find((p) => p.uid === "bob");
  check("a player's own picks are read", ann.x.pickOf(fights[0]) === fights[0].f1.n && bob.x.pickOf(fights[0]) === fights[0].f2.n);
  const youmain = ctx.BG_SQUARES.find((s) => s.id === "youmain");
  check("'You call the main event' marks for the player who did", youmain.hit(fights, ann.x) && !youmain.hit(fights, bob.x));
  const nobody = ctx.BG_SQUARES.find((s) => s.id === "nobody");
  check("'nobody here picked' needs the group to have missed", !nobody.hit(fights, ann.x));
  const roomBob = ctx.bingoPlayers(ev, fights, picksAll, { members: ["me", "bob"] }, "me", {}, nameOf).find((p) => p.uid === "bob");
  check("'nobody here picked' counts only the room's picks", nobody.hit(fights, roomBob.x));
  const race = ctx.bingoRace(ev, fights, everyone);
  const firsts = race.filter((r) => r.st.bingoAt && r.st.bingoAt === race[0].st.bingoAt);
  check("the race is ordered by earliest bingo", race.every((r, i) => i === 0 || (race[i - 1].st.bingoAt || 1e9) <= (r.st.bingoAt || 1e9)));
  check("a name stays a name (text)", race.every((r) => typeof r.name === "string"));
  check("ties share the lead", firsts.every((r) => r.st.bingoAt === race[0].st.bingoAt));
}

// Room bingo points (0035): the host's rule, the bonus, and the room board's
// tally, which every phone must work out the same from the board's rows.
{
  check("no room, or a room paying nothing, is off", ctx.bingoRule(null) === null && ctx.bingoRule({ bingo_line: 0, bingo_extra: 0, bingo_blackout: 0 }) === null);
  const r = ctx.bingoRule({ bingo_line: 9, bingo_extra: -2, bingo_blackout: "3", bingo_since: "2026-12-12" });
  check("amounts are whole numbers from 0 to 5", r.line === 5 && r.extra === 0 && r.blackout === 3 && r.since === "2026-12-12");
  check("a since that isn't a date is dropped", ctx.bingoRule({ bingo_line: 1, bingo_since: "yesterday" }).since === "");
  const rule = { line: 2, extra: 1, blackout: 3, since: "2026-12-12" };
  check("no bingo pays nothing", ctx.bingoBonusPts({ bingoAt: 0, count: 0 }, rule) === 0 && ctx.bingoBonusPts({ bingoAt: 4, count: 1 }, null) === 0);
  check("a bingo pays the line", ctx.bingoBonusPts({ bingoAt: 4, count: 1 }, rule) === 2);
  check("each extra line adds its amount", ctx.bingoBonusPts({ bingoAt: 4, count: 3 }, rule) === 4);
  check("a blackout adds its amount on top", ctx.bingoBonusPts({ bingoAt: 4, count: 10, blackout: 12 }, rule) === 2 + 9 + 3);
  check("userPts counts the bonus only where a room board set it",
    ctx.userPts({ correct: 3, methods: 2, fotn: 0 }) === 4 && ctx.userPts({ correct: 3, methods: 2, fotn: 0, bingoPts: 5 }) === 9);
  const lines = ctx.bgPayoutLines({ bingoAt: 5, count: 3, blackout: 11 }, rule);
  check("the payout card itemizes bingo, extra lines and blackout", JSON.stringify(lines) === JSON.stringify([["🎱 Bingo", 2], ["2 extra lines", 2], ["Blackout", 3]]));
  { const i = html.indexOf("function bingoRuleText("); vm.runInContext(html.slice(i, html.indexOf("\n}\n", i) + 3), ctx); }
  check("the rule text leaves out what pays 0", ctx.bingoRuleText({ line: 2, extra: 0, blackout: 3 }) === "2 a bingo · +3 blackout");

  // The tally: a decided card, 30 members who picked, one who didn't, one outsider.
  ctx.roomHas = (room) => { const m = Object.create(null); room.members.forEach((u) => { m[u] = true; }); return (uid) => !!m[uid]; };
  const card = { ...ev, fights: ev.fights.map((f, i) => ({ ...f, winner: i % 3 ? f.f1.n : f.f2.n, method: ["KO/TKO", "Submission", "Decision (Unanimous)", "Decision (Split)"][i % 4], round: 1 + (i % 3), state: "post" })) };
  ctx.EVENTS = [card]; ctx.RESULTS_ARCHIVE = {};
  const members = Array.from({ length: 30 }, (_, i) => "m" + i);
  const rows = [];
  members.forEach((u, i) => card.fights.forEach((f, j) => { if ((i + j) % 4) rows.push({ user_id: u, nickname: u, event_date: card.date, f1: f.f1.n, f2: f.f2.n, pick: (i + j) % 2 ? f.f1.n : f.f2.n }); }));
  card.fights.forEach((f) => rows.push({ user_id: "outsider", nickname: "o", event_date: card.date, f1: f.f1.n, f2: f.f2.n, pick: f.f1.n }));
  const room = { members: members.concat(["nopicks"]) };
  const t = ctx.roomBingoTally(rows, room, rule, null);
  // Worked out independently: the same players and picks through bingoPlayers.
  const picksAll = {};
  rows.filter((p) => p.user_id !== "outsider").forEach((p) => { const k = card.date + "|" + p.f1 + "|" + p.f2; picksAll[k] = picksAll[k] || { f1: [], f2: [] }; picksAll[k][p.pick === p.f1 ? "f1" : "f2"].push({ user_id: p.user_id }); });
  const fights = card.fights.slice().reverse();
  const want = {};
  ctx.bingoPlayers(card, fights, picksAll, room, null, null, () => "").forEach((pl) => { if (pl.uid === "nopicks") return; const p = ctx.bingoBonusPts(ctx.bingoState(ctx.bingoCard(pl.uid, card), fights, pl.x), rule); if (p) want[pl.uid] = p; });
  const got = Object.fromEntries(Object.keys(t).map((u) => [u, t[u].pts]));
  check("some members bingo on a full card", Object.keys(want).length > 0);
  check("each member's points are their bingo's bonus", JSON.stringify(got, Object.keys(got).sort()) === JSON.stringify(want, Object.keys(want).sort()));
  check("a member with no pick on the card earns nothing, and outsiders never count", !t.nopicks && !t.outsider);
  check("the tally is the same every time", JSON.stringify(ctx.roomBingoTally(rows, room, rule, null)) === JSON.stringify(t));
  check("a card before the rule's first date pays nothing", Object.keys(ctx.roomBingoTally(rows, room, { ...rule, since: "2026-12-13" }, null)).length === 0);
  check("no first date, nothing counts (never the whole history)", Object.keys(ctx.roomBingoTally(rows, room, { ...rule, since: "" }, null)).length === 0);
  check("the card scope counts only that card", Object.keys(ctx.roomBingoTally(rows, room, rule, "2026-12-19")).length === 0);
  // Aged out of EVENTS: the archive's copy of the card gives the same points.
  ctx.EVENTS = [];
  ctx.RESULTS_ARCHIVE = { [card.date]: { name: card.name, fights: [], bingo: card.fights.map((f) => ({ f1: f.f1.n, f2: f.f2.n, lbl: f.lbl, wc: f.wc, title: f.title, odds: f.odds, winner: f.winner, method: f.method, round: f.round, state: f.state })) } };
  check("a card that aged out scores the same from the archive's copy", JSON.stringify(ctx.roomBingoTally(rows, room, rule, null)) === JSON.stringify(t));
  ctx.RESULTS_ARCHIVE = { [card.date]: { name: card.name, fights: [] } };
  check("an archived card with no copy pays nothing rather than guessing", Object.keys(ctx.roomBingoTally(rows, room, rule, null)).length === 0);
  ctx.EVENTS = [card];
  // The board: the bonus re-sorts it, ties keep their order.
  const u = (id, correct) => ({ user_id: id, correct, methods: 0, fotn: 0 });
  const top = Object.keys(want).sort((a, b) => want[b] - want[a])[0];
  const board = [u("x1", 5), u("x2", 5), u(top, 4)];
  const sorted = ctx.roomBingoApply(board, rows, room, rule, null);
  check("the bonus moves a member up the room board", sorted[0].user_id === top && sorted[0].bingoPts === want[top] && sorted[1].user_id === "x1" && sorted[2].user_id === "x2");
  check("the board keeps which card each bonus came from", sorted[0].bingoCards.length === 1 && sorted[0].bingoCards[0].date === card.date);
  check("tonight's live view pays only from the rule's first card on", ctx._bgRuleFor({ bingo_line: 2, bingo_since: "2026-12-13" }, card) === null && !!ctx._bgRuleFor({ bingo_line: 2, bingo_since: "2026-12-12" }, card));
}
// Dot's case: one square finishes a row and a diagonal at once. Both lines
// count, the live view shows one moment for it, and a reload replays nothing
// and keeps the first bingo where it was.
{
  const fights = ev.fights.slice().reverse().map((f) => ({ ...f, winner: "", method: "", round: 0, state: "pre" }));
  const x = { pickOf: () => "", nobody: () => false }, base = ctx.BG_SQUARES.length;
  const markAt = (k) => { const id = "d" + Math.random().toString(36).slice(2); ctx.BG_SQUARES.push({ id, t: id, hit: (d) => d.length >= k }); return id; };
  // Row 0 is squares 0-3, the other diagonal 3, 6, 9, 12: square 3 finishes both at fight 7.
  const plan = [1, 2, 3, 7, 99, 99, 4, 99, 99, 5, 99, 99, 6, 99, 99, 99];
  const card = plan.map(markAt);
  const decide = (n) => fights.forEach((f, i) => { if (i < n) Object.assign(f, { winner: f.f1.n, method: "Decision (Unanimous)", round: 3, state: "post" }); });
  decide(7);
  const st = ctx.bingoState(card, fights, x);
  check("Dot: one square finishing a row and a diagonal counts both lines", st.count === 2 && st.lines.every((l) => l.at === 7) &&
    JSON.stringify(st.lines.map((l) => l.line).sort()) === JSON.stringify([[0, 1, 2, 3], [3, 6, 9, 12]].sort()));
  check("Dot: it's a DOUBLE BINGO at that fight", st.bingoAt === 7 && ctx.bingoCallout(st) === "DOUBLE BINGO");

  // The live view, with a stand-in page.
  const el = () => ({ textContent: "", className: "", title: "", kids: [], setAttribute() {}, appendChild(k) { this.kids.push(k); return k; } });
  const page = { "fnl-bingo": el(), "fnl-bingo-body": el(), "fnl-bingo-sum": el() };
  const badges = [];
  const saved = { bingoCard: ctx.bingoCard };
  Object.assign(ctx, { document: { getElementById: (id) => page[id] || null, createElement: el }, USER_ID: "me", preds: {}, _fnPicksAllBouts: {},
    _curRoom: () => null, fnPtBadge: (t) => badges.push(t), bingoCard: () => card });
  const live = fights.map((f) => ({ ...f, winner: "", method: "", round: 0, state: "pre" }));
  const upTo = (n) => live.forEach((f, i) => { if (i < n) Object.assign(f, { winner: f.f1.n, method: "Decision (Unanimous)", round: 3, state: "post" }); });
  const evLive = { ...ev, date: "2026-12-26", fights: live.slice().reverse() };
  ctx._bg = { date: "", seen: null };
  upTo(6); ctx.bingoRender(evLive, live);
  upTo(7); ctx.bingoRender(evLive, live);
  check("Dot: watching it land shows one moment, the DOUBLE BINGO", badges.length === 1 && /DOUBLE BINGO/.test(badges[0]));
  const before = page["fnl-bingo-sum"].textContent;
  ctx._bg = { date: "", seen: null };                    // a reload
  ctx.bingoRender(evLive, live); ctx.bingoRender(evLive, live);
  check("Dot: after a reload nothing replays", badges.length === 1);
  check("Dot: after a reload it still reads DOUBLE BINGO", page["fnl-bingo-sum"].textContent === before && /DOUBLE BINGO/.test(before));
  check("Dot: the first bingo still marks fight 7", ctx.bingoState(card, live, x).bingoAt === 7);
  Object.assign(ctx, saved);
  ctx.BG_SQUARES.length = base;
}

// Switching room bingo points off, on and off again leaves picks only: no
// bonus carries over, and none is ever counted twice.
{
  const card = { ...ev, date: "2026-12-12", fights: ev.fights.map((f, i) => ({ ...f, winner: i % 3 ? f.f1.n : f.f2.n, method: ["KO/TKO", "Submission", "Decision (Unanimous)", "Decision (Split)"][i % 4], round: 1 + (i % 3), state: "post" })) };
  ctx.EVENTS = [card]; ctx.RESULTS_ARCHIVE = {};
  const all = Array.from({ length: 30 }, (_, i) => "m" + i), rows = [];
  all.forEach((u, i) => card.fights.forEach((f, j) => { if ((i + j) % 4) rows.push({ user_id: u, nickname: u, event_date: card.date, f1: f.f1.n, f2: f.f2.n, pick: (i + j) % 2 ? f.f1.n : f.f2.n }); }));
  const rule = { line: 5, extra: 5, blackout: 5, since: "2026-12-11" };
  const tally = ctx.roomBingoTally(rows, { members: all }, rule, null);
  const hit = all.filter((u) => tally[u]), miss = all.filter((u) => !tally[u]);
  check("off/on/off: someone in the room has bingo points to lose", hit.length > 0 && miss.length > 1);
  const members = [miss[0], miss[1], hit[0]], room = { members };
  const board = members.map((u, i) => ({ user_id: u, correct: 3 - i, methods: 0, fotn: 0 }));
  const picksOnly = board.map((u) => ctx.userPts(u));
  const total = (list) => list.reduce((a, u) => a + ctx.userPts(u), 0);
  let list = ctx.roomBingoApply(board, rows, room, null, null);
  check("off: totals are picks only", total(list) === picksOnly.reduce((a, b) => a + b, 0) && list.every((u) => u.bingoPts === 0));
  list = ctx.roomBingoApply(list, rows, room, rule, null);
  const onTotal = total(list), bonus = Object.values(ctx.roomBingoTally(rows, room, rule, null)).reduce((a, t) => a + t.pts, 0);
  check("on: totals are picks plus each member's bonus once", bonus > 0 && onTotal === picksOnly.reduce((a, b) => a + b, 0) + bonus);
  list = ctx.roomBingoApply(list, rows, room, rule, null);
  check("on twice (a second load): the bonus is never counted twice", total(list) === onTotal);
  list = ctx.roomBingoApply(list, rows, room, null, null);
  check("off again: back to picks only, in picks order", total(list) === picksOnly.reduce((a, b) => a + b, 0) &&
    list.every((u) => u.bingoPts === 0 && u.bingoCards.length === 0) && list.map((u) => u.user_id).join() === members.join());

  // A room with its own scoring (0052) pays bingo card by card: what a card
  // paid when it was fought is what it always pays.
  const own = { members: all, bingo_line: 5, bingo_extra: 5, bingo_blackout: 5, bingo_since: "2026-12-11", scoring: [{ from: "2026-12-20", m: true, d: true, l: true, b: true, r: false, bingo: [0, 0, 0] }] };
  const later = ctx.bingoRule(own);
  check("switched off from a later card, the ones before it keep their bingo", later.at("2026-12-12").line === 5 && later.at("2026-12-20") === null &&
    JSON.stringify(ctx.roomBingoTally(rows, own, later, null)) === JSON.stringify(tally));
  check("switched on from a later card, the ones before it stay at nothing", Object.keys(ctx.roomBingoTally(rows, { members: all },
    ctx.bingoRule({ scoring: [{ from: "2026-12-20", bingo: [2, 1, 3] }] }), null)).length === 0);
  check("...and the live view says the same", ctx._bgRuleFor(own, card).line === 5 && ctx._bgRuleFor({ scoring: [{ from: "2026-12-20", bingo: [2, 1, 3] }] }, card) === null);
  ctx.EVENTS = [card];
}
const lbSrc = html.slice(html.indexOf("function loadLeaderboard("), html.indexOf("function loadLeaderboard(") + 20000);
check("the room board adds bingo points only for a room whose rule is on, after scoring, never in boardStandings",
  /var _bgRuleLb=_room&&typeof bingoRule==="function"\?bingoRule\(_room\):null;\s*if\(_bgRuleLb&&typeof roomBingoApply==="function"\)/.test(lbSrc) &&
  lbSrc.indexOf("roomBingoApply(") > lbSrc.indexOf("boardStandings(_scoreRows,roomScope("));
check("the belt never sees bingo points", /var belt=computeBeltLineage\(rows,/.test(lbSrc) && !/computeBeltLineage\([^)]*bingo/i.test(lbSrc));
check("the board reads its own rows for bingo, never this phone's picks", /roomBingoApply\(sorted,_boardRows,_room,_bgRuleLb,/.test(lbSrc) && !/preds/.test(blk.slice(blk.indexOf("function roomBingoTally("), blk.indexOf("function _bgRuleFor("))));

if (failures) { console.error(`\ncheck:bingo — ${failures} failed`); process.exit(1); }
console.log("\ncheck:bingo — all passed");
