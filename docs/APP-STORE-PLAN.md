# Taking Picked Fight to the App Store: the plan

Decided 2026-12-18. The checklist of what blocks a submission stays in
`docs/MODERNIZATION.md` ("App Store checklist"); this file records the two
big choices and the order of work.

## Choice 1: one code base, not a copy

**Ship the app we have, from this repo.** The iPhone app is the Capacitor
shell in `native/`, loading the live site, so the App Store app and the
website are the same app on the same day.

Why not copy the code into a new repo for the store:

- The web app changes almost daily, behind ~95 `verify` gates. A copy forks
  on day one, and every fix and feature would have to land twice.
- The store-only differences are already small and switchable inside one code
  base: the `// native:start … :end` block (runs only in the shell), the
  `store: true` roast (Claude, no Grok), APNs push beside web push.
- The things that must go before submission (ESPN results backup, ESPN live
  round, ESPN start times, ESPN headshots, per-image Wikimedia credit) are
  data-source changes. They have to change for the website too, so a copy
  wouldn't spare that work.

What would change this: Apple rejecting the remote-URL shell under 4.2 or
2.5.2. The fallback is still this repo: a bundled build (`webDir` with the app
files inside the binary, data fetched as `data.json`), which needs
`MODERNIZATION.md` item 3 first. Not a new repo either way.

## Choice 2: keep one Supabase project for now

DnD Table Live and Picked Fight share project `gkccophrdqtqcowmblre`, its
tables (`dnd_*` beside the picks tables), its compute and its **logins**
(DnD's sign-in says the code "comes from UFC Picks, the shared login
service"). Measured 2026-12-18: 141 accounts, 6 DnD players, 3 people in
both apps; the database is 210 MB.

**Don't split it before launch.** Apple doesn't require it, and a split costs:

- **Money.** The org is on Pro. Pro's $10 compute credit covers one Micro
  project; a second project in the same org adds about $10 a month. A free
  project would need a separate Free-plan org, where projects pause when idle
  and limits are tighter.
- **Risk.** It moves live data for two apps in use, with auth users that both
  apps rely on.

**But fix the one coupling that matters now: Delete my account.**
`delete_my_account()` deletes the `auth.users` row. `dnd_rooms` and
`dnd_hosts` reference `auth.users` with `ON DELETE CASCADE`, and
`dnd_campaigns` / `dnd_campaign_versions` with `SET NULL`. So a DnD host who
deletes their Picked Fight account also loses the DnD tables they host, and
their other DnD rows (actions, usage) stay behind with no account. Apple
5.1.1(v) needs the delete to remove the account's data, and the privacy
policy needs to say what it covers. Options, for Andy to pick:

1. **One login, one delete:** the delete screen says it also removes DnD
   Table Live data, and `delete_my_account()` clears the caller's `dnd_*`
   rows too. `privacy.html` names both apps. Smallest change.
2. **Separate logins later:** move DnD to its own project when the store app
   has real traffic (the trigger: fight-night load slowing DnD, or the other
   way round, since the 10-second `dnd_autopilot` cron shares the same
   compute). Plan that move then, with its own migration and rollback.

Revisit the split if the picks app grows past the Pro project's Micro compute,
or Andy wants the picks app to stand alone (sold, transferred, or run by a
company).

## Order of work

1. **Now (free):** this plan; the `iOS build` workflow
   (`.github/workflows/ios-build.yml`) compiles `native/` on GitHub's macOS
   runner on every change to it, so no Mac is needed to know it builds.
2. **Before any Apple spend (free):** clear the code-side blockers in the
   checklist: ESPN results backup, live round, start times and headshots;
   per-image Wikimedia credit; the account-deletion fix above; a contact email
   on `support.html`; filtering of user-typed text (names, room names, roast
   angles) for guideline 1.2.
3. **Apple Developer Program ($99 a year, Andy's call):** enrol, register
   `com.andyrbrett.pickedfight`, make the APNs key and an App Store Connect
   API key, set the `APNS_*` Supabase secrets. Add a manual signed-archive job
   to `ios-build.yml` that uploads to TestFlight, so building still needs no
   Mac.
4. **TestFlight with the current players.** Internal testers need no review;
   external testers get a short beta review, a cheap early read on 4.2.
5. **A second native feature** for the 4.2 "more than a website" case:
   a fight-night Live Activity or a Home Screen widget, then Universal Links
   for room and invite links.
6. **Submit**, with the privacy label from `privacy.html`, a 17+ rating, and
   screenshots. If Apple rejects the remote shell, move to the bundled build
   (Choice 1's fallback).

## Apple guidelines this rests on (read 2026-12-18, last updated 2026-10-16)

- 4.2: "elevate it beyond a repackaged website"; 4.2.2 no "web clippings".
- 2.5.2: no downloading code "which introduces or changes features"; the
  reason a bundled build is the fallback.
- 4.8: Sign in with Apple-style login isn't required, because the app only
  uses its own email sign-in ("your company's own account setup").
- 1.2: filtering, report, block, published contact information.
- 5.1.1(v): account deletion in the app.
- 5.3.3 / 5.3.4: no real-money play; picks, odds and challenge "stakes" stay a
  free game.
