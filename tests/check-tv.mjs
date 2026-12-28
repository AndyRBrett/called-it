// check:tv — TV party mode and its QR code (`// tv-qr:start … :end`,
// `// tv-mode:start … :end`).
//
// Guards: the QR encoder matches a reference encoder module for module (byte
// mode, level M, three masks, versions 4 and 8, hashes taken from the Python
// `qrcode` library), picks a mask on its own, refuses text that won't fit;
// the join panel shows the selected room's invite link (or the app's address
// with no room) as text only; leaving the live view leaves TV mode; the pick
// screen's 📺 and the phone layouts (upright and on its side); the season
// panel is built as text and only on the TV.
import vm from "node:vm";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(join(ROOT, "index.html"), "utf8");
let failures = 0;
const check = (name, ok) => { if (ok) console.log("  ✓ " + name); else { failures++; console.error("  ✗ " + name); } };
const block = name => {
  const a = html.indexOf("// " + name + ":start"), b = html.indexOf("// " + name + ":end");
  if (a < 0 || b < 0) { console.error("  ✗ block " + name + " not found"); process.exit(1); }
  return html.slice(a, b);
};
const qr = block("tv-qr"), tv = block("tv-mode");
check("text only (no innerHTML)", !/innerHTML/.test(qr + tv));
check("live view calls tvRender", /tvRender\(\)/.test(html.slice(html.indexOf("function updateFNLive"))));
check("closing the live view leaves TV mode", /function closeFN\(\)\{[^}]*?if\(typeof tvToggle==="function"\)tvToggle\(false\);/.test(html));
check("header has the 📺 button and the join panel", /id="fnl-tvbtn"/.test(html) && /id="fnl-tvjoin"/.test(html) && /id="fnl-tvqr"/.test(html));
check("?tv=1 is read at boot", /_tvBoot\(\);/.test(html));

const ctx = vm.createContext({ TextEncoder, Math, Array, String, JSON, location: { origin: "https://example.test", pathname: "/ufc/" } });
vm.runInContext(qr, ctx);
const hash = m => createHash("sha256").update(JSON.stringify(m)).digest("hex").slice(0, 16);
// Fixed QR test vectors (the app's old address); their hashes come from Python's qrcode, so keep them as they are.
const JOIN = "https://andyrbrett.github.io/ufc-dashboard/?join=ABCD2345", HOME = "https://andyrbrett.github.io/ufc-dashboard/", LONG = "x".repeat(150);
const ref = [[JOIN, 0, 33, "de39dbaac4d37e9d"], [JOIN, 3, 33, "b330cac574f13a27"], [JOIN, 6, 33, "203095cbc6953aba"],
  [HOME, 0, 33, "26d228c3e4f0d7b5"], [HOME, 3, 33, "a2a8093ecfe6c2cb"], [HOME, 6, 33, "5c713b12cb7a1ddd"],
  [LONG, 0, 49, "4bc1e6f95a8305df"], [LONG, 3, 49, "c9041be9cfb7eed0"], [LONG, 6, 49, "4150f780eb404159"]];
for (const [text, mask, size, want] of ref) {
  const m = ctx.qrMatrix(text, mask);
  check("matches the reference: " + text.length + " bytes, mask " + mask, m && m.length === size && hash(m) === want);
}
const auto = ctx.qrMatrix(JOIN);
check("picks a mask by itself (a version 4 code)", auto && auto.length === 33);
check("too long for version 10 is refused", ctx.qrMatrix("z".repeat(300)) === null);

