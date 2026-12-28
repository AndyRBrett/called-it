// Guard: the Fight Lab must say what the board says, and must never take the
// app down with it.
//
// The lab (lab.html + lab/engine.js + lab/analytics.js) is a read-only reader
// of the same picks the board scores, so its failure mode is the recap's and
// Wrapped's: drift — a Fight IQ that credits points the board doesn't, a CLV
// with its sign flipped, a "hot streak" that counts the very fight it claims
// to predict. None of that throws. So this runs the engine against the REAL
// scoring lifted out of index.html and checks its answers, then boots the page
// headlessly under its own CSP (no 'unsafe-eval') with picks stubbed.
import http from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import vm from "node:vm";
import { launchChromium } from "./lib/browser.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(join(ROOT, "index.html"), "utf8");
let failures = 0;
const fail = (m) => { console.error("  ✗ " + m); failures++; };
const check = (name, cond) => cond ? console.log("  ✓ " + name) : fail(name);

// Load the two lab modules into one context, as the page does.
const ctx = vm.createContext({ console, Math, Date, JSON, Object, Array, String, Number, isFinite, parseFloat, Function });
ctx.globalThis = ctx;
vm.runInContext(readFileSync(join(ROOT, "lab/engine.js"), "utf8"), ctx, { filename: "lab/engine.js" });
vm.runInContext(readFileSync(join(ROOT, "lab/analytics.js"), "utf8"), ctx, { filename: "lab/analytics.js" });
const PE = ctx.PickEngine, FL = ctx.FightLab;
check("lab modules define PickEngine and FightLab", PE && FL);

// ------------------------------------------------------------ dream match --
// Dream match is make-believe, but on the app's own model: the same two names
// and seed tell the same story; across seeds the winner follows modelProb; a
// decision goes to whoever took most rounds; a finish ends the fight in the
// round it says; and a name the cache doesn't know is refused, not guessed.
{
  const DS = {
    "Ann Striker": { rec: "20-2-0", ko: 14, sub: 1, slpm: 6.1, td: 0.4, tdd: 80 },
    "Bea Grappler": { rec: "15-3-0", ko: 1, sub: 10, slpm: 2.2, td: 4.5, tdd: 60 },
  };
  const k = p => ({ modelProb: () => ({ p1: p, p2: 1 - p, confidence: 1 }) });
  const run = (seed, extra = {}) => FL.dreamMatch("Ann Striker", "Bea Grappler", Object.assign({ stats: DS, kernel: k(0.7), seed }, extra));
  check("dream match: same names and seed, same fight", JSON.stringify(run(4)) === JSON.stringify(run(4)));
  const many = Array.from({ length: 1500 }, (_, i) => run(i));
  const share = many.filter(m => m.winner === "Ann Striker").length / many.length;
  check("dream match: the winner follows the model (70% → " + Math.round(share * 100) + "%)", share > 0.64 && share < 0.76);
  check("dream match: every fight ends in the round it says, and only a finish ends early",
    many.every(m => m.log.length === m.round && (m.time ? m.log[m.log.length - 1].end : m.round === m.rounds && !m.log.some(r => r.end))));
  check("dream match: a decision goes to whoever took most rounds",
    many.filter(m => m.cards).every(m => m.log.filter(r => r.winner === m.winner).length > m.rounds / 2));
  check("dream match: a split decision has a dissenting card",
    many.filter(m => m.method === "Decision (Split)").every(m => m.cards[2] !== m.cards[0]));
  check("dream match: five rounds when asked, three otherwise", run(1, { rounds: 5 }).rounds === 5 && run(1, { rounds: 4 }).rounds === 3);
  check("dream match: an unknown name is refused, not guessed", JSON.stringify(FL.dreamMatch("Ann Striker", "Nobody", { stats: DS }).missing) === '["Nobody"]');
  check("dream match: finish rate counts UFC finishes over UFC wins, not career wins",
    FL.dreamFinishRate({ rec: "30-1-0", ko: 0, sub: 2, res: ["W Sub R2 2026", "W Sub R1 2025"] }, 2) === 0.85 &&
    FL.dreamFinishRate({ rec: "20-3-0", ko: 1, sub: 0, form: [{ r: "W" }, { r: "L" }, { r: "W" }, { r: "W" }] }, 1) === 1 / 3);
  check("dream match: no UFC history falls back to career wins",
    FL.dreamFinishRate({ rec: "10-0-0", ko: 0, sub: 0 }, 0) === 0.15 && FL.dreamFinishRate({ rec: "0-0-0" }, 0) === 0.45);
  check("dream match: no model, no edge (a coin flip)", FL.dreamMatch("Ann Striker", "Bea Grappler", { stats: DS, seed: 2 }).p1 === 0.5);
  check("dream match: the play-by-play names fighters by surname, never with he or she",
    many.slice(0, 200).every(m => m.log.every(r => r.lines.every(t => /Striker|Grappler/.test(t) && !/\b(he|she|his|her|him)\b/i.test(t)))));
}

// ------------------------------------------------------------ tournament --
// Eight from one weight class, the same bracket and results for everyone on a day.
// The class is named by its fighters' own bouts, a champion left out of the class
// list goes in where they fight, and the final is between whoever really got there.
{
  const S = {}, R = {}, wcs = ["Heavyweight", "Light Heavyweight", "Middleweight"], fights = [];
  const add = (n, r, opp) => { S[n] = { rec: "10-2-0", ko: 3, sub: 2, slpm: 4, td: 1, tdd: 60, opp }; if (r) R[n] = r; };
  wcs.forEach((w, c) => { for (let i = 1; i <= 12; i++) add(`${"ABC"[c]}${i} Fighter`, i, []); if (c !== 1) for (let i = 1; i <= 6; i++) fights.push({ wc: w, f1: { n: `${"ABC"[c]}${i} Fighter` }, f2: { n: `${"ABC"[c]}${i + 6} Fighter` } }); });
  ["P1 Champ", "P2 Champ", "P3 Champ", "P4 Extra", "P5 Extra", "P6 Extra"].forEach((n, i) => add(n, i + 1, [`${"CABCAB"[i]}2 Fighter`]));
  S["B1 Fighter"].slpm = 0;                                                             // no numbers: can't be simulated
  const cx = { stats: S, rankings: R, events: [{ fights }], kernel: { modelProb: () => ({ p1: 0.6 }) } };
  const cls = FL.weightClasses(cx), by = Object.fromEntries(cls.map((c) => [c.name, c.fighters]));
  check("tournament: each class is named by its own fighters' bouts, and one with none by its place in the rankings", cls.map((c) => c.name).join() === wcs.join());
  check("tournament: a champion the class list leaves out leads the class they fight in", by.Middleweight[0] === "P1 Champ" && by.Heavyweight[0] === "P2 Champ" && by["Light Heavyweight"][0] === "P3 Champ" && !cls.some((c) => c.fighters.includes("P4 Extra")));
  check("tournament: eight a class, and nobody without numbers", cls.every((c) => c.fighters.length === 8 && new Set(c.fighters).size === 8) && !by["Light Heavyweight"].includes("B1 Fighter"));
  const t = [0, 1, 2, 3].map((d) => FL.tournament(d, cx)), b = t[0].bracket;
  check("tournament: a new class each day, round and round", t.slice(0, 3).map((x) => x.name).join() === wcs.join() && t[3].name === t[0].name && FL.tournament(-1, cx).name === "Middleweight");
  check("tournament: the best two can only meet in the final", b[0] === by.Heavyweight[0] && b[1] === by.Heavyweight[7] && b.indexOf(by.Heavyweight[1]) >= 4);
  const run = FL.runTournament(b, 77, cx);
  check("tournament: the same day plays out the same way", JSON.stringify(run) === JSON.stringify(FL.runTournament(b, 77, cx)) && JSON.stringify(run) !== JSON.stringify(FL.runTournament(b, 78, cx)));
  const pair = (m) => [m.winner, m.loser].sort().join();
  check("tournament: four fights, then their winners, then the final over five rounds", run.length === 7 && pair(run[4]) === [run[0].winner, run[1].winner].sort().join() && pair(run[5]) === [run[2].winner, run[3].winner].sort().join() && pair(run[6]) === [run[4].winner, run[5].winner].sort().join() && run[6].rounds === 5);
  const rk = FL.matchup("P1 Champ", "A2 Fighter", { ...cx, events: [{ fights: [{ f1: { n: "P1 Champ", rk: "C" }, f2: { n: "X" } }] }] }).rows.find((r) => r.label === "Rank");
  check("a champion reads Champion in Matchup, not their pound-for-pound number", rk.a === "Champion" && rk.b === "#2", JSON.stringify(rk));
  check("tournament: no rankings, no bracket", FL.tournament(3, { stats: S, rankings: {}, events: [] }) === null);
}

// ---------------------------------------------------------------- fixture --
const C1 = "2026-08-29", C2 = "2026-09-26";   // C2 is on/after LOCKS_START: locks count
const bout = (a, b, winner, odds, extra) => Object.assign({
  lbl: "Main Card", wc: "Lightweight", f1: { n: a, r: "" }, f2: { n: b, r: "" },
  winner: winner || "", state: winner ? "post" : "pre", method: winner ? "KO/TKO" : "", odds: odds || null,
}, extra || {});
const EVENTS = [
  { name: "UFC Fight Night: One", date: C1, time: "22:00", prelimTime: "19:00", slug: "one", fotn: "A1", fights: [
    bout("A1", "B1", "A1", { f1: -200, f2: 170 }, { lbl: "Main Event" }),
    bout("A2", "B2", "B2", { f1: -300, f2: 260 }),                       // +260 dog wins → +1 bonus
    bout("A3", "B3", "A3", { f1: -150, f2: 130 }, { method: "Decision (Unanimous)", lbl: "Prelim", wc: "Women's Strawweight" }),
  ] },
  { name: "UFC 999: Two", date: C2, time: "22:00", prelimTime: "20:00", slug: "two", fights: [
    bout("C1", "D1", "C1", { f1: -120, f2: 100 }, { lbl: "Main Event" }),
    bout("C2", "D2", "D2", { f1: -400, f2: 320 }),
    bout("C3", "D3", "", { f1: -110, f2: -110 }),                         // undecided
  ] },
];
const ARCHIVE = { "2026-06-06": { name: "UFC Old", fights: [{ f1: "Z1", f2: "Y1", winner: "Z1", method: "Submission" }] } };
const env = { EVENTS, RESULTS_ARCHIVE: ARCHIVE, FIGHTER_STATS: {}, RANKINGS: {} };

let K;
const SCORING = readFileSync(join(ROOT, "scoring.js"), "utf8");
const KERNEL = readFileSync(join(ROOT, "kernel.js"), "utf8");
try { K = PE.loadKernel(KERNEL, env, undefined, SCORING); check("kernel runs scoring.js and kernel.js whole", true); }
catch (e) { fail("kernel failed to load from scoring.js + kernel.js: " + e.message); process.exit(1); }
// Nothing reads index.html for the kernel any more: handing it the page (the
// pre-kernel.js call) must fail loudly, not half-work.
{
  let refused = false;
  try { PE.loadKernel(html, env, undefined, SCORING); } catch (e) { refused = /kernel\.js source is required/.test(e.message); }
  check("loadKernel refuses index.html in place of kernel.js", refused);
}
check("kernel's LOCKS_START is the fixture's assumption (2026-09-26)", K.LOCKS_START === C2);

