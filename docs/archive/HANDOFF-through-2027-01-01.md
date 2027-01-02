# HANDOFF as it stood on 2027-01-01, before trimming

Full copy, kept for detail. Current state is in [HANDOFF.md](../../HANDOFF.md).


Current state only, under 80 lines, replace don't append. History: [docs/archive/](HANDOFF-history-2026-09.md).

## Status (2026-12-27)

- **0.2.0 was the first store release; 0.2.1 is listed with a Caution label** (all MVP work merged: #46 search, #62 device pass, #104–#123).
  Isaiah phone-tested the integrated build before release. Display name "YouTube for You", id `ytfree`.
- Public repo; history rewritten 2026-09-10 (`git filter-repo`), never re-add `app.css`.
- Isaiah's answers are in [GLOSSARY.md](../../GLOSSARY.md); follow-ups are GitHub issues, not files in `issues/`.
- GitHub Pages serves the player page from the `gh-pages` branch: copy `docs/player/index.html`
  there after each change (`npm run check` fails if it lags; docs/DEVELOPING.md).
- #91: player page logs `ad seen`/`ad ended`; no-ads device test is a release step (DEVELOPING.md).
- Scope docs (`docs/V1-SCOPE-*.md`) double as manual tests. **Parked:** 018 (Watch Later); do not re-ask.

## Next step

0. **Bot check on Mac and iPhone** (2026-12-27, docs/STRATEGY-PLAYBACK.md): 0.2.5 went straight to
   YouTube's player, which was bot-checked too. Fixed on main, not released: a refused walk starts
   the pause, YouTube's player is taken down when refused, a card offers Try our player now / Open
   in YouTube. Next: Isaiah's phone test with Wi-Fi off (tests/next-manual-tests.md), a release (it
   also carries #176, which the Mac needs), then his pick on the strategy's steps 1 to 4.
0. **One control row under the video** (2026-12-13, docs/V1-SCOPE-ROW-LAYOUT.md): replaces the
   2026-12-06 top-row layout. Row: Collapse, speed | Back 10, Play, Forward 10 | Share, Options
   (10s buttons joined the row 2026-12-14); Hub at the far right of the sections strip (Preview:
   between Description and Transcript tabs, 2026-12-14); no progress slider when collapsed; tap
   overlay has PiP, seek + Fullscreen (Back/Forward only in the plugin's fullscreen); HD is a switch in Options; details card in the open
   description; note title hidden; opens below Properties. Not rendered in a browser yet (cloud has
   none): `node scripts/row-layout-harness.mjs` on the Mac, then Isaiah's phone test.
0. #177 update notice (nightly, 2026-12-17): checked with every new-video poll / sync press (5-min
   floor) and on load after a plugin update; daily otherwise. Unit-tested; ships with the next release.
0. #166 desktop own stream (nightly, 2026-12-16): desktop now asks VISIONOS for its HLS and plays it
   through requestUrl (virtualLoader `fetchUrl`); 360p pick caps the rungs. Needs a Mac check of the
   `stream:` log line (PR's Manual test).
0. Phone 360p link from VISIONOS first (2026-12-11, branch `claude/project-thread-1rl0lv`):
   ANDROID stopped offering a usable itag 18 ("YouTube offered no single-file format"), so most
   phone videos ended in YouTube's player. Untested on a device; needs one phone check.
0. #150 start blip (branch `claude/project-thread-u7q4md`): first Play waits up to 5 s for HD, hls.js
   starts at the resume position. Needs Isaiah's phone test (docs/V1-SCOPE-START-ONCE.md).
1. 0.2.2 is out and the store scan shows 0 warnings (Caution label gone). Remaining scan
   "Recommendations": `display`/`setDynamicTooltip`/`setWarning` (kept for Obsidian < 1.13,
   Isaiah's choice), `virtual-loader` `timeout`, and the Vault enumeration / Clipboard /
   localStorage behaviors.
2. Settings as native sub-pages + README rewrite (docs/V1-SCOPE-SETTINGS-PAGES.md) merged
   (#140, Isaiah device-tested). Store description: its own thread.
3. #141 OPML export (nightly build): rss button on Manage subscriptions + Settings > Subscriptions
   writes `YouTube for You subscriptions.opml` to the vault root (`src/opml.ts`). Needs Isaiah's
   on-device check (button look, opening the file in an RSS app on iOS).
4. Alerts tap-through (2026-12-04): ntfy `Click` header opens the video in the plugin
   (`obsidian://ytfree?url=…`) or the hub for several; addendum in docs/V1-SCOPE-NOTIFICATIONS.md.
   Isaiah uses ntfy.sh with Alerts, Format Text. Needs his iPhone tap test after merge.
4b. Description hashtags no longer become vault tags (docs/V1-SCOPE-NO-DESCRIPTION-TAGS.md, PR #159):
   new notes escape `#word`; one-off command fixes older notes. Needs Isaiah's iPhone check.
4c. Alerts: one sender + scheduled digest (docs/V1-SCOPE-ALERT-DIGEST.md, PR #153, merged
   2026-12-14). Needs Isaiah's Mac+iPhone test.
4d. Premieres (2026-12-06, docs/V1-SCOPE-PREMIERES.md, PR #157): hub cards say "Premieres <day>,
   <time>" and get their length after airing. Needs Isaiah's on-device check.
4e. Background audio on the phone (docs/V1-SCOPE-SEAMLESS-BACKGROUND.md, PR #155, Isaiah approved
   the lock screen play 2026-12-14): paused video keeps the lock screen, fullscreen-lock hardening,
   gap-free audio twin setting.
5. UI polish: Cinema design language picked (docs/V1-SCOPE-CINEMA-UI.md, includes #133). Building on
   `claude/project-thread-cb7hxd`: hub cards, pills, Preview done. Isaiah chose OUR player controls
   (2026-11-27) and the row under the video (2026-12-13, replaced the 12-06 top row); that is the only layout now, the
   spike switches are gone. Gestures: double-tap ±10s, hold 2×, swipe up full screen, swipe down PiP.
   Desktop hub one column vs grid: Isaiah undecided (one column is what's built).
   Phone hub fold (2026-12-02): the top block floats and slides; rules in `src/fold.ts`.
5a. Preview sideways on a phone (docs/V1-SCOPE-PREVIEW-LANDSCAPE.md): player left at full height,
   the rest on the right. Harness: `node scripts/preview-landscape-harness.mjs`.
6. In-plugin feedback / bug reports (docs/V1-SCOPE-FEEDBACK.md, PR #145): Isaiah said go
   2026-12-06; also in the player's HD menu. Nightly routine must skip `user-report` issues.
6a. #160 (nightly): Web Clipper template escapes description hashtags (`\#shorts`), as #159.
   Isaiah re-imports the template and clips one video to confirm.
6b. Update-available notice in the hub (docs/V1-SCOPE-UPDATE-NOTICE.md, PR #156): merged
   2026-12-14; needs Isaiah's on-device check that Update opens Obsidian's plugin page on iPhone and
   Mac. It can only be seen for real once a release newer than the installed one exists.
7. Then post-MVP backlog (label `post-mvp`): #125 manage-filter ×, #87 Batch 3, #86 Windows/Linux
   test, #118/#119 channel lists. Dependabot PRs #101/#113 after release.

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
  Anything that must float over a note goes on `document.body` (see #52, `liftPanel`).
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
  buffers. Without it the mid-play 360p→HD swap fetched the opening fragment first (longer
  pause) and, where a browser drops a pre-metadata seek, restarted near 0:00.
- `npm run build` fails on a broken styles.css (unclosed `{`, stray `}`, merge markers;
  `scripts/check-css.mjs`). The vault build merges several branches that each append to the end
  of styles.css; an interleaving merge once left 3 `{` open and the phone dropped every rule
  after them (2026-12-06). Rebuild the file from each branch's own copy, never by hand-merging.
