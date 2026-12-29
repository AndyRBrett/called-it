// check:tally: challenges counted per player (`// chal-tally:start … :end`, 0049).
//
// Guards: called out / accepted / spun / done / still to do come out right from
// the challenges, the picks and the loser's own mark; a spin alone is not the
// punishment done; a player can only ever write their own mark, and only someone
// who can see a challenge can read its marks; and no money word gets through.
import { readFileSync, existsSync } from "node:fs";
import { join, dirname, extname } from "node:path";
import { fileURLToPath } from "node:url";
import http from "node:http";
import { PGlite } from "@electric-sql/pglite";
import { launchChromium } from "./lib/browser.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
let failures = 0;
const check = (name, cond, extra = "") => cond ? console.log("  ✓ " + name) : (failures++, console.error("  ✗ " + name + (extra ? "\n      " + extra : "")));

// --- the database ------------------------------------------------------------------
{
  const db = new PGlite();
  await db.exec(`
    create role anon nologin; create role authenticated nologin;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to anon, authenticated;
    grant execute on function auth.uid() to anon, authenticated;
    grant usage on schema public to anon, authenticated;
  `);
  for (const m of ["0003_challenges.sql", "0023_challenge_paid.sql", "0049_challenge_tally.sql", "0049_challenge_tally.sql"])
    await db.exec(readFileSync(join(ROOT, "supabase/migrations", m), "utf8"));                 // twice: re-runnable
  // 0040's rule for who sees a challenge, cut down to the two players.
  await db.exec(`alter policy challenges_select on public.challenges to authenticated using (auth.uid()::text in (challenger_id, target_id));`);
  const [A, B, C] = [1, 2, 3].map((n) => `${n}`.repeat(8) + "-1111-4111-8111-111111111111");
  const as = async (uid, sql, params, role = "authenticated") => {
    await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${uid || ""}', false); set role ${role};`);
    try { return (await db.query(sql, params)).rows; } finally { await db.exec("reset role;"); }
  };
  const refused = async (p) => { try { await p; return false; } catch { return true; } };
  const id = (await as(A, `insert into challenges (challenger_id, challenger_name, target_id, target_name, event_date, event_name) values ($1,'Al',$2,'Bo','2026-10-24','Card') returning id`, [A, B]))[0].id;
  const mark = async (uid, spin, done) => (await as(uid, `select public.mark_challenge($1,$2,$3) ok`, [id, spin, done]))[0].ok;
  const rows = async () => (await db.query(`select * from challenge_marks order by user_id`)).rows;
  check("a challenge nobody has accepted takes no mark", (await mark(B, "🍺", null)) === false);
  await as(B, `update challenges set status='accepted' where id=$1`, [id]);
  check("nor one from a player outside it", (await mark(C, "🍺", true)) === false && !(await rows()).length);
  check("a spin is kept, and isn't the punishment done", (await mark(B, "  💪 10 Pushups " + "x".repeat(200), null)) === true && (await rows())[0].spin.startsWith("💪 10 Pushups") && [...(await rows())[0].spin].length <= 80 && (await rows())[0].done_at === null);
  await mark(B, "💀 Another go", null);
  check("...the first spin stands", (await rows())[0].spin.startsWith("💪"));
  await mark(A, "🍺 Not mine", true);
  const both = await rows();
  check("the other player's mark is their own row: it can't touch this one", both.length === 2 && both[1].user_id === B && both[1].done_at === null && both[1].spin.startsWith("💪"));
  check("done, and taken back", (await mark(B, null, true)) && (await rows())[1].done_at !== null && (await mark(B, null, false)) && (await rows())[1].done_at === null && (await rows())[1].spin.startsWith("💪"));
  check("the old app's call writes the caller's own row, never the shared columns",
    (await as(A, `select public.mark_challenge_paid($1,'🎤 Karaoke') ok`, [id]))[0].ok === true && (await db.query(`select paid_at from challenges where id=$1`, [id])).rows[0].paid_at === null && (await rows())[1].spin.startsWith("💪"));
  check("no direct writes, no anon", await refused(as(B, `update challenge_marks set done_at=now()`)) && await refused(as(B, `insert into challenge_marks (challenge_id,user_id) values ($1,$2)`, [id, A])) &&
    await refused(as(B, `delete from challenge_marks`)) && await refused(as("", `select 1 from challenge_marks`, [], "anon")) && await refused(as("", `select public.mark_challenge($1,'x',true)`, [id], "anon")));
  check("only those who see the challenge see its marks", (await as(A, `select 1 from challenge_marks`)).length === 2 && (await as(C, `select 1 from challenge_marks`)).length === 0);
  await db.query(`delete from challenges where id=$1`, [id]);
  check("a deleted challenge takes its marks along", !(await rows()).length);
}