const eng = PE.createEngine({ adapters: [PE.ufcAdapter(env)], rules: { ufc: PE.ufcRules(K) } });
check("ufcAdapter keeps live cards and adds archived ones", eng.events("ufc").length === 3);
check("segments come from the bout label", eng.events("ufc")[1].bouts[2].segment === "prelims" && eng.events("ufc")[1].bouts[0].segment === "main");

const pick = (who, date, a, b, p, extra) => Object.assign(
  { user_id: "u-" + who, nickname: "🥊 " + who, event_date: date, f1: a, f2: b, pick: p, method: "", confidence: 0,
    updated_at: date + "T12:00:00Z" }, extra || {});
const rows = [
  pick("Andy", C1, "A1", "B1", "A1", { method: "KO/TKO", bonus_pick: "A1" }),
  pick("Andy", C1, "A2", "B2", "B2"),
  pick("Andy", C1, "B3", "A3", "A3", { method: "KO/TKO" }),                  // corners flipped in the row
  pick("Andy", C2, "C1", "D1", "C1", { confidence: 1 }),                     // lock hits: +1
  pick("Andy", C2, "C2", "D2", "C2", { confidence: 1 }),                     // lock misses: −1
  pick("Andy", C2, "C3", "D3", "C3", { confidence: 1 }),                     // undecided
  pick("Andy", "2026-06-06", "Z1", "Y1", "Z1", { method: "Sub" }),
  pick("Tristin", C1, "A1", "B1", "B1"),
  pick("Tristin", C1, "A2", "B2", "A2", { confidence: 3 }),                  // pre-LOCKS_START star: must not score
  pick("Tristin", C2, "C1", "D1", "D1"),
  pick("Tristin", C2, "C2", "D2", "D2", { method: "Dec" }),
];
const res = eng.resolvePicks(rows);
check("every fixture pick resolves to a bout (incl. flipped corners and the archive)", res.every((p) => p.bout));

// 1. Parity with the board: the engine's per-pick points plus FOTN equal the
//    board's own userPts for every player.
const board = K._lbScoreUsers(rows);
board.forEach((u) => {
  const sum = res.filter((p) => p.player === u.user_id).reduce((s, p) => s + p.points, 0) + (u.fotn || 0);
  check(`${u.nickname}: engine points ${sum} == board userPts ${K.userPts(u)}`, Math.abs(sum - K.userPts(u)) < 1e-9);
});
// 1a. The Bonus Pick against a list of winners, as scrape.py writes it: any of
//     them is right once, spelled either way, and it still is once the card has
//     moved to the archive. No list yet, nothing scored, nothing wrong.
{
  const bonusRows = [
    pick("Ann", C1, "A1", "B1", "B1", { bonus_pick: "Émile A2" }), pick("Ann", C1, "A2", "B2", "A2", { bonus_pick: "Émile A2" }),
    pick("Bo", C1, "A1", "B1", "B1", { bonus_pick: "B3" }),
    pick("Cy", "2026-06-06", "Z1", "Y1", "Y1", { bonus_pick: "Y1" }),
    pick("Di", "2026-06-06", "No", "Contest", "No", { bonus_pick: "Y1" }),   // its bout never reached the archive
  ];
  const score = (fotn, arc) => {
    const e = { ...env, EVENTS: [{ ...EVENTS[0], fotn }, EVENTS[1]], RESULTS_ARCHIVE: { "2026-06-06": { ...ARCHIVE["2026-06-06"], ...(arc ? { fotn: arc } : {}) } } };
    const k = PE.loadKernel(KERNEL, e, undefined, SCORING), en = PE.createEngine({ adapters: [PE.ufcAdapter(e)], rules: { ufc: PE.ufcRules(k) } });
    const lab = en.resolvePicks(bonusRows), out = {};
    k._lbScoreUsers(bonusRows).forEach((u) => {
      const mine = lab.filter((p) => p.player === u.user_id);
      check(`bonus: ${u.nickname} has the same points in Fight IQ and on the board`, FL.fightIQ(mine, { stats: {}, group: lab }).points === k.userPts(u));
      out[u.user_id.slice(2)] = u.fotn;
    });
    return JSON.stringify([out.Ann, out.Bo, out.Cy, out.Di]);
  };
  check("bonus: one of several winners pays once, however the name is accented", score(["A1", "Emile A2"]) === "[1,0,0,0]");
  check("bonus: winners not posted yet pay nobody", score(undefined) === "[0,0,0,0]");
  check("bonus: an archived card still pays", score(["B3"], ["Z1", "Y1"]) === "[0,1,1,1]");
}
const andyLocks = res.filter((p) => p.player === "u-Andy" && p.locked);
check("a lock on/after LOCKS_START is a lock; a pre-LOCKS_START star is not",
  andyLocks.length === 3 && !res.find((p) => p.player === "u-Tristin" && p.raw.confidence === 3).locked);

// 1b. Ghost identities: a device reset leaves a second user_id under the same
//     nickname (or a different case of it). The board shows one row per person;
//     so must every reader.
const ghosts = rows.concat([
  pick("Andy", C1, "A1", "B1", "B1", { user_id: "u-Andy-old" }),                    // same name, stale id, fewer picks
  Object.assign(pick("tristin", C1, "A3", "B3", "B3"), { user_id: "u-tristin-2", nickname: "👑 tristin" }), // case + emoji differ
]);
const kept = PE.boardRows(K, ghosts);
const ids = [...new Set(kept.map((r) => r.user_id))].sort();
check("boardRows keeps exactly the identities the board keeps (one per person)",
  JSON.stringify(ids) === JSON.stringify(K._lbScoreUsers(ghosts).map((u) => u.user_id).sort()) && ids.length === 2);
check("boardRows drops the ghost's rows rather than merging them", !kept.some((r) => r.user_id === "u-Andy-old" || r.user_id === "u-tristin-2"));

// 1c. Two cards on one date carrying the same pairing (a rebooked bout): the app
//     has always taken the FIRST card in EVENTS order; so must the engine.
{
  const dup = { EVENTS: [
    { name: "First", date: "2026-11-01", fights: [bout("X1", "Y1", "X1")] },
    { name: "Second", date: "2026-11-01", fights: [bout("X1", "Y1", "Y1")] },
  ], RESULTS_ARCHIVE: {} };
  const de = PE.createEngine({ adapters: [PE.ufcAdapter(dup)], rules: { ufc: PE.ufcRules(K) } });
  const hit = de.findBout("2026-11-01", "Y1", "X1");
  check("a pairing on two same-date cards resolves to the first card, as the app's loops do", hit && hit.event.name === "First");
}

// 2. Feed adapter: untrusted input, validated whole.
const feed = PE.feedAdapter({
  promotions: [{ id: "pfl", name: "PFL" }, { id: "ufc", name: "Fake UFC" }],
  events: [
    { promotion: "pfl", name: "PFL 1", date: "2026-10-10", bouts: [{ a: "P1", b: "Q1", winner: "P1", method: "KO/TKO", odds: { a: -150, b: 130 } }] },
    { promotion: "ufc", name: "UFC shadow", date: "2026-10-10", bouts: [{ a: "A", b: "B" }] },
    { promotion: "pfl", name: "Bad date", date: "10/10/2026", bouts: [{ a: "A", b: "B" }] },
    { promotion: "pfl", name: "Bad winner", date: "2026-10-11", bouts: [{ a: "A", b: "B", winner: "C" }] },
    { promotion: "pfl", name: "Twice", date: "2026-10-12", bouts: [{ a: "A", b: "a" }] },
  ],
});
check("feed: 'ufc' namespace is refused", feed.problems.some((p) => /reserved/.test(p)) && feed.problems.some((p) => /unknown promotion "ufc"/.test(p)));
check("feed: bad date, stray winner and one-fighter-twice are all dropped", feed.events().length === 1 && feed.problems.length === 5);
const both = PE.createEngine({ adapters: [PE.ufcAdapter(env), feed], rules: { ufc: PE.ufcRules(K) } });
check("feed events are namespaced and findable per promotion", both.findBout("2026-10-10", "Q1", "P1", "pfl") && !both.findBout("2026-10-10", "Q1", "P1", "ufc"));
const pflPick = both.resolvePicks([{ user_id: "x", event_date: "2026-10-10", f1: "P1", f2: "Q1", pick: "P1", method: "KO/TKO" }], "pfl")[0];
check("feed picks score on the simple rules (1 + 0.5 method)", pflPick.points === 1.5);
// The committed feed is LIVE data (extra.py publishes to it every few hours),
// so this is advisory, like check:intel's data.js cross-check: a failure here
// runs in the deploy gate and would block every publish, live UFC results
// included, over a data gap the app already handles (validateFeed drops a bad
// card at render). It reports; the fixture assertions above hold the contract.
try {
  const repo = JSON.parse(readFileSync(join(ROOT, "events-extra.json"), "utf8"));
  const probs = PE.validateFeed(repo).problems;
  if (probs.length) console.log("  ⚠ advisory: committed events-extra.json has cards the app will drop: " + probs.join("; "));
  else console.log("  ✓ (advisory) committed events-extra.json validates cleanly");
} catch (e) { console.log("  ⚠ advisory: committed events-extra.json unreadable: " + e.message); }

// 3. Odds history: orientation, surname-only names, CLV sign.
const series = { events: [{ event_id: "2026-09-27:two", concluded: true, bouts: [{
  f1: "D1", f2: "C1",   // reversed corners on purpose
  series: [{ at: "2026-09-20T00:00:00Z", f1_odds: 110, f2_odds: -130 }, { at: "2026-09-26T00:00:00Z", f1_odds: 150, f2_odds: -180 }],
  open: { at: "2026-09-20T00:00:00Z", f1_odds: 110, f2_odds: -130 }, close: { at: "2026-09-26T00:00:00Z", f1_odds: 150, f2_odds: -180 },
}, { f1: "Surname", f2: "Other", series: [{ at: "2026-09-20T00:00:00Z", f1_odds: -200, f2_odds: 170 }],
     open: { at: "2026-09-20T00:00:00Z", f1_odds: -200, f2_odds: 170 }, close: null }] }] };
const idx = FL.oddsIndex(series);
const hist = idx.lookup(C2, "C1", "D1");
check("odds lookup re-orients a reversed bout and tolerates a UTC-shifted event id", hist && hist.open.a === -130 && hist.close.a === -180);
check("odds lookup matches a surname-only series entry", !!idx.lookup(C2, "Jon Surname", "Ann Other"));
const c1 = res.find((p) => p.player === "u-Andy" && p.date === C2 && p.pick === "C1");
c1.updatedAt = "2026-09-21T00:00:00Z";
const clv = FL.pickCLV(c1, idx);
check("CLV is positive when the price moved toward the pick after it was made", clv && clv.atPick === -130 && clv.close === -180 && clv.pp > 0);
// A row stamped at or after the close (rewritten after the fight by a rename
// or a restore) can't say when the pick was made: no CLV, never a flat 0.
check("no CLV for a pick stamped at or after the closing line", FL.pickCLV(Object.assign({}, c1, { updatedAt: "2026-09-27T00:00:00Z" }), idx) === null &&
  FL.pickCLV(Object.assign({}, c1, { updatedAt: null }), idx) === null);

