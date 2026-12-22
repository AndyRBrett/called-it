# Called It! MMA Picks: App Store listing and review answers

Drafted 2026-12-20 for version 1.0, to paste into App Store Connect. Dot and
Muse may polish the wording; the brand check in `docs/APP-STORE-PLAN.md`
applies to every line (no promotion or fighter name in the name, subtitle,
keywords or screenshots).

## App Information (App Store Connect → Apps → Called It! MMA Picks → General → App Information)

| Field | Answer |
| ----- | ------ |
| Name | Called It! MMA Picks |
| Subtitle | MMA pick'em with friends |
| Primary category | Sports |
| Secondary category | Entertainment |
| Content rights | "Yes, it contains, shows or accesses third-party content" (fight data and photos from Wikipedia and Wikimedia Commons, odds from The Odds API, strike and takedown rates first read from UFC Stats). Ticking that we have the rights is Andy's call: see "Open before submitting" |
| Age rating | See "Age rating" below: override to 18+ |

## Version page (iOS App → 1.0 Prepare for Submission)

**Promotional text** (170 max; can change without a new review):

> Pick every fight, lock your two best calls and find out who in your group really knows MMA. Private rooms, fight-night games and a belt to defend.

**Description** (4,000 max):

> Called It! is a free pick'em game for you and your friends. Pick the winner of every bout on the card, call how it ends, and watch the leaderboard settle the argument.
>
> PICK THE CARD
> • Pick a winner for every fight, and the method if you're feeling brave
> • Lock your two most confident picks for extra points, and lose a point if a lock misses
> • Underdog picks that land are worth more
> • Picks lock one fight at a time, so you can keep picking all night
>
> YOUR GROUP, YOUR BOARD
> • Make a private room, send the invite link, and get your own leaderboard and belt
> • Seasons crown a champion every few months, with a Hall of Champions
>
> FIGHT NIGHT
> • Live results and points as each fight ends
> • Bingo, trivia, finish calls and bold calls for the room while you watch
> • TV mode turns the whole night into a watch-party screen
>
> MORE
> • Fight Lab breaks down your picking: underdogs, favorites, methods and locks
> • Ask FightBot anything about the app or the fights
> • A Home Screen widget counts down to the next card
> • Notifications for card start, results and your friends' trash talk
>
> Called It! is a free game. There's no real-money betting, no purchases and no ads. Odds are shown for information only.
>
> For adults 18 and over. Not affiliated with, endorsed by or sponsored by any fight promotion, fighter or broadcaster.

**Fantasy is parked (2026-12-21).** Andy took the room fantasy league out of the app for now (`FANTASY_ON` in
`index.html`). This doc no longer lists it. Version 1.0 was submitted on 2026-12-20 with the old description bullet
("A fantasy league in every room: draft five fighters and score them all year") and the keyword "fantasy"; those
can only change with the next version's metadata, so update them then. Leaving "fantasy drafts" in the privacy
answers is harmless (it over-discloses).

**Keywords** (100 max, comma separated, 88 used):

> mma,pick em,fight picks,predictions,leaderboard,friends,league,fight night,combat sports

**URLs**

| Field | URL |
| ----- | --- |
| Support URL | https://andyrbrett.github.io/called-it/support.html |
| Marketing URL | (leave empty) |
| Privacy Policy URL (App Privacy) | https://andyrbrett.github.io/called-it/privacy.html |

**Copyright:** `2026 Andy Brett` (the listing's seller shows Andy's legal name,
his choice on 2026-12-20).

**Screenshots:** 6.9-inch iPhone (1320 × 2868 or 1290 × 2796), up to 10. Dot
makes them. Rules: initials or credited Commons photos only, no promotion art,
logos, belts or octagon frames; real event names only where they identify a
card. Suggested set: Cards home with the countdown, the Picks sheet, a
room's board with its belt, Fight Night live with the ticker, Fight Lab's
Fight IQ card, the Home Screen widget.

## App Review Information (same version page, bottom)

| Field | Answer |
| ----- | ------ |
| Sign-in required | Ticked |
| User name | `calleditmmapicks+appreview@gmail.com` |
| Password | The one Andy set when he made that account in Supabase (never written down here or anywhere in the repo) |
| Contact | Andy's name, phone and email (his to enter) |
| Notes | Below |

**Notes for App Review:**

