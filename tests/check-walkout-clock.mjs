// Guard: the walkout clock must give honest, ordered times.
//
// Its quiet failures: a bout that's already over still holding a slot, a
// time that runs backwards down the card, a clock that ignores a live card
// and keeps counting from the scheduled start, a five-round main event
// costed like a three-rounder, a decision-heavy pair treated like two
// first-round finishers, or a clock shown for a card whose main event is
// over. So this runs the real block on a made-up card, then checks wiring.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(join(ROOT, "index.html"), "utf8");
const scoring = readFileSync(join(ROOT, "scoring.js"), "utf8");
let failures = 0;
const fail = (m) => { console.error("  ✗ " + m); failures++; };
const check = (name, cond) => cond ? console.log("  ✓ " + name) : fail(name);
function block(name, src = html) {
  const a = src.indexOf(`// ${name}:start`), b = src.indexOf(`// ${name}:end`);
  if (a < 0 || b < 0) { console.error(`  ✗ no // ${name}:start … // ${name}:end block`); process.exit(1); }
  return src.slice(a, b);
}
function fn(name, src = html) {
  const a = src.indexOf("function " + name + "(");
  if (a < 0) { console.error("  ✗ no function " + name); process.exit(1); }
  let depth = 0, i = src.indexOf("{", a);
  for (; i < src.length; i++) { if (src[i] === "{") depth++; else if (src[i] === "}" && --depth === 0) break; }
  return src.slice(a, i + 1);
}
const clock = block("walkout-clock"), ui = block("walkout-clock-ui");
const ctx = {};
vm.createContext(ctx);
vm.runInContext([
  fn("isMainCardBout", scoring), fn("boutSegmentKey", scoring), fn("isEarlyPrelimBout", scoring), fn("segmentRunOrder", scoring), fn("boutDecided", scoring),
  "var STATS={};function stOf(f){return f.s||STATS[f.n]||null;}",
  "function etOffset(){return 5;}", fn("_segMs"),
  "var RS_FIVE_ROUNDS={};function _rsBoutKey(a,b){return a+'|'+b;}", fn("roundCount"),
  clock, fn("_walkHold"), fn("_walkLive"), "this._walkLive=_walkLive;this._walkHold=_walkHold;this.walkoutClock=walkoutClock;this.walkFightMinutes=walkFightMinutes;this.STATS=STATS;"
].join("\n"), ctx);

const R = (how, rd, n) => Array.from({ length: n }, () => "W " + how + " R" + rd + " 2025");
Object.assign(ctx.STATS, {
  Grinder: { res: R("U-Dec", 3, 9) }, Pointer: { res: R("S-Dec", 3, 8) },
  Bomber: { res: R("KO/TKO", 1, 9) }, Slugger: { res: R("KO/TKO", 1, 8) },
});
const bout = (lbl, a, b, extra = {}) => ({ lbl, f1: { n: a }, f2: { n: b }, ...extra });
const card = () => ({
  date: "2027-01-16", time: "22:00",
  fights: [bout("Main Event", "Grinder", "Pointer"), bout("Co-Main", "Bomber", "Slugger"), bout("Main Card", "Alpha", "Beta"), bout("Main Card", "Gamma", "Delta"), bout("Prelim", "P1", "P2")],
});
const start = Date.UTC(2027, 0, 17, 3, 0);  // 22:00 ET

check("a decision-heavy five-rounder runs longer than a pair of first-round finishers",
  ctx.walkFightMinutes(card().fights[0]) > 22 && ctx.walkFightMinutes(card().fights[1]) < 8);
check("no records: an even-odds three-rounder, between the extremes",
  ctx.walkFightMinutes(bout("Main Card", "Nobody", "Ghost")) > 6 && ctx.walkFightMinutes(bout("Main Card", "Nobody", "Ghost")) < 16);