// 4. Fight IQ: no claims under the sample floor, no leaking the result.
const iq = FL.fightIQ(res.filter((p) => p.player === "u-Andy"), { odds: idx, stats: {}, group: res });
check("Fight IQ calls a thin history Casual", iq.archetype.key === "casual");
const andyBoard = board.find((u) => u.user_id === "u-Andy");
check("Fight IQ points include the FOTN bonus and equal the board total", andyBoard.fotn === 1 && iq.points === K.userPts(andyBoard));
// Two locks on one card: the main event (order 0) lands after the prelim-side
// bout (order 1), so a hit main event ends a skid a missed undercard lock started.
const skid = FL.fightIQ([
  { player: "p", date: C2, decided: true, correct: true, locked: true, side: 0, points: 2, bout: { order: 0, id: "m", competitors: [{ name: "C1" }, { name: "D1" }], result: { winner: "C1" } } },
  { player: "p", date: C2, decided: true, correct: false, locked: true, side: 0, points: -1, bout: { order: 1, id: "u", competitors: [{ name: "C2" }, { name: "D2" }], result: { winner: "D2" } } },
  { player: "p", date: C1, decided: true, correct: false, locked: true, side: 0, points: -1, bout: { order: 0, id: "o", competitors: [{ name: "A1" }, { name: "B1" }], result: { winner: "B1" } } },
], {});
check("lock skid orders same-card locks by when the result landed", skid.lockSkid === 0);
// Fight IQ card: deterministic, honest ratings, nothing under the floor.
{
  const thin = FL.fightCard(res.filter((p) => p.player === "u-Andy"), iq, { odds: idx, group: res });
  check("a thin history's card rates nothing it can't back (every trait is — below MIN_SAMPLE)", thin.traits.length === 6 && thin.traits.every((t) => t.rating === null) && thin.tier === "Rookie");
  // 10 underdog picks at +300 (market expects 2.5 wins); 5 hit -> Picking Underdogs 50 * 5 / 2.5 = 99 (cap).
  const mk = (i, win, odds, extra) => Object.assign({ player: "q", nickname: "🐶 Q", date: "2026-0" + (1 + (i % 5)) + "-10", decided: true, side: 0, correct: win,
    method: "", locked: false, points: win ? 1 : 0, event: { name: "E" + i },
    bout: { id: "b" + i, order: 0, division: "Lightweight", segment: "main", result: { winner: win ? "A" + i : "B" + i, method: "KO/TKO" },
            competitors: [{ name: "A" + i, odds }, { name: "B" + i, odds: -odds }] } }, extra || {});
  const dogPicks = Array.from({ length: 10 }, (_, i) => mk(i, i < 5, 300));
  const favPicks = Array.from({ length: 10 }, (_, i) => mk(10 + i, i < 5, -300));   // expected 7.5 wins, got 5 -> 33
  const all = dogPicks.concat(favPicks);
  const qiq = FL.fightIQ(all, { stats: {}, group: all });
  const qc = FL.fightCard(all, qiq, { group: all, belt: { holderBase: "q", reigns: [{ base: "q", defenses: 2 }, { base: "z", defenses: 0 }, { base: "q", defenses: 0 }] }, baseName: "q" });
  const tr = Object.fromEntries(qc.traits.map((t) => [t.key, t]));
  check("Picking Underdogs compares wins to what the odds expected (50 = the market)", tr.upset.rating === 99 && tr.upset.detail === "5W–5L on underdogs");
  check("Picking Favorites falls below 50 when favorites win less than priced", tr.chalk.rating === 33);
  // Every rating says what it means: a verdict in words, and what it was compared with.
  check("a rating reads as a verdict (99 → well above par, 33 → below par)", tr.upset.verdict === "Well above par" && tr.chalk.verdict === "Below par");
  // Fight Night XP: progression only. Q, by hand: 10 wins x10 + 5 wins at +300
  // x20 + 5 cards x25 + 2 reigns x100 + 2 defenses x40 = 605 -> LV 4 (600).
  {
    const x = qc.xp;
    check("XP adds up by the published rules (605 for Q)", x && x.total === 605, x && x.total);
    check("XP levels: 605 is LV 4, 395 short of LV 5", x.level === 4 && x.need === 395 && x.into === 5 && x.pct === 1);
    check("the level curve is 0, 100, 300, 600, 1000…", FL.levelFor(99) === 1 && FL.levelFor(100) === 2 && FL.levelFor(299) === 2 && FL.levelFor(300) === 3 && FL.xpForLevel(5) === 1000);
    check("badges: Q has First Blood and Title Holder, and nothing it didn't earn",
      JSON.stringify(x.badges.map((b) => b.key)) === '["first-blood","champ"]' && x.locked.length === FL.BADGES.length - 2);
    check("the XP breakdown names every source that paid", x.parts.map((p) => p.label).join("|") === "Correct picks|Underdog wins|Cards played|Title reigns|Title defenses");
    // Never goes down: a loss on a card already played costs nothing.
    const plus = all.concat([mk(20, false, -200, { date: "2026-01-10" })]);
    const noBelt = FL.fightCard(all, qiq, { group: all }).xp.total;
    check("XP never drops for a miss (a loss on a card already played adds 0)",
      noBelt === 325 && FL.fightCard(plus, FL.fightIQ(plus, { stats: {}, group: plus }), { group: plus }).xp.total === noBelt);
    // A monster night: 10 locked, method-right wins at +450 on one card.
    const grp = PE.methodGroup("KO/TKO");
    const mon = Array.from({ length: 10 }, (_, i) => mk(30 + i, true, 450, { date: "2026-06-06", locked: true, method: grp }));
    const mx = FL.fightCard(mon, FL.fightIQ(mon, { stats: {}, group: mon }), { group: mon }).xp;
    check("every pick-driven badge unlocks on the night that earns it",
      ["first-blood", "perfect", "odds", "dogs", "sniper", "locks", "streak"].every((k) => mx.badges.some((b) => b.key === k)));
    check("a monster night's XP: 10x(10+20+15+10) + 25 + 50 = 625", mx.total === 625, mx.total);
    // Streaks run in result order: an early-prelim loss (high bout order)
    // came BEFORE the main-card wins on the same card, whatever order the
    // rows arrived in (Supabase serves them newest-saved first).
    const cardA = Array.from({ length: 5 }, (_, i) => mk(40 + i, true, -150, { date: "2026-07-01", bout: Object.assign({}, mk(40 + i, true, -150).bout, { order: i }) }));
    const cardB = Array.from({ length: 5 }, (_, i) => mk(50 + i, true, -150, { date: "2026-07-08", bout: Object.assign({}, mk(50 + i, true, -150).bout, { order: i }) }))
      .concat([mk(59, false, -150, { date: "2026-07-08", bout: Object.assign({}, mk(59, false, -150).bout, { order: 9 }) })]);
    const st = cardA.concat(cardB);
    const sx = FL.fightCard(st, FL.fightIQ(st, { stats: {}, group: st }), { group: st }).xp;
    check("On Fire reads streaks in result order, not row order (5, then a prelim loss, then 5 is no 10-streak)",
      sx.tallies.streak === 5 && !sx.badges.some((b) => b.key === "streak"), sx.tallies.streak);
    // Perfect Night waits for the card: 3 wins in, 1 still pending.
    const today = new Date().toISOString().slice(0, 10);
    const live = Array.from({ length: 3 }, (_, i) => mk(60 + i, true, -150, { date: today }))
      .concat([mk(63, true, -150, { date: today, decided: false, correct: null })]);
    const decidedOnly = live.filter((p) => p.decided);
    const lx = FL.fightXP(decidedOnly, null, null, live, Date.now());
    const lxLater = FL.fightXP(decidedOnly, null, null, live, Date.now() + 3 * 86400000);
    check("Perfect Night isn't awarded while a pick on that card is still pending (so XP can't later drop)",
      lx.tallies.perfect === 0 && !lx.badges.some((b) => b.key === "perfect"));
    check("…and a card over 2 days old counts even if a bout never got a result (cancelled)", lxLater.tallies.perfect === 1);
    check("frames follow level (LV 4 is still the standard frame)", x.frame.key === "plain" && FL.levelFor(FL.xpForLevel(5)) === 5);
  }
  {
    const src = readFileSync(join(ROOT, "lab.html"), "utf8");
    const card = src.slice(src.indexOf("function fightCardEl("), src.indexOf("function fmtXP("));
    check("the card shows the level, XP bar and badges, built with h() (textContent) only",
      /fc-lv/.test(card) && /fc-badges/.test(card) && !/innerHTML/.test(card));
    check("the card says XP never touches the leaderboard", /never touch the leaderboard/.test(card));
  }
  check("a rating says what the odds expected (~2.5 underdog wins, ~7.5 favorite wins)",
    tr.upset.vs === "odds expected ~2.5 wins" && tr.chalk.vs === "odds expected ~7.5 wins");
  check("an unrated trait has no verdict and no comparison", qc.traits.filter((t) => t.rating == null).every((t) => t.verdict === null && t.vs === null));
  check("the best call is the longest-priced winner, the worst miss the shortest-priced loss", qc.bestCall.odds === 300 && qc.worstMiss.odds === -300);
  check("belt history counts only this player's reigns", qc.belt.reigns === 2 && qc.belt.defenses === 2 && qc.belt.longest === 3 && qc.belt.holding === true);
  check("recent form is the last five cards, W at half or better", qc.form.length === 5 && qc.form.every((f) => "WL".includes(f.r)));
  // A standard -110/-110 market: ten picks, five wins, is exactly average (50), not 48.
  const even = Array.from({ length: 10 }, (_, i) => mk(40 + i, i < 5, -110, { bout: { id: "e" + i, order: 0, division: "Lightweight", segment: "main",
    result: { winner: i < 5 ? "A" + i : "B" + i, method: "Dec" }, competitors: [{ name: "A" + i, odds: -110 }, { name: "B" + i, odds: -110 }] } }));
  const ec = FL.fightCard(even, FL.fightIQ(even, { stats: {}, group: even }), { group: even });
  check("ratings take the bookmaker's margin out: a coin-flip market at .500 rates exactly 50", ec.traits.find((t) => t.key === "chalk").rating === 50);
  check("exactly what the odds expected reads as on par", ec.traits.find((t) => t.key === "chalk").verdict === "On par");
  // Only favorites ever won, and only underdogs ever lost: both cells still fill.
  const favOnly = [mk(60, true, -200), mk(61, false, 150)];
  const fo = FL.fightCard(favOnly, FL.fightIQ(favOnly, { stats: {}, group: favOnly }), { group: favOnly });
  check("best call and worst miss come from every priced win and loss", fo.bestCall && fo.bestCall.odds === -200 && fo.worstMiss && fo.worstMiss.odds === 150);
  // Every archetype has its artwork in the repo (art/fight-iq/archetypes → scripts/card_art.py → lab/cards/<key>.jpg)
  // and lab.html points its card class at that file.
  {
    const labHtml = readFileSync(join(ROOT, "lab.html"), "utf8");
    const missing = Object.keys(FL.ARCHETYPES).filter((k) => ![k + ".jpg", k + "-2.jpg", k + "-3.jpg"].every((f) => existsSync(join(ROOT, "lab/cards", f))) ||
      !labHtml.includes(`.fc-${k}{--fc-art:url("lab/cards/${k}.jpg")`));
    check("every archetype has its three card pictures, and its card class uses the first" + (missing.length ? " (missing: " + missing.join(", ") + ")" : ""), missing.length === 0);
  }
  check("every archetype has a quip for the card", Object.keys(FL.ARCHETYPES).every((k) => FL.CARD_QUIPS[k]));
  // An underdog record is judged against the odds, not the player's own average:
  // 5 of 10 at +300 (2.5 expected) is the signature, and 5 of 10 on -300
  // favorites (7.5 expected) is the weakness, though both hit 50%.
  check("the signature and weakness read against the odds, not the raw hit rate",
    qc.signature && qc.signature.text === "Underdogs" && /odds expected 2\.5/.test(qc.signature.detail) && qc.weakness && qc.weakness.text === "Favorites");
  check("...and so do the insights: beating the odds on underdogs is never a warning",
    qiq.insights.some((i) => /^Underdogs: 5 of 10 right\. The odds expected about 2\.5\./.test(i.text) && i.good) &&
    qiq.insights.some((i) => /^Favorites: 5 of 10 right/.test(i.text) && !i.good));
  check("someone else's insights never say you", FL.fightIQ(all, { stats: {}, group: all, who: "Riley" }).insights.every((i) => !/\byou/i.test(i.text)));
  check("Market and Fight IQ count the same underdog picks", FL.versusMarket(all, idx).dogs.n === qiq.splits.find((x) => x.key === "Underdogs").rec.n);
  {
    // Alone on a board, "the group" is yourself: no rating of exactly 50.
    const solo = all.map((p) => Object.assign({}, p, { method: "KO/TKO", locked: true }));
    const other = solo.map((p) => Object.assign({}, p, { player: "z", nickname: "Z" }));
    const m = (group) => FL.fightCard(solo, FL.fightIQ(solo, { stats: {}, group }), { group }).traits.find((x) => x.key === "method").rating;
    check("method calling needs somebody else to compare with", m(solo) === null && m(solo.concat(other)) === 50);
    // What the last card changed, computed with and without it.
    const nightly = all.concat(Array.from({ length: 3 }, (_, i) => mk(80 + i, true, 300, { date: "2026-08-10" })));
    const sl = FL.sinceLast(nightly, nightly, { stats: {} });
    check("since the last card: its record, its XP (3 upsets x30, the card 25, a perfect night 50) and the ratings it moved",
      sl.date === "2026-08-10" && sl.rec.w === 3 && sl.rec.n === 3 && sl.xp === 165 && sl.badges.some((b) => b.key === "perfect") && sl.traits.every((x) => x.from !== x.to), JSON.stringify(sl));
    const bonus = nightly.map((p) => p.date === sl.date ? Object.assign({}, p, { event: Object.assign({}, p.event, { fotn: "X" }), raw: Object.assign({}, p.raw, { bonus_pick: "X" }), bonusHit: true }) : p);
    check("...and a right bonus pick counts once in that card's points, as on the board", FL.sinceLast(bonus, bonus, { stats: {} }).points === sl.points + 1 && FL.fightIQ(bonus, { stats: {} }).points === FL.fightIQ(nightly, { stats: {} }).points + 1);
    check("...and nothing to say after a first card", FL.sinceLast(nightly.slice(-3), nightly, { stats: {} }) === null);
    const nb = FL.nextBadges(qc.xp, 3);
    check("next badges are the nearest first, with how far along each is", nb.length === 3 && nb[0].have / nb[0].need >= nb[1].have / nb[1].need && nb[0].need > 0);
  }
  const sniper = FL.archetype({ n: 40, pct: 55 }, { dog: 0, fav: 0.5, contrarian: 0, finish: 0.5, grappler: 0 }, { n: 0 }, 20, 45);
  check("Method Sniper: 15+ methods called at 40%+", sniper.key === "method");
}
check("Fight IQ makes no split insight under MIN_SAMPLE", iq.insights.every((i) => i.kind === "clv" || i.kind === "locks" || i.kind === "rival"));
const st = { form: [{ r: "W" }, { r: "W" }, { r: "W" }, { r: "L" }], opp: ["ThisOpp", "O2", "O3", "O4"] };
check("win streak going in excludes the bout's own result", FL.streakBefore(st, "ThisOpp") === false);
check("win streak is read from the fights before the bout", FL.streakBefore({ form: [{ r: "L" }, { r: "W" }, { r: "W" }, { r: "W" }], opp: ["ThisOpp", "a", "b", "c"] }, "ThisOpp") === true);
check("a bout that isn't in the form list is not guessed at", FL.streakBefore(st, "Stranger") === null);

