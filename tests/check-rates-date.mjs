// check:ratesdate — each fighter's stats date on the Live tab's Tale of the
// Tape and the Fantasy fighter card.
//
// Guards ratesDateNote and _tapeRatesNotes: a fighter with a saved rates date
// reads "as of <date>" (flagged when they've fought since), one with rates but
// no saved date reads "date unavailable" (never the entry's last refresh date),
// one with no rates gets no line, a tape with no strike or takedown rows gets
// no lines, and both tapes, Compare and the Fantasy card call the helpers.
// Then UFC 335's Roque Conceicao, whose stats were filed under "Roque Conceicao
// Jr." and showed dashes: his record reads 12-3-0 in Compare and his Tale of
// the Tape rows are filled in on the pick view and in Compare.
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(join(ROOT, "index.html"), "utf8");
let failures = 0;
const check = (name, ok) => { if (ok) console.log("  ✓ " + name); else { failures++; console.error("  ✗ " + name); } };
const slice = (from, to) => {
  const a = html.indexOf(from), b = html.indexOf(to, a);
  if (a < 0 || b < 0) { console.error("  ✗ block not found: " + from); process.exit(1); }
  return html.slice(a, b);
};
const src = slice("function noRates(s)", "// Stat value for display") +
            slice("var _TAPE_RATE_ROWS", "// In the live view the tape sits folded");

function el() { return { kids: [], className: "", textContent: "", appendChild(k) { this.kids.push(k); } }; }
const STATS = {
  "Dated Fighter": { slpm: 4.1, acc: 50, td: 1.2, tdd: 70, rates_at: "2026-11-26", fetched_at: "2026-12-05T00:00:00Z" },
  "Stale Fighter": { slpm: 3.0, acc: 45, td: 0, tdd: 60, rates_at: "2026-10-01", rates_stale: true, fetched_at: "2026-12-05T00:00:00Z" },
  "Undated Fighter": { slpm: 5.2, acc: 48, td: 2.0, tdd: 80, fetched_at: "2026-12-05T00:00:00Z" },
  "New Fighter": { fetched_at: "2026-12-05T00:00:00Z" },
  "UFCStats Fighter": { slpm: 4.42, acc: 50, td: 0, tdd: 0, fetched_at: "2026-11-25T19:06:32+00:00", url: "http://www.ufcstats.com/fighter-details/bf60dd3256801649" },
  "Wiki Fighter": { slpm: 4.0, acc: 40, td: 0, tdd: 0, fetched_at: "2026-11-25T19:06:32+00:00", url: "https://en.wikipedia.org/wiki/X" },
};
const ctx = { document: { createElement: () => el() }, FIGHTER_STATS: STATS, Date };
vm.createContext(ctx);
vm.runInContext(src + "\nfunction stOf(f){return f.s||(FIGHTER_STATS[f.n]||null);}", ctx);
const now = Date.parse("2026-12-05T12:00:00Z");

check("saved date reads as of", ctx.ratesDateNote(STATS["Dated Fighter"], now) === "Strike and takedown numbers as of Nov 26, 2026");
check("stale date is flagged", ctx.ratesDateNote(STATS["Stale Fighter"], now) === "Strike and takedown numbers as of Oct 1, 2026, before their latest fight");
check("rates with no date say the date is unavailable", ctx.ratesDateNote(STATS["Undated Fighter"], now) === "Strike and takedown numbers, date unavailable");
check("a UFCStats entry's refresh date isn't shown as its date (Nilson Rojas, UFC 335)", ctx.ratesDateNote(STATS["UFCStats Fighter"], now) === "Strike and takedown numbers, date unavailable");
check("a Wikipedia entry's fetch date isn't taken as its rates date", ctx.ratesDateNote(STATS["Wiki Fighter"], now) === "Strike and takedown numbers, date unavailable");
check("no line is in brackets", !/date unavailable\)|\(date/.test(slice("function ratesDateNote", "// Stat value for display")));
check("no rates, no line", ctx.ratesDateNote(STATS["New Fighter"], now) === "");
check("no stats, no line", ctx.ratesDateNote(null, now) === "");

const f = { f1: { n: "Dated Fighter" }, f2: { n: "Undated Fighter" } };
let box = el();
ctx._tapeRatesNotes(box, f, [["Height", "6'0\"", "5'11\""], ["Str / Min", "4.1", "5.2"]]);
check("tape with rate rows gets a line per fighter", box.kids.length === 2);
check("tape line names the fighter and date", box.kids[0].textContent === "Dated Fighter: strike and takedown numbers as of Nov 26, 2026.");
check("tape line with no date reads as a sentence", box.kids[1].textContent === "Undated Fighter: strike and takedown numbers, date unavailable.");
check("tape lines use the asof class", box.kids.every((k) => k.className === "fnl-tape-asof"));
box = el();
ctx._tapeRatesNotes(box, f, [["Height", "6'0\"", "5'11\""], ["Reach", "74\"", "72\""]]);
check("tape with no rate rows gets no lines", box.kids.length === 0);
box = el();
ctx._tapeRatesNotes(box, { f1: { n: "New Fighter" }, f2: { n: "Dated Fighter" } }, [["TD Def", "—", "70%"]]);
check("fighter with no rates is skipped", box.kids.length === 1 && box.kids[0].textContent.startsWith("Dated Fighter"));