const pre = ctx.walkoutClock(card(), start - 3600000);
check("before the card: main card bouts only, opener first, main event last", pre && pre.bouts.length === 4 && pre.bouts[0].f.f1.n === "Gamma" && pre.main && pre.main.f.f1.n === "Grinder" && !pre.live);
check("times run forward and sit on five-minute marks", pre.bouts.every((b, i) => b.at % 300000 === 0 && (i === 0 || b.at > pre.bouts[i - 1].at)));
check("the opener walks out right at the main card's start", Math.abs(pre.bouts[0].at - start) <= 300000);
check("the main event lands a believable 1-2.5 hours in", pre.main.at - start > 3600000 && pre.main.at - start < 9000000);

const live = card();
live.fights[3].winner = "Gamma"; live.fights[2].state = "in";
const now = start + 70 * 60000;  // running behind: the second bout is still on 70 minutes in
const lv = ctx.walkoutClock(live, now);
check("live: finished and in-cage bouts hold no slot", lv.live && lv.bouts.length === 2 && lv.bouts[0].f.f1.n === "Bomber");
check("live: the clock runs from now, not the scheduled start", lv.bouts[0].at > now && lv.bouts[0].at - now < 20 * 60000);
check("live: a card running behind pushes the main event later", lv.main.at > pre.main.at);

// The live feed is what marks a bout in the cage: the card's own data only
// ever goes from "pre" to a result.
const feed = card();
feed.fights[3].winner = "Gamma";
const espn = (reading) => (f) => (f.f1.n === "Alpha" ? reading : null);
const r1 = ctx.walkoutClock(feed, now, espn({ period: 1 })), r3 = ctx.walkoutClock(feed, now, espn({ period: 3 }));
check("live feed: a bout in round 1 holds no slot and the next walks out after it", r1.bouts.length === 2 && r1.bouts[0].f.f1.n === "Bomber");
check("live feed: a bout already in round 3 has less left than one in round 1", r3.bouts[0].at <= r1.bouts[0].at);
const over = ctx.walkoutClock(feed, now, espn({ post: true, live: true }));
check("live feed: a bout the feed says is over (result not in) holds no slot", over.bouts.length === 2 && over.bouts[0].f.f1.n === "Bomber" && over.bouts[0].at < r1.bouts[0].at);
check("before the card the feed is never read", ctx.walkoutClock(card(), start - 3600000, () => { throw new Error("read"); }).bouts.length === 4);

// Feed outage: fcLiveRound keeps the last round it saw as {period, held}.
// The clock must not treat that as "in round 1 right now" and slide later
// every minute; it falls back to the plan, which stays put.
const quiet = card();
quiet.fights[3].winner = "Gamma";
const held = espn({ period: 1, held: true });
const q1 = ctx.walkoutClock(quiet, now, held), q2 = ctx.walkoutClock(quiet, now + 60 * 60000, held);
check("feed outage: the clock says it's going by the plan", q1 && q1.stale && q1.live);
check("feed outage: the bout seen on the feed holds no slot", q1.bouts.length === 2 && q1.bouts[0].f.f1.n === "Bomber");
check("feed outage: an hour later the times haven't slid", q1.main.at === q2.main.at && q1.bouts[0].at === q2.bouts[0].at);
check("feed outage: plan times still run forward on five-minute marks", q1.bouts.every((b, i) => b.at % 300000 === 0 && (i === 0 || b.at > q1.bouts[i - 1].at)));
check("fresh feed: not stale", r1.stale === false);
const mem = {};
const fresh = ctx._walkHold(ctx.walkoutClock(quiet, now, espn({ period: 2, live: true })), mem, quiet);
const kept = ctx._walkHold(ctx.walkoutClock(quiet, now + 60 * 60000, held), mem, quiet);
check("feed outage after a live estimate: the last live estimate is held", kept.held && kept.main.at === fresh.main.at && kept.bouts.length === fresh.bouts.length);
const quietLater = card(); quietLater.fights[3].winner = "Gamma"; quietLater.fights[1].winner = "Bomber";
const kept2 = ctx._walkHold(ctx.walkoutClock(quietLater, now + 70 * 60000, held), mem, quietLater);
check("held estimate drops bouts decided since, matched by name on a rebuilt card", kept2.bouts.length === 1 && kept2.main && kept2.main.f.f1.n === "Grinder");
const preFeed = (f) => (f.f1.n === "Alpha" ? { period: 1, held: true } : { period: 0, live: true });
const qp = ctx.walkoutClock(quiet, now, preFeed);
check("feed outage while upcoming bouts still read pre-fight: they keep their slots", qp && qp.stale && qp.bouts.length === 2 && qp.main && qp.main.f.f1.n === "Grinder");
check("no live estimate yet: the plan is shown", ctx._walkHold(q1, {}, quiet) === q1);

