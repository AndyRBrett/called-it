# Old-address redirect (andyrbrett.github.io repo)

The app moved from `andyrbrett.github.io/ufc-dashboard/` to
`andyrbrett.github.io/called-it/` when this repo was renamed. GitHub forwards
the repo, git and raw URLs to the new name, but not a project's Pages address,
so these two files go in the **user-site repo `AndyRBrett/andyrbrett.github.io`**
(public, Pages from `main`):

- `ufc-dashboard/index.html`: the app's old home. Forwards to the same page
  under `/called-it/`, keeping `?join=`, `?ref=` and `#…`.
- `404.html`: any other old path (`/ufc-dashboard/lab.html`, `support.html`, …)
  forwards the same way; anything else stays a plain 404.

Never create a repo named `ufc-dashboard` again: GitHub stops forwarding the
old repo, git and raw URLs as soon as one exists. No `sw.js` here on purpose:
an installed app's old service worker fails its update check and stays, so
pushes sent to its old subscription still show until the app re-subscribes
under `/called-it/` (`_ensurePushFresh`).
