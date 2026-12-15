# v1 scope — send feedback, bug reports and ideas from inside the plugin

Gate required before build. Written 2026-12-02. **Approved by Isaiah 2026-12-06 ("Go"), with one addition: an entry in the player's ⋯ pop-out.** Built on PR #145.

**One sentence:** a "Send feedback" screen inside the plugin lets anyone write a
bug report, idea or comment, shows them exactly what extra info will be attached,
and opens a pre-filled GitHub issue with one tap.

## Today

There is no way in. The only trace of feedback is the *Debug log* setting
("Turn on only to report a bug"), which never says *where* to report. The store
listing links to the repo, but a user has to find it, find Issues, and guess
what to write. No issue template exists for users: the two templates in
`.github/ISSUE_TEMPLATE/` are Isaiah's own (Planned change, Rough idea) and
feed the nightly build routine.

## v1: what the user sees

Three ways to open the same screen:

1. **Command palette:** "Send feedback or report a bug".
2. **Settings:** a "Help and feedback" row at the bottom of the settings root
   (a sub-page on Obsidian 1.13+, a plain row on the older fallback).
3. **Hub menu:** "Send feedback" at the foot of the channel list (the hub has
   no ⋯ menu; this is the phone's drop-down menu and the desktop sidebar).
4. **Player ⋯ pop-out** (Isaiah, 2026-12-06): "Send feedback or report a
   bug…" under "All YouTube for You settings…". Opens on *Something's broken*.

The screen (an Obsidian modal, phone and desktop):

- **What kind?** Three big buttons: *Something's broken* · *I have an idea* ·
  *Other feedback*.
- **Tell us** — one text box. Placeholder changes with the kind
  (for a bug: "What did you do, what did you expect, what happened?").
- **Attach app info** — a toggle, on by default, with the exact text shown
  underneath in grey so nothing is hidden:
  - plugin version, Obsidian version, platform (iOS / Android / macOS /
    Windows / Linux, phone or tablet)
  - which player was in use last (our stream / YouTube player) and whether HD
    was on
  - the last playback error message, if one happened this session
  - **never:** video IDs, channel names, note titles, vault name, subscriptions
- **Open on GitHub** (primary button) — opens
  `github.com/BarkernotBob/obsidian-ytfree/issues/new?template=…` in the
  browser with the kind, text and app info already filled in. The user presses
  *Submit* there.
- **Copy instead** (secondary) — copies the same report to the clipboard, for
  people without a GitHub account to paste anywhere.

## v1: repo side

- Three new issue forms, all labeled `user-report` plus `bug` /
  `enhancement` / `question`: **Bug report**, **Idea**, **Feedback**. Their
  field ids match what the plugin pre-fills (GitHub issue forms accept
  `?template=bug.yml&what=…&info=…`). Template labels apply even for
  strangers, which plain `?labels=` does not.
- Isaiah's two templates are left exactly as they are (renaming them could
  break the nightly routine that reads them).
- **The nightly build routine must ignore `user-report` issues and anything
  not opened by BarkernotBob.** The repo is public: once there is a front
  door, a stranger's issue that looks like a Planned change could otherwise be
  built and merged unreviewed. I can't see that routine from here, so this is
  a must-check before release, not something the plugin can enforce.

## Why GitHub and not a backend

| | A — prefilled GitHub issue (+ copy) | B — our own form/endpoint | C — email link |
|---|---|---|---|
| Cost / upkeep | none | a server, spam filtering, a privacy policy | none |
| Store review | opening a URL is normal | network call to our server, gets scrutinised | fine |
| Needs an account | GitHub (or use Copy) | no | an email app |
| Where reports land | Issues, next to the code, triaged like everything else | somewhere new | Isaiah's inbox, with his address public |

**A.** No sign-in inside the plugin, no network calls of our own, no new
secrets. The cost: people without GitHub fall back to Copy, and some won't
bother. That is acceptable for v1; B is the upgrade if reports turn out to be
too few.

## Out of scope for v1

- Screenshots or screen recordings (GitHub's page accepts drag-and-drop
  images once it opens; we just say so in the placeholder).
- Attaching the debug log automatically (it can hold video IDs). The bug form
  says "turn on Debug log in Settings > Advanced and paste it here" instead.
- In-app replies, upvotes, a public roadmap.
- Crash auto-reporting.

## Limits to know

- URLs over ~8,000 characters get cut by browsers/GitHub. The link carries at
  most 6,000 characters of *encoded* text (an accented letter counts as six);
  the plugin says so if it cut anything. Copy is never cut.
- On iOS, `window.open` hands off to Safari; the user lands back in Obsidian
  with the swipe-back gesture. Same as any link today.

## Done when (doubles as the manual test)

1. Phone: command palette → "Send feedback or report a bug" opens the screen.
2. Pick *Something's broken*, type "test", leave App info on → **Open on
   GitHub** opens Safari on a new Bug report with the text and app info filled
   in and the `bug` + `user-report` labels shown. (Don't submit.)
3. Toggle App info off → the info block is gone from the GitHub page.
4. **Copy instead** → paste into a note: same text.
5. Settings → Help and feedback opens the same screen; hub menu → Send feedback and the player's ⋯ → Send feedback or report a bug… too.
6. Desktop: steps 1–2 open the default browser.
7. The grey "what's attached" preview never shows a video title, channel or note
   name.

## Addendum 2026-12-06 (Isaiah, after the first device test)

- **Tidier screen:** the three kinds are one row of icon tiles (Bug / Idea / Other); app info is
  one card with a switch in its header; buttons are full width.
- **No GitHub account:** Isaiah asked for a path that doesn't need one ("someone without GitHub
  will open this then close it immediately"). Built: **Send**, which posts to a Google Apps Script
  web app Isaiah owns (`docs/feedback-relay/`), which files the issue with a fine-grained token
  (Issues only, this repo only), capped at 20 an hour. The plugin shows Send only once
  `FEEDBACK_RELAY_URL` in `src/feedback.ts` is set; until then it is Open on GitHub + Copy.
  This replaces "Why GitHub and not a backend" above: a relay with no server to run.