// --- the app ---------------------------------------------------------------------------
let chromium = null;
try { ({ chromium } = await import("playwright")); } catch { /* below */ }
if (!chromium) { console.error("  ✗ Playwright not installed (npm install)"); process.exit(1); }
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".png": "image/png", ".woff2": "font/woff2" };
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
  const ctx = await browser.newContext({ viewport: { width: 320, height: 640 }, serviceWorkers: "block", reducedMotion: "reduce" });
  const page = await ctx.newPage(), errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route((u) => !u.href.startsWith(base), (r) => r.abort());
  await page.addInitScript(() => { localStorage.setItem("ufc_whatsnew_seen", "9999"); localStorage.setItem("ufc_wrapped_seen", "9999"); localStorage.setItem("ufc_season_shown", "{}"); localStorage.setItem("ufc_howto_seen", "1"); });
  await page.goto(base + "/index.html", { waitUntil: "load", timeout: 20000 });
  await page.waitForFunction(() => !document.getElementById("boot"), null, { timeout: 15000 });
  await page.evaluate(() => {
    // Outcomes are stubbed by id: who lost is resolveChallenge's own business.
    USER_ID = "me"; userName = "🥊 Me";
    const names = { me: "🥊 Me", al: "🐺 Al", bo: "🔥 Bo" }, lost = {};
    window._mk = (id, from, to, date, o = {}) => { lost[id] = o.lost; return { id, challenger_id: from, challenger_name: names[from], target_id: to, target_name: names[to], event_date: date, event_name: "UFC Fight Night: X vs. Y", stake: o.stake || "Loser spins the wheel 🎡", status: o.status || "accepted", created_at: date + "T00:00:00Z", marks: o.marks || [], paid_at: o.paid || null, paid_spin: o.paid ? "🍺 Beer" : null }; };
    const real = resolveChallenge;
    window.resolveChallenge = resolveChallenge = (c) => c.id in lost ? (lost[c.id] ? { kind: "decided", loser: names[lost[c.id]], winner: names[lost[c.id] === c.challenger_id ? c.target_id : c.challenger_id] } : { kind: c.status === "pending" ? "pending" : "push" }) : real(c);
    const spun = (u, spin, done) => [{ user_id: u, spin, spun_at: "2027-02-01T00:00:00Z", done_at: done ? "2027-02-02T00:00:00Z" : null }];
    _challenges = [
      _mk("a", "al", "me", "2027-01-16", { lost: "me" }),                                             // me: spin owed
      _mk("b", "bo", "me", "2027-01-23", { lost: "me", marks: spun("me", "💪 10 Pushups") }),           // me: spun, not done
      _mk("c", "me", "al", "2027-01-23", { lost: "al", marks: spun("al", "🎤 Karaoke", true) }),        // al: done
      _mk("d", "bo", "al", "2027-03-06", { lost: "bo", marks: spun("al", "😈 Not Bo's", true) }),       // al marked bo's: ignored
      _mk("e", "al", "me", "2027-03-06", { status: "declined" }), _mk("f", "al", "me", "2027-03-06", { status: "pending" }),
      _mk("g", "al", "me", "2026-10-24", { lost: "me", paid: "2026-10-25T00:00:00Z" }),                // settled before 0049
      _mk("h", "al", "bo", "2026-11-07", { lost: "bo", stake: "Loser pays $20" }),
    ];
  });
  const tally = (a, b) => page.evaluate(([a, b]) => Object.fromEntries(chalTally(_challenges, a, b).map((u) => [u.key, [u.called, u.accepted, u.spins, u.done, u.todo.length].join()])), [a, b]);
  const all = await tally("", "");
  check("called out, accepted, spins, done, still to do", all.me === "5,3,2,1,2" && all.al === "2,2,1,1,0" && all.bo === "1,1,0,0,2", JSON.stringify(all));
  const y27 = await tally("2027-01-01", "2027-12-31"), s1 = await tally("2027-01-01", "2027-02-28");
  check("a year counts its own cards", y27.me === "4,2,1,0,2" && y27.bo === "0,0,0,0,1", JSON.stringify(y27));
  check("a season counts its own", s1.me === "2,2,1,0,2" && s1.al === "1,1,1,1,0" && s1.bo === "0,0,0,0,0", JSON.stringify(s1));
  const spans = await page.evaluate(() => [chalSpans(_challenges, "2027-02-10", 2), chalSpans(_challenges, "2027-01-20", 12), chalSpans(_challenges.filter((c) => c.event_date < "2027"), "2026-12-27", 2)].map((x) => x.map((s) => s.label).join()));
  check("this season, the year and everything, and never two tabs saying the same", spans[0] === "This season,2027,All time" && spans[1] === "2027,2026,All time" && spans[2] === "2026", JSON.stringify(spans));
  const what = await page.evaluate(() => _challenges.map((c) => chalDebt(c)).filter(Boolean).map((d) => d.what));
  check("an old stake with an amount in it is never shown", !what.some((w) => /\$|20/.test(w)) && what.includes("💪 10 Pushups") && what.includes("Spin the wheel 🎡"), JSON.stringify(what));

  await page.evaluate(() => { document.getElementById("lbPanel").classList.add("open"); openChallengeInbox(); });
  await page.waitForTimeout(400);
  const ui = await page.evaluate(() => { const l = document.getElementById("chalList"); return {
    first: l.firstChild.textContent, next: l.children[1].textContent, todo: [...l.querySelectorAll(".chal-todo")].map((x) => x.innerText.replace(/\s+/g, " ")), me: l.querySelector(".chal-tally tr.me").innerText.replace(/\s+/g, " "),
    over: l.scrollWidth - l.clientWidth, cut: [...l.querySelectorAll(".chal-tally thead th,.chal-tally td")].some((x) => x.scrollWidth > x.clientWidth), small: [...l.querySelectorAll(".chal-todo button,.chal-tally button")].some((x) => x.getBoundingClientRect().height < 40) }; });
  check("a challenge waiting on you comes first, then what you still have to do", /Accept/.test(ui.first) && ui.next === "Still to do · 2" && /^Spin the wheel 🎡 Lost to 🐺 Al/.test(ui.todo[0]) && /Time to spin/.test(ui.todo[0]) && /^💪 10 Pushups/.test(ui.todo[1]) && /I did it/.test(ui.todo[1]), JSON.stringify(ui));
  check("your row leads the table, and it fits the smallest phone", /^🥊 Me|^Me/.test(ui.me) && ui.over <= 0 && !ui.cut && !ui.small, JSON.stringify(ui));
  const did = await page.evaluate(async () => {
    const calls = [], real = _chalMarkSend; window._chalMarkSend = _chalMarkSend = (id, b) => { calls.push([id, b]); return Promise.resolve(calls.length > 1); };
    const go = async () => { [...document.querySelectorAll(".chal-todo button")].find((b) => /I did it/.test(b.textContent)).click(); await new Promise((r) => setTimeout(r, 60)); };
    await go(); const failed = document.querySelectorAll(".chal-todo").length; await go(); window._chalMarkSend = _chalMarkSend = real;
    return { calls: JSON.stringify(calls), failed, left: document.querySelectorAll(".chal-todo").length };
  });
  check("I did it is saved before it leaves the list; a save that failed keeps it there", did.failed === 2 && did.left === 1 && did.calls === '[["b",{"p_done":true}],["b",{"p_done":true}]]', JSON.stringify(did));
  const lost = await page.evaluate(async () => {
    const calls = [], real = _chalMarkSend; window._chalMarkSend = _chalMarkSend = (id, b) => { calls.push([id, b]); return Promise.resolve(false); };
    localStorage.setItem("ufc_chal_paid", JSON.stringify({ a: "🍺 Beer", b: "old", g: "old" }));
    _chalResend(); _chalResend(); renderChallengeInbox();
    [...document.querySelectorAll(".chal-todo button")].find((b) => /I did it/.test(b.textContent)).click(); await new Promise((r) => setTimeout(r, 60));
    window._chalMarkSend = _chalMarkSend = real; localStorage.removeItem("ufc_chal_paid"); renderChallengeInbox(); return JSON.stringify(calls);
  });
  check("a spin made with no signal is sent once the server answers, and goes along with I did it", lost === '[["a",{"p_spin":"🍺 Beer"}],["a",{"p_done":true,"p_spin":"🍺 Beer"}]]', lost);
  const year = await page.evaluate(() => {
    const u = chalTally(_challenges, "2027-01-01", "2027-12-31").find((x) => x.key === "me");
    return { line: chalTodoLine(u.todo), end: JSON.stringify(seasonEndLines([], [{ correct: 3 }], "me", {}, 2)), none: JSON.stringify(seasonEndLines([], [{ correct: 3 }], "me", {}, 0)) };
  });
  check("the year's end and a season's end say what is left", year.line === "Spin the wheel for Al" && /Punishments still to do",2/.test(year.end) && !/unishment/.test(year.none), JSON.stringify(year));
  check("no page errors", !errors.length, errors.join("\n      "));
  await ctx.close();
} finally { await browser.close(); server.close(); }
if (failures) { console.error(`\ncheck:tally — ${failures} failure(s)`); process.exit(1); }
console.log("\ncheck:tally — all good");
