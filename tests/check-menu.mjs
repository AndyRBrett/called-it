// check:menu: the side menu keeps an order a person can scan.
//
// It had grown one row at a time into a list of twenty with no headings: help
// above rooms, six themes in the middle, Add to Home Screen under them. Now it
// is five groups, and this holds the group each row is in, so the next row has
// to pick a group instead of landing wherever the last one was added. It also
// holds the labels that support.html, FightBot's guide and Apple's review notes
// send people to (docs/APP-STORE-LISTING.md).
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => readFileSync(join(ROOT, f), "utf8");
let failures = 0;
const check = (name, cond, extra = "") => cond ? console.log("  ✓ " + name) : (failures++, console.error("  ✗ " + name + (extra ? "\n      " + extra : "")));

const html = read("index.html").replace(/<!--[\s\S]*?-->/g, "");
const at = html.indexOf('id="moreMenu"'), menu = html.slice(html.indexOf('class="drawer-scroll"', at), html.indexOf("</nav>", at));
const ORDER = {
  "": ["Sign In / Link Email", "Edit Profile"],
  "Play with friends": ["Rooms", "Invite friends", "Challenges"],
  "Your game": ["My Cards", "Fight Lab", "Year Wrapped", "Room Playback"],
  "Help": ["How to play", "Ask FightBot"],
  "Settings": ["Notifications", "Theme", "Privacy &amp; Safety", "Add to Home Screen", "Sign Out"],
};
const themes = menu.slice(menu.indexOf('id="themeList"'), menu.indexOf("</div>", menu.indexOf('id="themeList"')));
const got = {}; let group = "";
for (const m of menu.replace(themes, "").matchAll(/<h2 class="btn-more-label"[^>]*>([^<]+)<\/h2>|<(button|a) class="btn-more-item"[^>]*>[\s\S]*?<\/svg>\s*<span[^>]*>([^<]+)<\/span>/g)) {
  if (m[1]) group = m[1]; else (got[group] ||= []).push(m[3]);
}
check("five groups, in order, each row in its own", JSON.stringify(got) === JSON.stringify(ORDER), JSON.stringify(got, null, 1));
check("every group is a section named by its heading", [...menu.matchAll(/<section class="drawer-sec" aria-labelledby="(\w+)">\s*<h2 class="btn-more-label" id="(\w+)"/g)].filter((m) => m[1] === m[2]).length === Object.keys(ORDER).length - 1);
check("the themes are folded under one row, closed to start", /<div id="themeList"[^>]* hidden>/.test(menu) && /id="themeToggle"[^>]*aria-expanded="false" aria-controls="themeList"/.test(menu)
  && (themes.match(/class="btn-more-item theme-item"/g) || []).length >= 6 && (menu.match(/theme-item/g) || []).length === (themes.match(/theme-item/g) || []).length);
const guide = read("supabase/functions/ai-breakdown/index.ts"), top = guide.split("\n").find((l) => l.startsWith("- Top bar:")) || "";
let i = 0;
const flat = Object.entries(ORDER).flatMap(([g, rows]) => [g, ...rows]).filter((x) => x && x !== "Room Playback").map((x) => x.replace("&amp;", "&"));
check("FightBot's guide lists the menu in the same order", flat.every((x) => (i = top.indexOf(x, i)) >= 0 && (i += x.length)), top);
// Andy asked for Silver Bullet back (2026-12-21); the wheel keeps no real announcer.
check("no real announcer on the wheel", !/label:"bruce buffer/i.test(html));
check("the silver theme is Silver Bullet again, in the menu and FightBot's guide", /<span>Silver Bullet<\/span><span class="theme-check">/.test(html) && /Noche, Silver Bullet, Seasonal/.test(guide));
if (failures) { console.error(`\ncheck:menu: ${failures} failure(s).`); process.exit(1); }
console.log("\ncheck:menu: every row is where a person would look for it.");