const cold1 = ctx.walkoutClock(card(), now, () => null);
const cold2 = ctx.walkoutClock(card(), now + 60 * 60000, () => null);
check("cold open with no readings: use the fixed schedule, not the current minute",
  cold1.stale && cold1.unavailable && cold1.main.at === pre.main.at && cold2.main.at === cold1.main.at);
const freshPre = espn({ period: 0, live: true });
check("a fresh pre-fight reading permits live timing again",
  ctx.walkoutClock(card(), now + 60 * 60000, freshPre).stale === false);
ctx.fcLiveRound = () => ({ post: true });
ctx.fcEspnRound = () => null;
const cachedPost = ctx._walkLive(card())(card().fights[2]);
check("a cached completion does not restore live timing",
  cachedPost.post && !cachedPost.live && ctx.walkoutClock(card(), now, espn(cachedPost)).unavailable);
ctx.fcEspnRound = () => ({ post: true });
const newPost = ctx._walkLive(card())(card().fights[2]);
check("a freshly reported completion restores live timing",
  newPost.live && ctx.walkoutClock(card(), now, espn(newPost)).stale === false);
check("a warm phone still holds the last live estimate after all readings disappear",
  ctx._walkHold(cold2, mem, card()).main.at === fresh.main.at);

const done = card(); done.fights[0].winner = "Grinder";
check("main event over: no clock", ctx.walkoutClock(done, start + 3 * 3600000) === null);
check("no main card time: no clock", ctx.walkoutClock({ ...card(), time: "TBD" }, start) === null);
check("a card weeks away: no clock", ctx.walkoutClock(card(), start - 30 * 24 * 3600000) === null);
check("no fights: no clock", ctx.walkoutClock({ date: "2027-01-16", time: "22:00", fights: [] }, start) === null);

check("UI: built with DOM calls only", !/innerHTML/.test(ui) && /_spEl\("details","ev-walk"\)/.test(ui));
check("UI: says it's an estimate", /An estimate, not a schedule/.test(ui));
check("UI: labels the missing-live-timing schedule estimate", /Live timing unavailable/.test(ui));
check("UI: says when the live feed has gone quiet", /live feed has gone quiet/.test(ui) && /_walkHold\(walkoutClock\(/.test(ui));
check("UI: reads the same live round as round calls", /fcLiveRound\(ev\.date,f\)/.test(ui) && /walkoutClock\(ev,Date\.now\(\),_walkLive\(ev\)\)/.test(ui));
check("UI: re-reads every minute and drops cards no longer on the page", /setInterval\(_walkTick,60000\)/.test(ui) && /x\.el\.isConnected/.test(ui) && /clearInterval\(_walkTimer\)/.test(ui));
check("wired under the Watch Plan", /var walkClock=makeWalkoutClock\(ev\);\n {2}if\(walkClock\)fw\.appendChild\(walkClock\);/.test(html));

if (failures) { console.error(`\n${failures} walkout clock check(s) failed`); process.exit(1); }
console.log("\nWalkout clock checks passed");
