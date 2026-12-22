// Guard: a stray double tap must never leave the page stuck zoomed in
// (Andy, 2026-12-21). Double-tap zoom is off (touch-action: manipulation on
// the root), pinch zoom stays on (the viewport never caps the scale), and on
// iOS no text box is under 16px, so focusing one never auto-zooms the page.
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
let failures = 0;
const check = (name, cond) => cond ? console.log("  ✓ " + name) : (failures++, console.error("  ✗ " + name));

for (const file of ["index.html", "lab.html"]) {
  const html = readFileSync(join(ROOT, file), "utf8");
  const vp = (html.match(/<meta name="viewport" content="([^"]*)"/) || [])[1] || "";
  check(file + ": double-tap zoom is off on the whole page", /(^|\n)html\{touch-action:manipulation\}/.test(html));
  check(file + ": pinch zoom stays on (no maximum-scale or user-scalable=no)", vp && !/maximum-scale|user-scalable\s*=\s*(no|0)/i.test(vp));
  check(file + ": on iOS a focused text box is at least 16px, so it doesn't zoom the page",
    /@supports \(-webkit-touch-callout:none\)\{input:not\(\[type=checkbox\]\):not\(\[type=radio\]\):not\(\[type=range\]\):not\(\[type=color\]\),select,textarea\{font-size:max\(16px,1em\)!important\}\}/.test(html));
  check(file + ": nothing turns pinch zoom back off with touch-action:none on the page", !/(^|[{;\s])(html|body)\s*\{[^}]*touch-action:\s*none/.test(html));
}

if (failures) { console.error(`\ncheck:zoom — ${failures} failure(s)`); process.exit(1); }
console.log("\ncheck:zoom — no stuck zoom: no double-tap zoom, no focus zoom on iOS, pinch still works.");