// 5. Backtest refuses bouts whose stats were fetched after the fight.
const S = { Z1: { rec: "10-0-0", slpm: 4, td: 1, form: [], fetched_at: "2026-09-01T00:00:00Z" },
            Y1: { rec: "5-5-0", slpm: 3, td: 1, form: [], fetched_at: "2026-09-01T00:00:00Z" } };
const bt = FL.backtest({ stats: S, rankings: {}, archive: ARCHIVE, kernel: K });
check("backtest excludes a bout scored with post-fight stats", bt.n === 0 && bt.excluded === 1);
S.Z1.fetched_at = S.Y1.fetched_at = "2026-06-01T00:00:00Z";
check("backtest scores a bout with pre-fight stats", FL.backtest({ stats: S, rankings: {}, archive: ARCHIVE, kernel: K }).n === 1);
const noRk = FL.backtest({ stats: S, rankings: {}, archive: ARCHIVE, kernel: K });
const withRk = FL.backtest({ stats: S, rankings: { Y1: 1 }, archive: ARCHIVE, kernel: K });
check("backtest ignores today's rankings (they can reflect the result)", noRk.brier === withRk.brier);

// 6. Watch Party ticker replays the card in result order.
const card2 = eng.events("ufc").find((e) => e.date === C2);
const feedTxt = FL.activityTicker(card2, res).map((x) => x.text);
check("ticker reports a lock hit and a lock miss", feedTxt.some((t) => /Andy's lock hit/.test(t)) && feedTxt.some((t) => /Andy's lock missed/.test(t)));
check("ticker names the lone caller of an upset", feedTxt.some((t) => /Tristin called the \+320 upset/.test(t)));
check("ticker announces a leader", feedTxt.some((t) => /lead/.test(t)));
check("ticker lists the latest bout first, its result line leading", /^C1 def\. D1/.test(feedTxt[0]));

check("ticker still tells the results when nobody picked the card", FL.activityTicker(card2, []).length === 2);

// 6b. Matchup: a fighter with no UFC fights has no numbers, not zeros that lose
//     every row; and UFC finishes are measured against UFC wins.
{
  const MS = {
    Vet: { rec: "21-6-0", ko: 4, sub: 1, slpm: 4.6, acc: 46, td: 1, tdd: 60, res: ["W Dec", "W KO", "W KO", "W KO", "W KO", "W Sub", "L Dec"] },
    New: { rec: "9-0-0", ko: 0, sub: 0, slpm: 0, acc: 0, td: 0, tdd: 0, res: [] },
    Dec: { rec: "18-2-0", ko: 0, sub: 1, slpm: 3, acc: 40, td: 1, tdd: 60, res: ["W Dec", "W Dec", "W Dec", "W Sub"] },
  };
  const mk2 = (factors) => ({ modelProb: () => ({ p1: 0.6, p2: 0.4, factors }) });
  const a = FL.matchup("Vet", "New", { stats: MS, kernel: mk2([{ label: "+4\" reach", pts: 16 }, { label: "2yr older", pts: -8 }, { label: "striking volume", pts: 6 }]) });
  const row = (m, l) => m.rows.find((r) => r.label === l);
  check("a fighter with no UFC fights shows a dash, and nobody wins the row",
    ["Strikes landed a minute", "Striking accuracy %", "Takedowns per 15 min", "Takedown defense %"].every((l) => row(a, l).b === "—" && row(a, l).edge === 0) &&
    a.notes.some((n) => /No UFC striking or grappling numbers yet for New/.test(n)));
  check("the model's reasons read as sentences, by fighter",
    a.notes.includes("The model likes Vet for reach and striking volume.") && a.notes.includes("The model likes New for age."));
  const b = FL.matchup("Vet", "Dec", { stats: MS });
  check("finish rates count UFC finishes over UFC wins (83% vs 25%, not 24% vs 6%)", b.notes.some((n) => /83% of UFC wins vs 25%/.test(n)), b.notes.join(" | "));
}

// 7. Market math is de-vigged: an even line reads 50/50, not 47.6/47.6.
const dv = PE.deVig(-110, -110);
check("de-vig of -110/-110 is exactly 50/50", Math.abs(dv.a - 0.5) < 1e-12 && Math.abs(dv.b - 0.5) < 1e-12);

// 7b. Stage 3: one scoring rulebook. Every scoring function is defined once, in
//     scoring.js — never again inline in index.html, where a second copy could
//     drift — and the kernel runs that file rather than slicing it from HTML.
{
  const idx = readFileSync(join(ROOT, "index.html"), "utf8");
  const dupes = ["nmKey", "nmEq", "nmBout", "splitNick", "dogPtsFor", "dogPtsForPick", "userPts", "locksOn", "isLockPick",
    "lockPtsFor", "pickPts", "scoreMethod", "_boutLookup", "_findFightResult", "_isMainCardPick", "_eventFinished",
    "_lbScoreUsers", "boardStandings", "standingsKeep", "computeBeltLineage", "sportBout", "sportStandings", "isMainCardBout", "isEarlyPrelimBout"].filter((f) => idx.includes(`function ${f}(`) || (SCORING.split(`function ${f}(`).length - 1) !== 1);
  check("each scoring function is defined exactly once, in scoring.js", dupes.length === 0 || (console.error("    " + dupes.join(", ")), false));
  // A local of the same name in index.html shadows the global inside that
  // function — stage 4 first called its scoped board "standings", which
  // computeCardRecap's own `var standings` hid, breaking every recap.
  const globals = [...SCORING.matchAll(/^function ([\w$]+)\(/gm)].map((m) => m[1]);
  const code = idx.replace(/^\s*\/\/.*$/gm, "");
  const params = new Set([...code.matchAll(/function\s*[\w$]*\s*\(([^)]*)\)/g)].flatMap((m) => m[1].split(",").map((x) => x.trim())));
  const shadowed = globals.filter((g) => params.has(g) || new RegExp(`(?:\\bvar|\\blet|\\bconst)\\s+${g.replace(/\$/g, "\\$")}\\b`).test(code));
  check("no index.html local shadows a scoring.js function", shadowed.length === 0 || (console.error("    " + shadowed.join(", ")), false));
  check("index.html loads scoring.js after data.js and before its own script",
    /<script src="data\.js"><\/script>[\s\S]*?<script src="scoring\.js\?v=[^"]+"><\/script>/.test(idx) && idx.indexOf('src="scoring.js') < idx.indexOf("var SUPABASE_URL="));
  // One version, three places: scoring.js's own, the page's request + expectation, the SW precache.
  const vFile = (/var SCORING_VERSION="([^"]+)"/.exec(SCORING) || [])[1];
  const vSrc = (/<script src="scoring\.js\?v=([^"]+)">/.exec(idx) || [])[1];
  const vExpect = (/var SCORING_EXPECT="([^"]+)"/.exec(idx) || [])[1];
  const vSw = (/'\.\/scoring\.js\?v=([^']+)'/.exec(readFileSync(join(ROOT, "sw.js"), "utf8")) || [])[1];
  check(`scoring.js version agrees in all four places (${vFile})`, !!vFile && vFile === vSrc && vFile === vExpect && vFile === vSw ||
    (console.error(`    file=${vFile} src=${vSrc} expect=${vExpect} sw=${vSw}`), false));
  check("the kernel slices nothing out of index.html (no sliceBlock / sliceFn, no marker lists)",
    !("sliceBlock" in PE) && !("sliceFn" in PE) && !("KERNEL_BLOCKS" in PE) && !/indexOf\("\/\/ " \+ name/.test(readFileSync(join(ROOT, "lab/engine.js"), "utf8")));
  // kernel.js: the fight model and the intel filters, defined once, there.
  const kFns = [...KERNEL.matchAll(/^function ([\w$]+)\(/gm)].map((m) => m[1]);
  const kDupes = kFns.filter((f) => idx.includes(`function ${f}(`));
  check(`each kernel.js function (${kFns.length}) is defined there and not again in index.html`,
    kFns.includes("modelEdge") && kFns.includes("intelItemsFor") && kDupes.length === 0 || (console.error("    " + kDupes.join(", ")), false));
  const kShadowed = kFns.filter((g) => params.has(g) || new RegExp(`(?:\\bvar|\\blet|\\bconst)\\s+${g.replace(/\$/g, "\\$")}\\b`).test(code));
  check("no index.html local shadows a kernel.js function", kShadowed.length === 0 || (console.error("    " + kShadowed.join(", ")), false));
  check("index.html loads kernel.js right after scoring.js, before its own script",
    /<script src="scoring\.js\?v=[^"]+"><\/script>\s*(?:<!--[\s\S]*?-->\s*)?<script src="kernel\.js\?v=[^"]+"><\/script>/.test(idx) && idx.indexOf('src="kernel.js') < idx.indexOf("var SUPABASE_URL="));
  const kvFile = (/var KERNEL_VERSION="([^"]+)"/.exec(KERNEL) || [])[1];
  const kvSrc = (/<script src="kernel\.js\?v=([^"]+)">/.exec(idx) || [])[1];
  const kvExpect = (/KERNEL_EXPECT="([^"]+)"/.exec(idx) || [])[1];
  const kvSw = (/'\.\/kernel\.js\?v=([^']+)'/.exec(readFileSync(join(ROOT, "sw.js"), "utf8")) || [])[1];
  check(`kernel.js version agrees in all four places (${kvFile})`, !!kvFile && kvFile === kvSrc && kvFile === kvExpect && kvFile === kvSw ||
    (console.error(`    file=${kvFile} src=${kvSrc} expect=${kvExpect} sw=${kvSw}`), false));
}

