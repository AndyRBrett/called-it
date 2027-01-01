// Uses the runtime's built-in Deno.serve — no deno.land/std import, so deploys
// don't depend on deno.land being up.
// Always-on server-side fight-reminder sender.
//
// The "Main Card / Prelims starting in under 1 hour" reminders were fired by
// the web client (index.html `checkNotifSchedule`, on a 5-min setInterval). That
// only works while *someone* has the app open near event time — if every phone
// is closed an hour before the card, no reminder ever goes out. This scheduled
// function closes that gap: driven by pg_cron, it computes each upcoming event's
// start times and calls the existing `send-push`.
//
// It produces the exact same notification types the client did — `main` and
// `prelim`, keyed on the event date — so `send-push`'s `notif_log`
// (event_date, type) dedup guarantees ONE reminder per event per phase no matter
// which trigger (open client or this cron) reaches it first.
//
// Deployed with --no-verify-jwt: the Supabase gateway would otherwise reject the
// cron's `Authorization: Bearer <CRON_SECRET>` as an invalid JWT before this code
// runs. Inbound auth is enforced here via CRON_SECRET instead.

// The Lab's code and data.js's parser are bundled with the function, never
// fetched and evaluated: this isolate holds the service-role key, so running
// whatever Pages served would hand that key to whoever could change Pages.
// scripts/build-fn-bundle.mjs generates lab-bundle.js; check:bundle keeps it fresh.
import { parseDataJs, pinnedDataUrl } from "../_shared/datajs.js";
import { engineInto, analyticsInto, bundledKernel } from "../_shared/lab-bundle.js";
import { secretEquals } from "../_shared/secret.js";

// Where to read the live event schedule: the committed data.js on main, the
// same source kick-scraper and send-push read. Never the Pages copy: a blocked
// deploy froze it on 2026-10-10 (Allen vs. Duncan), so lockRows saw no result
// for an hour and wrote the 45-minute backstop for every bout, and everyone's
// picks on finished fights stayed hidden. Overridable for testing.
const DATA_URL = Deno.env.get("DATA_URL") ??
  "https://raw.githubusercontent.com/AndyRBrett/called-it/main/data.js";

// raw.githubusercontent serves `main` up to ~5 minutes stale, so update.yml's
// call right after it pushes a result read the PREVIOUS data.js (UFC
// 2026-11-07: Parsons/Souza committed 22:15:25, the call 4s later wrote no
// sighting). That caller names the commit it pushed in X-Data-Sha; see
// _shared/datajs.js's pinnedDataUrl, which check-results shares.
export { pinnedDataUrl };

// Fire when an event phase is within this lead window and hasn't started yet
// (mirrors the client's "diff>0 && diff<=HOUR_MS" check). A small grace lets a
// cron run that lands right at start still notify; the dedup stops repeats.
const LEAD_MS = 60 * 60 * 1000;
const GRACE_MS = 2 * 60 * 1000;
const MAX_EVENTS = 8; // hard cap on events considered per run

interface Ev { name: string; date: string; time: string; prelimTime: string; }

// Eastern Time → UTC offset in hours ON a given date: UTC-4 (EDT, 2nd Sun Mar →
// 1st Sun Nov) else UTC-5 (EST), the same rule as index.html's etOffset(date).
// Event times in data.js are wall-clock ET on the card's date, so the offset
// must be the card's, not today's: reading today's wrote a November card's
// pick locks an hour early from October, and pinned-date tests would have gone
// red at the November change, blocking every deploy.
function etOffset(y: number, mo: number, d: number): number {
  const dow = (m: number, day: number) => new Date(Date.UTC(y, m, day)).getUTCDay();
  const s = 8 + ((7 - dow(2, 8)) % 7);   // 2nd Sunday of March
  const e = 1 + ((7 - dow(10, 1)) % 7);  // 1st Sunday of November
  const n = mo * 100 + d;
  return (n >= 200 + s && n < 1000 + e) ? 4 : 5;
}

// Wall-clock ET "HH:MM" on event date → absolute UTC ms, or null for TBD/blank.
function phaseUtc(date: string, time: string): number | null {
  if (!time || time.toUpperCase() === "TBD") return null;
  const dp = date.split("-").map(Number);
  const tp = time.split(":").map(Number);
  if (dp.length !== 3 || isNaN(dp[0]) || isNaN(tp[0])) return null;
  return Date.UTC(dp[0], dp[1] - 1, dp[2], tp[0] + etOffset(dp[0], dp[1] - 1, dp[2]), tp[1] || 0, 0);
}

// Pull name/date/time/prelimTime out of data.js's `var EVENTS=[…]`. The fight
// objects nested under each event have no `time`/`prelimTime` keys, so matching
// `time:"…",prelimTime:"…"` lands on the event header every time.
function parseEvents(js: string): Ev[] {
  const out: Ev[] = [];
  const re =
    /name:"([^"]+)",\s*date:"(\d{4}-\d{2}-\d{2})"[\s\S]*?time:"([^"]*)",\s*prelimTime:"([^"]*)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(js)) !== null) {
    out.push({ name: m[1], date: m[2], time: m[3], prelimTime: m[4] });
  }
  return out;
}

// ── Fight Week Brief ────────────────────────────────────────────────────────
// Friday 19:00 ET before each card, one push to everyone with notifications on
// (the 🔔 bell — the same audience as the reminders; no separate opt-in, by
// design). Deduped by send-push's notif_log on (event_date, "brief"), so the
// 5-minute cadence sends it once. It deep-links to the Fight Lab's Fight Week
// tab, where the full brief lives.
//
// The copy is built by the Lab's own code (lab/engine.js + lab/analytics.js,
// running the app's own scoring.js and kernel.js), bundled into
// _shared/lab-bundle.js — so the push can't say something the Lab doesn't.
// Only data (odds-series.json, intel.json, fighter-stats.js) is fetched from
// the repo, parsed as JSON or by parseDataJs, never run. If any of that fails, a plain teaser still goes out: a brief that
// arrives without its headline beats no brief.
const PAGES_BASE = DATA_URL.replace(/data\.js(\?.*)?$/, "");
export const BRIEF_HOUR_ET = 19;
// GitHub's scheduler runs late (see scheduled-push.yml), so the brief may land
// any time in this window; after 23:00 ET it's a late-night buzz, not a brief.
export const BRIEF_WINDOW_MS = 4 * 60 * 60 * 1000;
export const BRIEF_URL = "./lab.html#week";

// The Friday on or before the card date (ET calendar), 19:00 ET, as UTC ms.
export function briefUtc(cardDate: string): number | null {
  const dp = cardDate.split("-").map(Number);
  if (dp.length !== 3 || dp.some(isNaN)) return null;
  const d = new Date(Date.UTC(dp[0], dp[1] - 1, dp[2]));
  const back = (d.getUTCDay() - 5 + 7) % 7;          // 5 = Friday
  d.setUTCDate(d.getUTCDate() - back);
  const fri = d.toISOString().slice(0, 10);
  return phaseUtc(fri, `${BRIEF_HOUR_ET}:00`);
}
// Due now? Inside the window, and before the card's first segment starts —
// judged at the moment of sending, not the scheduled 19:00: a late scheduler
// run inside the window must still never announce a card that has begun.
export function briefDue(ev: Ev, now: number): boolean {
  const t = briefUtc(ev.date);
  if (t === null || now < t || now >= t + BRIEF_WINDOW_MS) return false;
  const first = phaseUtc(ev.date, ev.prelimTime) ?? phaseUtc(ev.date, ev.time);
  return first === null || now < first;
}

