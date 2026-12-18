// Guard: Quick Pick's style clash must say true things about two fighters.
//
// The web ranks each fighter against everyone on file. Its quiet failures:
// a fighter with no fight data drawn as a zero (a "terrible" wrestler who
// just has no numbers), an axis one side lacks drawn for the other, an edge
// line that names the wrong fighter or the wrong numbers, or percentiles
// that drift out of 0-100. So this runs the real block against a small
// roster and the real FIGHTER_STATS, then checks the wiring.
import { readFileSync } from "node:fs";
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
  if (a < 0 || b < 0) { console.error(`  ✗ index.html: no // ${name}:start … // ${name}:end block`); process.exit(1); }
  return html.slice(a, b);
}
const helpers = html.slice(html.indexOf("function noFightData("), html.indexOf("// Strike/takedown rates (slpm")) + html.match(/function noRates[^\n]*/)[0];
const clash = block("style-clash"), ui = block("style-clash-ui");
const ctx = {};
vm.createContext(ctx);
vm.runInContext(readFileSync(join(ROOT, "fighter-stats.js"), "utf8") + "\n" + helpers + "\n" + clash +
  "\nthis.clashDurability=clashDurability;this.clashDurText=clashDurText;this.clashDurabilities=clashDurabilities;this.styleClash=styleClash;this.clashEdges=clashEdges;this.clashPct=clashPct;this.clashPool=clashPool;this.S=FIGHTER_STATS;", ctx);

const W = (n, how) => Array.from({ length: n }, () => "W " + how + " R1 2025");
const ROSTER = {
  Striker: { slpm: 7, acc: 60, td: 0.2, tdd: 85, ko: 8, sub: 0, rec: "10-1-0", res: [...W(8, "KO/TKO"), ...W(2, "U-Dec")], form: [{ r: "W", m: "TKO" }] },
  Wrestler: { slpm: 2.5, acc: 42, td: 6, tdd: 60, ko: 0, sub: 5, rec: "10-2-0", res: [...W(5, "Sub"), ...W(5, "U-Dec")], form: [{ r: "W", m: "Sub" }] },
  Middle: { slpm: 4, acc: 50, td: 2, tdd: 70, ko: 2, sub: 2, rec: "8-4-0", res: [...W(2, "KO/TKO"), ...W(2, "Sub"), ...W(4, "U-Dec")], form: [{ r: "W", m: "Dec" }] },
  Empty: { rec: "3-0-0", form: [] },
};

check("percentile: bottom, middle, top", ctx.clashPct(1, [1, 2, 3]) < ctx.clashPct(2, [1, 2, 3]) && ctx.clashPct(3, [1, 2, 3]) > 80 && ctx.clashPct(null, [1]) === null);
const axes = ctx.styleClash(ROSTER.Striker, ROSTER.Wrestler, ROSTER);
check("two fighters with data get a web", Array.isArray(axes) && axes.length === 6);
check("every percentile is 0-100", axes.every((a) => a.pct.every((p) => p >= 0 && p <= 100)));
const ax = Object.fromEntries(axes.map((a) => [a.k, a]));
check("the striker out-volumes the wrestler", ax.vol.pct[0] > ax.vol.pct[1]);
check("the wrestler out-wrestles the striker", ax.td.pct[1] > ax.td.pct[0]);
check("power is the share of wins by KO/TKO", ax.pow.raw[0] === 80 && ax.pow.raw[1] === 0);
check("grappling is the share of wins by submission", ax.sub.raw[1] === 50);
const edges = ctx.clashEdges(axes);
check("edges: at most two each, biggest first", edges.every((l) => l.length <= 2 && (l.length < 2 || l[0].gap >= l[1].gap)));
check("the striker's edges are striking or power", edges[0].length > 0 && edges[0].every((e) => ["vol", "acc", "pow", "tdd"].includes(e.k)));
check("the wrestler's edges are wrestling or grappling", edges[1].length > 0 && edges[1].every((e) => ["td", "sub"].includes(e.k)));
check("an edge line quotes the leader's number first", edges[1].some((e) => /^Wrestling: 6 vs 0\.2 takedowns\/15$/.test(e.text)) || edges[1].some((e) => /^Grappling: 50% vs 0% of wins by submission$/.test(e.text)));
check("a fighter with no fight data gets no web (not a row of zeros)", ctx.styleClash(ROSTER.Striker, ROSTER.Empty, ROSTER) === null);
check("no stats object → no web", ctx.styleClash(ROSTER.Striker, null, ROSTER) === null);
const noHistory = { ...ROSTER.Middle, res: [] };
const scoped = ctx.styleClash(ROSTER.Striker, noHistory, ROSTER);
check("no UFC fight history: no power or grappling share (the pro record counts other promotions)", scoped && !scoped.some((a) => a.k === "pow" || a.k === "sub"));
const noKo = { ...ROSTER.Middle, ko: null, sub: null };
const fewer = ctx.styleClash(ROSTER.Striker, noKo, ROSTER);
check("an axis one side lacks is left out for both", fewer && fewer.length === 4 && !fewer.some((a) => a.k === "pow" || a.k === "sub"));

