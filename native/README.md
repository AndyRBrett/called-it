# Called It! MMA Picks for iOS (App Store build)

A [Capacitor](https://capacitorjs.com) shell around the live web app. It loads
`https://andyrbrett.github.io/called-it/` in a native web view and adds
what a web page can't do inside an iOS app, starting with **native push**
(Web Push doesn't run in an app's web view).

Nothing here changes the web app for anyone using it in a browser: every
native code path in `index.html` (`// native:start … :end`) checks
`_nativeApp()` first, which is false outside this shell.

## How it fits together

| piece | where | what it does |
| ----- | ----- | ------------ |
| the shell | `native/` (this folder) | Xcode project, Capacitor config, offline fallback page |
| push registration | `index.html` native block | asks iOS for permission, gets an APNs device token, registers it with `send-push` (`type: "register", platform: "ios"`) |
| device tokens | `apns_devices` (`supabase/migrations/0022_apns_devices.sql`) | one row per phone, keyed on the token; deleted with the account |
| delivery | `send-push` + `supabase/functions/_shared/apns.js` | every push goes to the web subscribers **and** the iPhones, by the same audience, blocks and per-kind switches |
| age check | `SceneDelegate.swift` (`AgeCheck`, `AgeGateViewController`) | before the web app loads, asks Apple's Declared Age Range (iOS 26.2+, only where a state law applies): under 18 gets an adults-only screen and never loads the app; a decline, or any answer that isn't a clear 18+, gets Try again; nothing is stored |
| invite links | `App.entitlements` (`applinks:andyrbrett.github.io`), `SceneDelegate.swift` (`AppLink`), `docs/redirect-stub/.well-known/apple-app-site-association` | a room or invite link (`/called-it/?join=` or `?ref=`) tapped on the phone opens the app on that link instead of Safari |
| filtered roast | `ai-breakdown` (`roastFiltered`) | the app sends `store: true`, so its roasts are Claude's, without the unfiltered Grok rule (Apple 1.1 / 1.2) |
| Home Screen widget | `ios/App/CalledItWidget/` (WidgetKit, iOS 17+) | the next card's main event and a countdown to its first bell, then to the main card, on the Home Screen (small, medium) and Lock Screen (rectangular, round, inline). It has no live feed, so past the main card's scheduled time it shows "Scheduled main card: 7:00 PM" and never says a card is live or over. It reads `next-card.json`, which `scripts/site_files.py` builds from `data.js` on every Pages deploy; no sign-in, no promotion name |
| your room on the widget | `ios/App/App/RoomWidgetPlugin.swift`, `ios/App/CalledItWidget/RoomSnapshot.swift`, `_nativeRoomWidget` in `index.html`'s native block | from version 1.1: the room's name, who you face, your record and how many fights you've picked, under the countdown, and a ring that fills as you pick in the round Lock Screen spot. The app writes them to the app group `group.com.andyrbrett.calledit` on the phone whenever the home screen's room strip changes, and clears them on sign-out or when you leave your last room. Friends' progress isn't there on purpose: the widget can't refresh it |

The app loads the live site (`server.url`) rather than a bundled copy, so it
is always the current release, the service worker and `data.js` work as
they do on the web, and the Supabase origin check (`ALLOWED_ORIGINS`) needs
no change. `WKAppBoundDomains` (Info.plist) + `limitsNavigationsToAppBoundDomains`
is what lets the service worker run inside the web view. A bundled build
(`capacitor://localhost`) would need the `data.js` → `data.json` move first
(`docs/MODERNIZATION.md` item 3) and `capacitor://localhost` added to
`ALLOWED_ORIGINS`.

## What only you can do (one-time)

1. **Apple Developer Program** ($99/yr) at developer.apple.com, as an
   individual or an organisation.
2. **Register the bundle id** `com.andyrbrett.calledit` (Certificates, IDs &
   Profiles → Identifiers), with the **Push Notifications** and **Declared Age Range** capabilities
   ticked (Declared Age Range is the 18+ age check, see the table above),
   and the widget's `com.andyrbrett.calledit.widget`. Then register the app group
   (Identifiers → App Groups → +) `group.com.andyrbrett.calledit`, turn on **App
   Groups** for **both** ids: open the id, tick App Groups, click Configure,
   tick the group, then Continue → Assign → Done, and Save (Confirm if Apple
   warns about profiles: each run makes new ones). Without it signing refuses
   version 1.1 and later.
   To use a different id, change `appId` in `capacitor.config.json` and
   `PRODUCT_BUNDLE_IDENTIFIER` in the Xcode project, and use it as `APNS_TOPIC`.
3. **Create an APNs key** (Keys → +, Apple Push Notifications service). Download
   the `.p8` once (Apple won't show it again) and note its Key ID and your Team ID.
4. **Set the Supabase function secrets** (Dashboard → Edge Functions → Secrets):

   | secret | value |
   | ------ | ----- |
   | `APNS_KEY` | the whole `.p8` file, including the `-----BEGIN PRIVATE KEY-----` lines |
   | `APNS_KEY_ID` | the key's 10-character id |
   | `APNS_TEAM_ID` | your team id |
   | `APNS_TOPIC` | the bundle id |

   Until all four are set, `send-push` never touches `apns_devices`: web push
   carries on exactly as before.
5. **Apply `0022_apns_devices.sql`** in the SQL editor, re-run
   `0014_delete_account.sql` (it now lists `apns_devices`; it is re-runnable),
   then run the check query in `CLAUDE.md`. Deploy `send-push` and
   `ai-breakdown` (the deploy workflow does this on merge).
6. **App Store Connect**: create the app record (name, bundle id, SKU), the
   privacy "nutrition label" from `privacy.html`, age rating (expect 17+),
   support URL `support.html`, privacy URL `privacy.html`.

## Building (on a Mac with Xcode 16+)

```sh
cd native
npm install          # Capacitor + the push plugin (Swift Package Manager, no CocoaPods)
npx cap sync ios     # copies the config and offline page into the Xcode project
npx cap open ios     # opens Xcode
```

In Xcode: select the **App** target → Signing & Capabilities → choose your
team. The Push Notifications capability is already in `App.entitlements`.
Run on a real iPhone (the simulator can't receive APNs pushes from a server).

A build run from Xcode gets a **sandbox** token; TestFlight and App Store
builds get production ones. The app always registers as production, and
`send-push` retries a `BadDeviceToken` on the sandbox host once and remembers
it, so both just work.

**TestFlight**: Product → Archive → Distribute App → App Store Connect →
Upload. Then add testers in App Store Connect → TestFlight. No Mac? See the
next section.

## TestFlight from GitHub (no Mac)

`.github/workflows/ios-testflight.yml` archives, signs and uploads the app and
its widget on GitHub's macOS runner. It runs only by hand (Actions → **iOS
TestFlight** → Run workflow), only from `main`, and stops at its first step
until these four secrets exist in a GitHub **environment** named `testflight`.
Make it first: Settings → Environments → New environment → `testflight`, then
Deployment branches and tags → Selected branches and tags → add `main`. Add
the secrets there (Environment secrets), not under repository secrets, so only
a run from `main` can read them; the job hands each one only to the signing
and upload steps that use it.

| secret | where it comes from |
| ------ | ------------------- |
| `APPLE_TEAM_ID` | developer.apple.com → Membership details → Team ID |
| `ASC_KEY_ID` | App Store Connect → Users and Access → Integrations → App Store Connect API → Team Keys → + (access **Admin**: only an Admin key may make and revoke the run's certificate): the new key's Key ID |
| `ASC_ISSUER_ID` | the Issuer ID shown above that list of keys |
| `ASC_KEY_P8` | the whole downloaded `AuthKey_<id>.p8` (Apple shows it once) |

Before the first run: register both bundle ids, `com.andyrbrett.calledit`
(Push Notifications, Declared Age Range, Associated Domains and App Groups
ticked) and `com.andyrbrett.calledit.widget` (App Groups ticked), with
`group.com.andyrbrett.calledit` chosen for both, and create the app record
in App Store Connect (step 6 above). No device needs registering and no Mac is
needed: `native/scripts/asc-signing.mjs` makes the run's own Apple Distribution
certificate and App Store profiles through the API, switches the Release
configurations to them (and the push entitlement to production) on the
runner only, and the run's last step deletes the profiles and revokes the
certificate, so none pile up against Apple's limit. Builds already uploaded
keep working after that. `npm run check:ascsign` holds the script against a
stubbed API. Each run needs a build number higher than the last upload; left
blank it uses the run number.
The App Store Connect API key is not the APNs key in step 3: they are two
different keys, and push needs only the APNs one.

## Testing push end to end

1. Install from Xcode or TestFlight, sign in, tap the 🔔 bell and allow
   notifications. A row should appear in `apns_devices`.
2. Have a friend challenge or roast you, or wait for a result. The push
   arrives through Apple; tapping it opens the challenge inbox or the roast
   sheet, the same routing the web's service worker does.
3. If nothing arrives: the function logs say `apns send failed <status> <reason>`.
   `InvalidProviderToken` means the key / key id / team id don't match;
   `TopicDisallowed` or `DeviceTokenNotForTopic` means `APNS_TOPIC` isn't the
   app's bundle id. If the first push fails with no status at all (status 0),
   the runtime couldn't open the HTTP/2 connection APNs requires: report that,
   it needs a different transport.

## Still to do before submitting

See the App Store checklist in `docs/MODERNIZATION.md`. In short: Wikimedia
per-image credits and ESPN headshots in the store build, removing the ESPN
live results backup (`RESULTS_ESPN`), live round (`espn-live` in
`index.html`) and card start times (`TIMES_ESPN`, `official_times.py`), app icon and
screenshots, and a second native feature (widgets, Live Activities) to make
the 4.2 "more than a website" case stronger.