// ── Your night, the morning after ───────────────────────────────────────────
// 11:00 ET the day after a card (its results read through), each player who
// picked it gets one push: how many they got right, their points, their place
// in the room and how their matchup went. The numbers are the board's own
// (boardStandings and userPts from the bundled scoring code). It never names a
// fighter or a result, so it goes to people with spoilers off as well, and it
// sits under the Fight results switch. One push a player a card: notif_log
// holds `night-<user id>`, and `night-done` once a card's are all handed over,
// so later runs stop at one read.
export const NIGHT_HOUR_ET = 11;
export const NIGHT_WINDOW_MS = 9 * 60 * 60 * 1000;
export function nightDue(date: string, now: number): boolean {
  const d = new Date(date + "T12:00:00Z");
  if (isNaN(d.getTime())) return false;
  const t = phaseUtc(new Date(d.getTime() + 864e5).toISOString().slice(0, 10), `${NIGHT_HOUR_ET}:00`);
  return t !== null && now >= t && now < t + NIGHT_WINDOW_MS;
}
// ── The daily Blind Card reminder ───────────────────────────────────────────
// 18:00 ET, one push to the players who turned it on (the word "onblind" in
// their list: send-push's OPT_IN) and have no score up for today. Off for
// everyone else. Names no fight and no score, like the card itself. A score is
// kept under the player's own date, which is Eastern's everywhere in the US at
// this hour and may already be tomorrow abroad: either one counts as played, so
// the mistake it can make is staying quiet, never nagging someone who has.
export const BLIND_HOUR_ET = 18;
export const BLIND_WINDOW_MS = 2 * 60 * 60 * 1000;
// The ET day whose reminder is due right now, or null.
export function blindDue(now: number): string | null {
  for (const back of [0, 1]) {
    const d = new Date(now - back * 864e5).toISOString().slice(0, 10), t = phaseUtc(d, `${BLIND_HOUR_ET}:00`);
    if (t !== null && now >= t && now < t + BLIND_WINDOW_MS) return d;
  }
  return null;
}
// ── Fight day ───────────────────────────────────────────────────────────────
// Six hours before a UFC card's first bell (never before 10:00 ET), one push to
// each player who still owes it picks, saying how many. Someone who has picked
// every fight hears nothing. "Under 1 hour" alone came too late: on half the
// cards of fall 2026 somebody started too close to the bell and missed fights.
// It stops 90 minutes out, where the last call takes over, so a card that
// starts too early in the day simply has no fight-day push.
// One push a player (type "today-<user id>"), so a retry after a failure can
// never tell someone twice, under the Card starting switch. "today-done" in
// notif_log closes the card.
export const TODAY_LEAD_MS = 6 * 60 * 60 * 1000, TODAY_STOP_MS = 90 * 60 * 1000, TODAY_HOUR_ET = 10;
// The card's first bell, whichever segment opens it.
export function firstBell(ev: any): { at: number; time: string } | null {
  const all = [ev?.earlyPrelimTime, ev?.prelimTime, ev?.time].filter((t) => typeof t === "string")
    .map((time) => ({ at: phaseUtc(String(ev.date || ""), time), time })).filter((x): x is { at: number; time: string } => x.at !== null);
  return all.length ? all.reduce((a, b) => (b.at < a.at ? b : a)) : null;
}
export function todayDue(ev: any, now: number): boolean {
  const bell = firstBell(ev), open = bell && phaseUtc(ev.date, `${TODAY_HOUR_ET}:00`);
  return !!bell && open !== null && now >= Math.max(bell.at - TODAY_LEAD_MS, open as number) && now < bell.at - TODAY_STOP_MS;
}
// How many of the card's fights each player hasn't called, none left out.
export function todayOwed(ev: any, users: string[], rows: { user_id: string; f1: string; f2: string }[], k: { nmBout: (f: any, a: string, b: string) => boolean }): Map<string, number> {
  const real = (n: unknown) => typeof n === "string" && !!n.trim() && !/^tb[ad]$/i.test(n.trim());
  const fights = (ev.fights || []).filter((f: any) => f && f.f1 && f.f2 && real(f.f1.n) && real(f.f2.n) && !f.winner && !f.outcome && f.state !== "post");
  const by = new Map<string, any[]>(), out = new Map<string, number>();
  for (const r of rows) { const a = by.get(r.user_id); if (a) a.push(r); else by.set(r.user_id, [r]); }
  for (const u of new Set(users)) {
    const mine = by.get(u) || [], left = fights.filter((f: any) => !mine.some((p) => k.nmBout(f, p.f1, p.f2))).length;
    if (left) out.set(u, left);
  }
  return out;
}
export function todayCopy(ev: any, left: number, total: number): { title: string; body: string } {
  const bell = firstBell(ev);
  return {
    title: `🥊 ${nightTxt(String(ev.name || "").split(":")[0], 60)} is today`,
    body: `First bell ${to12(bell ? bell.time : "")} ET. ` + (left >= total ? `You haven't picked yet: ${total} ${total === 1 ? "fight" : "fights"} to call.` : `${left} of ${total} fights still ${left === 1 ? "needs" : "need"} your pick.`),
  };
}
const nightPts = (n: number) => String(Math.round(n * 10) / 10).replace("-", "−");
const nightTxt = (v: unknown, max: number) => String(v ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max);
const nth = (n: number) => n + (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th");
// `k` is the bundled kernel over data.js; `rows` everyone's picks on the card.
// null while the card still has a result to come.
export function nightNotes(k: any, date: string, rows: any[], rooms: { id: string; name: string; scoring?: unknown }[],
  members: { room_id: string; user_id: string }[], mus: { room_id: string; user_a: string; user_b: string | null }[]):
  { uid: string; title: string; body: string }[] | null {
  if (!k._eventFinished(date)) return null;
  const board: any[] = k.boardStandings(rows, { date }).filter((u: any) => u.user_id && u.decided > 0);
  const all = new Map(board.map((u) => [u.user_id, u]));
  // A room that scores its own way (0052) is told by its own numbers.
  const inRoom = new Map<string, Map<string, any>>();
  const boardOf = (r: any): Map<string, any> => {
    if (!r || !k.roomRules(r)) return all;
    if (!inRoom.has(r.id)) {
      const users = members.filter((m) => m.room_id === r.id).map((m) => m.user_id);
      inRoom.set(r.id, new Map(k.boardStandings(rows, k.roomScopeOf({ ...r, members: users }, { date })).filter((u: any) => u.user_id && u.decided > 0).map((u: any) => [u.user_id, u])));
    }
    return inRoom.get(r.id)!;
  };
  return board.map((usual) => {
    // The room they had most company in that night, if any.
    const mine = members.filter((m) => m.user_id === usual.user_id)
      .map((m) => { const room = rooms.find((r) => r.id === m.room_id), by = boardOf(room); return { room, in: members.filter((x) => x.room_id === m.room_id && by.has(x.user_id)).map((x) => by.get(x.user_id)) }; })
      .filter((x) => x.room && x.in.length > 1).sort((a, b) => b.in.length - a.in.length || (a.room!.id < b.room!.id ? -1 : 1))[0];
    const by = boardOf(mine?.room), u = by.get(usual.user_id) ?? usual, pts = k.userPts(u);
    const say: string[] = [];
    if (mine) {
      const place = 1 + mine.in.filter((x) => k.userPts(x) > pts).length, level = mine.in.filter((x) => k.userPts(x) === pts).length > 1;
      say.push(`${place === 1 ? (level ? "Level on top" : "You won the night") : `${level ? "Level " : ""}${nth(place)} of ${mine.in.length}`} in ${nightTxt(mine.room!.name, 40)}.`);
      const mu = mus.find((m) => m.room_id === mine.room!.id && (m.user_a === u.user_id || m.user_b === u.user_id));
      const foe = mu && by.get(mu.user_a === u.user_id ? mu.user_b : mu.user_a);
      if (foe) {
        const who = nightTxt(k.splitNick(foe.nickname).name, 24) || "your opponent", fp = k.userPts(foe);
        say.push(pts === fp ? `You and ${who} drew at ${nightPts(pts)}.` : pts > fp ? `You beat ${who} ${nightPts(pts)} to ${nightPts(fp)}.` : `${who} beat you ${nightPts(fp)} to ${nightPts(pts)}.`);
      }
    }
    say.push("Your recap is ready.");
    return { uid: u.user_id, title: `🌅 Your night: ${u.correct} of ${u.decided}, ${nightPts(pts)} ${Math.abs(pts) === 1 ? "point" : "points"}`, body: say.join(" ") };
  });
}

// The same push for a RIZIN, PFL or DWCS card, by its own standings
// (sportStandings). A card in Japan is over before breakfast here, so it goes
// out from 11 AM ET the day the results are all in, that day or the next.
// notif_log holds `night-<sport>-<user id>` and `night-<sport>-done`: a UFC card
// on the same date has its own.
const sportDecided = (b: any) => !!b.winner || /draw|no contest|^nc$/i.test(b.method || "");
export function sportNightDue(feed: unknown, now: number): any[] {
  const root: Record<string, any> = {};
  engineInto(root);
  return (root.PickEngine.validateFeed(feed).events as any[]).filter((e) => e.bouts.length > 1 && e.bouts.every(sportDecided) && now > sportLockAt(e) &&
    [0, 864e5].some((d) => {
      const t = phaseUtc(new Date(Date.parse(e.date + "T12:00:00Z") + d).toISOString().slice(0, 10), `${NIGHT_HOUR_ET}:00`);
      return t !== null && now >= t && now < t + NIGHT_WINDOW_MS;
    }));
}
export function sportNightNotes(k: any, ev: any, rows: any[], rooms: { id: string; name: string; scoring?: unknown }[],
  members: { room_id: string; user_id: string }[]): { uid: string; title: string; body: string }[] {
  const board = (r: any): Map<string, any> => {
    const mine = r && new Set(members.filter((m) => m.room_id === r.id).map((m) => m.user_id));
    return new Map(k.sportStandings(mine ? rows.filter((p) => mine.has(p.user_id)) : rows, [ev], ev.promotion, r ? k.roomRules(r) : null)
      .filter((u: any) => u.user_id && u.resolved > 0).map((u: any) => [u.user_id, u]));
  };
  const inRoom = rooms.map((r) => ({ room: r, by: board(r) }));
  return [...board(null).values()].map((usual) => {
    const mine = inRoom.filter((x) => x.by.has(usual.user_id) && x.by.size > 1).sort((a, b) => b.by.size - a.by.size || (a.room.id < b.room.id ? -1 : 1))[0];
    const u = mine ? mine.by.get(usual.user_id) : usual, n = nightPts(u.pts);
    let say = "";
    if (mine) {
      const all = [...mine.by.values()], place = 1 + all.filter((x) => x.pts > u.pts).length, level = all.filter((x) => x.pts === u.pts).length > 1;
      say = `${place === 1 ? (level ? "Level on top" : "You won the night") : `${level ? "Level " : ""}${nth(place)} of ${all.length}`} in ${nightTxt(mine.room.name, 40)}. `;
    }
    return { uid: u.user_id, title: `🌅 ${nightTxt(ev.name, 40)}: ${u.correct} of ${u.resolved}, ${n} ${Math.abs(u.pts) === 1 ? "point" : "points"}`, body: say + "See who picked who in the app." };
  });
}

// ── Fighters you follow ─────────────────────────────────────────────────────
// Two pushes for the players who starred a fighter (user_prefs.follows, 0051):
// one when that fighter turns up on a card, one on the day they fight. Each
// player gets one push for all their fighters on a card, never one apiece.
//
// "Turns up" is judged for every fighter on every listed card, followed or not:
// notif_log holds `booked-<fighter>` under the card's date once it has been
// seen. So starring someone already booked says nothing (you just read it on
// their page), and the very first run only takes note (`booked-seed`).
// A player's list is theirs alone: it is read with the service key, and the
// names go only into their own push.
export const FOLLOW_DAY_LEAD_MS = 5 * 60 * 60 * 1000;
export const FOLLOW_DAY_FROM_ET = "10:00";
type Follow = { user_id: string; follows: string[] };
type FollowNote = { event_date: string; type: string; uid: string; title: string; body: string; kind?: string };
// One fighter: the tap opens their page. More than one: the card (send-push's tapKind).
const followTap = (on: { me: string }[]) => on.length === 1 ? { kind: "go:fighter:" + nightTxt(on[0].me, 60) } : {};
const followSlug = (k: any, n: string) => String(k.nmKey(n)).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
// A push's log row outlives the list, so it carries a number, not who you follow.
const followKey = (s: string) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0).toString(36); };
const followDay = (date: string) => {
  const d = new Date(date + "T12:00:00Z");
  return `${DAY_NAMES[d.getUTCDay()].slice(0, 3)}, ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()]} ${d.getUTCDate()}`;
};
function followFirstBell(e: any): number | null {
  const t = [e.earlyPrelimTime, e.prelimTime, e.time].map((x) => phaseUtc(e.date, String(x ?? ""))).filter((x): x is number => x !== null);
  return t.length ? Math.min(...t) : null;
}
// The day of the card: from five hours before the first bell, but not before
// 10 AM ET, until the bell. A morning card that starts sooner gets none; the
// card-starting push covers it.
export function followDayDue(e: any, now: number): boolean {
  const bell = followFirstBell(e), open = phaseUtc(e.date, FOLLOW_DAY_FROM_ET);
  return bell !== null && open !== null && now >= Math.max(bell - FOLLOW_DAY_LEAD_MS, open) && now < bell;
}
function followOn(k: any, e: any, who: Follow, only: ((n: string) => boolean) | null): { me: string; opp: string }[] {
  const out: { me: string; opp: string }[] = [];
  for (const f of e.fights || []) {
    for (const [a, b] of [[f?.f1?.n, f?.f2?.n], [f?.f2?.n, f?.f1?.n]]) {
      if (typeof a !== "string" || typeof b !== "string" || (only && !only(a))) continue;
      // One line a bout, also when they follow both sides of it.
      if (who.follows.some((n) => k.nmEq(n, a))) { out.push({ me: a, opp: b }); break; }
    }
  }
  return out;
}
const followSay = (on: { me: string; opp: string }[]) =>
  on.slice(0, 3).map((x) => `${nightTxt(x.me, 40)} vs. ${nightTxt(x.opp, 40)}`).join(", ") + (on.length > 3 ? ` and ${on.length - 3} more` : "");