// The join panel: room invite link, or the app with no room.
const els = {};
const el = id => els[id] || (els[id] = { id, hidden: true, textContent: "", classList: { toggle() {} }, setAttribute() {}, open: false });
let drawn = null;
const tctx = vm.createContext({
  document: { getElementById: el, addEventListener() {}, visibilityState: "visible", fullscreenElement: null },
  navigator: {}, location: { origin: "https://example.test", pathname: "/ufc/", href: "https://example.test/ufc/" },
  history: { replaceState() {} }, URL, setTimeout, String, Math,
  qrDraw: (canvas, url) => { drawn = url; return true; },
  roomInviteUrl: r => "https://example.test/ufc/?join=" + r.code,
  _gameRoom: () => tctx.__room, __room: null, toast() {}, openFN() {}, fnLive: true, fnFights: [], fnIdx: 0, fnRenderRoomLead() {}
});
vm.runInContext(tv, tctx);
tctx.tvToggle(true);
check("no room: scan to play along, the app's address", drawn === "https://example.test/ufc/" && el("fnl-tvjoin-hd").textContent === "Scan to play along" && !el("fnl-tvjoin").hidden);
tctx.__room = { code: "ABCD2345", name: "Jordan's <b>crew</b>" };
tctx.tvRender();
check("room: its invite link and name, as text", drawn === "https://example.test/ufc/?join=ABCD2345" && el("fnl-tvjoin-hd").textContent === "Scan to join Jordan's <b>crew</b>" && el("fnl-tvjoin-sub").textContent === "Room code ABCD2345");
tctx.tvToggle(false);
check("off: the join panel hides", el("fnl-tvjoin").hidden === true);

// 📺 on the pick / bout screen: a live card switches to the live view on the
// fight that's on and turns TV mode on; before the lock it only says when.
{
  const toasts = [], live = { classes: new Set() }, body = { classes: new Set() };
  const cl = set => ({ add: c => set.add(c), remove: c => set.delete(c), toggle: (c, on) => { if (on) set.add(c); else set.delete(c); }, contains: c => set.has(c) });
  const pel = {};
  const pget = id => pel[id] || (pel[id] = id === "fnMode" ? { id, classList: cl(live.classes) } : { id, hidden: true, textContent: "", classList: { toggle() {} }, setAttribute() {}, open: false });
  const fights = [{ n: 1, done: true }, { n: 2, done: false }, { n: 3, done: false }];
  const pctx = vm.createContext({
    document: { getElementById: pget, addEventListener() {}, visibilityState: "visible", fullscreenElement: null, body: { classList: cl(body.classes) } },
    navigator: {}, location: { origin: "https://example.test", pathname: "/ufc/", href: "https://example.test/ufc/" },
    history: { replaceState() {} }, URL, setTimeout, String, Math, Date,
    qrDraw() { return true; }, roomInviteUrl: r => r.code, _gameRoom: () => null,
    toast: m => toasts.push(m), openFN() {}, fnRenderRoomLead() {}, loadLeaderboard() {}, updateFN() {},
    fnLive: false, fnAutoFollow: false, fnFights: fights, fnIdx: 0, fnEv: { date: "2026-12-12" },
    __live: false, __locked: false,
    fnIsLive: () => pctx.__live, picksLocked: () => pctx.__locked,
    cardStartTime: () => "17:00", _segMs: () => Date.UTC(2026, 11, 12, 22, 0),
    _liveFightIdx: fs => fs.findIndex(f => !f.done)
  });
  vm.runInContext(tv, pctx);
  pctx.fnPreTv();
  check("before the lock: says when, stays on the pick view", toasts.length === 1 && /^TV mode opens when picks lock at /.test(toasts[0]) && !live.classes.has("fn-mode-live") && !live.classes.has("fn-tv"));
  pctx.__locked = true; pctx.fnPreTv();
  check("a finished card: says there's nothing live", /nothing live/.test(toasts[1]) && !live.classes.has("fn-tv"));
  pctx.__live = true; pctx.fnPreTv();
  check("a live card: live view, on the fight that's on, TV on", live.classes.has("fn-mode-live") && live.classes.has("fn-tv") && pctx.fnLive === true && pctx.fnIdx === 1 && body.classes.has("tv-on"));
  pctx.tvToggle(false);
  check("leaving TV mode gives the tab bar back", !body.classes.has("tv-on"));
}
// The season panel: built as text from seasonTvRows, hidden off the TV.
{
  const mk = (cls) => ({ className: cls || "", textContent: "", children: [], appendChild(c) { this.children.push(c); return c; } });
  const sel = { id: "fnl-szn", hidden: true, _t: "", children: [], appendChild(c) { this.children.push(c); return c; } };
  Object.defineProperty(sel, "textContent", { get() { return this._t; }, set(v) { this._t = v; this.children = []; } });
  const sctx = vm.createContext({
    document: { getElementById: id => id === "fnl-szn" ? sel : null, createElement: () => mk(), addEventListener() {} },
    navigator: {}, setTimeout, String, Math, USER_ID: "u2",
    fnEv: { date: "2027-02-07" }, _lbRows: [{}], EVENTS: [], _curRoom: () => null, _fzTodayET: () => "2027-02-07",
    _fnNameShort: n => n.replace(/^\S+ /, ""), _seasonPtsTxt: x => x + " pts",
    seasonTvMove: m => m > 0 ? "▲" + m : m < 0 ? "▼" + (-m) : "", seasonTvFoot: () => "Ends Feb 28 · 2 cards left",
    seasonTvRows: (rows, room, rule, d, me, n) => (sctx.__asked = [d, me, n], {
      season: { label: "Season 1 · Jan–Feb 2027" },
      rows: [{ rank: 1, tied: false, nickname: "🦁 <i>Ann</i>", pts: 4, move: 2, me: false }, { rank: 2, tied: true, nickname: "🐍 Bo", pts: 3, move: -1, me: false }],
      mine: { rank: 7, tied: false, nickname: "🐻 Cy", pts: 1, move: 0, me: true }
    })
  });
  vm.runInContext(tv, sctx);
  sctx.tvRenderSeason();
  check("season panel: off the TV it stays hidden", sel.hidden === true && sel.children.length === 0);
  vm.runInContext("_tv.on=true", sctx);
  sctx.tvRenderSeason();
  const flat = (n) => [n.textContent].concat((n.children || []).flatMap(flat)).filter(Boolean);
  const txt = flat(sel);
  check("season panel: tonight's season, your row, as text", !sel.hidden && sctx.__asked.join() === "2027-02-07,u2,5" && txt[0] === "🏁 Season 1 · Jan–Feb 2027"
    && txt.includes("<i>Ann</i>") && txt.includes("▲2") && txt.includes("T2") && txt.includes("▼1") && txt.includes("Cy") && txt[txt.length - 1] === "Ends Feb 28 · 2 cards left");
  const rowsEls = sel.children[1].children;
  check("season panel: your row is marked", rowsEls.length === 3 && rowsEls[2].className === "fnl-szn-row me" && rowsEls[0].className === "fnl-szn-row");
}
check("the pick / bout screen has its own 📺", /<button[^>]*id="fn-tvpre"[^>]*onclick="fnPreTv\(\)"/.test(html) && html.includes(".fn-mode-live .fn-tvpre{display:none}"));

