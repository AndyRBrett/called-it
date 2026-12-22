# Taking Called It! MMA Picks to the App Store: the plan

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
- The things that must go before submission are data-source changes, and
  Andy chose (2026-12-18) to take ESPN out of the iPhone app only: the
  website keeps it. The live round and the headshots are already off in the
  shell (`espnLiveRefresh` and `_espnPhotoUrl` return first when
  `_nativeApp()`; `check:native` holds it). The results backup and the start
  times are scraper-side and reach both through `data.js`, so they were
  switched off for both on 2026-12-21 (`RESULTS_ESPN` / `TIMES_ESPN` set to
  "0" in `update.yml`).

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

## The brand check: every feature, before it ships

The app is an independent fan game. Nothing a user sees may look like it
comes from, or is approved by, the UFC (Zuffa / TKO), another promotion, a
broadcaster or a fighter. **Every new feature gets this check before its PR
merges**, and the listing gets it before each submission:

- **Names:** promotion and event names only where they identify a real card
  or bout ("UFC 335", "the UFC board", "Fight Night: Lopes vs. Silva"),
  never as our own name, a logo, a badge, a push title or a share headline.
  Plain words otherwise: "MMA", "fight night", "main card", "the board".
- **Marks:** no promotion's logo, wordmark, belt design, official poster or
  event art, and no octagon-with-a-promotion's-name. Our own mark is the
  C!T badge. "The Octagon" is a UFC word mark: don't use it as a feature or
  theme name (internal ids may stay), or in voiced or written copy. Zuffa
  also holds a US registration for an octagon-shaped cage as a 3D mark
  (Reg. 4,706,148, class 41), so no octagon frame or chain-link fence
  pattern in our icon, badges or listing art.
- **Voices and lines:** no announcer catchphrases ("It's time!" is a
  registered mark), no promotion name in voiced intros.
- **Pictures:** in the iPhone app, only Wikimedia Commons photos with their
  author and license credited (📸 Photo credits), else initials. No ESPN,
  UFC.com or getty images. Screenshots for the listing use initials or
  credited photos only.
- **Data:** ESPN is website-only. Fighter records, height, reach and fight
  history come from Wikipedia. The strike and takedown rates (`slpm`, `acc`,
  `td`, `tdd`) are left over from UFC Stats, read until 2026-11-26 and only
  carried since; 607 of 647 fighters still had them on 2026-12-18. UFC's site
  terms (ufc.com/terms, modified 2026-10-27) bar scraping and using its pages
  "to construct any kind of database", and cover sites linked to ufc.com by
  Zuffa; UFC Stats itself showed a browser check, not a terms page. **Andy's
  decision (2026-12-18): keep them, on the website and in the iPhone app.**
  The scraper does not read UFC Stats again.
- **The listing (Dot drafts it):** no promotion or fighter name in the app
  name, subtitle or keywords (Apple 2.3.7 and 5.2.1); the description may say
  it covers UFC and other MMA cards, plus "Not affiliated with, endorsed by
  or sponsored by any fight promotion." No UFC art in screenshots or the
  preview video.
- **Already in place:** the disclaimer in More, `terms.html` and the
  listing line above.
- **Listing choices so far (2026-12-18):** the subtitle is "MMA pick'em
  with friends" (24 characters; Apple allows 30), Andy's pick of a trim of
  Muse's "Private MMA pick'em with friends". The app icon is Dot's C!T
  crest in a **rounded-square badge with no octagon and no fence pattern**
  (Andy's pick, 2026-12-18, of three versions; Dot's first pack used an
  octagon with a cage-fence fill). Dot draws the final pack on
  `dot/called-it-brand`; it gets the marks check above before it is wired
  into `native/` and the web manifest (both done; the web in Dec 2026).

## Age checks: 18+ under the state app store laws

The app is rated 18+ and offered in the US only. Four state laws make the
App Store share an age category (under 13, 13-15, 16-17, 18+) with apps,
and expect the app to act on it:

- **Texas SB 2420:** enforceable since 2026-06-04 (the Fifth Circuit stayed
  the injunction), attorney general, up to $10,000 a violation.
- **California AB 1043:** 2027-01-01; the app must ask for the age signal at
  download and launch, and treats it as knowing the user's age.
- **Utah SB 142:** 2027-05-06. **Louisiana HB 977:** 2027-07-01.

What the iPhone app does about it (no cost, no new service):

- Set the rating to 18+ in App Store Connect and keep it current; a rating
  change counts as a significant change in Texas.
