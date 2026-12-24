# V1 scope: ground-up redesign ("Listings and the moment rail")

Isaiah, 2026-12-24: "Don't build on the cinema look. Feel free to redesign from the ground up."
Mockup: https://claude.ai/artifact/8xLZxL7XmdsCa5Boqp3DoM (phone hub, phone video note, desktop
hub + Preview in a light theme). **Status: proposal. Nothing is built until Isaiah picks.**

## What the plugin is for (the brief the design answers)

A private, ad-free subscriptions reader that lives in a notes vault. Three jobs, in order of how
often they happen: (1) clear the day's new uploads in seconds, (2) watch, (3) mark moments into a
note. YouTube's own app is built for job 2 and browsing; this plugin's reason to exist is 1 and 3,
so the design is built around them instead of copying YouTube's look.

## The idea

1. **The hub is a set of listings, not a wall of thumbnails.** Videos are grouped by day (Today,
   Yesterday, weekday names, then dates), each row led by its upload time in a narrow gutter, the
   way a TV guide or a mail inbox reads. A small picture (120 px phone, 168 px desktop), then the
   whole title (never clipped) and the channel. About four videos to a phone screen.
2. **Save and Clear sit under the picture**, so they are at the same height on every row whatever
   the title's length (Isaiah's triage rule, kept). Tapping the row opens Preview; Watch is in
   Preview. Swipe right = Save, swipe left = Clear on the phone (with the existing undo).
3. **The moment rail** is the one bold element. The seek bar shows a yellow tick for every
   timestamp in the note; tap a tick to jump. A yellow **Mark** button beside the transport stamps
   the current time into the note and puts the cursor after it. Yellow is used for marks and
   nothing else, so it always means "a moment you kept".
4. **Notes first under the video.** Tabs are Notes, Transcript, About (description + details),
   with Inbox at the far right. The note shows the whole title at the top, then the note text with
   timestamps in a gutter that lines up with the hub's time gutter.
5. **Theme first.** Outside the video, every colour is an Obsidian variable, so light, dark and
   community themes all work. The video area is black in every theme. Fonts are the theme's.

## Tokens

| Token | Value | Use |
|---|---|---|
| Ground | `--background-primary` | everything outside the video |
| Raised | `--background-secondary` / `--background-modifier-hover` | secondary pill buttons |
| Text | `--text-normal`, `--text-muted` | titles, channel, times |
| Accent | `--interactive-accent` | progress fill, the primary button only |
| Mark | `#f2c94c` (text on it `#1a1400`) | marks: rail ticks, Mark button, timestamps in the note |
| Stage | `#000` | the video and its controls |

Type: theme interface font with tabular numbers for times; titles 15/20 semibold in lists, 20/26
bold over a note, 22/28 bold in desktop Preview. Pills: 32 to 36 px tall, selected = filled with
the text colour. Spacing: 4, 8, 12, 16, 24, 32.

## In v1

- Hub (phone + desktop): day groups with sticky day headers, time gutter, small picture, whole
  title, channel; Save / Clear under the picture; Inbox, Saved, Watching (= In progress), then
  More (phone) or History, Hidden, Everything (desktop). Count under the title ("12 new from 9
  channels, checked 6:52 PM"). Phone swipe actions.
- Desktop: hub list left (560 px), Preview right in the same pane, so clicking a row previews it
  without a sheet. This answers the open "one column or grid" question with neither.
- Player row: Hide video, speed | Back 10, Play/Pause (round, white), Forward 10 | Mark. Share and
  Options move into a ⋯ on the picture's top-right (with PiP). HD stays a switch in Options.
- Moment rail on the seek bar in notes; Mark button (uses the existing stamp format and insert
  logic: `stampInsertOffset`).
- Tabs: Notes, Transcript, About, Inbox. Renaming "Description" to "About" and folding the details
  card into it.
- Search and channel screens reuse the listing row (no day groups in search: by relevance).

## Not in v1

- Settings (Obsidian draws them).
- Real channel avatars (#139).
- Ticks for marks in other notes that point at the same video.
- Bundled fonts.

## Risks

| Risk | Answer |
|---|---|
| Smaller pictures than Cinema | That is the point: titles are what you triage on. Picture stays 16:9 and big in Preview. |
| Yellow on light themes | Yellow only appears on the black video area, and as timestamp text in the note, where it is drawn as text on a yellow-tint highlight in light themes to keep 4.5:1. |
| Rail ticks on very long videos | Ticks closer than 6 px merge into one wider tick; tapping it opens a short list. |
| Store linter | No inline styles (tick positions via a CSS variable per tick, as the progress bar does), no `!important`, no `:has`. |
| Swipe vs. Obsidian's sidebar swipe | Swipes start only inside a row and need 24 px of horizontal travel before they claim the gesture. |

## Manual test (after build)

1. Phone hub: rows grouped under Today / Yesterday with the time on the left. Titles are whole.
   Save and Clear are at the same height on every row.
2. Swipe a row left: it clears, with Undo. Swipe right: it saves.
3. Tap a row: Preview opens. Watch opens the note.
4. In the note, press Mark at any point: a timestamp appears in the note and a yellow tick on the
   seek bar at that spot. Tap the tick: the video jumps there.
5. Switch Obsidian to a light theme: everything but the video follows the theme.
6. Desktop: click rows in the hub; Preview on the right changes without a sheet.
