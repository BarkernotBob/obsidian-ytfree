# V1 scope: Cinema design language

Isaiah, 2026-11-26: picked direction **B · Cinema** from the mockups
(https://claude.ai/artifact/885i4Fd9QT1oDGTtoG3wez), with one firm note: **always show the whole
video title.** Priority 2, after the plugin description and settings cleanup.

## The idea in one line

The video is the hero: big 16:9 pictures, a dark stage for anything that plays with its controls
in a dark strip underneath, and soft pill controls. Everything outside the stage stays on Obsidian's theme
variables, so it works in light, dark and community themes.

## Principles

1. **Whole titles.** No ellipsis and no line clamp on a video title anywhere: hub, search, channel,
   Preview, Manage subscriptions. Cards grow to fit.
2. **Picture first.** On a phone a card is a full-width 16:9 thumbnail with the title and channel
   under it. On desktop the same card in a grid (2 to 4 columns by width).
3. **The stage is always dark.** The player and the Preview's picture area are black in every theme.
   Nothing else is.
4. **Transport on the picture, tools under it.** Back 10 / Play / Forward 10 sit on the picture with
   Play at its exact centre. Everything else is in a dark strip under the video that never hides
   (Isaiah, 2026-11-26).
7. **One spacing scale and real centring.** Gaps are 4, 8, 12, 16, 24 or 32 px, nothing else. Rows
   with a middle item use a `1fr auto 1fr` grid so the middle item is centred whatever is beside it.
5. **Pills.** Filters, speed and secondary actions are rounded pills. The selected pill is filled
   with the text colour.
6. **One accent.** Obsidian's accent is used for progress only.

## In v1

### Hub and lists (hub, search, channel screen)
*As built after Isaiah's device rounds, 2026-11-26 to 2026-11-27.*
- Whole titles everywhere, never "…". Coloured channel initial (real avatars: #139).
- Phone: row cards. A 144 px picture on the left with the whole title and "Channel · age" beside it,
  and the four actions (Preview, Watch, Save, Remove) in a row under both: about five videos to a
  screen. The six filters are wrapping pills under the header; the channel list keeps its button.
  The filter box is behind an icon, Search YouTube is its icon, and scrolling down folds the pills
  and count away (fix for the jumpy fold: its own thread).
- Desktop (spike, awaiting a pick): one column, the picture on the left with its actions directly
  under it, so the actions sit at the same offset from every card's top (Isaiah's triage rule).
- Duration badge and progress bar stay on the thumbnail. Saved marker stays top-left.

### Player (note, Preview, pinned)
*As built. Our controls replace the platform's (Isaiah, 2026-11-27), with the tools on the
picture's top row, YouTube's way (Isaiah, 2026-12-06). The per-note spike switches are gone.*
- **On the picture, after a tap:** a dark scrim with solid white Back 10, Play, Forward 10, Play at
  the exact centre, and the seek row (time, bar, time) along the foot. A tap that is not on a control
  hides them; while playing they fade after 3 s. Hidden while YouTube's player has the picture.
- **Seeking:** dragging the bar shows the frame under the finger. Letting go somewhere new offers a
  "Back to 12:04" pill for 8 s, with ×. The purple progress line is gone.
- **Gestures on the picture:** double-tap the left or right third to skip 10 s (each further tap
  adds 10 s); press and hold for 2x while held; swipe up for full screen; swipe down to leave full
  screen, or for Picture-in-Picture. The note below scrolls as before.
- **Top row (with the transport):** Collapse on the left; speed, HD, PiP, Share and Options on the
  right. The speed pill shows its whole value ("1.25×"). Fullscreen ends the seek row.
- **Collapse:** the picture and its top row fold away and a full-width **Show video** row takes
  their place; tapping it brings the picture back. The keyboard's own collapse does not show it.
- **Strip:** Hub, Notes, Description, Transcript, icon over label. Transcript jumps to the moment
  being spoken and follows along until you scroll (it lights while following); "This moment" is gone.
- **Way back from HD (YouTube's player):** while it is up, the strip's Hub slot reads **Our
  player**. The strip sits under the picture, so YouTube's player can never cover it. A player with
  no strip shows the HD button under the picture instead.
- Strip and channel row are one grey block, edge to edge.

### Preview
- Phone sheet: player on top, then the whole title and facts, then Watch / Save / Remove as three
  equal pills, then **Description | Transcript** tabs. The transcript highlights the line playing.
- Desktop (#133 folds in here): follows the theme (only the player is dark). 32 px margins, two
  columns at 5:7, 32 px apart. Left: whole title (22 px), facts, action pills, the two tabs. Right:
  the player with the same transport and strip. Each block on the left is 24 px from the next.
- Card actions on hub cards (Preview, Watch, Save, Remove) stay; one row of four equal
  icon-over-label buttons, same style as the section buttons. Save's done state is accent colour.

### Settings
- **No restyle.** On Obsidian 1.13+ Obsidian draws the settings tab itself from our definitions, in
  its own grouped look. Only the copy changes, and that belongs to the settings cleanup thread.

## Not in v1
- Real channel avatars. The hub does not store them; fetching them is extra requests per channel
  (request budget, #31 to #39). v1 uses the coloured initial. Post-MVP issue.
- `maxresdefault` / `hq720` thumbnails (not every video has one; needs a fallback chain).
- Animation beyond a fade on the controls.
- Changes to Manage subscriptions beyond whole titles.

## What could go wrong, and the answer

| Risk | Answer |
|---|---|
| Fewer cards per phone screen (about 2.5, from about 7) | Accepted with the pick. Lazy images keep scrolling smooth. |
| Variable card heights from whole titles | The hub has no fixed-height virtual list; the paging sentinel is an IntersectionObserver, so it is unaffected. |
| Buttons on the picture over a phone video | Only three, centred, 40 to 56 px; Obsidian already handles the poster tap (#132) and the floating fullscreen bar, so this is the same kind of positioned element inside the player box. |
| Tools row on a narrow phone | 7 icons plus speed need about 310 pt at 36 pt each; a 390 pt phone has 366 pt. On the narrowest phones (320 pt) the icons drop to 32 pt. |
| Store linter | No new inline styles (sizes go through CSS variables, as the progress bar and pinned height already do), no `!important`, no `:has`. Fixed black and white on the stage are plain colours, which the linter allows. |
| Floating UI clipped in Live Preview (`contain: paint`) | Controls sit inside the player box, so they are not affected. Pop-outs already lift to `document.body`. |
| Community themes | Every colour outside the stage is an Obsidian variable. Check in Default, Minimal and AnuPpuccin, light and dark. |

## Manual test (phone, then desktop)
1. Hub on a phone: row cards with whole titles, about five to a screen. Tap each pill; the list
   changes and nothing scrolls sideways. The filter icon opens the filter box.
2. Open a video note. Tap the picture: dim scrim, solid white controls, Play dead centre, seek row at
   the foot. Tap off the controls: they go. Play: they fade after 3 s.
3. Drag the seek bar: the picture follows. Let go far away: "Back to …" appears; tap it to return.
4. Double-tap the right third: +10s, more taps add 10s. Left third goes back. Press and hold: 2x
   badge, normal speed on release. Swipe up: full screen. Swipe down: out of full screen; again: PiP.
5. Top row: Collapse left; speed, HD, PiP, Share, Options right. Set 1.25x: the whole value shows.
   Strip: Hub, Notes, Description, Transcript, no label cut off. Collapse: a "Show video" row
   replaces the picture; tap it and the picture is back, still playing.
6. Transcript: jumps to the current paragraph and follows; scroll the note and following stops.
7. HD: YouTube's player takes the picture and Hub in the strip becomes "Our player"; tap it to come
   back to ours.
8. Desktop Preview: video right, whole title, actions and tabs on the left; tabs switch.
9. Light and dark: the picture area stays dark; everything else follows the theme.
