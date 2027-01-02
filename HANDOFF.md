# HANDOFF

Current state only, under 80 lines, replace don't append. Detail behind each line below:
[docs/archive/HANDOFF-through-2027-01-01.md](docs/archive/HANDOFF-through-2027-01-01.md).

## Status

- Latest release 0.2.5 (2026-12-15), id `ytfree`, display name "YouTube for You". Public repo.
- History was rewritten 2026-09-10; never re-add `app.css`.
- Isaiah's answers are in [GLOSSARY.md](GLOSSARY.md); follow-ups are GitHub issues.
- The player page is served from the `gh-pages` branch: copy `docs/player/index.html` there after
  each change (`npm run check` fails if it lags; docs/DEVELOPING.md).
- **Parked:** 018 (Watch Later); do not re-ask. `user-report` issues are not for unattended builds.

## Just changed (on main, not released)

- Bot check (#180, docs/STRATEGY-PLAYBACK.md): a refused video shows a card (Try our player now /
  Open in YouTube) instead of jumping to YouTube's player.
- Desktop plays its own stream again (#166, PR #176). Update notice checked with every new-video
  poll (#177, PR #178).

## Next step

1. Isaiah's phone test with Wi-Fi off: `tests/next-manual-tests.md`. Then a release, then Isaiah's
   pick on steps 1 to 4 of the playback strategy.
2. Mac check of the `stream:` log line (#176).
3. Row layout has not been rendered in a browser: `node scripts/row-layout-harness.mjs` on the Mac.
4. On-device checks still open (each scope doc is its manual test): one control row
   (V1-SCOPE-ROW-LAYOUT), start once (#150), phone 360p link, OPML export (#141), alert tap-through
   (V1-SCOPE-NOTIFICATIONS), description tags (#159, and re-import the clipper template, #160),
   alert digest (#153), premieres (#157), update notice (#156, needs a newer release to appear).
5. Undecided by Isaiah: desktop hub as one column (built) or a grid.
6. Then the `post-mvp` backlog: #87 Batch 3, #86 Windows/Linux, #118/#119 channel lists.

## How to ship and test

- `./install.sh` reads the vault path from a gitignored `.vault` file at the repo root (or
  `YTFREE_VAULT`). Create it once per machine. Reload Obsidian after installing.
- Release: on a clean main, `npm version X.Y.Z && git push --follow-tags`. That bumps
  `manifest.json` and `versions.json` and pushes a bare `X.Y.Z` tag (Obsidian rejects `vX.Y.Z`);
  `release.yml` lints, tests, builds and publishes it; Obsidian scans every release. `npm run lint`
  is Obsidian's own rule set; CI fails on errors.

## Gotchas

- The phone harnesses read Obsidian's `app.css` from `/tmp/ytfree-harness/app.css`. Extract it with
  the `asar` command in `scripts/phone-hub-harness.mjs`. `/app.css` is gitignored; never commit it.
- `position: fixed` does not mean the viewport inside a note on a phone: `.workspace-leaf` has
  `contain: strict` and Live Preview embeds have `contain: paint`, which clip fixed children.
  Anything that must float over a note goes on `document.body` (#52, `liftPanel`).
- Obsidian 1.10+ draws a phone modal as an inset card, not a full-width sheet. Anything laid
  out for the old sheet must size its own modal (see `.is-phone .modal.ytfree-preview-modal`).
  To compare, extract `app.css` from two releases' `obsidian-X.asar.gz` (GitHub releases of
  obsidianmd/obsidian-releases) and render with `scripts/preview-sheet-harness.mjs`.
- `setup.sh` edits `community-plugins.json` only while Obsidian is closed. `npm run smoke`: daily
  canary; live tools claim their daily run via `scripts/live-budget.mjs`.
- A bot check pauses all automatic YouTube requests until a Play retry succeeds (retries at 1, 5,
  10, 30 min, 1 h, 2 h, then 6 h; `src/bot-check.ts`, stored in `localStorage` under
  `ytfree-bot-check-until`). Only a stream ends it, never ANDROID's empty "OK". Clear that key to end a pause early.
- Offline HD: `"devOfflineHd": "<folder>"` in data.json (`scripts/make-offline-hd.mjs`). Kept answers:
  `localStorage` `ytfree-ytdlp-answers` / `ytfree-player-answers`. Requests: `src/request-governor.ts`.
- `src/player.ts` uses constructor parameter properties, which Node's type stripping rejects; tests
  that import it compile it with esbuild in a load hook (see `tests/player-ceilings.test.ts`).
- Desktop HD byte ranges go over Node `https`, not `requestUrl`; a request Node cannot make at
  all (no status, no byte) switches that stream to `requestUrl` for good. The loader does not
  enforce `maxTimeToFirstByteMs` (only `maxLoadTimeMs`): `requestUrl` reports no first byte.
- hls.js gets `startPosition` = the resume point (#150), reset to -1 after the first fragment
  buffers. Without it the mid-play 360p→HD swap could restart near 0:00.
- `npm run build` fails on a broken styles.css (unclosed `{`, stray `}`, merge markers;
  `scripts/check-css.mjs`). When several branches append to styles.css, rebuild it from each
  branch's own copy; a hand-merge once made the phone drop every later rule.
