// check:points: the game is points and bragging rights only.
//
// Apple paused the first App Store review over simulated gambling, and the
// review notes promise that nothing of value is ever wagered. The app still
// priced a parlay "on $10", offered "$5 💵" as a challenge stake and had FightBot
// explain odds as a bet. This holds all of that out:
//   1. no money amount in anything a player reads, or in an AI prompt
//   2. a money stake or wheel forfeit is refused as it's typed, and one saved
//      before that (or sent by an old app version) reads as something else
//   3. the app and send-push use the same test
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = (f) => readFileSync(new URL("../" + f, import.meta.url), "utf8");
let failures = 0;
const check = (name, cond, detail = "") => {
  if (cond) console.log("  ✓ " + name);
  else { failures++; console.error("  ✗ " + name + (detail ? "\n      " + detail : "")); }
};

const html = read("index.html"), push = read("supabase/functions/send-push/index.ts");
const reLine = (src) => src.match(/^(?:var|const) MONEY_RE\s*=\s*(\/.*\/i);$/m)?.[1] || "";

// 1. The text itself. Comments and past What's New entries (never edited) are
// out; so are the filter's own lines and `$1`-style replacement strings.
const prose = (src) => src
  .replace(/\/\/ whats-new:start[\s\S]*?\/\/ whats-new:end/, "")
  .split("\n")
  .map((l, i) => [i + 1, l])
  .filter(([, l]) => !/^\s*(\/\/|\*|\/\*)/.test(l) && !/\b(MONEY_RE|MONEY_MSG|_TF_FROM)\b/.test(l) && !/\.replace\(/.test(l));
const MONEY_TEXT = /[$€£]\s?\d|\d\s?¢|["'][$€£]["']\s*\+|💵|💰|💸|🤑|\bper \$|\bside bets?\b|\b(?:settled|live|your) bets?\b/i;
for (const f of ["index.html", "lab.html", "support.html", "terms.html", "privacy.html", "kernel.js", "scoring.js",
  "supabase/functions/ai-breakdown/index.ts", "supabase/functions/send-push/index.ts", "supabase/functions/send-reminders/index.ts"]) {
  const src = f === "index.html" ? html : f.includes("send-push") ? push : read(f);
  const bad = prose(src).filter(([, l]) => MONEY_TEXT.test(l)).map(([n, l]) => n + ": " + l.trim().slice(0, 140));
  check(f + " names no money amount or bet", bad.length === 0, bad.slice(0, 5).join("\n      "));
}
const ai = read("supabase/functions/ai-breakdown/index.ts");
const parlay = ai.slice(ai.indexOf("function buildParlayPrompt"), ai.indexOf("function buildParlayPrompt") + 1200);
check("Parlay Picks is told the game is points only", /played for points only/.test(parlay) && /Never mention money/.test(parlay));
check("FightBot is told the game is points only", /Never give a dollar amount, a stake size, a payout/.test(ai));

// 2. What a player types, and what was saved before.
const start = html.indexOf("var MONEY_MSG="), end = html.indexOf("function _cloneWheelDefaults", start);
const ctx = { store: {} };
ctx.localStorage = { getItem: (k) => ctx.store[k] ?? null, setItem: (k, v) => { ctx.store[k] = v; } };
vm.createContext(ctx);
const wheelStart = html.indexOf("var _wheelDefaults=[");
vm.runInContext(html.slice(wheelStart, end), ctx);
vm.runInContext(html.slice(end, html.indexOf("function saveWheelChallenges", end)), ctx);
const money = (t) => vm.runInContext(`mentionsMoney(${JSON.stringify(t)})`, ctx);
const isMoney = ["$5", "$5 💵", "5 bucks", "20 dollars", "10 USD", "Venmo me", "loser pays cash", "£10", "5 quid", "💸", "10euros", "USD 20", "EUR 10", "20 CAD", "five dollars", "ten bucks", "a few bucks", "50EUR"];
const isFine = ["Loser spins the wheel 🎡", "Loser sings a walkout song 🎵", "20 pushups", "Loser wears a dress to the bar", "Loser cuts 5 pounds", "Milwaukee Bucks jersey for a week", "Grand entrance walkout", "Cassius Clay impression", "Loser buys the damn beer", ""];
check("money is caught however it's typed", isMoney.every(money), isMoney.filter((t) => !money(t)).join(", "));
check("ordinary forfeits pass", !isFine.some(money), isFine.filter(money).join(", "));
const stakes = vm.runInNewContext(html.match(/var CHAL_STAKES=(\[.*?\]);/)[1]);
check("no preset stake or wheel forfeit is money", stakes.length === 3 && !stakes.some(money)
  && !vm.runInContext("_wheelDefaults.some(function(c){return mentionsMoney(c.label+c.emoji);})", ctx));
const fn = (name) => { const i = html.indexOf("function " + name + "("); return html.slice(i, html.indexOf("\n}", i)); };
check("a money stake is refused before it's sent", /if\(mentionsMoney\(stake\)\)\{toast\(MONEY_MSG\);return;\}/.test(fn("fireChallenge"))
  && fn("fireChallenge").indexOf("mentionsMoney") < fn("fireChallenge").indexOf("fetch("));
check("a money forfeit is refused on the wheel", /mentionsMoney\(label\+" "\+emoji\)/.test(fn("addChallenge")));
check("an old money stake shows as bragging rights", vm.runInContext(`stakeText("$5 💵")`, ctx) === "Bragging rights 🏆"
  && vm.runInContext(`stakeText("Dinner")`, ctx) === "Dinner");
check("every place a stake is shown goes through stakeText", !/\+\s*c\.stake\s*\+|"💰|textContent="[^"]*"\+c\.stake/.test(html));
check("a challenge settled on an old money wheel slot shows no amount", /paid\.spin&&!mentionsMoney\(paid\.spin\)/.test(html)
  && !/"\s*\+\s*paid\.spin/.test(html.replace(/paid\.spin&&!mentionsMoney\(paid\.spin\)\?" · "\+paid\.spin/, "")));
ctx.store.ufc_wheel_challenges = JSON.stringify([{ label: "Beer", emoji: "🍺", on: true }, { label: "$5 Side Bet", emoji: "💵", on: true }, { label: "$20", emoji: "🎲", on: false }]);
const wheel = vm.runInContext("loadWheelChallenges();_wheelChallenges", ctx);
check("a saved wheel loses its money rows, once, and keeps the rest", wheel.length === 2 && wheel[0].label === "Beer"
  && wheel[1].label === "Sing Their Walkout" && wheel[1].on === true, JSON.stringify(wheel));

// 3. One test on both sides.
check("the app and send-push share one MONEY_RE", !!reLine(html) && reLine(html) === reLine(push));
check("send-push swaps a money stake in the alert", /MONEY_RE\.test\(c\.stake\) \? "Bragging rights 🏆"/.test(push));

console.log(failures ? `\ncheck:points: ${failures} check(s) failed.` : "\ncheck:points: points and bragging rights only, everywhere a player looks.");
process.exit(failures ? 1 : 0);