const tape = slice("function fnRenderTape(f)", "\n}\n");
check("Live tape calls _tapeRatesNotes", tape.includes("_tapeRatesNotes(el,f,rows)"));
check("pick-view tape calls _tapeRatesNotes", html.includes("_tapeAppend(tape,rows);_tapeRatesNotes(tape,f,rows);"));
const card = slice("function _fzFighterCard(", "function openFantasy(");
check("Fantasy card shows ratesDateNote", /ratesDateNote\(st\)/.test(card) && card.includes('"fz-fc-asof"'));
check("styles exist", html.includes(".fnl-tape-asof{") && html.includes(".fz-fc-asof{"));

// Roque Conceicao (UFC 335): his entry as scrape.py now keeps it under the name
// ESPN bills him by, copied from the one cached as "Roque Conceicao Jr.".
{
  const CONCEICAO = { acc: 50, dob: "Oct 27, 1999", fetched_at: "2026-11-24T20:05:37+00:00", form: [{ m: "Sub", r: "W" }, { m: "TKO", r: "L" }], ht: "5' 5\"", ko: 0, opp: ["Alexander Chavez", "Imanol Rodriguez"], rch: "68\"", rec: "12-3-0", slpm: 4.81, stn: "Orthodox", sub: 1, td: 0, tdd: 0, url: "http://www.ufcstats.com/fighter-details/b4ebc1539a08054b" };
  const ROJAS = { acc: 50, dob: "Apr 21, 1999", fetched_at: "2026-11-25T19:06:32+00:00", form: [{ m: "TKO", r: "L" }], ht: "5' 6\"", ko: 0, opp: ["Bilal Hasan"], rch: "63\"", rec: "9-1-0", slpm: 4.42, stn: "Orthodox", sub: 0, td: 0, tdd: 0, url: "http://www.ufcstats.com/fighter-details/bf60dd3256801649" };
  const els = {};
  const node = () => ({ kids: [], className: "", textContent: "", style: {}, classList: { add() {} }, appendChild(k) { this.kids.push(k); return k; }, set innerHTML(v) { this.kids = []; } });
  const flat = (n) => [n.textContent, ...n.kids.flatMap(flat)];
  const rctx = vm.createContext({
    document: { createElement: () => node(), getElementById: (id) => els[id] || (els[id] = node()) },
    FIGHTER_STATS: { "Roque Conceicao": CONCEICAO, "Nilson Rojas": ROJAS }, RANKINGS: {}, Date, Math, String, parseFloat, isNaN,
    lockScroll() {}, fmtOdds: (o) => String(o), modelEdge: () => null
  });
  vm.runInContext(slice("function noFightData(s)", "// Stat value for display") + slice("function statVal(", "\n") + "\n" +
    slice("function _ageFromDob(", "\n}\n") + "\n}\n" + slice("function _fnRankLbl(", "\n") + "\n" +
    slice("function _tapeRows(f,opts)", "// In the live view the tape sits folded") +
    slice("function openCmp(f1,f2)", "function closeCmp()") +
    "\nfunction stOf(f){return f.s||FIGHTER_STATS[f.n];}", rctx);
  const bout = { f1: { n: "Roque Conceicao", r: "12-3-0" }, f2: { n: "Nilson Rojas", r: "9-1-0" }, odds: { f1: -222, f2: 181 } };
  const rows = rctx._tapeRows(bout, { odds: true, age: true, form: true });
  const row = (l) => rows.find((r) => r[0] === l) || [];
  check("Conceicao: Tale of the Tape has his height, reach and stance", row("Height")[1] === "5' 5\"" && row("Reach")[1] === "68\"" && row("Stance")[1] === "Orthodox");
  check("Conceicao: Tale of the Tape has his age and last fights", /^\d+$/.test(row("Age")[1] || "") && row("Last 5 (newest first)")[1] === "WL");
  check("Conceicao: Tale of the Tape has his strike numbers", row("Str / Min")[1] === "4.81" && row("Str Acc")[1] === "50%");
  check("Conceicao: no Tale of the Tape row shows a dash for him", rows.every((r) => r[1] !== "—"));
  rctx.openCmp(bout.f1, bout.f2);
  let text = flat(els.cmpContent);
  check("Conceicao: Compare shows his 12-3-0 record", text.includes("Roque Conceicao") && text.includes("12-3-0") && text.includes("9-1-0"));
  check("Conceicao: Compare's tape shows his height and reach", text.includes("5' 5\"") && text.includes("68\""));
  check("Compare says each date is unavailable, not the refresh date", text.includes("Roque Conceicao: strike and takedown numbers, date unavailable.") && text.includes("Nilson Rojas: strike and takedown numbers, date unavailable.") && !text.some((t) => /Nov 2[45], 2026/.test(t)));
  rctx.openCmp({ n: "Roque Conceicao", r: "" }, bout.f2);
  text = flat(els.cmpContent);
  check("Conceicao: with no card record, Compare falls back to his stats record", text.includes("12-3-0"));
}

// Profile (the stats modal): an undated fighter with rates gets the same
// "date unavailable" line as Tale of the Tape, Compare and Fantasy; everyone
// else keeps statsAsOf (a dated rate, or an entry over three weeks old).
check("Profile uses ratesDateNote before statsAsOf", html.includes("var _asOf=ratesDateNote(s)||statsAsOf(s);"));
check("Profile's undated fighter reads date unavailable", (ctx.ratesDateNote(STATS["Undated Fighter"], now) || ctx.statsAsOf(STATS["Undated Fighter"], now)) === "Strike and takedown numbers, date unavailable");
check("Profile's fighter with no rates still gets statsAsOf", (ctx.ratesDateNote(STATS["New Fighter"], now) || ctx.statsAsOf(STATS["New Fighter"], now)) === ctx.statsAsOf(STATS["New Fighter"], now));

if (failures) { console.error(failures + " failed"); process.exit(1); }
console.log("rates date checks passed");
