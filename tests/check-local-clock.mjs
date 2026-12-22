// check:clock: a card's start times in the player's own time zone.
//
// Cards store Eastern clocks, and the app used to print them as Eastern to
// everyone, next to lock times it printed in local time. Now both are local.
// Runs the real localClock in several zones (one child process each, since a
// process has one zone), across both Eastern offsets.
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import vm from "node:vm";

const ME = fileURLToPath(import.meta.url), ROOT = join(dirname(ME), "..");
const html = readFileSync(join(ROOT, "index.html"), "utf8");
const block = html.slice(html.indexOf("// local-clock:start"), html.indexOf("// local-clock:end"));
const fn = (n) => { const i = html.indexOf("function " + n + "("); return html.slice(i, html.indexOf("\n}", i) + 2); };

const CARDS = [[{ date: "2027-01-16" }, "21:00"], [{ date: "2027-07-10" }, "21:00"], [{ date: "2027-01-16" }, "17:30"], [{ date: "2027-01-16" }, "TBD"]];
if (process.argv[2] === "child") {
  const ctx = vm.createContext({ Date, String, parseInt, isNaN });
  vm.runInContext(["_etOffsetAt", "etOffset", "_segMs", "to12hr"].map(fn).join("\n") + "\n" + block, ctx);
  console.log(JSON.stringify(CARDS.map(([ev, t]) => ctx.localClock(ev, t))));
  process.exit(0);
}
let failures = 0;
const check = (name, cond, extra = "") => cond ? console.log("  ✓ " + name) : (failures++, console.error("  ✗ " + name + "\n      " + extra));
const at = (TZ) => JSON.parse(execFileSync(process.execPath, [ME, "child"], { env: { ...process.env, TZ }, encoding: "utf8" }));
const WANT = {
  "America/New_York": ["9:00 PM ET", "9:00 PM ET", "5:30 PM ET", "TBD"],
  "America/Chicago": ["8:00 PM CT", "8:00 PM CT", "4:30 PM CT", "TBD"],
  "America/Phoenix": ["7:00 PM MT", "6:00 PM MT", "3:30 PM MT", "TBD"],
  "America/Los_Angeles": ["6:00 PM PT", "6:00 PM PT", "2:30 PM PT", "TBD"],
};
for (const tz in WANT) { const got = at(tz); check(tz + ": " + WANT[tz][0], JSON.stringify(got) === JSON.stringify(WANT[tz]), JSON.stringify(got)); }
const hi = at("Pacific/Honolulu"), uk = at("Europe/London");
check("Hawaii keeps its own hour, winter and summer", hi[0].startsWith("4:00 PM ") && hi[1].startsWith("3:00 PM "), hi.join());
check("where the start is already the next day, it says which day", /^2:00 AM GMT \(Sun\)$/.test(uk[0]) && /\(Sun\)$/.test(uk[1]) && !/\(/.test(uk[2]), uk.join());
// The screens a player reads use it; shared schedules and FightBot's facts stay Eastern, and say so.
const evBlock = html.slice(html.indexOf('band.className="ev-band"'), html.indexOf('badges.className="ev-badges"'));
check("the card, the countdown and the Picks sheet all use the local clock",
  (evBlock.match(/localClock\(ev,/g) || []).length === 3 && !/" ET"/.test(evBlock) && /wt\+=" · Main card "\+localClock\(ev,ev\.time\)/.test(html) && /" · Main card "\+localClock\(ev,ev\.time\)/.test(fn("renderPicksSheet")), evBlock.slice(0, 200));
if (failures) { console.error(`\ncheck:clock — ${failures} failure(s)`); process.exit(1); }
console.log("\ncheck:clock — start times read in the player's own zone.");
