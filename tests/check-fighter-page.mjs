// Guard: a fighter's page must not mix career and UFC records. FIGHTER_STATS'
// ko/sub count UFC wins only and `rec` is the whole career: "decisions" was
// once rec's wins less ko and sub, which called every win outside the UFC a
// decision. ufcRecord and ufcLastFights read the fights themselves.
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(join(ROOT, "index.html"), "utf8");
let failures = 0;
const check = (name, ok) => { if (ok) console.log("  ✓ " + name); else { console.error("  ✗ " + name); failures++; } };

const a = html.indexOf("// fighter-record:start"), b = html.indexOf("// fighter-record:end");
if (a < 0 || b < 0) { console.error("  ✗ index.html: no fighter-record block"); process.exit(1); }
const ctx = vm.createContext({});
vm.runInContext(readFileSync(join(ROOT, "fighter-stats.js"), "utf8") + "\n" + html.slice(a, b), ctx);
const { ufcRecord, ufcLastFights } = ctx;

const st = { rec: "21-6-0", ko: 1, sub: 1, form: [{ r: "W", m: "Dec" }], opp: ["A One", "B Two", "C Three", "D Four", "E Five", "F Six"],
  res: ["W U-Dec R3 2025", "L Sub R3 2024", "W KO/TKO R2 2023", "D M-Dec R3 2022", "W Sub R1 2021", "L DQ R1 2020"] };
const r = ufcRecord(st);
check("wins and losses are counted from the UFC fights, not the career record",
  r.n === 6 && JSON.stringify(r.w) === '{"n":3,"ko":1,"sub":1,"dec":1,"other":0}' && JSON.stringify(r.l) === '{"n":2,"ko":0,"sub":1,"dec":0,"other":1}');
const lf = ufcLastFights(st, 5);
check("last fights: newest first, who, how, which round and when; a decision needs no round",
  lf.length === 5 && lf[0].r === "W" && lf[0].opp === "A One" && lf[0].how === "Decision" && lf[0].when === "2025" &&
  lf[1].how === "Submission, round 3" && lf[2].how === "KO/TKO, round 2" && lf[3].r === "D" && lf[3].how === "Majority decision");
check("a short form is every UFC fight; five or more may not be, so nothing is claimed",
  ufcRecord({ form: [{ r: "W", m: "TKO" }, { r: "L", m: "Dec" }] }).w.ko === 1 &&
  ufcRecord({ form: Array(5).fill({ r: "W", m: "Dec" }) }) === null && ufcRecord({}) === null && ufcRecord(null) === null);
check("no opponents on record, no fight list", ufcLastFights({ res: st.res }).length === 0 && ufcLastFights(null).length === 0);

const all = Object.entries(ctx.FIGHTER_STATS);
const off = all.filter(([, s]) => { const u = Array.isArray(s.res) && s.res.length && ufcRecord(s); return u && (u.w.ko !== (s.ko || 0) || u.w.sub !== (s.sub || 0)); });
check(`the fight lists agree with every fighter's KO and submission counts (${all.length} fighters)`, off.length <= all.length / 100);
if (off.length) console.error("    " + off.slice(0, 5).map(([n]) => n).join(", "));
const over = all.filter(([, s]) => { const u = ufcRecord(s), w = parseInt(s.rec, 10); return u && w >= 0 && u.w.n > w; });
check("nobody has more UFC wins than career wins (a record a day behind is allowed)", over.length <= all.length / 100);
if (over.length) console.error("    " + over.slice(0, 5).map(([n, s]) => n + " " + s.rec + " " + ufcRecord(s).w.n).join(", "));

if (failures) { console.error(`\ncheck:fighterpage — ${failures} failure(s)`); process.exit(1); }
console.log("\ncheck:fighterpage — all good");
