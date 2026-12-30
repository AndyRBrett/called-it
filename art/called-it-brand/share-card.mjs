// Draws share-card-N.jpg, the picture a shared link shows in a chat, out of the
// app's own opening-screen art (landing/stickers-2.webp) and fonts. No fighter,
// promotion or player is in it. Run with the repo served at BASE:
//   BASE=http://127.0.0.1:8080 node art/called-it-brand/share-card.mjs share-card-1.jpg
/* global openLanding, _ldImg, _ld, _ldSprite */
import { chromium } from "playwright";
const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, reducedMotion: "reduce" });
await page.route((u) => !u.href.startsWith(process.env.BASE), (r) => r.abort());
await page.goto(process.env.BASE + "/index.html?intro");
await page.evaluate(() => openLanding());
await page.waitForFunction(() => typeof _ldImg !== "undefined" && _ldImg && _ld && _ld.dye);
await page.evaluate(async () => {
  await Promise.all(["700 90px 'Barlow Condensed'", "600 30px 'Barlow'"].map((f) => document.fonts.load(f)));
  const c = document.createElement("canvas"); c.width = 1200; c.height = 630;
  const x = c.getContext("2d"), glow = (cx, cy, r, stops) => { const g = x.createRadialGradient(cx, cy, 0, cx, cy, r); stops.forEach(([o, k]) => g.addColorStop(o, k)); x.fillStyle = g; x.fillRect(0, 0, 1200, 630); };
  x.fillStyle = "#07070a"; x.fillRect(0, 0, 1200, 630);
  glow(890, 400, 620, [[0, "rgba(150,22,26,.95)"], [0.45, "rgba(80,12,16,.7)"], [1, "rgba(7,7,10,0)"]]);
  // Two lamps from the ceiling, as in the opening screen.
  [[700, -40, 0.34], [1090, -40, -0.3]].forEach(([bx, by, a]) => { x.save(); x.translate(bx, by); x.rotate(-a); const g = x.createLinearGradient(0, 0, 0, 560); g.addColorStop(0, "rgba(255,120,95,.16)"); g.addColorStop(1, "rgba(255,120,95,0)"); x.fillStyle = g; x.beginPath(); x.moveTo(-14, 0); x.lineTo(14, 0); x.lineTo(120, 560); x.lineTo(-120, 560); x.fill(); x.restore(); });
  _ld.c = x; _ld.still = true;
  const put = (n, cx, cy, k, r) => _ldSprite(n, cx, cy, k, r || 0);
  put("btn_up", 885, 440, 1.02);
  put("belt", 868, 92, 0.62, -0.06); put("glove", 1108, 245, 0.62, 0.12); put("corn", 672, 238, 0.56, -0.1);
  put("crown", 885, 232, 0.6, 0.02); put("bell", 1060, 86, 0.5, 0.08); put("score", 1106, 455, 0.56, 0.1); put("b3", 700, 88, 0.62, -0.05);
  put("b5", 676, 420, 0.6, -0.04);
  x.textBaseline = "alphabetic"; x.textAlign = "left";
  x.font = "700 46px 'Barlow Condensed'"; x.fillStyle = "#fff"; x.fillText("CALLED", 64, 104); const w = x.measureText("CALLED ").width; x.fillStyle = "#e8383b"; x.fillText("IT!", 64 + w, 104);
  x.fillStyle = "#fff"; x.font = "700 104px 'Barlow Condensed'"; ["Think you", "can call", "a fight?"].forEach((t, i) => x.fillText(t, 60, 252 + i * 100));
  x.font = "600 30px Barlow, Inter, sans-serif"; x.fillStyle = "#d9d9de"; x.fillText("Free. No ads. Just bragging rights.", 64, 538);
  document.body.replaceChildren(c); c.style.cssText = "position:fixed;inset:0;z-index:9999";
});
await page.screenshot({ path: process.argv[2] || "share-card-1.jpg", type: "jpeg", quality: 84 });
await browser.close();
