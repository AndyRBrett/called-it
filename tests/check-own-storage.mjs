// The picks app shares its site (andyrbrett.github.io) with the D&D app, so
// both read and write the same localStorage, sessionStorage, Cache Storage and
// service worker list. Nothing the picks app does may clear the other app's:
//
//  - Delete my account removes only "ufc_" keys (never .clear()),
//  - the two self-heal purges delete only "ufc-" caches and unregister only
//    the service worker whose scope is this app's own folder,
//  - sw.js's activate step deletes only old "ufc-" caches.
//
// Each rule runs the real code against fake storage holding both apps' data.
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = f => readFileSync(new URL("../" + f, import.meta.url), "utf8");
const html = read("index.html");
const lab = read("lab.html");
const sw = read("sw.js");
const problems = [];
const fail = m => problems.push(m);

// 1. No blanket clear anywhere in the pages.
for (const [name, src] of [["index.html", html], ["lab.html", lab]]) {
  if (/\b(localStorage|sessionStorage)\s*\.\s*clear\s*\(/.test(src)) fail(name + " clears all of localStorage/sessionStorage; remove only \"ufc_\" keys");
}

// 2. _clearOwnStorage removes ufc_ keys and keeps everything else.
function fakeStore(init) {
  const m = new Map(Object.entries(init));
  return {
    get length() { return m.size; },
    key: i => [...m.keys()][i] ?? null,
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: k => m.delete(k),
    clear: () => { fail("_clearOwnStorage called clear()"); m.clear(); },
    _keys: () => [...m.keys()].sort(),
  };
}
function lift(src, name) {
  const i = src.indexOf("function " + name + "(");
  if (i < 0) return null;
  let d = 0, j = src.indexOf("{", i);
  for (; j < src.length; j++) { if (src[j] === "{") d++; else if (src[j] === "}" && --d === 0) break; }
  return src.slice(i, j + 1);
}
const clearSrc = lift(html, "_clearOwnStorage");
if (!clearSrc) fail("index.html has no _clearOwnStorage()");
else {
  const ls = fakeStore({ ufc_preds: "{}", ufc_session: "x", ufc_nudges_2026_u1: "2", "dnd-theme": "dark", "host:0123456789abcdef01234567": "h", "sb-gkcc-auth-token": "t", other: "1" });
  const ss = fakeStore({ ufc_tap_replay: "1", "dnd-session": "s" });
  const ctx = { window: { localStorage: ls, sessionStorage: ss } };
  vm.runInNewContext(clearSrc + ";_clearOwnStorage();", ctx);
  const keptLs = ls._keys().join(","), keptSs = ss._keys().join(",");
  if (keptLs !== "dnd-theme,host:0123456789abcdef01234567,other,sb-gkcc-auth-token") fail("localStorage after _clearOwnStorage: " + keptLs);
  if (keptSs !== "dnd-session") fail("sessionStorage after _clearOwnStorage: " + keptSs);
}
const delSrc = lift(html, "deleteAccount");
if (!delSrc || !/_clearOwnStorage\(\)/.test(delSrc)) fail("deleteAccount doesn't call _clearOwnStorage()");

// 3. The self-heal purges: run every caches.keys() / getRegistrations() line.
async function purge(line) {
  const deleted = [], unregistered = [];
  const regs = ["https://andyrbrett.github.io/ufc-dashboard/", "https://andyrbrett.github.io/DnD/", "https://andyrbrett.github.io/"]
    .map(scope => ({ scope, unregister: () => { unregistered.push(scope); return Promise.resolve(true); } }));
  const jobs = [];
  const ctx = {
    jobs, URL,
    location: { href: "https://andyrbrett.github.io/ufc-dashboard/index.html?tv=1" },
    window: {},
    caches: { keys: () => Promise.resolve(["ufc-2026-12-18-1", "ufc-tap", "dnd-v12", "dnd-assets", "other"]), delete: k => { deleted.push(k); return Promise.resolve(true); } },
    navigator: { serviceWorker: { getRegistrations: () => Promise.resolve(regs) } },
  };
  ctx.window.caches = ctx.caches;
  vm.runInNewContext(line + ";", ctx);
  await Promise.all(jobs);
  return { deleted: deleted.sort().join(","), unregistered: unregistered.join(",") };
}
const purgeLines = html.split("\n").filter(l => /caches\.keys\(\)|getRegistrations\(\)/.test(l) && /jobs\.push/.test(l));
if (purgeLines.length !== 4) fail("expected 2 cache purges and 2 unregisters in the self-heal code, found " + purgeLines.length + " lines");
for (const l of purgeLines) {
  const r = await purge(l.trim());
  if (/caches\.keys/.test(l) && r.deleted !== "ufc-2026-12-18-1,ufc-tap") fail("a self-heal purge deleted: " + r.deleted);
  if (/getRegistrations/.test(l) && r.unregistered !== "https://andyrbrett.github.io/ufc-dashboard/") fail("a self-heal purge unregistered: " + r.unregistered);
}
// Any other cache delete or unregister in the page must be filtered the same way.
const deletes = (html.match(/caches\.delete\(/g) || []).length;
// (the native push plugin's unregister() is not a service worker, so it's left out)
const unregs = (html.match(/\br\.unregister\(\)/g) || []).length;
if (deletes !== 2) fail("index.html has " + deletes + " caches.delete calls; a new one needs the \"ufc-\" filter and a case here");
if (unregs !== 2) fail("index.html has " + unregs + " service worker unregister calls; a new one needs the scope filter and a case here");

// 4. sw.js activate keeps other apps' caches.
{
  const handlers = {};
  const deleted = [];
  const self = { addEventListener: (t, f) => { handlers[t] = f; }, skipWaiting() {}, clients: { claim: () => Promise.resolve() }, registration: {}, location: { origin: "https://andyrbrett.github.io" } };
  const ctx = { self, console, URL, caches: { keys: () => Promise.resolve(["ufc-old", "ufc-push-id", "ufc-tap", "dnd-v12", "workbox-precache"]), delete: k => { deleted.push(k); return Promise.resolve(true); }, open: () => Promise.resolve({ add: () => Promise.resolve() }) } };
  vm.runInNewContext(sw, ctx);
  let wait;
  handlers.activate({ waitUntil: p => { wait = p; } });
  await wait;
  if (deleted.sort().join(",") !== "ufc-old") fail("sw.js activate deleted: " + deleted.join(","));
}

if (problems.length) {
  console.error("check:own-storage failed:\n  " + problems.join("\n  "));
  process.exit(1);
}
console.log("check:own-storage: the picks app only clears its own keys, caches and service worker");
