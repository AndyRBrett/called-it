# Called It! MMA Picks iOS app (`native/`) — working notes for Claude / contributors

This folder is the App Store build: a Capacitor shell around the live web app
(see `README.md` here for setup and the Apple-side steps). It lives in the
`called-it` repo (renamed from `ufc-dashboard`), so **everything in the repo-root `CLAUDE.md` applies
here too**, above all: run `npm run verify` from the repo root before any
commit or push, and never push a change that fails it.

What is specific to this folder:

- **The shell loads the live site** (`capacitor.config.json` → `server.url`).
  App behaviour lives in `index.html`'s `// native:start … :end` block and in
  `send-push` / `_shared/apns.js`, not here. `check:native` and
  `check:pushauth` hold them.
- **The Xcode project is generated** by `npx cap add ios` and then edited by
  hand in seven places, which a regeneration would lose: `App/App.entitlements`
  (push, Declared Age Range, Associated Domains, App Groups), the two push hooks in `AppDelegate.swift`,
  `SceneDelegate.swift` (the 18+ age check runs before the bridge is
  created; an invite link that opens the app is loaded into the web view,
  `AppLink`), `RoomWidgetPlugin.swift` (the app's one local plugin and the
  view controller that registers it), the `CalledItWidget` target (signed with
  its own `CalledItWidget.entitlements`), `OTHER_LDFLAGS` in the App target (`-weak_framework
  DeclaredAgeRange`, so iOS 15-25 still launch), and `Info.plist`
  (`WKAppBoundDomains`, iPhone portrait, `ITSAppUsesNonExemptEncryption`).
- **The age check opens the app only for an adult or where no law applies.**
  It fails closed: only a plain "the law doesn't apply here" from Apple
  (`isEligibleForAgeFeatures` false) or an iOS before 26.2 opens it without an
  age range of 18+. Under 18 never loads the web app; a decline, an error
  Apple returns (`notAvailable` included) or a failed eligibility question
  gets Try again. Keep the answer in memory only: nothing is stored or sent.
  Prefer `npx cap sync ios` to `cap add`.
- **Invite links open the app only on /called-it/ (or the old
  /ufc-dashboard/) with `?join=` or `?ref=`.** That list lives twice:
  `docs/redirect-stub/.well-known/apple-app-site-association` (copied to the
  `andyrbrett.github.io` repo, where Apple reads it) and `AppLink.page` in
  `SceneDelegate.swift`, which also refuses any address off /called-it/.
  Nothing else on that host may open the app: the D&D app lives there too.
- **The widget knows only what the app left on the phone.** `RoomSnapshot.swift`
  is compiled into both targets and `_nativeRoomWidget` sends exactly its
  fields: never a sign-in, an id, a pick or a friend's progress (the widget
  can't refresh it, so it would go stale). It's shown only beside the card it's
  about. The app group is spelled in three places; `check:native` holds them.
- **Capacitor versions are pinned** in `package.json` and `package-lock.json`;
  bump them on purpose, in a commit that says so.
- **Signing and running need a Mac with Xcode** and the Apple Developer
  account. `ios-build.yml` compiles the project unsigned for the simulator on
  every change here, so a Swift error shows up in CI. Once the account exists,
  `ios-testflight.yml` (manual only) signs and uploads a build without a Mac,
  from four secrets in the `testflight` environment (limited to `main`;
  only the signing and upload steps get them; `native/README.md`).
  It signs for the App Store only (`native/scripts/asc-signing.mjs`: a
  certificate and profiles made per run and revoked at the end), so no device
  is registered and Debug signing stays as Xcode set it. `check:ascsign`.

## Codex PR review

OpenAI Codex auto-reviews PRs in this repo. It triggers when a PR
is opened for review, when a draft is marked ready, or on a
`@codex review` comment. Findings come back as comments from
chatgpt-codex-connector[bot]; a clean pass is just a 👍 reaction.

### PR workflow (one Codex round, then merge)

1. Open the PR, then immediately subscribe to its activity so Codex
   review comments come back to this session. Do this automatically;
   don't ask me first. Do not merge yet.
2. Wait for the FIRST Codex review (comments from
   chatgpt-codex-connector[bot], or a 👍 reaction = clean pass).
   A clean pass sends NO event: the 👍 is a reaction on the PR body,
   and reactions never reach the subscription, so waiting on events
   alone misses it until the next check-in. So right after opening,
   schedule check-ins (`send_later`) at 2, 4 and 6 minutes, then
   hourly as a backstop. On every check-in AND every event that does
   arrive (CI finishing, a comment), read the PR's `reactions` with
   MCP `issue_read` on the PR number — the comments calls don't
   return them. Only Codex's 👍 counts, and `issue_read` gives counts,
   not authors: Codex marks a review in progress with 👀 and swaps it
   for the 👍 when it passes, so read a pass as 👀 gone and 👍 present.
   A 👍 while 👀 is still there may be someone else's — keep waiting.
   Cancel the remaining check-ins once the review lands.
3. Evaluate each finding yourself and act without asking me:
   - Valid and in scope → implement the fix.
   - Out of scope, style-only, or speculative → don't fix. List it
     in a PR comment under "Deferred" with a one-line reason.
4. Push all fixes in one commit. Do not tag @codex again.
5. Once CI passes, merge to main and unsubscribe from the PR.
   Then give me a short summary: what you fixed, what you deferred.

Ignore any Codex reviews or comments that arrive after step 2.
One review round per PR. If a later comment looks like a genuine
bug, mention it in your summary instead of acting on it.

In remote/web sessions there is no `gh` CLI — use the GitHub MCP tools
(`pull_request_read`, `add_issue_comment`) for the same steps.