// `seen` is notif_log's booked and follow rows as "date|type". `mark` is what to log once
// the notes are out; a first run (no seed row) marks everything and says nothing.
export function followNotes(k: any, cards: any[], people: Follow[], seen: Set<string>, seeded: boolean, now: number):
  { notes: FollowNote[]; mark: { event_date: string; type: string }[] } {
  const notes: FollowNote[] = [], mark: { event_date: string; type: string }[] = [];
  for (const e of cards) {
    const bell = followFirstBell(e) ?? phaseUtc(e.date, "23:59");
    if (bell === null || now >= bell || !Array.isArray(e.fights)) continue;
    const fresh = new Set<string>();
    for (const f of e.fights) {
      for (const n of [f?.f1?.n, f?.f2?.n]) {
        const s = typeof n === "string" ? followSlug(k, n) : "";
        if (!s || s === "tbd" || s === "tba" || seen.has(`${e.date}|booked-${s}`) || fresh.has(s)) continue;
        fresh.add(s); mark.push({ event_date: e.date, type: "booked-" + s });
      }
    }
    const told = (type: string) => seen.has(`${e.date}|${type}`);
    const card = nightTxt(String(e.name).split(":")[0], 40), day = followDayDue(e, now);
    for (const p of people) {
      if (seeded && fresh.size) {
        const on = followOn(k, e, p, (n) => fresh.has(followSlug(k, n)));
        if (on.length) {
          notes.push({ event_date: e.date, uid: p.user_id, type: `follow-${p.user_id}-${followKey(on.map((x) => followSlug(k, x.me)).sort()[0])}`,
            title: on.length === 1 ? `⭐ ${nightTxt(on[0].me, 60)} is booked` : `⭐ ${on.length} fights booked with fighters you follow`,
            body: `${on.length === 1 ? "vs. " + nightTxt(on[0].opp, 40) : followSay(on)}. ${card}, ${followDay(e.date)}.`, ...followTap(on) });
        }
      }
      if (day && !told(`follow-day-${p.user_id}`)) {
        const on = followOn(k, e, p, null);
        if (on.length) {
          const bellEt = [e.earlyPrelimTime, e.prelimTime, e.time].find((x) => phaseUtc(e.date, String(x ?? "")) === followFirstBell(e));
          notes.push({ event_date: e.date, uid: p.user_id, type: `follow-day-${p.user_id}`,
            title: on.length === 1 ? `⭐ ${nightTxt(on[0].me, 60)} fights today` : `⭐ ${on.length} fights today with fighters you follow`,
            body: `${followSay(on)}. ${card} starts at ${to12(String(bellEt))} ET.`, ...followTap(on) });
        }
      }
    }
  }
  return { notes, mark };
}

