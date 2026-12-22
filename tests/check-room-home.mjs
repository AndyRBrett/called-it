// check:roomhome: your room on the home screen, before the card starts.
//
// It counts who's in for the next card. The ways that could go wrong: showing
// a pick (the server only ever sends counts), showing someone from outside the
// room or another account's room, staying up once the card has started, or
// counting a pick that never reached the account.
import { readFileSync, existsSync } from "node:fs";
import { join, dirname, extname } from "node:path";
import { fileURLToPath } from "node:url";
import http from "node:http";
import { launchChromium } from "./lib/browser.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
let failures = 0;
const check = (name, cond, extra = "") => cond ? console.log("  ✓ " + name) : (failures++, console.error("  ✗ " + name + (extra ? "\n      " + extra : "")));

let chromium = null;
try { ({ chromium } = await import("playwright")); } catch { /* below */ }
if (!chromium) { console.error("  ✗ Playwright not installed (npm install)"); process.exit(1); }
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".png": "image/png" };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split("?")[0]); if (p === "/") p = "/index.html";
  const file = join(ROOT, p);
  if (!file.startsWith(ROOT) || !existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": TYPES[extname(file)] || "application/octet-stream" }); res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await launchChromium(chromium);
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block", reducedMotion: "reduce" });
  const page = await ctx.newPage(), errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route((u) => !u.href.startsWith(base), (r) => r.abort());
  await page.addInitScript(() => { localStorage.setItem("ufc_whatsnew_seen", "9999"); });
  await page.goto(base + "/index.html", { waitUntil: "load", timeout: 20000 });
  const setup = (o) => page.evaluate(async (a) => {
    const day = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
    const bout = (n1, n2, lbl) => ({ f1: { n: n1, r: "9-1-0" }, f2: { n: n2, r: "8-2-0" }, lbl, wc: "Lightweight", odds: null, winner: "", method: "", state: "pre" });
    EVENTS.splice(0, EVENTS.length, { id: "r", name: "Card One", date: day(a.days), time: "21:00", prelimTime: a.days ? "18:00" : "00:00", loc: "Houston", tv: "", fights: [bout("Rosa Vega", "Mia Stone", "Main Event"), bout("Ana Cruz", "Eve Park", "Co-Main")] });
    buildReg(); USER_ID = "me"; userName = "🥊 Me"; SPORT = "ufc"; _roomsFor = a.owner || "me"; lbRoom = null;
    const ev = EVENTS[0], hit = (u, n, f) => ({ user_id: u, nickname: n, f1: f.f1.n, f2: f.f2.n, updated_at: "2026-01-01T00:00:00Z" });
    window.__asked = 0;
    window._cardPickedBouts = () => { window.__asked++; return Promise.resolve([hit("r1", "🐺 Riley", ev.fights[0]), hit("r1", "🐺 Riley", ev.fights[1]), hit("c1", "Casey", ev.fights[0]), hit("zz", "Outsider", ev.fights[0])]); };
    window._commRows = [{ user_id: "q1", nickname: "🐻 Quinn" }];
    _rooms = a.rooms === false ? [] : [{ id: "g", name: "Garage <b>Crew</b>", code: "ABC234", owner_id: "me", members: a.members || ["me", "r1", "c1", "q1"] }];
    preds = {}; if (a.mine) { const k = pk(ev, ev.fights[0]); preds[k] = ev.fights[0].f1.n; }
    window.pickSendState = () => (a.draft ? "draft" : "");
    _rst.key = ""; roomStripSync(); await new Promise((r) => setTimeout(r, 60)); roomStripSync();
    const b = document.getElementById("roomStrip");
    return { on: !b.hidden, name: b.hidden ? "" : b.querySelector(".rst-nm").textContent, say: b.hidden ? "" : b.querySelector(".rst-say").textContent, html: b.innerHTML, asked: window.__asked,
      ppl: b.hidden ? [] : [...b.querySelectorAll("li[aria-label]")].map((l) => l.getAttribute("aria-label")), tick: b.querySelectorAll(".rst-in").length };
  }, { days: 5, ...o });
  let s = await setup({});
  check("a room member sees everyone in the room and how far along they are", s.on && s.ppl.join("|") === "Riley: 2 of 2 picked|Casey: 1 of 2 picked|You: 0 of 2 picked|Quinn: 0 of 2 picked", JSON.stringify(s.ppl));
  check("…with a tick only for a whole card, and a line that says who's left", s.tick === 1 && s.say === "1 of 4 has called the whole card. You're not in yet.", s.say);
  check("nobody from outside the room, and no fighter named", !/Outsider/.test(s.html) && !/Vega|Stone|Cruz|Park/.test(s.html));
  check("a room's name goes in as text", s.name === "👥 Garage <b>Crew</b>");
  check("redraws don't ask the server again", s.asked === 1, String(s.asked));
  s = await setup({ mine: true });
  check("your own pick counts", s.ppl.includes("You: 1 of 2 picked"), JSON.stringify(s.ppl));
  s = await setup({ mine: true, draft: true });
  check("a pick that hasn't reached your account doesn't", s.ppl.includes("You: 0 of 2 picked"), JSON.stringify(s.ppl));
  s = await setup({ members: ["me"] });
  check("alone in a room, it offers the invite", s.on && /just you/.test(s.say) && /Invite/.test(s.html), s.say);
  check("no room, no strip", !(await setup({ rooms: false })).on);
  check("another account's room never shows", !(await setup({ owner: "someone-else" })).on);
  check("gone once the card has started", !(await setup({ days: 0 })).on);
  check("no page errors", errors.length === 0, errors.join("\n      "));
} catch (e) { check("the browser run finished", false, e.message); }
finally { await browser.close(); server.close(); }
if (failures) { console.error(`\ncheck-room-home: ${failures} check(s) failed.`); process.exit(1); }
console.log("\ncheck-room-home: who's in, never what they picked.");