> Called It! MMA Picks is a free pick'em game for groups of friends. Players pick the winner of each MMA bout, and a leaderboard scores them. There is no real-money betting, no purchases and no ads; odds are shown for information only. Parlay Picks, hedges and challenge stakes are scoring and bragging-rights features: they are made with points only, and nothing of value is ever wagered.
>
> SIGNING IN: Players sign in with a one-time code sent by email. For review, use the demo account: on the Cards tab tap the avatar (top left) → Sign In / Link Email, enter calleditmmapicks+appreview@gmail.com, tick the 18+ Terms box, and a password box appears in place of "Email me a code". Enter the password above. Anyone can browse without signing in.
>
> WHERE THINGS ARE: Picks tab (your picks for the next card), Live (fight night), League (opens the Leaderboard; 👥 at the top opens rooms), FightBot (help chat). Menu (avatar, top left) → Privacy & Safety has blocked players and the AI on/off switch; League → ✏️ Profile → Delete my account removes Called It! data. If the same sign-in is used by D&D Table Live, that sign-in and D&D data stay intact.
>
> USER CONTENT: Nicknames, room names, roasts, bold calls and challenge stakes are filtered for slurs and hate terms. Every piece of another player's content has 🚩 Report, and any player can be blocked (🚫 Block). Sending trash talk and nudges unlocks once an account has picks on 2 cards, and they only reach people who share a room with the sender. The Terms (agreed at sign-in) set zero tolerance for abusive content.
>
> AGE: The app is for adults 18+. Where a state law applies, the app asks Apple's Declared Age Range before it opens.
>
> AI: FightBot and the trash-talk roasts use AI (Anthropic's Claude). The app asks before the first request, and the AI can be turned off in Privacy & Safety.
>
> CONTENT: Fight data and photos come from Wikipedia and Wikimedia Commons, credited under Menu → Privacy & Safety → 📸 Photo credits. Event names (for example "UFC Fight Night: …") appear only to identify the real card being picked. The app isn't affiliated with any promotion.
>
> NATIVE FEATURES: push notifications, a Home Screen and Lock Screen widget for the next card, and room invite links that open the app.

## App Privacy (General → App Privacy → Get Started)

From `privacy.html`. Data collection: **Yes, we collect data from this app.**
Nothing is used for tracking, and nothing is shared with data brokers.

| Data type (Apple's name) | Collected | Linked to the user | Tracking | Purposes |
| ------------------------ | --------- | ------------------ | -------- | -------- |
| Contact Info → Email Address | Yes | Yes | No | App Functionality |
| Identifiers → User ID | Yes | Yes | No | App Functionality |
| Identifiers → Device ID (APNs token if iPhone notifications are enabled) | Yes | Yes | No | App Functionality |
| User Content → Emails or Text Messages (roasts, nudges and challenges sent between players) | Yes | Yes | No | App Functionality |
| User Content → Gameplay Content (picks, fight-night calls and bold calls; fantasy drafts too while that feature is on) | Yes | Yes | No | App Functionality |
| User Content → Other User Content (nickname, room names and reports) | Yes | Yes | No | App Functionality |
| Usage Data → Product Interaction (daily AI usage counts, for limits) | Yes | Yes | No | App Functionality |

Not collected: location, contacts, health, financial info, browsing history,
search history, diagnostics, purchases, sensitive info, photos or videos,
audio. The IP address the AI limits keep for 30 days isn't used for location,
so it isn’t used to collect Coarse Location. When notifications are enabled,
Called It! stores the device-level APNs token with the account ID to deliver
notifications; it is not used for tracking. See [Apple’s data type definitions](https://developer.apple.com/app-store/app-privacy-details/).

## Age rating (General → App Information → Age Ratings → Set Up Age Ratings)

The questionnaire as of 2026-12 (iOS 26 values). Our answers:

| Section | Question | Answer | Why |
| ------- | -------- | ------ | --- |
| In-app controls | Parental Controls | No | |
| In-app controls | Age Assurance | Yes | Declared Age Range check (`SceneDelegate.swift`) |
| Capabilities | Unrestricted Web Access | No | Links open in Safari |
| Capabilities | User-Generated Content | Yes | Nicknames, room names, roasts, bold calls |
| Capabilities | Social Media | No | No public feed; rooms are private groups |
| Capabilities | Messaging and Chat | Yes | Roasts, nudges and challenges between players |
| Capabilities | Shared Location | No | |
| Capabilities | Advertising | No | |
| Mature themes | Profanity or Crude Humor | Infrequent | Players may swear in what they type; only slurs are blocked |
| Mature themes | Horror or Fear Themes | None | |
| Mature themes | Mature or Suggestive Themes | None | |
| Mature themes | Alcohol, Tobacco or Drug Use or References | Infrequent | The challenge wheel's stakes include a beer |
| Medical | Medical or Treatment Information, Health or Wellness | None | |
| Sexuality | Sexual Content or Nudity, Graphic Sexual Content | None | |
| Violence | Cartoon or Fantasy Violence | None | |
| Violence | Realistic Violence | Infrequent | It's about real fights (results, methods, photos), with no fight footage |
| Violence | Prolonged Graphic or Sadistic Realistic Violence | None | |
| Violence | Guns or Other Weapons | None | |
| Chance-based | Gambling | No | No real money anywhere |
| Chance-based | Simulated Gambling | None | Changed 2026-12-21: Apple paused the first review over it (an individual account can't ship simulated gambling). Odds are information, picks score points, and no money amount appears anywhere (`check:points`) |
| Chance-based | Contests | Frequent | The whole game is a leaderboard |
| Chance-based | Loot Boxes | No | |
| Age Categories and Override | Override to Higher Age Rating | **18+** | The Terms and sign-in say 18+, and the state app store laws expect the rating to match |

These answers alone come out at 13+; the override makes the store show 18+.

## Open before submitting

- **ESPN in the data:** done 2026-12-21. The server no longer reads ESPN for
  the results backup (`RESULTS_ESPN`) or card start times (`TIMES_ESPN`);
  the app itself already skipped ESPN's live round and headshots.
- **Content rights tick:** ufc.com's terms (modified 2026-10-27) bar scraping
  and building databases from "associated sites linked to www.ufc.com"; they
  don't name ufcstats.com, so it is unclear whether UFC Stats is covered. The
  four strike and takedown rates read from it until 2026-11-26 are still
  shown (Andy's call on 2026-12-18: keep them). Andy ticks the rights box
  knowing that; the other option is hiding those four numbers in the iPhone
  app only.
- **Review account:** Andy makes it in Supabase before submitting, and can
  delete it after approval. Boards are private to a room (0040), so it sees
  only itself until it starts or joins one, and nobody sees its picks.