// 🛡️ Durability: stoppage losses over recorded UFC bouts, both sides or neither.
const L = (n, how) => Array.from({ length: n }, () => "L " + how + " R2 2024");
const tough = ctx.clashDurability({ res: [...W(4, "U-Dec"), ...L(1, "KO/TKO"), ...L(1, "Sub"), ...L(1, "S-Dec"), "D M-Dec R3 2023", "NC Overturned R1 2022"] });
check("durability counts KO/TKO and submission losses over W/L/D bouts (no contests out)", tough && tough.stopped === 2 && tough.bouts === 8);
check("durability line reads plainly", ctx.clashDurText(tough) === "Stopped in 2 of 8 recorded UFC bouts" && ctx.clashDurText({ stopped: 0, bouts: 6 }) === "Never stopped in 6 recorded UFC bouts");
check("a decision or DQ loss isn't a stoppage", ctx.clashDurability({ res: [...L(4, "U-Dec"), ...L(1, "DQ")] }).stopped === 0);
check("fewer than 5 bouts on file: no durability", ctx.clashDurability({ res: W(4, "KO/TKO") }) === null && ctx.clashDurability(null) === null);
check("durability shows for both fighters or neither", ctx.clashDurabilities(ROSTER.Striker, { res: W(3, "Sub") }) === null && ctx.clashDurabilities(ROSTER.Striker, ROSTER.Wrestler)?.length === 2);
const realDur = Object.values(ctx.S).map((s) => ctx.clashDurability(s)).filter(Boolean);
check("real fighters: stopped never exceeds bouts", realDur.length > 50 && realDur.every((d) => d.stopped >= 0 && d.stopped <= d.bouts));
check("the UI draws durability with DOM calls under the edges", /clashDurabilities\(stOf\(f\.f1\),stOf\(f\.f2\)\)/.test(ui) && /li\.textContent=last\(i\?f\.f2:f\.f1\)\+": "\+clashDurText\(d\)/.test(ui) && !/innerHTML/.test(ui));
check("same fighter twice: no edges", ctx.clashEdges(ctx.styleClash(ROSTER.Middle, ROSTER.Middle, ROSTER)).every((l) => !l.length));
// The real roster: percentiles stay in range for a few real bouts.
const real = Object.keys(ctx.S).filter((k) => ctx.S[k].slpm);
const sample = ctx.styleClash(ctx.S[real[0]], ctx.S[real[1]]);
check("real FIGHTER_STATS: a web with percentiles in range", !real.length || (sample && sample.every((a) => a.pct.every((p) => p >= 0 && p <= 100))));
// Wiring.
check("Quick Pick draws the clash under the tape", /if\(typeof clashInto==="function"\)clashInto\(tbox,f\);\n\}/.test(html));
check("the web is labelled for screen readers", /svg\.setAttribute\("aria-label","Style clash: "/.test(ui));
check("drawn with DOM calls only (no innerHTML)", !/innerHTML/.test(clash + ui));
check("says what 50 means", /50 = typical/.test(ui));

if (failures) { console.error(`\n${failures} style clash check(s) failed`); process.exit(1); }
console.log("\nStyle clash checks passed");
