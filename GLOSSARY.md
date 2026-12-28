# GLOSSARY

Terms this repo uses, and the decisions behind them. A decision lands here the day it is made,
with who made it. Ticket detail stays in `issues/` and GitHub issues.

## Terms

- **Synced file** (`src/synced-file.ts`): a JSON file both devices write through a sync
  service. Merge on save, write back on read when the file is missing something, a
  device-local copy (`ytfree-sync-*` in app local storage), conflict copies merged then deleted.
- **Write-back**: a device re-saving because a read showed the file lost one of its decisions
  (a sync collision). Backs off from 15 s to 5 min if writes keep crossing.
- **Cleared** (`progress.json`): dated mark that a video's position was finished/reset, so the
  other device's older position cannot bring it back.
- **Drained** (`progress.json`): watch stamps already handed to `history.json` (#48), so a
  merge with an older copy cannot bring them back and restart the hand-over every save.

- **Hub**: the subscriptions screen. Chips: Inbox, In progress, Saved, Hidden, History, Everything.
- **Inbox**: hub items not yet opened, kept or hidden.
- **Saved** (chip; `kept` in code): hub items you opened or saved. Not the same as "has a note" (see 017).
- **Removed** (state `dismissed`, filter key `hidden` in code): a video removed from the hub. No
  list shows them; search for one to get it back. Does not affect search (Isaiah, 2026-11-13).
- **Hidden** (chip; filter `searchHidden`, list `searchRemovedVideos` in code): videos hidden from
  search with Hide. They still list in search as a text card (no picture) with Unhide (Isaiah,
  2026-11-12; [scope](docs/V1-SCOPE-HIDE-AND-REMOVE.md)). Replaced Settings → "Removed from search".
- **Search shows hub videos** (Isaiah, 2026-11-13): Inbox, Saved and removed videos all list in
  search; only repeats are dropped.
- **Feed poll**: the check of a subscribed channel's RSS feed, a rolling window of 15
  uploads by that channel only. Every channel, every 60 minutes, 5 at a time, stalest first;
  Sync now checks every channel too. A channel's first check after an import seeds its videos
  without sending a notification. Code: `src/feed-schedule.ts`.
- **Feed torture test** (GitHub #66, 2026-11-09, Isaiah's ask): `scripts/feed-torture.ts` on his Mac,
  home Wi-Fi. 3,710 feed requests (18 and 300 channels; 300 at once, 900 back to back, 1,800 over
  30 min, one feed ×100) with zero failures, no bot check, and video lookups fine after each. So
  the poll rounds and 120-feeds-an-hour ceiling built in #70 were removed, and the default poll
  went back to 60 min. One home IP on one day; a shared IP may differ.
- **Nothing before Play** (GitHub #66): opening a note or a preview sends no request on any device.
  The desktop shows a poster and resolves on Play, like the phone (Isaiah dropped "HD ready before
  Play", 2026-11-09). The badge reads "· HD on Play" until then; "finding HD…" only while a lookup runs.
- **First-run defaults** (GitHub #66): phone stream warm-up on note open off; auto-transcript stays
  on; most-replayed stays on (Isaiah, 2026-11-09). Existing installs keep their saved settings.
- **Account sync**: removed 2026-11-09 (GitHub #64). There is no YouTube sign-in; subscriptions
  come from adding a channel and the Google Takeout `subscriptions.csv` import.
- **Channel screen**: one channel's whole uploads catalogue via InnerTube `browse` with
  continuation, with a search box over it (045).
- **Collab video**: a video uploaded by channel A that lists subscribed channel B as a
  collaborator. Never in B's RSS feed or B's Videos tab; it is in your subscription feed
  (GitHub #2). Hub items from there carry `origin: "collab"`.

- **Stitched HD**: YouTube's separate picture and sound MP4 files, described as byte ranges in an
  HLS playlist built in memory from each file's `sidx` index, played by hls.js. Streaming, not a
  download (`src/adaptive.ts`).
- **Desktop fallback**: when yt-dlp is missing or fails, the desktop resolves the way the phone
  does (InnerTube `ANDROID`, 360p).
- **Quality badge**: the chip on the picture's top-left corner that says where HD has got to
  (`360p · finding HD…`, `480p · HD loading`, `1080p`). Fades once settled (`src/hd-status.ts`).
- **Start in HD**: the setting that holds playback until HD is ready and starts it on the top
  rung, with a 15s fallback to 360p.

## Decisions

### 2026-11-10 (Isaiah: #72 is MVP, "Live Preview links")

- Plain times in a video note are drawn as seek links in Live Preview too, by a CodeMirror mark
  (`src/live-timestamps.ts`); the note text is never rewritten. Frontmatter, code and markdown
  links are skipped. Same setting as Reading view's links.

### 2026-11-09 (Isaiah, hub sync between devices; docs/V1-SCOPE-SYNC.md)

- Cross-device sync bugs are MVP. Target: edits ≥10 s apart end identical on both devices
  (hub status, watch time); nothing removed comes back. Delivery speed is the sync service's.
- Fix approved: write back what the file is missing, device-local copy, conflict-copy merge,
  5 s hub refresh + refresh on foreground, same rules for `progress.json`; `history.json`
  (#48) to use the same `src/synced-file.ts`.
- Other sync tools (Obsidian Sync, Drive, Syncthing): same fix; hidden-folder gap is a README
  note for MVP, visible folder post-MVP (#75).

### 2026-11-09 (Isaiah, watch history and stats, #48)

- **History**: a hub chip listing every video you have watched, newest first, with one line
  `N videos · Xh Ym watched`. Searchable by title and channel. Never cleared automatically.
  Scope: `docs/V1-SCOPE-WATCH-HISTORY.md`.
- **Watched** = the In progress floor, `min(2 min, 10% of the video)` played.
- **Watch time** = real time spent playing: pauses excluded, 2× counts half.
- Two files: resume positions stay in `progress.json`; the watch stamps move to `history.json`.
- All existing watch stamps are imported; stats start at 0, no "since" label.
- Remove one video from a History card's ⋯ menu; Clear history in settings (confirm) wipes all.
- Breakdowns (week / day / channel) and export are post-MVP (#73).
- Claude's calls (2026-11-09, open to change): Preview counts toward History and watch time;
  only a note player moves `playedAt`, the stamp the note tidy reads, so previewing never makes a
  note trashable. Remove on a History card is the card's Remove button (no ⋯ menu exists). Each
  device names itself with a random id in `localStorage` (`ytfree-device-id`) for its watch-time
  counter.

### 2026-11-09 (store compliance, #61; Claude's calls, open to change)

- License is MIT (package.json said ISC; Obsidian needs a LICENSE file, and MIT is the common
  choice in its directory).
- `minAppVersion` 1.6.6: `FileManager.trashFile` needs it. Obsidian's lint fails below that. Raised to 1.8.7 on 2026-11-10: see below.
- TypeScript is pinned to 5.9: typescript-eslint, which Obsidian's lint runs on, does not
  support TypeScript 7.
- Plugin logging is `console.debug` (Obsidian's rules allow only debug, warn and error), so the
  debug switch's lines show at the console's Verbose level.
- Regexes avoid lookbehind (iOS before 16.4 cannot parse it); a capture group stands in.
- Release tags are bare `x.y.z`; the old `v0.1.0` tag stays as history.

### 2026-11-07 (Isaiah, answering the #49/#50 scope)

- The **Kept** chip is now **Saved**, to match the Save button.
- **In progress** keeps a started video you removed from the hub while its note exists, and also
  shows started video notes the hub never had (older notes, Web Clipper). On those cards Remove
  says **Delete**, asks once, and moves the note to Obsidian's trash.

### 2026-11-04 (Isaiah asked; defaults picked by Claude, open to change)

- Per-video quality: a Quality row (HD / 360p) in the player's ⋯ pop-out overrides the HD
  setting for that video only. It never writes the setting and is kept until Obsidian quits,
  like the pop-out's other controls. Picking a rung (720p, 480p) stays with GitHub #15.

### 2026-11-06 (Isaiah)

- **Phone HD, part 2:** test YouTube's own embedded player (hosted page on GitHub Pages, opened
  from the Quality row on the phone) rather than HD through the Mac. Ads and YouTube's controls
  are the known costs; to be judged on the iPhone.

### 2026-11-04 (measured; Claude's call, open to change)

- **Phone HD (#25), part 1:** the phone asks IOS first and plays its HLS manifest with iOS's own
  player, never hls.js (googlevideo sends no CORS header). Measured 2026-11-04: that manifest
  exists on 1 of 5 videos and serves the whole video. PO token / BotGuard generation is out:
  Claude's safety check blocks it as bot-check circumvention. Part 2 (HD through the Mac on the
  home network) waits on Isaiah. Scope: `docs/V1-SCOPE-PHONE-HD.md`.

- Desktop HD comes from yt-dlp's files when InnerTube's stop serving after about a minute
  (`ytDlpFormats` + `resolveHdFromYtDlp`), stitched and streamed the same way. InnerTube is
  still tried first. Phone HD on most videos is GitHub #25.

### 2026-10-22 (Isaiah asked; defaults picked by Claude, open to change)

- HD progress is shown as stages and the rung playing, not a percentage: the HD resolve is a
  few network calls with no meaningful percentage. Plus a buffered-ahead band on the progress line.
- "Start in HD" is a setting, off by default, under the HD switch on each device. It waits at
  most 15s (`HD_WAIT_MS`), then plays 360p and sharpens later as before.
- With "Start in HD" on, a jump still drops to the lowest rung for its first chunk (Isaiah's
  rule of 2026-10-15 stands).

### 2026-10-22 (Isaiah reported; fix picked by Claude, open to change)

- **HD stutter at ~55 s and slow jumps**: treated as YouTube refusing a stream URL past its
  opening. The resolve now reads 1 KB past 90 s before trusting a pair, a refused segment
  mid-play is re-linked from a fresh client answer instead of failing to 360p, and stitched
  streams retry briefly. Scope: `docs/V1-SCOPE-HD-STUTTER-AND-SEEK.md`.
- **Re-link** (term): swapping a stitched stream's googlevideo links for fresh ones for the same
  files (same itag), keeping every byte offset (`relinkingFetch` in `src/adaptive.ts`).

### 2026-11-04 (Isaiah)

- **Keep playing on the phone**: leaving fullscreen, the collapse button, leaving Obsidian and
  locking the phone do not pause the video. Reverses the old "collapse pauses" rule. Whether iOS
  allows the background resume is unmeasured; see
  [docs/V1-SCOPE-KEEP-PLAYING.md](docs/V1-SCOPE-KEEP-PLAYING.md).
- **Locking in fullscreen** (2026-11-25): the video keeps playing too. The player leaves the
  phone's fullscreen when the app goes to the background and resumes inline, so coming back
  finds it in the note, not fullscreen (iOS needs a tap to re-enter). MVP.

### 2026-11-07 (Isaiah)

- **Background pause stays resumable**: a video paused from the lock screen or AirPods stays ready
  to play for up to an hour (a silent loop keeps iOS from suspending Obsidian).
- **Now playing button, not auto-jump**: the lock-screen tile can't be told apart from the app
  switcher, so instead of jumping on return, a "▶ title" pill (phone) / status-bar item (desktop)
  takes you to the playing note. Isaiah's call.
- **No Now playing pill on the phone** (2026-11-07, #51): Isaiah saw it as a stray "video is playing"
  label and asked for it gone. The desktop status-bar item and the "Go to the playing video" command stay.
- **Properties re-collapse when Obsidian rebuilds them** (#51): collapsed once per table, not once per note.

### 2026-11-09 (Isaiah)

- **No YouTube sign-in (GitHub #64)**, for the Obsidian store MVP: the sign-in window, cookie
  file, account sync (subscriptions, Watch Later, history, collabs) and the "Try signed in"
  bot-check button are gone. No cookies reach yt-dlp or any request. The first load after the
  update deletes the old cookie file and the `persist:ytfree-account` partition and drops the
  `account*` settings. Old "watched" marks no longer hide hub items. The channel screen's
  Subscribe button (it relied on account sync) is gone until in-app subscribe (GitHub #65).

### 2026-10-19 (Isaiah)

- **Where a YouTube link lands**: the video's note if one exists, else its Preview. No setting,
  no `open=`, and a link never makes a note. Replaces the 2026-10-17 setting below and the
  separate *Preview YouTube URL from clipboard* command.
- **A followed link never auto-plays**: its timestamp is cued paused, in the note or the Preview.

### 2026-10-17 (Isaiah)

- **Paste to Preview (GitHub #10, #11)**: scope approved by answering its question. Links
  clicked inside a note open in Preview too: one setting, *YouTube links open in*, Preview by
  default, covers every route. `obsidian://ytfree?url=…&open=note|preview` overrides it per link.
  Decided while building: *Open YouTube URL from clipboard* still opens the note, and the new
  *Preview YouTube URL from clipboard* opens the Preview.

### 2026-11-04 (Isaiah asked; recommendations by Claude, approved by Isaiah 2026-11-07)

- Request volume to YouTube is a design constraint: one answer per video, one identity per
  device, cached, and stop after a bot check. No token generation, identity cycling or IP
  rotation. Research: docs/RESEARCH-YOUTUBE-REQUESTS.md, backlog #31–#39.
- **Bot check** (term): YouTube's "Sign in to confirm you're not a bot" (yt-dlp) or
  `LOGIN_REQUIRED` (InnerTube), refusing signed-out requests from a flagged IP.
- **Request savings** (#66, 2026-11-09): Smart Speed reads captions from Play's `yt-dlp -J` and
  shares the caption file with the transcript; desktop HD starts in 2 reads (index from the head,
  no 90 s check on yt-dlp files); no Shorts check for a video known to run over 3 min;
  most-replayed is filled on Play, and "none" is remembered on the device (`ytfree-no-heatmap`).
- **Bot-check pause** (Isaiah, 2026-11-09, #66): replaces the fixed 45 minutes. Automatic work
  (polls, backfills, HD lookups) stops until a request goes through. Only a Play retries our
  stream, the first Play after 1 min, then 5, 10, 30 min, 1 h, 2 h, then every 6 h. Nothing
  retries on a timer. A Play between retries sends nothing (YouTube's player once #43 lands).
- 2026-11-07: Isaiah agreed with all nine recommendations. #16 (InnerTube before yt-dlp) is
  closed as replaced by #32 (one `yt-dlp -J` per video). Scope: docs/V1-SCOPE-REQUEST-BUDGET.md.

### 2026-10-14 (Isaiah)

- **Preview (GitHub #8)**: fullscreen on the phone, not a card. Decided while building: the
  phone only; the tablet and desktop sheets are unchanged.
- **Preview, after the first phone test (GitHub #8)**: nothing tappable in the status bar;
  the Description and Transcript headers sit side by side under the player; while one is open
  the title, facts and the four buttons are hidden and the region takes the rest. Upright phone
  only; landscape unchanged.
- **Preview, after the third phone test (GitHub #8)**: the picture starts right at the safe
  area (the 59pt floor is gone); the close ✕ is on the picture's top-right corner, drawn by the
  plugin, and Obsidian's own close is hidden on a phone; an open header goes full width and the
  other one is hidden, both go back to half width when it is shut. Cause of three failed ✕ fixes:
  Obsidian renamed its close button from `.modal-close-button` (1.10) to `.modal-header-button`
  (1.14), so the CSS never matched. Verify phone layout against current Obsidian's app.css.
- **Fullscreen before the stream resolves (GitHub #9)**: it waits; a press does not go
  fullscreen until there is media, and the delay is acceptable. Replaces 038's "a cold press
  goes to the in-app fullscreen". Decided while building: the button is dimmed while it would
  wait, and a press on a player nobody started begins loading it without playing.
- **Paste to Preview (GitHub #10, #11)**: wanted, on phone and desktop. Scope written, not yet
  approved.

### 2026-10-15 (Isaiah asked; defaults picked by Claude, open to change)

- Desktop plays without yt-dlp by falling back to the phone's path; Download and Smart Speed
  still need yt-dlp.
- HD comes from stitched HD first, yt-dlp's HLS second. Cap 1080p, H.264 only. After Isaiah's
  first test: a ladder from 240p up, a jump lands low and climbs back, original-language audio
  only, and a broken HD stream drops to 360p rather than retrying. On by default on desktop; opt-in on the phone ("HD on this phone", iOS 17.1+).

### 2026-10-13 (Isaiah)

- **Manual tests**: every ticket built up to 046 is treated as passing. Status lines say so.
- **Watch Later (018)**: parked. Do not build or re-ask until Isaiah raises it.
- **Channel screen (045)**: the v1 scope in `docs/V1-SCOPE-CHANNEL-SCREEN.md` is approved as written.
- **Collab videos (GitHub #2)**:
  1. They should reach the hub without subscribing to the uploader.
  2. First chosen: check each subscribed channel's Videos tab. **Reversed the same day** after
     measuring: a channel's Videos tab does not list collabs it is on (Ward on Words' tab omits
     the RBN collab), and it cost about 1 MB per channel per check. Isaiah then chose the
     signed-in **subscription feed** during account sync, which does list it (145th of 800).
  3. Any video in that feed from a channel the hub doesn't poll gets in (origin `collab`),
     except channels removed in the hub or unsubscribed on YouTube, and deleted videos.
  4. The card names the uploader (what the feed reports). Collabs follow the same expiry setting as feed
     items (off by default), counted from when they arrived: the flat listing has no date.
- **Web Clipper (049)**: still in use. The template blockquotes the description, so a clipped
  note can never be broken by a fence, heading, quote or `[[` in it. The look changes (indented,
  quoted); readability alone is kept.
- **Search blocklist (047)**, decided while building: Remove on a search result lasts and syncs;
  removed videos also stay off channel screens; Hide channel filters search only; subscribing
  un-hides. Bounds 500 videos / 200 channels; undos kept 30 days. Newest decision per ID wins.
- **Backfill (048)**, decided while building: horizon is the expiry setting, or 30 days when
  expiry is off; at most 5 Videos-tab pages per gap; publish date from the player, never guessed.
- **YouTube links open in Obsidian (GitHub #3)**: wanted. Scoped in `docs/V1-SCOPE-URL-HANDOFF.md`
  and built. Decided while building: an existing note wins, including a Web Clipper note found
  by its `url` / `media_link` frontmatter; links in notes are intercepted by default (one
  setting); video links only, so a channel link still goes to the browser.
- **Handoff** (term): `obsidian://ytfree?url=…`, the door every outside router uses.

- **Halfway thumbnails** (2026-11-07): cards and the phone poster show YouTube's own halfway
  still (`hq2.jpg`), as HackerTube does, falling back to the uploaded thumbnail when it is
  missing. Shorts keep the uploaded picture. No setting. Scope:
  `docs/V1-SCOPE-MIDFRAME-THUMBNAILS.md`.

- `obsidian://ytfree?view=subscriptions|search` opens the hub; bare `obsidian://ytfree` opens the hub; `url=` wins over `view=` (2026-10-21).

- Phone ⋯ menu (#52): moves to `document.body` while open, sits at Obsidian's menu layer, avoids safe areas, scrolls when taller than the room (2026-11-07).

- **MVP** (Isaiah, 2026-11-09): the minimum to list YT Free in Obsidian's community directory.
  Labels `mvp` / `post-mvp`. Scope: `docs/V1-SCOPE-MVP.md`.
- **Store build** (Isaiah, 2026-11-09): ad-free, same as Isaiah's own. Ads were only meant to
  help acceptance, and Obsidian doesn't require them. Own stream first, YouTube's embedded player
  as fallback (#43). No separate local build for now (#60 post-MVP).

- **Playback tiers** (Isaiah, 2026-11-09): yt-dlp (desktop, if installed) → our own stream →
  YouTube's embedded player. After a bot check, straight to the embed.
- **Tier failure** (2026-11-10, #43 part 1): a tier fails for a video when it cannot resolve a
  link or its 360p link will not play before expiry; that video skips the tier for 30 minutes.
  Users are never told to install or update yt-dlp (Isaiah, 2026-11-10: "a user should never have
  to update YT DLP themselves").
  2026-11-25 (#121, Claude's call): our own stream, the last tier, fails only on its second dead
  link (the first gets a fresh link) or after a network blip retried once; yt-dlp still fails at once.
- **YouTube's player as last tier** (#43, approved 2026-11-10): when every stream tier failed for
  a video, or on a bot check, YouTube's player replaces ours in place (hosted page, GitHub Pages),
  with "Try our stream again". Desktop never offers it as a menu choice.
- **No sign-in** (Isaiah, 2026-11-09): YouTube cookies never reach the plugin; subscriptions by
  manual add or Takeout CSV (#64, #65).
- **Subscribe in YT Free** (GitHub #65; details Claude's calls, open to change): adds the channel
  to the hub's list only, nothing sent to YouTube; videos arrive on the next feed check (no extra
  poll). On the channel screen the button turns into a greyed "Subscribed" of the same width;
  there is no unsubscribe there yet (superseded 2026-11-12: see Managing subscriptions). A search card's ⋯ menu offers "Subscribe in YT Free" above
  "Hide this channel", and shows a greyed "Subscribed in YT Free" for a followed channel.

### Earlier

- `PROGRESS_TTL_DAYS` stays 365 (2026-09-02).
- In progress floor is `min(0.1 × duration, 120s)`, backed by `progress.json` (2026-08-06).
- Subscribe opens the channel in the external browser; no authenticated writes (2026-08-06). Removed 2026-11-09 with sign-in (#64).

### 2026-11-10 (hardening review; Claude's calls, open to change)

- `minAppVersion` is 1.8.7: `App.loadLocalStorage`, which `onload` calls, is public from that
  version ([V1-SCOPE-HARDENING](docs/V1-SCOPE-HARDENING.md), H1).
- TypeScript runs with `strict`, `noUnusedLocals` and `noUnusedParameters`. The code already
  passed `strict`; the switch keeps it that way.
- On Windows the plugin never rewrites the PATH it gives yt-dlp, and yt-dlp and ffmpeg are also
  looked for by bare name, last. Not tested on a Windows machine.

### 2026-11-12 (search, #46; Isaiah)

- **Search shows one list.** No "Related to your search" heading. Only YouTube's first results
  section (the one it sorts and filters) is kept; the sections after it are dropped.
- **A new search reads two pages at once** (about 27 results, 2 requests). "More results" reads
  one page. Picked over merging the later sections on plain searches.
- **One recording run of 6 searches** from the Mac is allowed to confirm the filters, once.

### 2026-11-11 (Notes button, replaces 2026-11-10)

- **Notes button folds the video only while the keyboard is up** (phone). Putting the keyboard
  away brings the video back. On desktop, Notes never hides the video.
- **Notes button cursor** goes to the first empty line after the last text in Notes, adding a
  new line directly under the last text if there is none. Notes runs to the Description / Most
  replayed / Transcript heading. Replaces "back to where I last typed". Notes has no second-tap toggle.
- **Any other YT Free button** pressed while typing closes the keyboard and shows the video.

### 2026-11-10 (name)

- **Display name is "YouTube for You"** (Isaiah, 2026-11-10). Only the name people see changed:
  manifest `name`, README, in-app text. Kept on purpose: plugin id `ytfree`, repo name, CSS
  classes, the `obsidian://ytfree` link, the default download folder `~/Movies/YT Free` (moving it
  would orphan existing downloads) and the "YT Free video" template name. Capitalised "YouTube" to
  match the trademark. Risk accepted by Isaiah: YouTube's branding guidelines ban "YouTube" in an
  app's name; 16 community plugins already carry it (2026-11-10).

### 2026-11-10 (one-tap YouTube player toggle, Isaiah)

- MVP. A YouTube button on the phone's control bar, first on the right, swaps between our player
  and YouTube's in one tap, keeping the second, speed and playing/paused. Phone, and desktop only
  when yt-dlp is missing (18:21: with yt-dlp the desktop gets HD from it). It replaces "Back to our player" and the Quality menu's "YouTube player (HD)"
  ([V1-SCOPE-YOUTUBE-TOGGLE](docs/V1-SCOPE-YOUTUBE-TOGGLE.md)).
- If iOS won't start YouTube's player with sound from our button, a tap on its play button is
  acceptable only once a fix is shown impossible; a muted start is not wanted.
- No pin button on the player's control bar (Isaiah, 2026-11-10): the collapse arrow is enough,
  and the room goes to the YouTube button. The pinned player is still on/off from the command
  palette and the settings tab.
- iPhone: YouTube's player can't be started from our button (measured 2026-11-11, even muted),
  so the first switch per video needs one tap on its play button; after that its frame is kept
  loaded behind ours so later switches start by themselves. Pages serves `gh-pages`, not `docs/`.

### 2026-11-10 (store defaults and helpers; Isaiah)

- **New installs start with the note tidy off and Smart Speed off.** An install that already
  has a `data.json` keeps what it was running with (`sanitizeSettings` in `src/settings.ts`).
- **Desktop helpers:** yt-dlp and ffmpeg. Hidden, not removed: nobody is asked to install
  anything, their settings sit in a folded section, and the instructions are in
  `docs/DESKTOP-HELPERS.md`. No Notice says yt-dlp is missing. Removing them is revisited
  after launch.
- **Pop-out windows** (a note dragged to its own desktop window) are not supported in the MVP.
- **Settings search** (Obsidian 1.13+) is MVP: the tab is data in `src/settings-tab.ts`,
  drawn by `getSettingDefinitions()` on 1.13+ and by `display()` before it.
- Lint warnings do not block a store release; only errors do
  ([V1-SCOPE-HARDENING](docs/V1-SCOPE-HARDENING.md), section 3).

### 2026-11-11 (hardening Batch 2; Claude's calls, open to change)

- `tools/` is now `scripts/`: Obsidian's scanner skips a folder with that name, so developer
  scripts stop counting against the plugin's scorecard.
- Releases carry build provenance, and Dependabot opens one grouped update a month per
  ecosystem. TypeScript stays pinned.
- The plugin's four data files are read together at load, not in sequence.

### 2026-11-12 (open at top, Isaiah)

- **Preview opens with neither Description nor Transcript open**, phone and desktop. A missing
  transcript no longer opens the Description.
- **A video note opens at its top with no keyboard**, every time it is opened into a pane, new
  note included (Watch no longer puts the cursor in Notes). The Notes button is the way into
  writing. Returning to a tab where the note is already open does not move it (Claude's call).
  [Scope](docs/V1-SCOPE-OPEN-AT-TOP.md).

### 2026-11-12 (hub button, MVP)

- **Hub button** (grid icon) first on the left of every player bar, video notes and Preview.
  In a note it brings the hub tab forward, the note stays open and **keeps playing**. In Preview it
  closes the sheet like its close button (stops unless in PiP), then shows the hub.
- **Bar spacing is equal** between every pair of controls (Isaiah). On a phone the hub button sits
  at the left end of the transport row, because the side row has no room for a ninth button.

## Managing subscriptions (Isaiah, 2026-11-12; [scope](docs/V1-SCOPE-MANAGE-SUBSCRIPTIONS.md))

- **Unsubscribe**, never "remove": an edit-mode − in the sidebar read as removing a sidebar row
  (Isaiah). The hub menu's list is "Subscriptions · N" with **Manage**, which opens the Manage
  subscriptions screen: Add channel, a filter, and a red **Unsubscribe** per channel.
- Unsubscribe acts at once with **Undo** (row in place on Manage, a Notice elsewhere). New and
  Hidden videos of the channel leave the hub; Saved videos, notes and watch history stay.
- **Subscribed ✓** on the channel screen, a note's channel row and a search card's ⋯ is a button:
  tapping it unsubscribes. Long-press (right-click on desktop) a channel in the hub menu also
  offers Unsubscribe.
- A **note's channel row** sits always visible under the player controls (not hidden in ⋯,
  Isaiah): channel name, "See all their videos ›", Subscribe. New notes carry `channel_id`.
- **Adding by channel search** is post-MVP (#108). Add channel opens the paste-a-link + Takeout
  dialog until then.

### 2026-11-14 (channel paging, Preview → channel; [scope](docs/V1-SCOPE-CHANNEL-PAGING.md))

- Preview's channel name is always a link when there is a name; a missing channel id is looked up
  on the tap. MVP.
- A channel's "More videos" ends only with no token, or after 2 pages in a row with nothing new.
  The end of the list says YouTube's header count also counts Shorts and live streams. MVP.
- Even-numbered batches and auto-load at the bottom: post-MVP (Isaiah), issue #118, after #104.

### 2026-11-26 (first store release, Isaiah)

- **0.2.0 is the first store release** ("Ship it", Isaiah). `versions.json` starts fresh at 0.2.0:
  the old `v0.1.0` release has a `v` tag Obsidian ignores, so listing it would send older apps to a
  release that does not exist.
- The README says the plugin is not affiliated with YouTube or Google, and that YouTube's embedded
  player (the fallback) can show YouTube's own ads.
- The Manage subscriptions filter ships without a × clear button (#125, post-MVP).

### 2026-11-26 (store Caution label, Isaiah)

- **0.2.2 drops everything the store scan warns about**, including yt-dlp and ffmpeg ("I understand
  we will lose dlp, smart speed, and all the associated items and I accept that"). Goal: no Caution
  label on the listing. Gone: offline downloads, yt-dlp playback, ffmpeg Smart Speed (caption
  Smart Speed stays), Dock badge, Shorts redirect probe, Node HD range reader (desktop HD uses
  `requestUrl` like the phone), the old sign-in cookie-file clean-up.
- The plugin uses no Node module at all; `esbuild.config.mjs` fails the build if main.js
  requires one.
- If 0.2.2 clears the label, a separate desktop-only companion plugin can bring the helpers back.
  If it does not, the cause is something else and the companion is not the fix.
- Not changed: the 7 deprecation notes ("Other", not warnings) need minAppVersion 1.13.
- Quick controls show only what works without ffmpeg (Isaiah): "Skip music too" and "Pause speed"
  are gone from the pop-out and settings; Smart Speed, Shortest pause and Word protection stay.
- The switch to YouTube's player shows an **HD** icon, not the YouTube badge (Isaiah).

### 2026-11-26 (settings and README cleanup, Isaiah)

- **Settings are native sub-pages on Obsidian 1.13+** (Playback, Notes, Transcripts,
  Subscriptions, Alerts, Links, Advanced), with today's flat list kept for older Obsidian
  (Isaiah chose "native pages + old fallback" over a custom tab bar and over requiring 1.13).
  1.13's settings API has no tabs; a custom tab bar would need the deprecated `display()`.
  Because of the fallback, `display()` and `setDynamicTooltip` (legacy path only) stay.
- Every label and description was rewritten in plain words, one or two sentences
  (docs/V1-SCOPE-SETTINGS-PAGES.md has the old → new names). Mockup:
  https://claude.ai/artifact/P7ZbnBZCNmah8TAi7JPk3A
- Dead stored settings removed: yt-dlp path, ffmpeg path, download folder, two ffmpeg loudness
  dials. Old `data.json` keys are kept unread.
- The store description is decided in its own thread ("Grill the store description").

### 2026-11-26 (design language, Isaiah)

- **The app's design language is "Cinema"** (option B of three mockups): big 16:9 pictures, an
  always-dark stage, pill controls. Scope:
  docs/V1-SCOPE-CINEMA-UI.md. Priority 2, after the description and settings cleanup.
- **Video titles are always shown whole**, never cut with an ellipsis (Isaiah).
- **Back / Play / Forward sit on the picture, Play at its exact centre; every other control stays
  in an always-visible strip under the video** (Isaiah). Notes, Description, Transcript and card
  actions stay. One spacing scale (4/8/12/16/24/32).
- Small button rows (section buttons, card actions) are **icon over label, no outline** (Isaiah).
  Speed pill is fixed width and centred between three tools a side; Fullscreen sits on the picture.
- #133 (desktop Preview, video on the right) is built as part of it.

### 2026-11-29 (store description, Isaiah)

- **Store short description, final (Isaiah, as entered on the community.obsidian.md dashboard):**
  "Videos from followed channels land in your Obsidian feed. The player opens on mobile or desktop
  with auto-timestamped notes and transcripts. No ads, no recommendations, just YouTube for You."
  (190 characters; same text in `manifest.json` `description`.)
- Store limits: short description 200 characters, long description 1,000. The listing's text is
  edited on the developer dashboard; a release does not update it.
- It leads with the anti-algorithm pitch. "Obsidian feed" is on purpose, so nobody mistakes it for
  YouTube's feed (Isaiah: "I want to be clear up front this is within obsidian"). The ad wording
  is Isaiah's. "Auto-timestamped" is accurate: *Timestamp every new line* is on by default.

### 2026-12-02 (Preview sideways on a phone; Isaiah's report, Claude's layout call)

- **Phone landscape Preview = player left, everything else right.** Isaiah reported the sideways
  Preview as "impossible to see and use" (166 x 94 pt picture, overlapping controls). The player
  takes the left column at full height (smaller of 58% of the width and 16:9 of the free height);
  title, facts, the four buttons and the tabs are on the right. Reading a tab hides the title,
  facts and buttons, as upright. Claude's call, open to change after Isaiah's phone test.

### 2026-12-04 (new-video alerts, Isaiah)

- New-video phone alerts use the **built-in Alerts page** (webhook to ntfy.sh, Format Text), not a
  24/7 server poller. Accepted limit: alerts only fire when Obsidian is open somewhere and polls.
- Tapping an alert opens the video **in the plugin** (ad-free) via `obsidian://ytfree?url=…`;
  several videos or the test open the subscriptions hub.

### 2026-12-04 (video start blip, #150; [scope](docs/V1-SCOPE-START-ONCE.md))

- **Start once**: with HD wanted, the first Play waits up to 5 s for HD and starts once instead of
  starting 360p and swapping mid-play. HD later than that still swaps in (Claude's call; the wait
  length is open to Isaiah's pick).
- The pop back after a swap is fixed by `startPosition` at the resume point (#152, merged).

### 2026-12-06 (send feedback, Isaiah; [scope](docs/V1-SCOPE-FEEDBACK.md))

- **Users send feedback from inside the plugin** ("Go", Isaiah): a Send feedback screen opens a
  pre-filled GitHub issue (Bug report / Idea / Feedback forms, label `user-report`), or copies the
  report. No backend, no sign-in. Reached from the command palette, Settings → Help and feedback,
  the hub menu, and **the player's ⋯ pop-out** (Isaiah's addition).

### 2026-12-14 (phone videos falling back to YouTube's player; Isaiah's report)

- **Phone 360p comes from the VISIONOS client first, then ANDROID, then IOS HLS.** Isaiah's iPhone
  showed "YouTube offered no single-file format" on most videos: ANDROID no longer hands out a
  usable itag 18. VISIONOS is yt-dlp's current default for clients that run no player script and
  needs no PO token per yt-dlp. A bot check or age gate still ends the walk at once. No PO-token
  generation.

### 2026-12-06 (update notice, Isaiah asked; details Claude's call, open to change)

- **The hub says when a newer version is out** ("for people who leave auto update off"). One line
  above the list, Update opens `obsidian://show-plugin?id=ytfree` (Obsidian's own updater), × hides
  it until the next version. Scope: docs/V1-SCOPE-UPDATE-NOTICE.md.
- Source = the latest GitHub release's `manifest.json`, device-local storage.
  **When (2026-12-16, Isaiah, GitHub #177):** "every check for new videos to also check for an
  update" — each new-video poll and sync press, at most once per 5 minutes; also on load when the
  installed version changed; else once a day.
  **On by default** (Settings → Advanced), disclosed in the README. The plugin never installs
  anything itself (Obsidian policy forbids self-updating).
### 2026-12-06 (description hashtags, Isaiah)

- Nothing in a video's YouTube description becomes a vault tag. New notes escape `#word` as
  `\#word`; older notes are fixed by the *Stop description hashtags being tags in all video notes*
  command, which only touches the description section (docs/V1-SCOPE-NO-DESCRIPTION-TAGS.md).
### 2026-12-06 (alert duplicates and schedule, Isaiah)

- **One device sends alerts**, picked on Alerts > *Send alerts from* (synced; any user, any device).
  Fixes duplicate alerts from Mac + iPhone both sending.
- **When to send**: Right away, Every hour, Every 4 hours, Once a day at an hour. A scheduled
  send checks every channel first, then one alert listing every new video (about 40 lines, then
  "+N more in the hub"; ntfy caps a body at 4,096 bytes). Scope: docs/V1-SCOPE-ALERT-DIGEST.md.
### 2026-12-06 (premieres, Isaiah)

- A scheduled premiere shows on its hub card before you open it: badge "Premiere", line
  "Premieres <day>, <time>" (local time). After it airs the card shows its length and ages from
  the premiere time. Length is re-asked only after the start time (then hourly while live), inside
  the existing duration budget. Pre-fix videos stuck with no length get one more ask.
### 2026-12-06 (background audio on the phone, Isaiah)

- Paused video: the lock-screen card must be **accurate** (shows paused, clock still). Isaiah chose
  this over headphone resume much later, so no silent loop plays for a paused video.
- Fullscreen then lock must keep playing (regression of #123).
- The short stutter on leaving the app happens with no pause event (inside iOS's video pipeline);
  an audio-only test decides whether the "audio twin" is worth building.
### 2026-12-27 (bot check on both devices, Isaiah's report; details Claude's call, open to change)

- **A Play that ends in a bot check pauses requests, whichever client met it**, and only a stream
  ends the pause. Before, a refusal from VISIONOS or ANDROID_VR never paused anything.
- **YouTube's player is taken down when it is bot-checked too** and left alone for an hour. The
  card in its place has *Try our player now* (once a minute) and *Open in YouTube*. Changes "after a
  bot check, straight to the embed" (2026-11-09): still the first stop, no longer the last.
- Strategy: docs/STRATEGY-PLAYBACK.md (a proposal; steps 1 to 4 wait on Isaiah).
