// The flat pieces of the opening screen: the scorecard, the picks phone and the
// speech bubbles, set in the app's own fonts. See atlas.py.
import {chromium} from "playwright";import {readFileSync} from "node:fs";
const f=(n)=>`url(data:font/woff2;base64,${readFileSync(new URL("../../fonts/"+n,import.meta.url)).toString("base64")})`;
const css=`@font-face{font-family:BC;font-weight:700;src:${f("barlow-condensed-700-latin.woff2")}}@font-face{font-family:B;font-weight:700;src:${f("barlow-700-latin.woff2")}}@font-face{font-family:B;font-weight:600;src:${f("barlow-600-latin.woff2")}}
*{box-sizing:border-box;margin:0}body{background:transparent;font-family:B;-webkit-font-smoothing:antialiased}.x{position:absolute;left:40px;top:40px}
.card{width:270px;height:330px;border-radius:14px;background:linear-gradient(160deg,#fff,#eceae4 80%);overflow:hidden;color:#15161a}
.card h1{background:linear-gradient(#e5383b,#b81f28);color:#fff;font:700 40px/62px BC;letter-spacing:3px;text-align:center}
.row{display:flex;justify-content:space-around;align-items:center;height:62px;border-bottom:2px solid #d9d5cc;font:700 50px/1 BC;color:#1d2b8f}.row i{font:700 22px BC;color:#8a857b;width:34px;font-style:normal}.w{color:#d21f2b;position:relative}.w:after{content:"";position:absolute;inset:-7px -14px;border:4px solid #d21f2b;border-radius:50%;transform:rotate(-9deg)}
.sum{display:flex;justify-content:space-around;height:80px;align-items:center;font:700 56px BC;color:#15161a}
.ph{width:236px;height:400px;border-radius:44px;background:linear-gradient(135deg,#4a4d57,#15161a 40%,#2b2d34);padding:11px}.sc{height:100%;border-radius:34px;background:linear-gradient(#1d2028,#0e0f12);padding:42px 14px 0;color:#fff;position:relative}.sc:before{content:"";position:absolute;top:12px;left:50%;margin-left:-32px;width:64px;height:16px;border-radius:9px;background:#000}
.sc b{display:block;font:700 25px BC;letter-spacing:2px;text-align:center;margin-bottom:9px;color:#fff}.p{display:flex;align-items:center;gap:9px;background:#272b35;border-radius:14px;height:60px;margin-bottom:9px;padding:0 11px}.p u{flex:0 0 32px;height:32px;border-radius:50%;background:var(--c)}.p s{flex:1;height:11px;border-radius:6px;background:#5b6170}.p em{flex:0 0 32px;height:32px;border-radius:50%;background:#1fbf6b;color:#fff;font:700 23px/31px B;text-align:center}.p.n em{background:#e5383b}
.sc a{display:block;background:#e5383b;border-radius:16px;font:700 26px/46px BC;text-align:center;letter-spacing:1px}
.bb{font:700 58px/.95 BC;color:#101114;background:#fff;padding:26px 34px 28px;border-radius:52px;text-align:center;white-space:pre;letter-spacing:.3px}.bb.r{background:#e5383b;color:#fff}.bb.k{background:#101114;color:#fff}.bb.y{background:#ffc531}
.bb:after{content:"";position:absolute;bottom:-26px;left:var(--t);width:54px;height:46px;background:inherit;clip-path:polygon(0 0,100% 0,var(--p) 100%)}`;
const row=(n,a,b,w)=>`<div class="row"><i>R${n}</i><span class="${w?"w":""}">${a}</span><span class="${w?"":"w"}">${b}</span></div>`;
const it={score:`<div class="x card"><h1>SCORECARD</h1>${row(1,10,9,1)}${row(2,9,10,0)}${row(3,10,8,1)}<div class="sum"><span>29</span><span>27</span></div></div>`,
phone:`<div class="x ph"><div class="sc"><b>MY PICKS</b>${["#e5383b","#4b8df8","#ffc531"].map((c,i)=>`<div class="p" style="--c:${c}"><u></u><s></s><em>✓</em></div>`).join("")}<div style="height:6px"></div><a>3 FOR 3</a></div></div>`};
const bub=(t,c,l,p)=>`<div class="x bb ${c}" style="--t:${l};--p:${p}">${t}</div>`;
Object.assign(it,{b1:bub("Called it!","r","22%","0%"),b2:bub("Told you so.","","64%","100%"),b3:bub("You picked\nWHO?","y","24%","0%"),b4:bub("Round 2. KO.","","26%","10%"),b5:bub("Never in\ndoubt.","k","60%","100%")});
const b=await chromium.launch({});const pg=await b.newPage({viewport:{width:480,height:500}});
for(const k in it){await pg.setContent(`<style>${css}</style>${it[k]}`);await pg.evaluate(()=>document.fonts.ready);await pg.waitForTimeout(80);await pg.screenshot({path:`flat_${k}.png`,omitBackground:true});}
await b.close();