// Phones: nothing in TV mode is hidden by width, the tab bar steps aside, an
// upright phone gets one column, and a phone on its side clears the notch.
const mediaBlocks = [];
for (const m of html.matchAll(/@media[^{]*\{/g)) {
  let i = m.index + m[0].length, depth = 1;
  while (depth && i < html.length) { if (html[i] === "{") depth++; else if (html[i] === "}") depth--; i++; }
  mediaBlocks.push(html.slice(m.index, i));
}
check("no width rule hides the 📺 buttons", mediaBlocks.length > 0 && !mediaBlocks.some(b => /[^{}]*(fnl-tvbtn|fn-tvpre)[^{}]*\{[^}]*display:none/.test(b)));
check("the tab bar steps aside in TV mode", html.includes("body.tv-on .tabbar{display:none}"));
check("upright phone: one column", /@media \(max-width:700px\) and \(orientation:portrait\)\{\s*\.fn-tv \.fnl-scroll\{grid-template-columns:minmax\(0,1fr\)/.test(html));
check("phone on its side: header clears the notch", /@media \(orientation:landscape\) and \(max-height:500px\)\{\s*\.fn-tv \.fnl-hdr\{[^}]*safe-area-inset-left/.test(html));

// CSS: the hidden panel stays hidden off the TV, and the ticker beats the folded-feed rule.
check("a hidden join panel is not shown", /\.fnl-tvjoin\[hidden\]\{display:none\}/.test(html));
check("TV ticker outranks the folded feed", html.includes(".fn-tv #fnLiveBody .fnl-ticker:not(:empty){display:block}"));

if (failures) { console.error("check:tv: " + failures + " failed"); process.exit(1); }
console.log("check:tv: ok");