- At launch, before the web app loads, ask Apple's Declared Age Range API
  (iOS 26.2+) for the age range. Built 2026-12-18 in
  `native/ios/App/App/SceneDelegate.swift` (`AgeCheck`,
  `AgeGateViewController`), compiled by `ios-build.yml`:
  - Apple says the law doesn't apply to this account
    (`isEligibleForAgeFeatures` false) or an iOS before 26.2: the app opens.
    Nobody outside the covered states is asked anything.
  - 18+: the app opens.
  - Under 18: a "Called It! is for adults" screen, and the web app is never
    loaded.
  - Declines to share, declines Apple's age-sharing setup (iOS 27's
    `declinedOnboarding`), Apple can't answer (`notAvailable`,
    `invalidRequest`), the eligibility question fails, or any other error: a
    "Confirm you're 18 or over" screen with Try again. It fails closed
    (2026-12-20): until then `notAvailable`, `invalidRequest` and unknown
    errors opened the app.
    Where the law applies, an unconfirmed account isn't treated as an adult.
- The check needs the Declared Age Range capability on
  `com.andyrbrett.calledit` (already in `App.entitlements`); Andy ticks it
  when he registers the bundle id. Before TestFlight, try it with Apple's
  sandbox age settings for Texas: an 18+ account, an under-18 one, and a
  decline.
- Keep no copy of the answer: Texas says to delete app-store age data once
  the check is done, so it is read, used and dropped in memory.
- No parental-consent flow (Significant Change API): an 18+ app lets no
  minor in, so there is nothing for a parent to approve.
- `terms.html` says the app is for adults, so the age rule stands on the
  terms too.

The website is not an app store app, so these laws don't reach it; its
sign-up keeps the 18+ line in `terms.html`.

Open items that are Andy's (dashboard or account settings):

- The sign-in code email (Supabase → Auth → Email Templates), shared with
  D&D Table Live: Andy chose (2026-12-18) to have it read "Called It! MMA
  Picks" for both apps, and changes it himself. No "UFC" in the subject or
  body.
- The web address: Andy chose (2026-12-19) to rename the repo to
  `called-it`, so the app lives at `andyrbrett.github.io/called-it/`. The old
  address forwards through the user-site repo (`docs/redirect-stub/`). A
  phone that added the old address to its home screen opens the new one in a
  browser view until it is added again, and turns notifications back on there.
- The Instagram, Slack and repo names aren't user-facing in the app and are
  out of scope.

## Order of work

1. **Now (free):** this plan; the `iOS build` workflow
   (`.github/workflows/ios-build.yml`) compiles `native/` on GitHub's macOS
   runner on every change to it, so no Mac is needed to know it builds.
2. **Before any Apple spend (free):** clear the code-side blockers in the
   checklist: ESPN results backup, live round, start times and headshots;
   per-image Wikimedia credit; the account-deletion fix above; the
   age-check plugin (see Age checks); a contact email
   on `support.html` (done 2026-12-19: CalledItMMAPicks@gmail.com, also on the
   privacy policy and terms); filtering of user-typed text (names, room names, roast
   angles) for guideline 1.2 (done: 0039 and `check:filter`, slurs and hate
   terms blocked in the app, send-push and the database; swearing allowed).