function to12(t: string): string {
  const [h, m] = t.split(":").map(Number);
  if (isNaN(h)) return t;
  return `${((h + 11) % 12) + 1}${m ? ":" + String(m).padStart(2, "0") : ""}${h < 12 ? "am" : "pm"}`;
}
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export async function composeBrief(ev: Ev, js: string, sb: { url: string; key: string } | null, now: number):
  Promise<{ title: string; body: string; rich: boolean }> {
  const dp = ev.date.split("-").map(Number);
  const day = DAY_NAMES[new Date(Date.UTC(dp[0], dp[1] - 1, dp[2])).getUTCDay()];
  const headline = ev.name.includes(":") ? ev.name.split(":").slice(1).join(":").trim() : ev.name;
  const timed = !!ev.time && ev.time.toUpperCase() !== "TBD";
  const when = timed ? ` Main card ${to12(ev.time)} ET.` : "";
  // The main-card start rides in the title, which a lock screen always shows
  // in full; the body's last line is the first thing it cuts. A long headline
  // is trimmed, never the time.
  const at = timed ? ` · ${to12(ev.time)} ET` : "";
  const title = `📰 ${day} Brief: ${headline}`.slice(0, 118 - at.length) + at;
  const plain = { title, body: `Fight week is here.${when} Tap for the lines, the stories and the fights worth studying.`, rich: false };
  try {
    const get = async (f: string) => {
      const r = await fetch(`${PAGES_BASE}${f}?t=${now}`);
      if (!r.ok) throw new Error(`${f} HTTP ${r.status}`);
      return r.text();
    };
    // fighter-stats.js: FIGHTER_STATS, split out of data.js (datafile.py). Read
    // with parseDataJs like data.js, never run, and it wins over data.js's own
    // copy exactly as the page and the Lab load it; absent (before the split,
    // or unreadable), data.js's copy stands.
    const [oddsTxt, intelTxt, statsTxt] = await Promise.all([
      get("odds-series.json"), get("intel.json").catch(() => "null"), get("fighter-stats.js").catch(() => null),
    ]);
    const root: Record<string, any> = {};
    engineInto(root);
    analyticsInto(root);
    const PE = root.PickEngine, FL = root.FightLab;
    const d: Record<string, any> = parseDataJs(js);
    let split: Record<string, any> | null = null;
    try { split = statsTxt ? parseDataJs(statsTxt).FIGHTER_STATS || null : null; } catch (_e) { split = null; }
    const env = { EVENTS: d.EVENTS || [], RESULTS_ARCHIVE: d.RESULTS_ARCHIVE || {}, FIGHTER_STATS: split || d.FIGHTER_STATS || {}, RANKINGS: d.RANKINGS || {}, FIGHTER_ALIASES: d.FIGHTER_ALIASES || {} };
    const kernel = bundledKernel(env);
    const engine = PE.createEngine({ adapters: [PE.ufcAdapter(env)], rules: { ufc: PE.ufcRules(kernel) } });
    const nev = engine.events("ufc").find((e: any) => e.date === ev.date && e.name === ev.name);
    if (!nev) return plain;
    let group: any[] = [];
    if (sb) {
      try {
        // Paged: PostgREST answers at most 1,000 rows, so a big card's group
        // line would quietly count only some of its picks.
        const all: any[] = [];
        for (let from = 0, PAGE = 1000; ; from += PAGE) {
          const r = await fetch(`${sb.url}/rest/v1/picks?select=user_id,nickname,event_date,f1,f2,pick,method,confidence,updated_at,bonus_pick&event_date=eq.${ev.date}&promotion=eq.ufc&order=id`,
            { headers: { apikey: sb.key, Authorization: `Bearer ${sb.key}`, Range: `${from}-${from + PAGE - 1}` } });
          if (!r.ok) throw new Error(`picks HTTP ${r.status}`);
          const page: any[] = await r.json();
          all.push(...page);
          if (page.length < PAGE || from >= 50 * PAGE) break;
        }
        group = engine.resolvePicks(PE.boardRows(kernel, all));
      } catch (_e) { /* no group line; the rest of the brief stands */ }
    }
    const raw = env.EVENTS.find((e: any) => e.date === ev.date && e.name === ev.name);
    const intel = raw && intelTxt !== "null" ? kernel.intelItemsFor(JSON.parse(intelTxt), raw) : [];
    const edgeFor = (b: any) => b.raw && b.raw.f1 ? kernel.modelEdge(b.raw, env.FIGHTER_STATS, env.RANKINGS, env.RESULTS_ARCHIVE) : null;
    const brief = FL.fightWeekBrief(nev, { odds: FL.oddsIndex(JSON.parse(oddsTxt)), intel, group, mine: [], edgeFor, now: new Date(now) });
    // Everyone gets the same push, so the per-user "You've picked" line stays in the Lab.
    const lines: string[] = brief.items.filter((i: any) => !/^You've picked/.test(i.text)).map((i: any) => `${i.icon} ${i.text}`);
    if (brief.study.length) {
      const s = brief.study[0], c = s.bout.competitors;
      lines.push(`🔍 Worth a look: ${c[0].name} vs ${c[1].name}`);
    }
    if (!lines.length) return plain;
    // A lock screen shows a few lines, so lead with what's worth opening for:
    // the line move, the group's split, the fight to study, then the reading.
    const PRIORITY = ["📉", "🔥", "🔍", "📰", "♨️", "⏳"];
    const rank = (l: string) => { const i = PRIORITY.findIndex((p) => l.startsWith(p)); return i < 0 ? PRIORITY.length : i; };
    lines.sort((a, b) => rank(a) - rank(b));
    const body = lines.slice(0, 4).join("\n").slice(0, 900);
    return { title, body, rich: true };
  } catch (e) {
    console.warn("[brief] falling back to the plain teaser:", (e as Error).message);
    return plain;
  }
}

// ── Pick locks for the database ─────────────────────────────────────────────
// migrations/0010_picks_lock.sql refuses a pick once its bout has locked, and
// 0017 hides everyone else's pick until then, but the card lives in data.js,
// not the database. So every run writes each nearby card's per-bout lock times
// (pick_locks) and its first and last bells (card_bells), by the app's own rule
// (fightLocked in index.html):
//   - a segment's opener locks at that segment's bell (main card, early prelims
//     when the card has them, else the prelims; no clock: the card's first bell)
//   - every later bout locks when the fight before it in the segment has a
//     result, or one later in the segment does. The time written is the first
//     run that saw it: `prior` is what the last run wrote, and a time already
//     past that is earlier than this bout's backstop is that sighting, kept.
//   - and never later than LOCK_CHAIN_MS after the bout before it locked, in
//     case results stall, nor than the next segment's bell.
// boutSegmentKey / segmentRunOrder / boutDecided come from the bundled
// scoring.js, so the two can't differ on which fight goes before which.
// Names are stored lower-cased and sorted, as the trigger looks them up.
export const LOCK_WINDOW_PAST_MS = 2 * 864e5;   // a card that just ended
export const LOCK_WINDOW_AHEAD_MS = 8 * 864e5;  // fight week and a bit
// A five-round fight plus walkouts runs about 40 minutes, so a shorter backstop
// would lock the next bout before the one ahead of it had finished.
export const LOCK_CHAIN_MS = 45 * 60e3;
export const lockKey = (date: string, n1: string, n2: string) => {
  const x = n1.trim().toLowerCase(), y = n2.trim().toLowerCase();
  return x < y ? [date, x, y] : [date, y, x];
};
export function lockRows(events: any[], k: any, now: number, prior: Record<string, number> = {}) {
  const bouts: { event_date: string; a: string; b: string; lock_at: string }[] = [];
  const cards: { event_date: string; first_bell: string; last_bell: string }[] = [];
  const iso = (t: number) => new Date(t).toISOString();
  const named = (f: any) => {
    const n1 = f && f.f1 && f.f1.n, n2 = f && f.f2 && f.f2.n;
    return typeof n1 === "string" && typeof n2 === "string" && !!n1.trim() && !!n2.trim();
  };
  for (const e of events || []) {
    if (!e || typeof e.date !== "string" || !Array.isArray(e.fights)) continue;
    const bells = [e.earlyPrelimTime, e.prelimTime, e.time].map((t) => phaseUtc(e.date, t)).filter((t) => t !== null) as number[];
    if (!bells.length) continue;
    const first = Math.min(...bells), last = Math.max(...bells);
    if (last < now - LOCK_WINDOW_PAST_MS || first > now + LOCK_WINDOW_AHEAD_MS) continue;
    cards.push({ event_date: e.date, first_bell: iso(first), last_bell: iso(last) });
    const segBell: Record<string, number> = {
      main: phaseUtc(e.date, e.time) ?? first,
      early: phaseUtc(e.date, e.earlyPrelimTime) ?? first,
      prelim: phaseUtc(e.date, e.prelimTime || e.time) ?? first,
    };
    // The next segment's bell closes everything before it, results or not.
    const main = phaseUtc(e.date, e.time), pre = phaseUtc(e.date, e.prelimTime);
    const segEnd: Record<string, number> = {
      main: Infinity,
      prelim: main ?? Infinity,
      early: Math.min(pre ?? Infinity, main ?? Infinity),
    };
    const lockOf = new Map<any, number>();
    for (const f of e.fights) {
      if (!f || lockOf.has(f)) continue;
      const run: any[] = k.segmentRunOrder(e, f);
      const seg = k.boutSegmentKey(e, f), bell = segBell[seg], end = segEnd[seg];
      for (let i = 0; i < run.length; i++) {
        const g = run[i];
        if (lockOf.has(g)) continue;
        const base = i === 0 ? bell : lockOf.get(run[i - 1])! + LOCK_CHAIN_MS;
        let went = i > 0 && k.boutDecided(run[i - 1]);
        for (let j = i; j < run.length && !went; j++) if (k.boutDecided(run[j])) went = true;
        let t = base;
        if (went && named(g)) {
          const [d, a, b] = lockKey(e.date, g.f1.n, g.f2.n);
          const seenAt = prior[d + "|" + a + "|" + b];
          t = Math.min(base, typeof seenAt === "number" && seenAt <= now && seenAt < base ? seenAt : now);
        }
        lockOf.set(g, Math.min(t, end));
      }
    }
    // One upsert may not touch a row twice, so a bout listed twice is written
    // once, at the earlier of its two times.
    const at = new Map<string, { a: string; b: string; t: number }>();
    for (const f of e.fights) {
      if (!named(f)) continue;
      const [d, a, b] = lockKey(e.date, f.f1.n, f.f2.n);
      const key = d + "|" + a + "|" + b, t = lockOf.get(f) ?? first;
      const had = at.get(key);
      if (!had || t < had.t) at.set(key, { a, b, t });
    }
    for (const { a, b, t } of at.values()) bouts.push({ event_date: e.date, a, b, lock_at: iso(t) });
  }
  return { bouts, cards };
}

// ── Pick locks for the other sports ─────────────────────────────────────────
// migrations/0012_sport_pick_locks.sql polices PFL / RIZIN / DWCS picks the way
// 0010 polices UFC's, from two tables this fills. The cards live in
// events-extra.json (the same curated feed the app validates), so the times are
// the app's own rule for them, sportLockMs in index.html: the card's `time` as
// wall-clock ET on its date when it has one, else a UTC hour per promotion (a
// card in Japan and a Tuesday-night show from Las Vegas can't share one).
// Those two tables of hours are a fact about where each promotion fights and
// live in both places; check:picklock reads index.html and fails if they differ.
// One instant per card: a feed card has one segment, so every bout locks with it.
export const SPORT_LOCK_UTC_H = 10;
export const SPORT_LOCK_UTC_H_BY: Record<string, number> = { rizin: 2, dwcs: 22 };
export function sportLockAt(ev: { promotion: string; date: string; time?: string | null }): number {
  const [y, mo, d] = ev.date.split("-").map(Number);
  const m = /^(\d{1,2}):(\d{2})$/.exec(ev.time || "");
  if (m) return Date.UTC(y, mo - 1, d, +m[1] + etOffset(y, mo - 1, d), +m[2]);
  const h = Object.prototype.hasOwnProperty.call(SPORT_LOCK_UTC_H_BY, ev.promotion)
    ? SPORT_LOCK_UTC_H_BY[ev.promotion] : SPORT_LOCK_UTC_H;
  return Date.UTC(y, mo - 1, d, h, 0);
}
// `feed` is the parsed events-extra.json. It is validated by the bundled
// PickEngine.validateFeed, the very function the app runs, so a card the app
// would drop (a bad date, one fighter twice, 'ufc' claimed by a feed) gets no
// lock row here either. Names are stored lower-cased and sorted, as the trigger
// looks them up.
export function sportLockRows(feed: unknown, now: number) {
  const bouts: { promotion: string; event_date: string; a: string; b: string; lock_at: string }[] = [];
  const cards: { promotion: string; event_date: string; first_bell: string }[] = [];
  const root: Record<string, any> = {};
  engineInto(root);
  const events = root.PickEngine.validateFeed(feed).events as any[];
  const iso = (t: number) => new Date(t).toISOString();
  const seen = new Set<string>();
  for (const e of events) {
    const at = sportLockAt(e);
    if (at < now - LOCK_WINDOW_PAST_MS || at > now + LOCK_WINDOW_AHEAD_MS) continue;
    const cardKey = e.promotion + "|" + e.date;
    if (!seen.has(cardKey)) { seen.add(cardKey); cards.push({ promotion: e.promotion, event_date: e.date, first_bell: iso(at) }); }
    for (const b of e.bouts) {
      const x = String(b.a).trim().toLowerCase(), y = String(b.b).trim().toLowerCase();
      if (!x || !y) continue;
      const [a, bb] = x < y ? [x, y] : [y, x];
      const key = cardKey + "|" + a + "|" + bb;
      if (seen.has(key)) continue;                // one upsert may not touch a row twice
      seen.add(key);
      bouts.push({ promotion: e.promotion, event_date: e.date, a, b: bb, lock_at: iso(at) });
    }
  }
  return { bouts, cards };
}

// Another promotion's card gets one reminder, the afternoon before its picks
// close, and only in a gap: no UFC card within a week either side. On a UFC
// week it would be noise; between cards it's the only thing to pick.
const SPORT_NUDGE_LEAD_MS = 7 * 3600e3, SPORT_NUDGE_STOP_MS = 3600e3, SPORT_NUDGE_GAP_MS = 7 * 864e5, SPORT_NUDGE_MIN_BOUTS = 5;
export function sportNudge(feed: unknown, ufcDates: string[], now: number): { event_date: string; type: string; title: string; body: string } | null {
  const root: Record<string, any> = {};
  engineInto(root);
  for (const e of root.PickEngine.validateFeed(feed).events as any[]) {
    const at = sportLockAt(e), open = e.bouts.filter((b: any) => !b.winner), day = Date.parse(e.date + "T00:00:00Z");
    if (open.length < SPORT_NUDGE_MIN_BOUTS || now < at - SPORT_NUDGE_LEAD_MS || now > at - SPORT_NUDGE_STOP_MS) continue;
    if (ufcDates.some((d) => Math.abs(Date.parse(d + "T00:00:00Z") - day) <= SPORT_NUDGE_GAP_MS)) continue;
    const when = new Date(at).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" }).replace(":00", "").replace(/\s/g, " ");
    const belts = open.filter((b: any) => b.title).length, where = nightTxt(e.location, 30);
    return { event_date: e.date, type: "sport-" + e.promotion, title: `🥊 ${nightTxt(e.name, 60)}: picks close at ${when} ET`,
      body: `${open.length} fights${where ? " in " + where : ""}${belts ? `, ${belts} for a title` : ""}. Get your picks in before they lock.` };
  }
  return null;
}

// A new player report (0013), pushed once to the moderators (0046) so it can be
// looked at within a day. It shows on a lock screen, so it says what kind of
// thing was reported and where to read it, never who or what.
const REPORTS_PER_RUN = 20;   // counted after the ones already told, so a backlog drains
const REPORT_WORDS: Record<string, string> = { roast: "a roast", challenge: "a challenge", nickname: "a nickname", room: "a room name" };
export function reportNote(r: { id: number; kind: string; created_at: string }): { event_date: string; type: string; title: string; body: string } {
  return { event_date: String(r.created_at).slice(0, 10), type: "report-" + r.id, title: "🚩 New player report",
    body: `Someone reported ${REPORT_WORDS[r.kind] || "something in the app"}. Open Supabase, Table Editor, content_reports to review it.` };
}

// ── Replaced-bout alerts ────────────────────────────────────────────────────
// Picks are stored by fighter name, so when a fighter withdraws and the card
// changes, the old pick simply stops matching any bout: it never scores, and
// nothing tells the picker. This pass finds picks on an upcoming card whose bout
// is no longer on it, and sends ONE targeted push per vanished bout to exactly
// the people who picked it: who replaced whom (so they can re-pick while the new
// bout is still open), or that the bout was cancelled outright.
//
// Dedup is send-push's notif_log on (event_date, "swap-<old bout>"): one push
// per vanished bout, however many 5-minute runs see it.
//
// Name matching is scoring.js's own nmEq/nmBout, bundled like the brief's Lab
// code: a pick the board still scores (a renamed "Jr.", an accent)
// must never be announced as a replaced fight.

// A bad parse garbles most of a card at once; real pull-outs leave most of it in
// place. So a card is suspect only when more than this many bouts vanished AND
// they outnumber the picked bouts still on it. A bare count isn't enough: old
// picks on a vanished bout never go away, so every past change on a card would
// count against the next real one.
export const SWAP_MAX_PER_CARD = 3;
// How far ahead a card is watched. data.js lists cards weeks out; a withdrawal
// three weeks away is still worth telling people about, once.
const SWAP_HORIZON_MS = 21 * 864e5;
const MAIN_LBL = /^(Main Event|Co-Main|Main Card)$/;

export interface Swap {
  event_date: string; event_name: string; type: string;
  old: [string, string];
  // Set when one side of the old bout is still on the card, facing someone new.
  stays?: string; out?: string; newOpp?: string;
  users: string[]; lockUtc: number | null;
}

// A stable, send-push-safe key for the vanished bout (TYPE_RE: swap-[\w-]+).
function swapType(nmKey: (s: string) => string, a: string, b: string): string {
  const slug = [nmKey(a), nmKey(b)].sort().join("-").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return ("swap-" + slug).slice(0, 80);
}

// A different spelling of the same person that nmEq can't fold. One shared
// token is NOT enough: "John Smith" → "John Doe", or one Silva for another, is a
// real replacement. A rename is either one name inside the other with at least
// two tokens in common ("Ilimbek Akylbek uulu" → "Ilimbek Akylbek", a dropped
// middle name), or the same surname and first initial with a respelled first
// name ("Mahammadali Osmanli" → "Mehemmedeli Osmanli").
export function looksLikeRename(nmKey: (s: string) => string, a: string, b: string): boolean {
  const ta = nmKey(a).split(" ").filter(Boolean), tb = nmKey(b).split(" ").filter(Boolean);
  if (!ta.length || !tb.length) return false;
  const [short, long] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  const inLong = new Set(long);
  if (short.length >= 2 && short.every((t) => inLong.has(t))) return true;
  return ta.length >= 2 && tb.length >= 2 && ta[ta.length - 1] === tb[tb.length - 1] && ta[0][0] === tb[0][0];
}

// Pure: given the card and the picks made on it, which bouts vanished and who
// picked them. `ev` is a raw data.js event; picks are raw rows.
export function findSwaps(
  ev: any,
  picks: { user_id: string; f1: string; f2: string }[],
  k: { nmKey: (s: string) => string; nmEq: (a: string, b: string) => boolean; nmBout: (f: any, a: string, b: string) => boolean },
  lockFor: (f: any | null) => number | null,
): { swaps: Swap[]; suspect: boolean } {
  const fights: any[] = (ev && ev.fights) || [];
  const byBout = new Map<string, { old: [string, string]; users: Set<string> }>();
  for (const p of picks) {
    if (!p || !p.f1 || !p.f2 || !p.user_id) continue;
    if (fights.some((f) => k.nmBout(f, p.f1, p.f2))) continue;
    const type = swapType(k.nmKey, p.f1, p.f2);
    const g = byBout.get(type) ?? { old: [p.f1, p.f2] as [string, string], users: new Set<string>() };
    g.users.add(p.user_id);
    byBout.set(type, g);
  }
  const onCard = new Set<string>();
  for (const p of picks) {
    if (!p || !p.f1 || !p.f2) continue;
    if (fights.some((f) => k.nmBout(f, p.f1, p.f2))) onCard.add(swapType(k.nmKey, p.f1, p.f2));
  }
  const suspect = byBout.size > SWAP_MAX_PER_CARD && byBout.size >= onCard.size;
  if (!fights.length || suspect) return { swaps: [], suspect: byBout.size > 0 };
  const swaps: Swap[] = [];
  for (const [type, g] of byBout) {
    const [a, b] = g.old;
    let hit: { f: any; stays: string; out: string; newOpp: string } | null = null;
    for (const f of fights) {
      for (const [stays, out] of [[a, b], [b, a]]) {
        const side = k.nmEq(f.f1.n, stays) ? 1 : k.nmEq(f.f2.n, stays) ? 2 : 0;
        if (side && !hit) hit = { f, stays: side === 1 ? f.f1.n : f.f2.n, out, newOpp: side === 1 ? f.f2.n : f.f1.n };
      }
    }
    if (hit && looksLikeRename(k.nmKey, hit.out, hit.newOpp)) continue; // a rename, not a replacement
    let users = [...g.users];
    // Anyone who has already picked the new bout knows about it.
    if (hit) {
      const f = hit.f;
      const repicked = new Set(picks.filter((p) => p && k.nmBout(f, p.f1, p.f2)).map((p) => p.user_id));
      users = users.filter((u) => !repicked.has(u));
    }
    if (!users.length) continue;
    swaps.push({
      event_date: ev.date, event_name: ev.name, type, old: g.old, users,
      ...(hit ? { stays: hit.stays, out: hit.out, newOpp: hit.newOpp } : {}),
      lockUtc: lockFor(hit ? hit.f : null),
    });
  }
  return { swaps, suspect: false };
}

export function swapCopy(s: Swap): { title: string; body: string } {
  const card = s.event_name.split(":")[0];
  if (s.stays) {
    return {
      title: `🔄 Fight change: ${s.out} is out`.slice(0, 118),
      body: `${s.newOpp} now faces ${s.stays} at ${card}. Your ${s.stays} vs ${s.out} pick won't count, so re-pick the new fight before it locks.`,
    };
  }
  return {
    title: `❌ ${s.old[0]} vs ${s.old[1]} is off the card`.slice(0, 118),
    body: `That fight at ${card} was cancelled, so your pick on it won't count. Your other picks are unchanged.`,
  };
}

// Constant-time comparison. `!==` on a secret returns at the first differing
// byte, so response timing across enough requests leaks the secret prefix by
// prefix. Length is still observable; that is standard and not worth hiding.

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204 });
  if (req.method !== "POST" && req.method !== "GET") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405, headers: { "Content-Type": "application/json" } });
  }

  // Inbound auth: only a caller that knows CRON_SECRET may trigger this. Accept
  // it header-only: `Authorization: Bearer <secret>`. The ?key= form was removed
  // query param (so external cron UIs work without custom headers).
  // Header-only. A secret in the query string is written to every log that
  // records a URL — Supabase's own edge logs, any proxy in front of them, and
  // the Referer of anything the response links to — which a header is not.
  // scheduled-push.yml has always sent this as a header, so dropping the
  // ?key= path costs nothing here.
  const CRON_SECRET = Deno.env.get("CRON_SECRET") ?? "";
  const bearer = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!CRON_SECRET || !secretEquals(bearer, CRON_SECRET)) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: { "Content-Type": "application/json" } });
  }

  const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
  const SB_ANON_KEY = Deno.env.get("SB_ANON_KEY");
  if (!SUPABASE_URL || !SB_ANON_KEY) {
    return new Response(JSON.stringify({ error: "Server misconfigured" }), { status: 500, headers: { "Content-Type": "application/json" } });
  }
  // X-Service-Key tells send-push this is one of our own functions: the brief
  // and swap alerts are service-only, and their copy is sent as given. Without
  // it those two are refused (main/prelim reminders still go, rebuilt there).
  const SB_SERVICE_ROLE_KEY = Deno.env.get("SB_SERVICE_ROLE_KEY") ?? "";
  if (!SB_SERVICE_ROLE_KEY) console.error("send-reminders: SB_SERVICE_ROLE_KEY unset; brief and swap pushes will be refused");
  const pushHeaders: Record<string, string> = { "Content-Type": "application/json", "Authorization": `Bearer ${SB_ANON_KEY}` };
  if (SB_SERVICE_ROLE_KEY) pushHeaders["X-Service-Key"] = SB_SERVICE_ROLE_KEY;

  let js: string;
  try {
    const ua = { "User-Agent": "UFC-Dashboard/1.0 (github.com/AndyRBrett/called-it)" };
    const pinned = pinnedDataUrl(DATA_URL, req.headers.get("X-Data-Sha"));
    let r = await fetch(pinned === DATA_URL ? `${DATA_URL}?t=${Date.now()}` : pinned, { headers: ua });
    // A pinned read that fails (a SHA raw doesn't have yet) falls back to main.
    if (!r.ok && pinned !== DATA_URL) r = await fetch(`${DATA_URL}?t=${Date.now()}`, { headers: ua });
    if (!r.ok) return new Response(JSON.stringify({ error: "Failed to fetch schedule", status: r.status }), { status: 502, headers: { "Content-Type": "application/json" } });
    js = await r.text();
  } catch (_e) {
    return new Response(JSON.stringify({ error: "Failed to fetch schedule" }), { status: 502, headers: { "Content-Type": "application/json" } });
  }

  const now = Date.now();
  const events = parseEvents(js)
    // Only events whose main card could still be in the lead window (today or
    // the next couple of days); keeps the per-run work tiny and bounded.
    .filter((ev) => {
      const t = phaseUtc(ev.date, ev.time) ?? phaseUtc(ev.date, ev.prelimTime);
      return t !== null && t > now - 6 * 864e5 && t < now + 3 * 864e5;
    })
    .slice(0, MAX_EVENTS);

  // Pick lock times for the database trigger (see lockRows). Best-effort: a
  // failure leaves the last written times in place, and the trigger falls back
  // to locking a card from midnight ET after its date.
  // What the last run wrote to pick_locks, which is also what the database is
  // enforcing right now. lockRows keeps a result's first sighting from it, and
  // the fight change alerts below never treat a bout as open past it. A failed
  // read costs only precision (a sighting becomes this run), never a later lock.
  const prior: Record<string, number> = {};
  {
    const key = SB_SERVICE_ROLE_KEY || SB_ANON_KEY;   // pick_locks is app-readable since 0017
    let evs: any[] = [];
    try { evs = parseDataJs(js).EVENTS || []; } catch (_e) { /* the steps below report a bad data.js */ }
    const dates = [...new Set(evs.map((e) => e && e.date).filter((d) => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d)))]
      .filter((d) => { const t = Date.parse(d + "T00:00:00Z"); return t > now - LOCK_WINDOW_PAST_MS - 864e5 && t < now + LOCK_WINDOW_AHEAD_MS; });
    if (dates.length) {
      try {
        const pr = await fetch(`${SUPABASE_URL}/rest/v1/pick_locks?select=event_date,a,b,lock_at&event_date=in.(${dates.join(",")})`,
          { headers: { apikey: key, Authorization: `Bearer ${key}` } });
        if (pr.ok) for (const r of await pr.json()) { const t = Date.parse(r.lock_at); if (!isNaN(t)) prior[r.event_date + "|" + r.a + "|" + r.b] = t; }
      } catch (_e) { /* no prior */ }
    }
  }
  let locks: unknown = null;
  if (SB_SERVICE_ROLE_KEY) {
    try {
      const h = { "Content-Type": "application/json", apikey: SB_SERVICE_ROLE_KEY, Authorization: `Bearer ${SB_SERVICE_ROLE_KEY}`,
                  Prefer: "resolution=merge-duplicates,return=minimal" };
      const evs = parseDataJs(js).EVENTS || [];
      const { bouts, cards } = lockRows(evs, bundledKernel({}), now, prior);
      const stamp = new Date(now).toISOString();
      const put = (table: string, conflict: string, rows: any[]) => rows.length
        ? fetch(`${SUPABASE_URL}/rest/v1/${table}?on_conflict=${conflict}`, { method: "POST", headers: h, body: JSON.stringify(rows.map((r) => ({ ...r, updated_at: stamp }))) })
            .then((r) => r.status)
        : Promise.resolve(204);
      const [bs, cs] = await Promise.all([put("pick_locks", "event_date,a,b", bouts), put("card_bells", "event_date", cards)]);
      locks = { bouts: bouts.length, cards: cards.length, status: [bs, cs] };
    } catch (e) {
      locks = { error: (e as Error).message };
    }
  }

  // The same for the other sports (0012): their own tables, their own failure,
  // so a bad feed never costs UFC its lock times. Best-effort like the above:
  // until the rows exist the trigger locks a card from midnight ET after its date.
  let sportLocks: unknown = null, extra: ReturnType<typeof sportNudge> = null, sportPast: any[] = [];
  if (SB_SERVICE_ROLE_KEY) {
    try {
      const fr = await fetch(`${PAGES_BASE}events-extra.json?t=${now}`);
      if (!fr.ok) throw new Error(`events-extra.json HTTP ${fr.status}`);
      const feed = await fr.json(), { bouts, cards } = sportLockRows(feed, now);
      extra = sportNudge(feed, parseEvents(js).map((ev) => ev.date), now);
      sportPast = sportNightDue(feed, now);
      const h = { "Content-Type": "application/json", apikey: SB_SERVICE_ROLE_KEY, Authorization: `Bearer ${SB_SERVICE_ROLE_KEY}`,
                  Prefer: "resolution=merge-duplicates,return=minimal" };
      const stamp = new Date(now).toISOString();
      const put = (table: string, conflict: string, rows: any[]) => rows.length
        ? fetch(`${SUPABASE_URL}/rest/v1/${table}?on_conflict=${conflict}`, { method: "POST", headers: h, body: JSON.stringify(rows.map((r) => ({ ...r, updated_at: stamp }))) })
            .then((r) => r.status)
        : Promise.resolve(204);
      const [bs, cs] = await Promise.all([put("sport_pick_locks", "promotion,event_date,a,b", bouts), put("sport_card_bells", "promotion,event_date", cards)]);
      sportLocks = { bouts: bouts.length, cards: cards.length, status: [bs, cs] };
    } catch (e) {
      sportLocks = { error: (e as Error).message };
    }
  }

  // Phase → push copy, byte-for-byte from index.html `checkNotifSchedule`.
  const short = (name: string) => name.split(":")[0];
  let sent = 0, fired = 0;
  const out: unknown[] = [];

  for (const ev of events) {
    const phases: [string, number | null, string, string][] = [
      ["main", phaseUtc(ev.date, ev.time),
        `🥊 ${short(ev.name)} — Main Card`, "Starting in under 1 hour. Lock in your picks!"],
      ["prelim", phaseUtc(ev.date, ev.prelimTime),
        `🥊 ${short(ev.name)} — Prelims`, "Starting in under 1 hour."],
    ];
    for (const [type, startUtc, title, body] of phases) {
      if (startUtc === null) continue;
      const delta = (startUtc as number) - now;
      if (delta > LEAD_MS || delta <= -GRACE_MS) continue; // not in the pre-start window
      fired++;
      try {
        const r = await fetch(`${SUPABASE_URL}/functions/v1/send-push`, {
          method: "POST",
          headers: pushHeaders,
          body: JSON.stringify({ event_date: ev.date, type, title, body }),
        });
        const j = await r.json().catch(() => ({}));
        if (j && typeof j.sent === "number") sent += j.sent;
        out.push({ event_date: ev.date, type, result: j });
      } catch (_e) { /* best-effort; cron retries next run, notif_log dedups */ }
    }
  }

  // Another promotion's card, in a gap between UFC ones (see sportNudge).
  if (extra) {
    fired++;
    try {
      const r = await fetch(`${SUPABASE_URL}/functions/v1/send-push`, { method: "POST", headers: pushHeaders, body: JSON.stringify(extra) });
      const j = await r.json().catch(() => ({}));
      if (j && typeof j.sent === "number") sent += j.sent;
      out.push({ event_date: extra.event_date, type: extra.type, result: j });
    } catch (_e) { /* best-effort; the next run retries and notif_log dedups */ }
  }

  // The Fight Week Brief (see briefDue). At most one card is due at a time.
  let brief: unknown = null;
  const due = events.find((ev) => briefDue(ev, now));
  if (due) {
    fired++;
    const b = await composeBrief(due, js, { url: SUPABASE_URL, key: SB_ANON_KEY }, now);
    try {
      const r = await fetch(`${SUPABASE_URL}/functions/v1/send-push`, {
        method: "POST",
        headers: pushHeaders,
        body: JSON.stringify({ event_date: due.date, type: "brief", title: b.title, body: b.body, url: BRIEF_URL }),
      });
      const j = await r.json().catch(() => ({}));
      if (j && typeof j.sent === "number") sent += j.sent;
      brief = { event_date: due.date, rich: b.rich, result: j };
    } catch (_e) { /* best-effort; the next run retries and notif_log dedups */ }
  }

  // New player reports, to the moderators only (see reportNote). An empty list
  // must never go out: send-push reads a push with no audience as a broadcast.
  let reports: unknown = null;
  if (SB_SERVICE_ROLE_KEY) {
    try {
      const h = { apikey: SB_SERVICE_ROLE_KEY, Authorization: `Bearer ${SB_SERVICE_ROLE_KEY}` };
      const get = async (path: string): Promise<any[]> => {
        const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { headers: h });
        if (!r.ok) throw new Error(`${path.split("?")[0]} HTTP ${r.status}`);
        return await r.json();
      };
      const open = await get("content_reports?select=id,kind,created_at&status=eq.open&order=id&limit=1000");
      if (open.length) {
        const to = (await get("moderators?select=user_id")).map((m) => m.user_id);
        const told = new Set((await get("notif_log?select=type&type=like.report-*&order=sent_at.desc&limit=1000")).map((x) => x.type));
        const fresh = to.length ? open.filter((x) => !told.has("report-" + x.id)).slice(0, REPORTS_PER_RUN) : [];
        for (const x of fresh) {
          fired++;
          const r = await fetch(`${SUPABASE_URL}/functions/v1/send-push`, { method: "POST", headers: pushHeaders,
            body: JSON.stringify({ ...reportNote(x), include_user_ids: to, url: "./" }) }).catch(() => null);
          const j = r && r.ok ? await r.json().catch(() => null) : null;
          if (j && typeof j.sent === "number") sent += j.sent;
        }
        reports = { open: open.length, told: fresh.length, moderators: to.length };
      }
    } catch (e) {
      console.warn("[reports] skipped this run:", (e as Error).message);
    }
  }

  // Your night, the morning after (see nightDue). Best-effort like the swaps.
  let night: unknown = null;
  const past = events.find((ev) => nightDue(ev.date, now));
  if (past && SB_SERVICE_ROLE_KEY) {
    try {
      const h = { apikey: SB_SERVICE_ROLE_KEY, Authorization: `Bearer ${SB_SERVICE_ROLE_KEY}` };
      const all = async (path: string): Promise<any[]> => {
        const out: any[] = [];
        for (let from = 0, PAGE = 1000; from < 50 * PAGE; from += PAGE) {
          const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { headers: { ...h, Range: `${from}-${from + PAGE - 1}` } });
          if (!r.ok) throw new Error(`${path.split("?")[0]} HTTP ${r.status}`);
          const page: any[] = await r.json();
          out.push(...page);
          if (page.length < PAGE) break;
        }
        return out;
      };
      const d = past.date, log = new Set((await all(`notif_log?select=type&event_date=eq.${d}&type=like.night-*&order=type`)).map((x) => x.type));
      if (!log.has("night-done")) {
        const dj: Record<string, any> = parseDataJs(js);
        const k = bundledKernel({ EVENTS: dj.EVENTS || [], RESULTS_ARCHIVE: dj.RESULTS_ARCHIVE || {}, FIGHTER_ALIASES: dj.FIGHTER_ALIASES || {} });
        const [rows, rooms, members, mus] = await Promise.all([
          // picks-read: paged by `all` above.
          all(`picks?select=user_id,nickname,event_date,f1,f2,pick,method,confidence,round,bonus_pick,promotion&event_date=eq.${d}&promotion=eq.ufc&order=id`),
          all("rooms?select=id,name,scoring&order=id"),
          all("room_members?select=room_id,user_id&order=room_id,user_id"),
          all(`room_matchups?select=room_id,user_a,user_b&event_date=eq.${d}&order=room_id,user_a`).catch(() => []),
        ]);
        const notes = nightNotes(k, d, rows, rooms, members, mus);
        let ok = !!notes, told = 0;
        for (const x of notes || []) {
          if (log.has("night-" + x.uid)) continue;
          fired++;
          const r = await fetch(`${SUPABASE_URL}/functions/v1/send-push`, {
            method: "POST",
            headers: pushHeaders,
            body: JSON.stringify({ event_date: d, type: "night-" + x.uid, title: x.title, body: x.body, include_user_ids: [x.uid], url: "./" }),
          }).catch(() => null);
          const j = r && r.ok ? await r.json().catch(() => null) : null;
          if (!j || typeof j.sent !== "number") { ok = false; continue; }   // the next run tries this one again
          sent += j.sent; told++;
        }
        if (ok) {
          await fetch(`${SUPABASE_URL}/rest/v1/notif_log`, { method: "POST",
            headers: { ...h, "Content-Type": "application/json", Prefer: "resolution=ignore-duplicates,return=minimal" }, body: JSON.stringify({ event_date: d, type: "night-done" }) });
        }
        night = { event_date: d, finished: !!notes, told, done: ok };
      }
    } catch (e) {
      console.warn("[night] skipped this run:", (e as Error).message);
    }
  }

  // Your night on a RIZIN, PFL or DWCS card (see sportNightDue), on its own.
  // Two sports can finish on one date, so every card due gets its turn.
  const sportNight: unknown[] = [];
  for (const card of SB_SERVICE_ROLE_KEY ? sportPast : []) {
    try {
      const h = { apikey: SB_SERVICE_ROLE_KEY, Authorization: `Bearer ${SB_SERVICE_ROLE_KEY}` }, d = card.date, tag = "night-" + card.promotion + "-";
      const all = async (path: string): Promise<any[]> => {
        const out: any[] = [];
        for (let from = 0, PAGE = 1000; from < 50 * PAGE; from += PAGE) {
          const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { headers: { ...h, Range: `${from}-${from + PAGE - 1}` } });
          if (!r.ok) throw new Error(`${path.split("?")[0]} HTTP ${r.status}`);
          const page: any[] = await r.json();
          out.push(...page);
          if (page.length < PAGE) break;
        }
        return out;
      };
      const log = new Set((await all(`notif_log?select=type&event_date=eq.${d}&type=like.${tag}*&order=type`)).map((x) => x.type));
      if (!log.has(tag + "done")) {
        const dj: Record<string, any> = parseDataJs(js), k = bundledKernel({ FIGHTER_ALIASES: dj.FIGHTER_ALIASES || {} });
        const [rows, rooms, members] = await Promise.all([
          // picks-read: paged by `all` above. Newest first, as the board reads them.
          all(`picks?select=user_id,nickname,event_date,f1,f2,pick,method,confidence,round,promotion&event_date=eq.${d}&promotion=eq.${encodeURIComponent(card.promotion)}&order=updated_at.desc,id`),
          all("rooms?select=id,name,scoring&order=id"),
          all("room_members?select=room_id,user_id&order=room_id,user_id"),
        ]);
        let ok = true, told = 0;
        for (const x of sportNightNotes(k, card, rows, rooms, members)) {
          if (log.has(tag + x.uid)) continue;
          fired++;
          const r = await fetch(`${SUPABASE_URL}/functions/v1/send-push`, { method: "POST", headers: pushHeaders,
            body: JSON.stringify({ event_date: d, type: tag + x.uid, title: x.title, body: x.body, include_user_ids: [x.uid], url: "./" }) }).catch(() => null);
          const j = r && r.ok ? await r.json().catch(() => null) : null;
          if (!j || typeof j.sent !== "number") { ok = false; continue; }   // the next run tries this one again
          sent += j.sent; told++;
        }
        if (ok) {
          await fetch(`${SUPABASE_URL}/rest/v1/notif_log`, { method: "POST",
            headers: { ...h, "Content-Type": "application/json", Prefer: "resolution=ignore-duplicates,return=minimal" }, body: JSON.stringify({ event_date: d, type: tag + "done" }) });
        }
        sportNight.push({ event_date: d, promotion: card.promotion, told, done: ok });
      }
    } catch (e) {
      console.warn("[sport night] skipped this run:", (e as Error).message);
    }
  }

  // Replaced-bout alerts (see findSwaps). Best-effort end to end: nothing here
  // may stop the reminders or the brief above from having gone out.
  const swaps: unknown[] = [];
  try {
    const dj: Record<string, any> = parseDataJs(js);
    // With data.js's respellings, so a pick under a fighter's old spelling
    // still finds its bout and isn't announced as a vanished one.
    const k = bundledKernel({ FIGHTER_ALIASES: dj.FIGHTER_ALIASES || {} });
    // Each bout's lock as the database sees it: this run's rule (with the
    // remembered sightings), never later than the time already stored for it.
    // Recomputing without them could put a lock later than the row the
    // database is enforcing, and alert people to re-pick a bout they can't.
    const boutLocksOf = (e: any) => new Map(lockRows([e], k, now, prior).bouts.map((b) => {
      const t = Date.parse(b.lock_at), stored = prior[e.date + "|" + b.a + "|" + b.b];
      return [b.a + "|" + b.b, typeof stored === "number" ? Math.min(t, stored) : t] as [string, number];
    }));
    const cards: any[] = ((dj.EVENTS || []) as any[])
      .filter((e) => {
        // Watched until its LAST bout locks: one fight at a time, so the co-main
        // and main event stay pickable well after the main card's bell. Each
        // alert is then gated on its own bout's lock.
        const bells = [e.earlyPrelimTime, e.prelimTime, e.time].map((t) => phaseUtc(e.date, t)).filter((t) => t !== null) as number[];
        if (!bells.length || !Array.isArray(e.fights)) return false;
        const locks = [...boutLocksOf(e).values()].filter((t) => !isNaN(t));
        const last = Math.max(...bells, ...locks);
        return last > now && Math.max(...bells) < now + SWAP_HORIZON_MS;
      })
      .slice(0, MAX_EVENTS);
    if (cards.length) {
      const dates = cards.map((e) => e.date).join(",");
      // Paged: PostgREST caps a response at 1,000 rows, and a partial audience is
      // unrecoverable, since send-push's notif_log dedup then stops every later run
      // from reaching the pickers the first one missed.
      const rows: any[] = [];
      for (let from = 0, PAGE = 1000; ; from += PAGE) {
        const pr = await fetch(`${SUPABASE_URL}/rest/v1/picks?select=user_id,event_date,f1,f2&event_date=in.(${dates})&promotion=eq.ufc&order=event_date.asc,user_id.asc,f1.asc,f2.asc`,
          // The service key: since 0017 nobody else's pick on a bout that hasn't
          // locked is readable with the anon key, and those are exactly the
          // picks a fight change has to reach.
          { headers: { apikey: SB_SERVICE_ROLE_KEY || SB_ANON_KEY, Authorization: `Bearer ${SB_SERVICE_ROLE_KEY || SB_ANON_KEY}`, Range: `${from}-${from + PAGE - 1}` } });
        if (!pr.ok) throw new Error(`picks HTTP ${pr.status}`);
        const page: any[] = await pr.json();
        rows.push(...page);
        if (page.length < PAGE || from >= 50 * PAGE) break;
      }
      for (const ev of cards) {
        // A bout locks by lockRows' rule (it can close before its segment's bell
        // once the fight ahead of it ends); a cancellation by the card's first bell.
        const boutLocks = boutLocksOf(ev);
        const lockFor = (f: any | null) => {
          if (f && f.f1 && f.f2 && typeof f.f1.n === "string" && typeof f.f2.n === "string") {
            const [, a, b] = lockKey(ev.date, f.f1.n, f.f2.n);
            const t = boutLocks.get(a + "|" + b);
            if (typeof t === "number" && !isNaN(t)) return t;
          }
          const t = !f ? (ev.earlyPrelimTime || ev.prelimTime || ev.time)
            : MAIN_LBL.test(f.lbl || "") ? ev.time
            : f.lbl === "Early Prelim" ? (ev.earlyPrelimTime || ev.prelimTime)
            : (ev.prelimTime || ev.time);
          return phaseUtc(ev.date, t);
        };
        const { swaps: found, suspect } = findSwaps(ev, rows.filter((p) => p.event_date === ev.date), k, lockFor);
        if (suspect) { swaps.push({ event_date: ev.date, skipped: "too many vanished bouts; likely a bad parse" }); continue; }
        for (const s of found) {
          // Past the new bout's lock there is nothing left to act on.
          if (s.lockUtc !== null && now >= s.lockUtc) continue;
          fired++;
          const c = swapCopy(s);
          try {
            const r = await fetch(`${SUPABASE_URL}/functions/v1/send-push`, {
              method: "POST",
              headers: pushHeaders,
              body: JSON.stringify({ event_date: s.event_date, type: s.type, title: c.title, body: c.body, include_user_ids: s.users, url: "./" }),
            });
            const j = await r.json().catch(() => ({}));
            if (j && typeof j.sent === "number") sent += j.sent;
            swaps.push({ event_date: s.event_date, type: s.type, users: s.users.length, result: j });
          } catch (_e) { /* best-effort; the next run retries and notif_log dedups */ }
        }
      }
    }
  } catch (e) {
    console.warn("[swap] skipped this run:", (e as Error).message);
  }

  // Fighters you follow (see followNotes). Last, and on its own: nothing above
  // waits for it or can fail with it.
  let follow: unknown = null;
  if (SB_SERVICE_ROLE_KEY) {
    try {
      const h = { apikey: SB_SERVICE_ROLE_KEY, Authorization: `Bearer ${SB_SERVICE_ROLE_KEY}` };
      const all = async (path: string): Promise<any[]> => {
        const out: any[] = [];
        for (let from = 0, PAGE = 1000; from < 50 * PAGE; from += PAGE) {
          const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { headers: { ...h, Range: `${from}-${from + PAGE - 1}` } });
          if (!r.ok) throw new Error(`${path.split("?")[0]} HTTP ${r.status}`);
          const page: any[] = await r.json();
          out.push(...page);
          if (page.length < PAGE) break;
        }
        return out;
      };
      const dj: Record<string, any> = parseDataJs(js);
      const today = new Date(now - 864e5).toISOString().slice(0, 10);
      const [people, log] = await Promise.all([
        all("user_prefs?select=user_id,follows&follows=neq.%7B%7D&order=user_id"),
        all(`notif_log?select=event_date,type&or=(type.eq.booked-seed,and(event_date.gte.${today},or(type.like.booked-*,type.like.follow-day-*)))&order=event_date,type`),
      ]);
      const seeded = log.some((x) => x.type === "booked-seed");
      const k = bundledKernel({ FIGHTER_ALIASES: dj.FIGHTER_ALIASES || {} });
      const { notes, mark } = followNotes(k, dj.EVENTS || [], people, new Set(log.map((x) => x.event_date + "|" + x.type)), seeded, now);
      let ok = true, told = 0;
      for (const n of notes) {
        const r = await fetch(`${SUPABASE_URL}/functions/v1/send-push`, { method: "POST", headers: pushHeaders,
          body: JSON.stringify({ event_date: n.event_date, type: n.type, title: n.title, body: n.body, include_user_ids: [n.uid], url: "./", kind: n.kind }) }).catch(() => null);
        const j = r && r.ok ? await r.json().catch(() => null) : null;
        if (!j || typeof j.sent !== "number") { ok = false; continue; }   // the next run tries this one again
        if (j.sent) { fired++; sent += j.sent; told++; }
      }
      // Only once everyone has been told: a push that failed is tried again.
      if (ok && (mark.length || !seeded)) {
        const rows = seeded ? mark : [...mark, { event_date: new Date(now).toISOString().slice(0, 10), type: "booked-seed" }];
        const r = await fetch(`${SUPABASE_URL}/rest/v1/notif_log`, { method: "POST",
          headers: { ...h, "Content-Type": "application/json", Prefer: "resolution=ignore-duplicates,return=minimal" }, body: JSON.stringify(rows) });
        if (!r.ok) throw new Error(`notif_log HTTP ${r.status}`);
      }
      follow = { followers: people.length, seeded, booked: mark.length, told, done: ok };
    } catch (e) {
      console.warn("[follow] skipped this run:", (e as Error).message);
      follow = { error: (e as Error).message };
    }
  }

  // Fight day, to whoever still owes the card picks (see todayDue). A read that
  // fails sends nothing: nobody who has picked is told to.
  let today: unknown = null;
  if (SB_SERVICE_ROLE_KEY) {
    try {
      const dj: Record<string, any> = parseDataJs(js), ev = (dj.EVENTS || []).find((e: any) => e && todayDue(e, now));
      if (ev) {
        const h = { apikey: SB_SERVICE_ROLE_KEY, Authorization: `Bearer ${SB_SERVICE_ROLE_KEY}` };
        const all = async (path: string): Promise<any[]> => {
          const out: any[] = [];
          for (let from = 0, PAGE = 1000; from < 50 * PAGE; from += PAGE) {
            const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { headers: { ...h, Range: `${from}-${from + PAGE - 1}` } });
            if (!r.ok) throw new Error(`${path.split("?")[0]} HTTP ${r.status}`);
            const page: any[] = await r.json();
            out.push(...page);
            if (page.length < PAGE) break;
          }
          return out;
        };
        const log = new Set((await all(`notif_log?select=type&event_date=eq.${ev.date}&type=like.today-*&order=type`)).map((x) => x.type));
        if (log.has("today-done")) today = { event_date: ev.date, done: true };
        else {
          const [web, ios, rows] = await Promise.all([
            all("push_subs?select=user_id&user_id=not.is.null&order=endpoint"),
            all("apns_devices?select=user_id&order=user_id"),
            // picks-read: paged by `all` above. Every player's, by the card's date.
            all(`picks?select=user_id,f1,f2&event_date=eq.${ev.date}&order=id`),
          ]);
          const users = [...web, ...ios].map((x) => x.user_id).filter((u) => typeof u === "string" && u);
          const k = bundledKernel({ FIGHTER_ALIASES: dj.FIGHTER_ALIASES || {} }), owed = todayOwed(ev, users, rows, k);
          const total = todayOwed(ev, [""], [], k).get("") || 0;
          let ok = true, told = 0;
          for (const [uid, left] of owed) {
            if (log.has("today-" + uid)) continue;
            const c = todayCopy(ev, left, total);
            const r = await fetch(`${SUPABASE_URL}/functions/v1/send-push`, { method: "POST", headers: pushHeaders,
              body: JSON.stringify({ event_date: ev.date, type: "today-" + uid, title: c.title, body: c.body, include_user_ids: [uid], url: "./" }) }).catch(() => null);
            const j = r && r.ok ? await r.json().catch(() => null) : null;
            if (!j || typeof j.sent !== "number") { ok = false; continue; }   // the next run tries this player again
            if (j.sent) { fired++; sent += j.sent; told += j.sent; }
          }
          if (ok) {
            const r = await fetch(`${SUPABASE_URL}/rest/v1/notif_log`, { method: "POST",
              headers: { ...h, "Content-Type": "application/json", Prefer: "resolution=ignore-duplicates,return=minimal" }, body: JSON.stringify([{ event_date: ev.date, type: "today-done" }]) });
            if (!r.ok) throw new Error(`notif_log HTTP ${r.status}`);
          }
          today = { event_date: ev.date, players: new Set(users).size, owing: owed.size, told, done: ok };
        }
      }
    } catch (e) {
      console.warn("[today] skipped this run:", (e as Error).message);
      today = { error: (e as Error).message };
    }
  }

  // The daily Blind Card reminder (see blindDue). A read that fails sends
  // nothing, so nobody who has played is told to; the next run tries again.
  let blind: unknown = null;
  const blindDay = blindDue(now);
  if (SB_SERVICE_ROLE_KEY && blindDay) {
    try {
      const h = { apikey: SB_SERVICE_ROLE_KEY, Authorization: `Bearer ${SB_SERVICE_ROLE_KEY}` };
      const get = async (path: string): Promise<any[]> => {
        const out: any[] = [];
        for (let from = 0, PAGE = 1000; from < 50 * PAGE; from += PAGE) {
          const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { headers: { ...h, Range: `${from}-${from + PAGE - 1}` } });
          if (!r.ok) throw new Error(`${path.split("?")[0]} HTTP ${r.status}`);
          const page: any[] = await r.json();
          out.push(...page);
          if (page.length < PAGE) break;
        }
        return out;
      };
      const told = await get(`notif_log?select=type&event_date=eq.${blindDay}&type=eq.blind`);
      if (told.length) blind = { day: blindDay, done: true };
      else {
        const [on, played] = await Promise.all([
          get("user_prefs?select=user_id&notif_off=cs.%7Bonblind%7D&order=user_id"),
          get(`blind_scores?select=user_id&day=gte.${blindDay}&order=user_id,day`),
        ]);
        const did = new Set(played.map((x) => x.user_id)), to = on.map((x) => x.user_id).filter((u) => !did.has(u));
        blind = { day: blindDay, on: on.length, to: to.length };
        if (to.length) {
          const r = await fetch(`${SUPABASE_URL}/functions/v1/send-push`, { method: "POST", headers: pushHeaders,
            body: JSON.stringify({ event_date: blindDay, type: "blind", title: "🙈 Today's Blind Card is waiting", body: "Five real fights, names hidden. Can you call all five?",
              include_user_ids: to, url: "./?blind", kind: "blind" }) }).catch(() => null);
          const j = r && r.ok ? await r.json().catch(() => null) : null;
          if (j && j.sent) { fired++; sent += j.sent; }
          blind = { day: blindDay, on: on.length, to: to.length, sent: j && typeof j.sent === "number" ? j.sent : null };
        }
      }
    } catch (e) {
      console.warn("[blind] skipped this run:", (e as Error).message);
      blind = { error: (e as Error).message };
    }
  }

  return new Response(
    JSON.stringify({ events: events.length, fired, sent, reminders: out, brief, night, sportNight, follow, today, blind, reports, swaps, locks, sportLocks }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
});