// 8. Wiring: the app links to the lab, and the SW never serves one page as the other.
check("index.html links to lab.html from the More menu", /id="labBtn"[^>]*href="lab\.html"|href="lab\.html"[^>]*id="labBtn"/.test(html));
const sw = readFileSync(join(ROOT, "sw.js"), "utf8");
check("sw.js caches lab.html under its own key (never over the app shell './')", /lab\.html/.test(sw) && /'\.\/lab\.html'/.test(sw));
check("sw.js keeps the lab's data network-first", /odds-series\.json/.test(sw) && /\/lab\//.test(sw));
check("sw.js precaches scoring.js and serves it network-first (it must match the page)",
  /'\.\/scoring\.js\?v=[^']+'/.test(sw.slice(sw.indexOf("var core"), sw.indexOf("var core") + 200)) && /isScoring/.test(sw) && /\|\| isScoring \|\|/.test(sw)
  && /isScoring \? req\.url/.test(sw));

// ---------------------------------------------------------------- browser --
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require("playwright")); } catch { try { ({ chromium } = require("playwright-core")); } catch { chromium = null; } }
if (!chromium) { fail("Playwright not installed — run npm install"); }
else {
  const TYPES = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".woff2": "font/woff2", ".png": "image/png" };
  const server = http.createServer((req, res2) => {
    let p = decodeURIComponent(req.url.split("?")[0]);
    if (p === "/") p = "/index.html";
    const file = join(ROOT, p);
    if (!file.startsWith(ROOT) || !existsSync(file)) { res2.writeHead(404); res2.end(); return; }
    res2.writeHead(200, { "content-type": TYPES[extname(file)] || "application/octet-stream" });
    res2.end(readFileSync(file));
  });
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await launchChromium(chromium);
  try {
    // Real data.js; picks stubbed with rows on real bouts from it.
    const dctx = vm.createContext({}); vm.runInContext(readFileSync(join(ROOT, "data.js"), "utf8"), dctx);
    const stub = [];
    dctx.EVENTS.filter((e) => e.fights.some((f) => f.winner)).forEach((e) => e.fights.forEach((f, i) => {
      ["Andy", "Tristin", "Torrey"].forEach((who, j) => stub.push({ user_id: "u-" + who, nickname: "🥊 " + who, event_date: e.date,
        f1: f.f1.n, f2: f.f2.n, pick: (i + j) % 3 ? f.f1.n : f.f2.n, method: ["KO/TKO", "Sub", "Dec"][(i + j) % 3], confidence: 0,
        updated_at: e.date + "T10:00:00Z", event_name: e.name, bonus_pick: null }));
    }));
    // Ghosts, as seen in production: a second "T" and a different-case "Jpe$o".
    const firstBout = stub[0];
    stub.push(Object.assign({}, firstBout, { user_id: "u-Andy-ghost", nickname: "🦍 Andy" }));
    stub.push(Object.assign({}, firstBout, { user_id: "u-torrey-ghost", nickname: "🚀 torrey" }));
    const page = await browser.newPage();
    const errs = [];
    page.on("pageerror", (e) => errs.push("Uncaught: " + e.message));
    page.on("console", (m) => { if (m.type() === "error") errs.push("Console: " + m.text()); });
    const picksAuth = [];
    await page.route(/supabase\.co/, (route) => {
      if (/\/rest\/v1\/picks/.test(route.request().url())) picksAuth.push(route.request().headers()["authorization"]);
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(stub) });
    });
    // The ✍️ scouting report: stub the model's answer, record what was asked.
    const iqCalls = [];
    await page.route(/functions\/v1\/ai-breakdown/, (route) => {
      iqCalls.push(Object.assign(JSON.parse(route.request().postData() || "{}"), { __auth: route.request().headers()["authorization"] }));
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ breakdown: "You pick like a nature documentary.", tone: "a dry narrator" }) });
    });
    await page.addInitScript(() => { try { localStorage.setItem("ufc_uid", "u-Andy"); localStorage.setItem("ufc_name", "🥊 Andy");
      localStorage.setItem("ufc_sb_session", JSON.stringify({ access_token: "tok-andy", refresh_token: "rt", expires_at: Math.floor(Date.now() / 1000) + 3600, user_id: "u-Andy" })); } catch (e) {} });
    await page.goto(base + "/lab.html#iq", { waitUntil: "load", timeout: 20000 });
    await page.waitForFunction(() => !/Loading the lab/.test(document.getElementById("main").textContent), null, { timeout: 15000 });
    // The kernel is kernel.js now, so the Lab never waits on index.html (fetched
    // only for theme colours): held forever, the Lab still boots and scores.
    {
      const nb = await browser.newPage();
      await nb.route(/supabase\.co/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(stub) }));
      await nb.route(/\/index\.html/, () => {});   // never answered
      const asked = [];
      nb.on("request", (r) => asked.push(new URL(r.url()).pathname));
      await nb.goto(base + "/lab.html#iq", { waitUntil: "domcontentloaded", timeout: 20000 });
      const booted = await nb.waitForFunction(() => !/Loading the lab/.test(document.getElementById("main").textContent), null, { timeout: 15000 }).then(() => true, () => false);
      const txt = booted ? await nb.evaluate(() => document.getElementById("main").innerText) : "";
      check("the Lab boots with index.html unanswered (the kernel is kernel.js, never sliced from the page)",
        booted && txt.length > 40 && !/hit an error|couldn't start|could not load/.test(txt) && asked.includes("/kernel.js"));
      await nb.close();
    }
    const tabs = ["iq", "week", "matchup", "market", "party"];
    check("every tab is on screen at once, on a normal phone and the smallest one", await (async () => {
      const was = page.viewportSize(), bad = [];
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 640 });
        const r = await page.evaluate(() => [...document.querySelectorAll("#tabs button")].map((b) => { const x = b.getBoundingClientRect(); return { t: b.dataset.tab, ok: x.left >= 0 && x.right <= innerWidth && b.scrollWidth <= b.clientWidth + 1 }; }));
        if (r.map((x) => x.t).join() !== tabs.join()) bad.push("tabs: " + r.map((x) => x.t));
        r.filter((x) => !x.ok).forEach((x) => bad.push(`${width}px: ${x.t}`));
      }
      await page.setViewportSize(was);
      return bad.length === 0 || (console.error("    " + bad.join("; ")), false);
    })());
    for (const t of tabs) {
      await page.click(`#tabs button[data-tab="${t}"]`);
      await page.waitForTimeout(150);
      const txt = await page.evaluate(() => document.getElementById("main").innerText);
      check(`lab tab "${t}" renders without an error panel`, txt.length > 40 && !/hit an error|couldn't start|could not load/.test(txt));
    }
    // Matchup is picked from a menu of real, upcoming bouts, never typed:
    // every pair offered has two stats profiles, and a choice re-compares.
    await page.click('#tabs button[data-tab="matchup"]');
    const mu = await page.evaluate(() => {
      const menu = document.querySelector("#main select.mu-bout");
      const opts = menu ? [...menu.querySelectorAll("option")].map((o) => o.value) : [];
      const pairs = opts.map((v) => v.split("\n"));
      const cards = menu ? menu.querySelectorAll("optgroup").length : 0;
      const withBouts = L.engine.upcoming(new Date(), "ufc").filter((ev) => ev.bouts.some((b) => b.competitors && FIGHTER_STATS[b.competitors[0].name] && FIGHTER_STATS[b.competitors[1].name])).length;
      const next = opts.find((v) => v !== menu.value);
      if (next) { menu.value = next; menu.dispatchEvent(new Event("change")); }
      const head = [...document.querySelectorAll("#main table.cmp th")].map((t) => t.textContent);
      return { text: document.querySelectorAll("#main input[type=text]").length, selects: document.querySelectorAll("#main select").length,
        n: opts.length, allProfiled: pairs.every((p) => p.length === 2 && FIGHTER_STATS[p[0]] && FIGHTER_STATS[p[1]]),
        cards, withBouts, updated: !!next && next.split("\n").every((n) => head.includes(n)) };
    });
    check("Matchup is one menu of upcoming bouts (no free text, no any-two-fighters menus), each pair profiled, re-comparing on change",
      mu.text === 0 && mu.selects === 1 && mu.n > 0 && mu.allProfiled && mu.updated);
    const go = await page.evaluate(() => {
      const box = () => document.querySelector("#main a.dm-btn"), two = document.querySelector("#main select.mu-bout").value.split("\n"), rows = L.rows, ls = localRows, o = {};
      L.rows = []; localRows = () => []; render(); o.pick = [box().textContent, box().getAttribute("href")];
      const day = pickDate(two[0], two[1]), had = (d) => { localRows = () => [{ event_date: d, f1: two[1], f2: two[0], pick: two[1] }]; render(); }; had("2020-01-01"); o.rematch = box().textContent; had(day); o.have = [box().textContent, /You have /.test(document.getElementById("main").textContent)];
      o.want = "./#pick=" + two.map(encodeURIComponent).join("~"); localRows = ls; L.rows = rows; o.old = pickDate("Nobody", two[1]);
      setTab("market"); const mv = document.querySelector("#main button.mv"), vs = mv && mv.getAttribute("aria-label"); if (mv) { mv.click(); o.mv = L.tab === "matchup" && L.pair.split("\n").every((n) => vs.includes(n)); } else { o.mv = true; setTab("matchup"); }
      L.pair = two.join("\n"); render(); return o;
    });
    check("a fight you've read about can be picked from there, and says who you have", go.pick[0] === "Pick this fight" && go.pick[1] === go.want && go.have[0] === "Change your pick" && go.have[1] && !go.old && go.rematch === "Pick this fight", JSON.stringify(go));
    check("a fight whose odds moved opens those two in Matchup", go.mv, JSON.stringify(go));
    check("one tap on a matchup plays that same fight out", await page.evaluate(() => {
      const two = document.querySelector("#main select.mu-bout").value.split("\n");
      [...document.querySelectorAll("#main .dm-btn")].find((b) => /Play this fight out/.test(b.textContent)).click();
      const vs = [...document.querySelectorAll("#dm-stage .dm-vs span")].map((s) => s.textContent);
      const back = [...document.querySelectorAll("#main .seg button")].find((b) => /Upcoming/.test(b.textContent)); back.click();
      return vs.join() === two.join() && document.querySelector("#main select.mu-bout").value === two.join("\n"); }));
    check("...and it offers every upcoming card with a comparable bout (" + mu.withBouts + ")", mu.cards === mu.withBouts);
    // Dream match plays two cached fighters out on a tap.
    await page.click('#main .seg button:has-text("Dream match")');
    const dm = await page.evaluate(() => new Promise((res) => {
      const btn = [...document.querySelectorAll("#main .dm-btn")].find((b) => /Play it out/.test(b.textContent));
      if (!btn) return res(null);
      const inputs = document.querySelectorAll("#main .dm-pick input");
      const n = Object.keys(FIGHTER_STATS);
      if (!inputs[0].value) inputs[0].value = n[0];
      if (!inputs[1].value || inputs[1].value === inputs[0].value) inputs[1].value = n[1];
      btn.click();
      setTimeout(() => res({ vs: !!document.querySelector("#dm-stage .dm-vs"), lines: document.querySelectorAll("#dm-stage .dm-line").length, err: !!document.querySelector("#dm-stage .err"), tape: document.querySelectorAll("#main details table.cmp tr").length }), 2600);
    }));
    check("Dream match plays out on a tap (the matchup and the first lines show)", dm && dm.vs && dm.lines >= 1 && !dm.err);
    check("...with any two fighters' numbers side by side under it", dm && dm.tape > 5);
    // Links and saved tabs from when Dream match and Schedule were tabs.
    check("old links still land: #dream on the dream match, #hub on the schedule, opened", await page.evaluate(() => {
      setTab("dream"); const d = L.tab === "matchup" && !!document.querySelector("#main .dm-pick");
      setTab("hub"); const s = [...document.querySelectorAll("#main details")].find((x) => /Schedule/.test(x.textContent));
      const ok = d && L.tab === "week" && !!s && s.open && s.querySelectorAll(".sch").length > 0; return ok; }));
    check("with no UFC card coming, Fight Week still lists the other promotions' cards", await page.evaluate(() => {
      const next = L.engine.nextEvent; L.engine.nextEvent = () => null; setTab("hub");
      const s = [...document.querySelectorAll("#main details")].find((x) => /Schedule/.test(x.textContent)), ok = /No upcoming UFC card/.test(document.getElementById("main").textContent) && !!s && s.open && s.querySelectorAll(".sch").length > 0;
      L.engine.nextEvent = next; return ok; }));
    const cup = await page.evaluate(async () => {
      localStorage.removeItem("ufc_tourney"); L.cup = null; setTab("tournament"); const q = (x) => document.querySelector(x), all = (x) => [...document.querySelectorAll(x)], tap = (i, k) => q(`[data-k="${i}-${k}"]`).click();
      const o = { on: L.tab === "matchup" && L.mode === "cup", first: all(".cup-f").length };
      for (let i = 0; i < 6; i++) tap(i, 0); o.open = all(".cup-f").length; o.early = !!q(".cup-go"); tap(6, 0); o.ready = !!q(".cup-go");
      tap(0, 1); o.dropped = [L.cup.calls[4], L.cup.calls[6]].join(); o.kept = L.cup.calls[5]; tap(4, 0); tap(6, 0);
      const saved = JSON.parse(localStorage.ufc_tourney); q(".cup-go").click(); const c = L.cup;
      o.score = c.score === c.res.filter((r, i) => r.w === c.calls[i]).length && c.run === 1 && c.best === c.score; o.day = saved.day === cupDay();
      all("button").find((b) => /Skip to the end/.test(b.textContent))?.click(); await new Promise((r) => setTimeout(r, 400)); all("button").find((b) => /Skip to the end/.test(b.textContent))?.click();
      o.rows = all(".cup-s").length; o.ticks = all(".cup-s.hit").length === c.score; o.said = q(".cup-win").textContent.includes("You called " + c.score + " of 7"); o.champ = q(".cup-win b").textContent === c.res[6].w;
      o.share = cupShareText(c); L.cup = null; render(); o.back = all(".cup-s").length === 7 && !q(".cup-f");
      const before = localStorage.ufc_tourney; all("button").find((b) => b.textContent === "Another bracket").click(); tap(0, 0); o.free = localStorage.ufc_tourney === before && L.cup.name !== c.name;
      const y = JSON.parse(before); y.day--; localStorage.ufc_tourney = JSON.stringify(y); L.cup = null; o.next = [cupToday().run, cupToday().best === y.best, cupToday().calls.length].join(); y.day--; localStorage.ufc_tourney = JSON.stringify(y); o.missed = cupToday().run;
      o.junk = ["{", '{"day":1}', "null", "[]"].every((x) => { localStorage.ufc_tourney = x; return cupToday().bracket.length === 8; }); localStorage.removeItem("ufc_tourney"); L.cup = null; L.mode = ""; return o;
    });
    check("the tournament opens each round from your own calls, and runs once all seven are in", cup.on && cup.first === 4 && cup.open === 7 && !cup.early && cup.ready, JSON.stringify(cup));
    check("changing a call takes that fighter out of the rounds after it, and nothing else", cup.dropped === "," && !!cup.kept, JSON.stringify(cup));
    check("it marks each call, names the winner and is still there when you come back", cup.score && cup.day && cup.rows === 7 && cup.ticks && cup.said && cup.champ && cup.back, JSON.stringify(cup));
    check("shared, it says how you did and never who won", /^Called It! tournament: .+\n[🟩🟥]+ [🟩🟥]+ [🟩🟥]\n\d of 7 called/u.test(cup.share), cup.share);
    check("a bracket for fun leaves the day's alone; a day in a row counts, a missed one starts over, a broken save starts clean", cup.free && cup.next === "1,true,0" && cup.missed === 0 && cup.junk, JSON.stringify(cup));
    check("a fight to study opens that fight in Matchup, even after a dream match", await page.evaluate(() => {
      setTab("dream"); setTab("week"); const row = document.querySelector("#main button.study"); if (!row) return false;
      const want = row.querySelector("strong").textContent; row.click();
      const m = document.querySelector("#main select.mu-bout"); return !!m && m.value.split("\n").join(" vs ") === want; }));
    await page.click('#tabs button[data-tab="iq"]');
    const iqTxt = await page.evaluate(() => document.getElementById("main").textContent);
    check("Fight IQ opens on the viewer's own picks and shows an archetype", /\(you\)/.test(await page.evaluate(() => document.querySelector("select").selectedOptions[0].textContent)) && /Record/.test(iqTxt));
    const fcard = await page.evaluate(() => { const c = document.querySelector("#main .fcard"); return c ? { cls: c.className, traits: c.querySelectorAll(".fc-trait").length, text: c.textContent } : null; });
    const art = await page.evaluate(() => new Promise((res) => {
      const c = document.querySelector("#main .fcard"), bg = c ? getComputedStyle(c).backgroundImage : "";
      const m = /url\("?([^")]+\.jpg)"?\)/.exec(bg);
      if (!m) return res({ bg, ok: false });
      const im = new Image(); im.onload = () => res({ bg, ok: im.naturalWidth === 1080 }); im.onerror = () => res({ bg, ok: false }); im.src = m[1];
    }));
    check("the card wears its assigned artwork, and the image loads", art.ok && /lab\/cards\/[a-z]+(-[23])?\.jpg/.test(art.bg));
    const legible = await page.evaluate(() => {
      const c = document.querySelector("#main .fcard"), panel = getComputedStyle(c.querySelector(".fc-traits")).backgroundColor;
      const a = (col) => { const m = /rgba?\(([^)]+)\)/.exec(col); const p = m ? m[1].split(",").map(Number) : []; return p.length === 4 ? p[3] : 1; };
      const mut = Object.keys(FightLab.ARCHETYPES).map((k) => { const el = document.createElement("div"); el.className = "fcard fc-" + k; document.body.appendChild(el);
        const v = getComputedStyle(el).getPropertyValue("--fc-mut"); el.remove(); return a(v.trim()); });
      const rated = [...c.querySelectorAll(".fc-trait")].filter((t) => t.querySelector(".rt").textContent !== "—");
      return { panel: a(panel), mutMin: Math.min(...mut), rated: rated.length,
        verdicts: rated.every((t) => /^(Well above|Above|On|Below|Well below) par$/.test((t.querySelector(".dt b") || {}).textContent || "")),
        key: /50 = par/.test(c.querySelector(".fc-foot").textContent) };
    });
    check("the ratings sit on a dark panel and every palette's subtext is ≥90% opaque", legible.panel >= 0.45 && legible.mutMin >= 0.9);
    check("every rated trait on the card leads with its verdict, and the footnote explains 50 = par", legible.rated >= 1 && legible.verdicts && legible.key);
    check("Fight IQ opens on the viewer's collectible card, themed by archetype, six traits",
      !!fcard && /\bfc-[a-z]+\b/.test(fcard.cls) && fcard.traits === 6 && /Fight IQ/.test(fcard.text));
    // Share hands over the card itself (a PNG), not a link to the page.
    await page.evaluate(() => { window.__shared = null; navigator.canShare = () => true; navigator.share = (d) => { window.__shared = d; return Promise.resolve(); }; });
    await page.waitForFunction(() => document.querySelector("#main .fc-actions button"), null, { timeout: 5000 });
    let shared = null;
    for (let i = 0; i < 20 && !(shared && shared.files); i++) {
      await page.click("#main .fc-actions button");
      await page.waitForTimeout(150);
      shared = await page.evaluate(() => { const d = window.__shared; return d ? { files: d.files ? d.files.map((f) => ({ type: f.type, size: f.size, name: f.name })) : null, url: d.url || null } : null; });
    }
    check("Share card sends the card as a PNG image, not a link",
      !!shared && !!shared.files && shared.files.length === 1 && shared.files[0].type === "image/png" && shared.files[0].size > 20000 && /\.png$/.test(shared.files[0].name) && !shared.url);
    // Card art: three pictures per archetype, all at card width; players who
    // share an archetype get different ones (join order = smallest picks.id,
    // so a newcomer never moves anyone); the viewer's card wears a picture of
    // their own archetype.
    const bad = await page.evaluate(() => Promise.all(Object.keys(FightLab.ARCHETYPES).flatMap((k) => [0, 1, 2].map((v) => cardArtPath(k, v)))
      .map((path) => new Promise((res) => { const im = new Image(); im.onload = () => res(im.naturalWidth === 1080 ? null : path); im.onerror = () => res(path); im.src = path; }))));
    check("all 30 card pictures (3 per archetype) load at card width" + (bad.filter(Boolean).length ? " (bad: " + bad.filter(Boolean).join(", ") + ")" : ""),
      bad.length === 30 && !bad.some(Boolean));
    const deal = await page.evaluate(() => {
      const board = players().map((u) => ({ arch: _archetypes().map[u.player], path: cardArtFor(u.player) }));
      const h = (x) => _artHash(x) % CARD_VERSIONS;
      const clash = []; for (let i = 0; clash.length < 3 && i < 5000; i++) if (h("c" + i) === h("c0")) clash.push("c" + i);   // all want one slot
      const three = assignCardArt(clash.map((id, i) => ({ id, arch: "dog", joined: i + 1, first: "2026-01-01" })));
      const mixed = assignCardArt([{ id: clash[0], arch: "dog", joined: 1, first: "x" }, { id: clash[1], arch: "oracle", joined: 2, first: "x" }]);
      // Same archetype, same first card, colliding version slots: whoever
      // joined first (smaller picks.id) keeps theirs, whatever the ids sort as.
      let rival = null; for (let i = 0; i < 5000 && !rival; i++) if (h("a" + i) === h("u68")) rival = "a" + i;   // "a…" sorts before "u68"
      const solo = assignCardArt([{ id: "u68", arch: "dog", joined: 100, first: "2026-10-04" }]);
      const duo = assignCardArt([{ id: "u68", arch: "dog", joined: 100, first: "2026-10-04" }, { id: rival, arch: "dog", joined: 250, first: "2026-10-04" }]);
      // An early joiner moving INTO an archetype never displaces its incumbent.
      const held = assignCardArt([{ id: "u68", arch: "dog", prev: "dog", joined: 100, first: "2026-10-04" }]);
      const moved = assignCardArt([{ id: "u68", arch: "dog", prev: "dog", joined: 100, first: "2026-10-04" },
        { id: rival, arch: "dog", prev: "oracle", joined: 5, first: "2026-01-01" }]);
      return { migrant: !!rival && held.u68 === moved.u68 && moved[rival] !== moved.u68, board, three: new Set(Object.values(three)).size, mixedOk: mixed[clash[0]] === h(clash[0]) && mixed[clash[1]] === h(clash[1]),
        tie: !!rival && solo.u68 === duo.u68 && duo[rival] !== duo.u68 };
    });
    const sameArch = {}; deal.board.forEach((b) => (sameArch[b.arch] = sameArch[b.arch] || []).push(b.path));
    check("every player's picture is one of their own archetype's (" + deal.board.length + " players)",
      deal.board.length >= 2 && deal.board.every((b) => new RegExp("^lab/cards/" + b.arch + "(-[23])?\\.jpg$").test(b.path)));
    check("players who share an archetype get different pictures", Object.values(sameArch).every((ps) => new Set(ps).size === Math.min(ps.length, 3)));
    check("three players on one archetype get all three pictures; different archetypes don't compete", deal.three === 3 && deal.mixedOk);
    check("a newcomer to an archetype never takes an existing player's picture (join order = picks.id)", deal.tie);
    check("a player switching into an archetype never takes its incumbent's picture, however early they joined", deal.migrant);
    const own = await page.evaluate(() => { const c = document.querySelector("#main .fcard");
      return { art: c.getAttribute("data-art"), want: cardArtFor(L.player), bg: getComputedStyle(c).backgroundImage, key: (c.className.match(/\bfc-([a-z]+)\b/) || [])[1] }; });
    check("the card wears the viewer's own picture, of their own archetype",
      own.art === own.want && own.bg.includes(own.want) && own.art.startsWith("lab/cards/" + own.key));
    // ...and it is the deal that picks it: force a different version and the card follows.
    const forced = await page.evaluate((key) => { const want = cardArtPath(key, 2), orig = window.cardArtFor;
      window.cardArtFor = () => want; document.querySelector('#tabs button[data-tab="market"]').click(); document.querySelector('#tabs button[data-tab="iq"]').click();
      const got = document.querySelector("#main .fcard").getAttribute("data-art"); window.cardArtFor = orig;
      document.querySelector('#tabs button[data-tab="market"]').click(); document.querySelector('#tabs button[data-tab="iq"]').click(); return got === want; }, own.key);
    check("the card's picture comes from the deal, not a fixed file", forced);
    const opts = await page.evaluate(() => [...document.querySelector("select").options].map((o) => o.textContent.replace(/\s*\(you\)$/, "")));
    const bases = opts.map((o) => o.replace(/^\S+\s+/, "").toLowerCase());
    check("the player picker lists each person once (no ghost identities)", opts.length === 3 && new Set(bases).size === bases.length);
    await page.click('#tabs button[data-tab="iq"]');
    const recTile = await page.evaluate(() => document.querySelector(".tile .v").textContent.replace(/^(\d+)W(\d+)L$/, "$1-$2"));
    check("Fight IQ is a short page: the card, then sections that say their headline and open on a tap", await (async () => {
      const was = page.viewportSize(); await page.setViewportSize({ width: 390, height: 844 });
      const r = await page.evaluate(() => { const d = [...document.querySelectorAll("#main details.acc")];
        const h0 = document.documentElement.scrollHeight, shut = d.every((x) => !x.open), hint = d.every((x) => x.querySelector(".acc-t div")?.textContent.length > 5);
        d.forEach((x) => x.querySelector("summary").click());
        return { h0, shut, hint, n: d.length, open: d.every((x) => x.open && x.offsetHeight > 100) }; });
      await page.setViewportSize(was);
      return (r.h0 <= 844 * 1.6 && r.shut && r.hint && r.n >= 3 && r.open) || (console.error("    " + JSON.stringify(r)), false);
    })());
    // The first tap asks for the app's AI consent and sends nothing until it's given.
    await page.click("text=✍️");
    const gateTxt = await page.evaluate(() => document.getElementById("main").innerText);
    check("the scouting report asks for AI consent first, and sends nothing before it",
      /Anthropic's Claude/.test(gateTxt) && iqCalls.length === 0 && await page.evaluate(() => localStorage.getItem("ufc_ai_consent") === null));
    await page.click("text=Allow and write it");
    await page.waitForFunction(() => !/Writing…/.test(document.body.innerText), null, { timeout: 5000 });
    check("...and Allow records the consent and writes it", iqCalls.length === 1 &&
      await page.evaluate(() => localStorage.getItem("ufc_ai_consent") === "1"));
    for (let i = 0; i < 3; i++) {
      await page.click("text=✍️");
      await page.waitForFunction(() => !/Writing…/.test(document.body.innerText), null, { timeout: 5000 });
    }
    const iqTxt2 = await page.evaluate(() => document.getElementById("main").innerText);
    check("the scouting report shows the write-up and its voice", /nature documentary/.test(iqTxt2) || /scouts are off until tomorrow/.test(iqTxt2));
    check("the request is the fight-iq action carrying the Lab's own computed numbers",
      iqCalls.length > 0 && iqCalls[0].action === "fight-iq" && iqCalls[0].iq.record === recTile && Array.isArray(iqCalls[0].iq.insights));
    check("...signed with the app's session token, not the anon key (the budget is the account's)",
      iqCalls.length > 0 && iqCalls.every((c) => c.__auth === "Bearer tok-andy") && !("viewerId" in iqCalls[0]));
    check("an expiring saved session isn't used (the Lab never refreshes it: that would sign the app out)",
      await page.evaluate(() => { const k = "ufc_sb_session", keep = localStorage.getItem(k);
        localStorage.setItem(k, JSON.stringify({ access_token: "old", expires_at: Math.floor(Date.now() / 1000) + 30 }));
        const t = _labSessionToken(); localStorage.setItem(k, keep); return t === null && _labSessionToken() === "tok-andy"; }));
    // Since 0017 a pick is hidden from all but its owner until it locks, so an
    // anon read showed "You've picked 0 of 14" beside a fully picked card.
    check("picks are read with the app's session token, so your own unlocked picks come back",
      picksAuth.length > 0 && picksAuth[0] === "Bearer tok-andy");
    check("...and a refused token shows how to get them back, never a read on the anon key (it sees nobody's: 0040)",
      await page.evaluate(async () => { const real = window.fetch, seen = [];
        window.fetch = (u, o) => { seen.push(o.headers.Authorization); return Promise.resolve(new Response("{}", { status: 401 })); };
        try { const rows = await fetchPicks(); return Array.isArray(rows) && rows.length === 0 && L.noSession === true && seen.length === 1 && seen[0] === "Bearer tok-andy"; }
        finally { window.fetch = real; L.noSession = false; } }));
    check("the device cap stops the 4th write-up before any network call", iqCalls.length === 3 && /scouts are off until tomorrow/.test(iqTxt2));
    check("lab page boots under its CSP with no uncaught or console errors", errs.length === 0 || (console.error(errs.join("\n")), false));
    // Every tab on the smallest phone: nothing runs off the side, every tab
    // button is a full-size target, and no engine-room words reach the player.
    await page.setViewportSize({ width: 320, height: 640 });
    const small = [], words = [];
    for (const t of tabs) {
      await page.click(`#tabs button[data-tab="${t}"]`);
      await page.waitForTimeout(100);
      const r = await page.evaluate(() => ({ over: document.documentElement.scrollWidth - innerWidth, txt: document.getElementById("main").textContent,
        low: [...document.querySelectorAll("#tabs button,#main select,#main .act,#main .dm-btn")].filter((b) => b.offsetHeight && b.offsetHeight < 44).length }));
      if (r.over > 0 || r.low) small.push(`${t}: ${r.over}px over, ${r.low} small`);
      const w = /de-?vig|\bCLV\b|\bsteam\b|snapshot|cached|events-extra|scraper|HTTP \d|Brier|backtest/i.exec(r.txt);
      if (w) words.push(`${t}: ${w[0]}`);
    }
    check("every tab fits a 320px phone, with full-size controls", small.length === 0 || (console.error("    " + small.join("; ")), false));
    check("no tab talks in engine-room words", words.length === 0 || (console.error("    " + words.join("; ")), false));
    await page.close();

    // A player who never signed in has picks on the phone only: they get a
    // Fight IQ from those, and no belt for being alone on their board.
    {
      const gp = await browser.newPage(), done = dctx.EVENTS.find((e) => e.fights.filter((f) => f.winner).length > 5);
      const preds = Object.fromEntries(done.fights.filter((f) => f.winner).slice(0, 6).map((f) => [`${done.date}|${f.f1.n}|${f.f2.n}`, f.winner]));
      let asked = 0;
      await gp.route(/supabase\.co/, (r) => { asked++; r.fulfill({ status: 200, contentType: "application/json", body: "[]" }); });
      await gp.addInitScript((p) => { localStorage.setItem("ufc_preds", JSON.stringify(p)); }, preds);
      await gp.goto(base + "/lab.html#iq", { waitUntil: "load" });
      const gt = await gp.waitForFunction(() => document.querySelector("#main .fcard") && document.getElementById("main").innerText, null, { timeout: 8000 }).then((h) => h.jsonValue(), () => "");
      check("a signed-out phone's own picks make a Fight IQ card (6 right of 6), with nothing asked of the server",
        /6W–0L/.test(gt) && !/🏆/.test(gt) && asked === 0);
      await gp.close();
      // Picks that never answer don't hold the Lab shut.
      const sp = await browser.newPage();
      await sp.route(/supabase\.co/, () => {});
      await sp.addInitScript(() => localStorage.setItem("ufc_sb_session", JSON.stringify({ access_token: "t", expires_at: Math.floor(Date.now() / 1000) + 3600, user_id: "u" })));
      await sp.goto(base + "/lab.html#matchup", { waitUntil: "domcontentloaded" });
      check("a stalled picks read doesn't keep the Lab from opening",
        await sp.waitForFunction(() => document.querySelector("#main select.mu-bout"), null, { timeout: 8000 }).then(() => true, () => false));
      await sp.close();
      // A link to one fight opens it, listed or not; the header stays outside the app's sheet.
      const lk = await browser.newPage(); await lk.route(/supabase\.co/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
      const names = ["Max Holloway", "Ilia Topuria"];
      await lk.goto(base + "/lab.html?sheet#matchup=" + names.map(encodeURIComponent).join("|"), { waitUntil: "domcontentloaded" });
      const one = await lk.waitForFunction(() => { const s = document.querySelector("#main select.mu-bout"); return s && document.querySelector("#main table.cmp") && { v: s.value, tab: L.tab, head: getComputedStyle(document.querySelector("header")).display }; }, null, { timeout: 8000 }).then((h) => h.jsonValue(), () => null);
      check("#matchup=A|B opens that fight, even one no card lists", one && one.v === names.join("\n") && one.tab === "matchup" && one.head !== "none", JSON.stringify(one));
      await lk.close();
    }

    // The app still boots and exposes the entry point.
    const app = await browser.newPage();
    const appErrs = [];
    app.on("pageerror", (e) => appErrs.push(e.message));
    await app.goto(base + "/index.html", { waitUntil: "load", timeout: 20000 });
    await app.waitForTimeout(500);
    check("the app's More menu carries the Fight Lab link", await app.evaluate(() => { const a = document.getElementById("labBtn"); return !!a && a.getAttribute("href") === "lab.html"; }));
    check("the app answers bout lookups through the Pick Engine (migration stage 2)",
      await app.evaluate(() => typeof PickEngine !== "undefined" && typeof _appEngine === "function" && _appEngine() !== null));
    check("the app boots with the link added (no uncaught errors)", appErrs.length === 0 || (console.error(appErrs.join("\n")), false));
    await app.close();

    // The Lab wears the app's theme: same resolved colours, every theme.
    {
      const VARS = ["--bg", "--card", "--card2", "--text", "--muted", "--red", "--green", "--border"];
      const read = (pg) => pg.evaluate((vars) => {
        const cs = getComputedStyle(document.body);
        return { theme: document.body.getAttribute("data-theme"), bg: cs.backgroundColor,
          vars: Object.fromEntries(vars.map((v) => [v, cs.getPropertyValue(v).trim()])) };
      }, VARS);
      const mism = [];
      for (const t of ["octagon", "neon", "fire", "usa", "seasonal", "silver", "noche"]) {
        const ctxT = await browser.newContext();
        await ctxT.addInitScript((th) => { try { localStorage.setItem("ufc_theme", th); } catch (e) {} }, t);
        await ctxT.route(/supabase\.co/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
        const ap = await ctxT.newPage(); await ap.goto(base + "/index.html", { waitUntil: "load" }); await ap.waitForTimeout(300);
        const lp = await ctxT.newPage(); await lp.goto(base + "/lab.html", { waitUntil: "load" });
        await lp.waitForFunction(() => !/Loading the lab/.test(document.getElementById("main").textContent), null, { timeout: 15000 });
        // The theme comes from a fire-and-forget fetch of index.html that the
        // Lab never waits on, so it can land after the Lab has loaded (seen on
        // busy CI runners: the Lab still showed Octagon's defaults and failed
        // the deploy). Wait for it rather than read whatever is up so far; if
        // it never lands, the comparison below still fails and says why.
        await lp.waitForFunction(() => (document.getElementById("appTheme").textContent || "").length > 0, null, { timeout: 15000 }).catch(() => {});
        // The app's strip stays dark until its loading screen leaves (check:boot).
        await ap.bringToFront(); await ap.waitForFunction(() => !document.getElementById("boot"), null, { timeout: 15000 }).catch(() => {});
        const A = await read(ap), B = await read(lp);
        const metaA = await ap.evaluate(() => document.querySelector('meta[name="theme-color"]').getAttribute("content"));
        const metaB = await lp.evaluate(() => [...document.querySelectorAll('meta[name="theme-color"]')].map((m) => m.content));
        if (metaB.length !== 1 || metaB[0].toLowerCase() !== metaA.toLowerCase()) mism.push(`${t}: status bar app=${metaA} lab=${metaB.join("|")}`);
        const bad = VARS.filter((v) => A.vars[v] !== B.vars[v]);
        if (A.theme !== t || B.theme !== t || bad.length || A.bg !== B.bg) mism.push(`${t}: ${bad.map((v) => `${v} app=${A.vars[v]} lab=${B.vars[v]}`).join(", ") || "bg " + A.bg + " vs " + B.bg}`);
        // Second visit, index.html unreachable: the cached theme still paints.
        const lp2 = await ctxT.newPage();
        await lp2.route(/index\.html/, (r) => r.fulfill({ status: 503, body: "" }));
        await lp2.goto(base + "/lab.html", { waitUntil: "domcontentloaded" });
        const C = await read(lp2);
        if (C.vars["--bg"] !== A.vars["--bg"]) mism.push(`${t} (cached, pre-paint): --bg app=${A.vars["--bg"]} lab=${C.vars["--bg"]}`);
        await ctxT.close();
      }
      check("the Fight Lab wears the app's theme — identical colours for all 7 themes", mism.length === 0 || (console.error("    " + mism.join("\n    ")), false));
      check("…and paints it before index.html arrives, from the cached theme", !mism.some((m) => /cached/.test(m)));
      check("…with the app's status-bar colour, via a replaced meta node", !mism.some((m) => /status bar/.test(m)));
      // First visit, nothing cached: hidden until themed (no Octagon flash)…
      {
        const c1 = await browser.newContext();
        await c1.addInitScript(() => { try { localStorage.setItem("ufc_theme", "neon"); } catch (e) {} });
        await c1.route(/supabase\.co/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
        let release; const gate = new Promise((r) => (release = r));
        await c1.route(/index\.html/, async (r) => { await gate; r.continue(); });   // hold the theme source
        const p1 = await c1.newPage();
        await p1.goto(base + "/lab.html", { waitUntil: "domcontentloaded" });
        const hiddenEarly = await p1.evaluate(() => document.documentElement.style.visibility === "hidden");
        release();
        await p1.waitForFunction(() => document.documentElement.style.visibility === "" && getComputedStyle(document.body).getPropertyValue("--bg").trim() !== "#07070a", null, { timeout: 5000 });
        check("a first, uncached visit is hidden until the theme lands — no Octagon flash", hiddenEarly);
        await c1.close();
        // …and never left blank when index.html can't be fetched.
        const c2 = await browser.newContext();
        await c2.addInitScript(() => { try { localStorage.setItem("ufc_theme", "fire"); } catch (e) {} });
        await c2.route(/index\.html/, (r) => r.fulfill({ status: 503, body: "" }));
        const p2 = await c2.newPage();
        await p2.goto(base + "/lab.html", { waitUntil: "domcontentloaded" });
        await p2.waitForTimeout(1700);
        check("…and shown anyway within the wait if the theme can't be fetched", await p2.evaluate(() => document.documentElement.style.visibility !== "hidden"));
        await c2.close();
      }
      // Seasonal: the month's own bar colour, every month, as the app's SEASONS has it.
      {
        const lab = readFileSync(join(ROOT, "lab.html"), "utf8");
        const a = lab.indexOf("// lab-theme:start"), b = lab.indexOf("// lab-theme:end");
        const f = new Function(lab.slice(a, b) + ";return appThemeColor;")();
        const ap = await browser.newPage(); await ap.goto(base + "/index.html", { waitUntil: "load" });
        const bars = await ap.evaluate(() => SEASONS.map((x) => x.bar)); await ap.close();
        const labBars = bars.map((_, i) => f(html, "seasonal", i));
        check("the seasonal status bar is the month's own colour for all 12 months", JSON.stringify(bars) === JSON.stringify(labBars));
      }
    }

    // scoring.js and kernel.js are required: if either can't load, the app runs
    // the same one-shot purge-and-reload self-heal a missing data.js does,
    // rather than a dead page. And a stale copy (a previous release's) is
    // refused, not run: the page self-heals exactly as if it were missing.
    for (const [file, verVar] of [["scoring.js", "SCORING_VERSION"], ["kernel.js", "KERNEL_VERSION"]]) {
      const re = new RegExp(file.replace(".", "\\.") + "(?:\\?|$)");
      for (const mode of ["missing", "stale"]) {
        const pg = await browser.newPage();
        // Count main-frame navigations from the very first one: the self-heal can
        // reload before the first load event even fires (a fast cache purge), so
        // waiting for "another" load after goto() races it. Poll until a second
        // navigation has happened, with a generous ceiling for slow CI runners.
        let navs = 0;
        pg.on("framenavigated", (fr) => { if (fr === pg.mainFrame()) navs++; });
        const stale = readFileSync(join(ROOT, file), "utf8").replace(new RegExp(`var ${verVar}="[^"]+"`), `var ${verVar}="1999-01-01-0"`);
        await pg.route(re, (r) => mode === "missing" ? r.fulfill({ status: 404, body: "" })
          : r.fulfill({ status: 200, contentType: "text/javascript", body: stale }));
        await pg.goto(base + "/index.html", { waitUntil: "load", timeout: 20000 }).catch(() => {});
        for (let t = 0; t < 150 && navs < 2; t++) await pg.waitForTimeout(100);
        await pg.waitForLoadState("load").catch(() => {});
        const healed = await pg.evaluate(() => { try { return sessionStorage.getItem("_selfHealed"); } catch (e) { return null; } }).catch(() => null);
        check(mode === "missing"
          ? `with ${file} unreachable the app self-heals (purge + one reload), like a missing data.js`
          : `a stale ${file} (previous release) is refused and self-heals instead of running`, navs >= 2 && healed === "1");
        await pg.close();
      }
    }

    // If lab/engine.js can't load (404, a first launch offline), the app must
    // still boot and score through its own loops.
    const bare = await browser.newPage();
    const bareErrs = [];
    bare.on("pageerror", (e) => bareErrs.push(e.message));
    await bare.route(/lab\/engine\.js/, (r) => r.fulfill({ status: 404, body: "" }));
    await bare.goto(base + "/index.html", { waitUntil: "load", timeout: 20000 });
    await bare.waitForTimeout(500);
    const bareState = await bare.evaluate(() => ({
      noEngine: typeof PickEngine === "undefined" && _appEngine() === null,
      lookupWorks: (() => { const e = EVENTS.find((x) => x.fights.length); const f = e.fights[0];
        const h = _boutLookup(e.date, f.f2.n, f.f1.n); return !!h && h.live && h.fight === f; })(),
    }));
    check("with lab/engine.js unreachable the app falls back to its own lookups", bareState.noEngine && bareState.lookupWorks);
    check("…and boots without an uncaught error", bareErrs.length === 0 || (console.error(bareErrs.join("\n")), false));
    await bare.close();
  } finally { await browser.close(); server.close(); }
}

if (failures) { console.error(`\ncheck-lab: ${failures} failure(s).`); process.exit(1); }
console.log("\ncheck-lab: Fight Lab reads the board's numbers and boots cleanly.");