3. **Apple Developer Program ($99 a year, Andy's call):** enrol (done
   2026-12-19, awaiting Apple's approval), register `com.andyrbrett.calledit`
   and `com.andyrbrett.calledit.widget`, make the APNs key and an App Store
   Connect API key (Admin), set the `APNS_*` Supabase secrets, and make the
   `testflight` GitHub environment (limited to `main`) holding the four
   TestFlight secrets. The manual signed-archive job is ready:
   `.github/workflows/ios-testflight.yml` uploads to TestFlight, so building
   still needs no Mac, and it signs for the App Store only, so no device is
   registered (steps in `native/README.md`). Enrolment approved 2026-12-20;
   both App IDs registered the same day. First upload 2026-12-20: build 1.0 (2), Complete. Apple's
   only warning: from April 2027 uploads need the iOS 27 SDK; the job selects
   the runner's newest released Xcode and stops with a clear error if that
   is still older then.
4. **TestFlight with the current players.** Internal testers need no review;
   external testers get a short beta review, a cheap early read on 4.2.
5. **A second native feature** for the 4.2 "more than a website" case:
   a Home Screen and Lock Screen widget (done 2026-12-19:
   `native/ios/App/CalledItWidget`, fed by `next-card.json` built at deploy),
   then Universal Links for room and invite links (done 2026-12-20:
   `applinks:andyrbrett.github.io` in `App.entitlements`, `AppLink` in
   `SceneDelegate.swift`, and `.well-known/apple-app-site-association` in
   the `andyrbrett.github.io` repo, kept in `docs/redirect-stub/`; only
   `/called-it/` and `/ufc-dashboard/` with `?join=` or `?ref=`), and a
   fight-night Live Activity.
6. **Submit**, with the privacy label from `privacy.html`, an 18+ rating, and
   screenshots. The listing text, App Privacy answers, age rating answers and
   review notes are drafted in `docs/APP-STORE-LISTING.md` (2026-12-20).
   Apple's reviewer signs in to one review account with a password Andy sets
   in Supabase (`REVIEW_EMAIL` in `index.html`; every other address still
   gets an emailed code). If Apple rejects the remote shell, move to the bundled build
   (Choice 1's fallback).

## Later: the room fantasy league (parked)

Andy's call (2026-12-21): "remove the fantasy option for now. Maybe just keep it
as a future idea." Every way in is hidden by `FANTASY_ON = false` in the
`// fantasy:start` block of `index.html` (the 🏟️ button on League, the room
screen's row, its What's New entries, FightBot's guide). The database
(`fantasy_picks`, `fantasy_leagues`, `fantasy_queue`, migrations 0025 and 0028),
the draft code, `scoring.js`'s fantasy scoring and `check:fantasy` all stay, so
bringing it back is: set `FANTASY_ON = true`, put the guide's Fantasy line and
labels back in `supabase/functions/ai-breakdown/index.ts`, and add the listing
bullet and keyword back. The guide line to put back (after the Rooms line), as it was:

```
- 🏟️ Fantasy league: every room has one. With a room selected on League, tap 🏟️ Fantasy (or Manage beside the room in 👥 Rooms, then 🏟️ Fantasy league). It has five tabs: League (your rank, the standings with who moved since the last card, this week's card and the league's activity), Scores (each card's points by manager), Draft, Team (any manager's roster) and Players (every fighter, with Free agents, On the next cards and Rostered filters; tap one for a fighter card with stats and recent results). The room's owner is the commissioner: on the Draft tab they pick a pick clock and tap Start the draft. The order is drawn at random and snakes back each round; each member drafts up to 5 UFC fighters for the season (the calendar year), one at a time when they're on the clock, and a fighter can be on only one roster in the room. Tap ☆ to queue fighters: if your clock runs out, the first free one in your queue is drafted for you, otherwise your pick is passed. The commissioner can Skip this pick. After the last round it's free agency: add any free fighter from Players while your roster has room. A drafted fighter's win is 3 points, and a KO/TKO or submission win is 5. Only cards after the day you drafted count. A pick can be undone (Undo) for 24 hours, but not during the live draft; then the fighter stays on your roster for the season. It is separate from the picks board and the belt.
```

and the labels `"🏟️ Fantasy league", "🏟️ Fantasy", "Start the draft", "Skip this pick", "Free agents"` in `GUIDE_UI_LABELS`. No room had drafted when it was parked, so nobody's
points, belt or season standing changed.

## Later: paid sources for photos, stats and live rounds (on hold)

Andy's call (2026-12-18): hold, "$49 a month is expensive". Nothing is bought
or signed up. The options as read from each provider's own page that day:

1. **UFCalendar, free key:** 100 calls a month, no card. A way to test the
   feed before spending anything; Andy makes the account.
2. **UFCalendar Pro:** $49 a month, or $490 a year. Live round, clock and
   strike totals over a WebSocket, result webhooks, career and per-round
   stats, and Wikimedia Commons photos with the credit its license needs.
   Commercial display allowed; no passing the data on as a feed. It calls
   itself "not an official or rights-cleared feed".
3. **Sportradar:** the official UFC data (round, clock, strikes, control
   time), priced by its sales team only; no published price.
4. **Ruled out:** FighterAPI (no live feed), Cito / ufcapi.dev (unofficial,
   full prices and photo license not published), SportsDataIO (sales-quoted;
   its self-serve plan is non-commercial).

No provider sells rights-cleared UFC headshots for an app; those belong to
UFC and Getty. Any paid feed would sit behind a Supabase function so its key
never ships in the app, and buying one first needs Andy to change his saved
rule against paying for services for his free hobby apps.

## Later: the Ice Cold header ridge (idea, not started)

The Ice Cold theme's header ridge is a mountain range that turns blue when a bout goes live. That is close to Coors Light's color-changing mountains. The idea is to redraw it as icicles that turn blue the same way (`svBuildRidges` and `.sv-ridge` in index.html). Andy said not yet on Dec 21, 2026, so the ridge stays as it is until he raises it.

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
