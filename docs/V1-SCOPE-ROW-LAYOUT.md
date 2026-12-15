# V1 scope: one control row under the video (2026-12-13)

Isaiah's final mockup (from the 2026-12-13 design thread): free up vertical space and go back to a
row of controls under the video, "like the old style", with the rarely used ones on the picture.

## What changed

- **Row under the video** (`layoutRow` in `src/player.ts`): Collapse and the speed on the left,
  Back 10, Play (round accent button) and Forward 10 in the middle, Share and Options on the right
  (Back and Forward joined the row 2026-12-14: the loop icons with 10 inside). Seven equal cells,
  so Play stays centred when a control is missing (no Collapse on a desktop).
- **On the picture, after a tap:** Picture-in-Picture in the top-right corner (Back 10 and Forward
  10 moved to the row, 2026-12-14), the seek row with Fullscreen at its end. Fades after 3 s while playing;
  a second tap hides it. Double-tap skip, hold for 2× and the swipes are unchanged.
- **Purple progress line** stays on the picture while the controls are hidden.
- **Even rows** (Isaiah, 2026-12-14): the controls row and the sections line are both 54 tall,
  sharing their old 108 (52 + 56) evenly.
- **HD (YouTube's player) moved into Options** as a "YouTube's player (HD)" switch. While YouTube's
  player is up, its button shows in Play's place on the row as the way back.
- **Strip** is Notes, Description, Transcript, then **Hub at its far right** (Isaiah, 2026-12-14:
  "In video note it sits on the description line on the far right side, not the controls line").
- **Preview sheet:** Hub sits **between the Description and Transcript tabs** (Isaiah, 2026-12-14),
  `src/preview-hub.ts`. Pressing it closes the sheet and shows the hub.
- **Collapse** hides only the picture. The row stays, with no progress slider under it (removed
  2026-12-14, Isaiah).
  The "Show video" bar is gone: Collapse on the row is the way back.
- **Plugin's own fullscreen** (phone sideways): the row goes; Play is back in the middle of the
  controls on the picture.
- **Video details** (whole title, length, upload date, channel with Subscribe) moved from a row under
  the player to a card at the top of the open Video Description (`src/details-card.ts`, Live Preview
  only). Folding the description hides it. Reading view shows no card.
- **Note title hidden** on video notes with the player, and the note **opens just below
  Properties** (`scrollPastProperties` in `src/main.ts`), so Properties show only when you scroll up.
  A short note gets just enough empty room at its end to make that scroll possible.

## Acceptance criteria

1. Under the video there is exactly one row: Collapse, speed, Back 10, Play (centred), Forward 10,
   Share, Options. Back 10 and Forward 10 are the loop icons with 10 inside, no text beside them.
2. Tapping the video shows PiP top-right and the seek bar with Fullscreen; no Play, Back or Forward
   on the picture (except in the plugin's own fullscreen).
3. With the controls hidden, the purple progress line is visible on the video while it plays.
4. Options has "YouTube's player (HD)"; turning it on switches to YouTube's player at the same second,
   and the button in Play's place (or the switch) switches back.
5. The strip shows Notes, Description, Transcript, then Hub at the far right.
5b. The controls row and the sections line under it are the same height (54 each).
5a. In Preview, the tab row reads Description, Hub, Transcript; Hub closes the sheet and shows the hub.
6. Collapse leaves the row and shows no progress slider under it.
7. Opening a video note: no big note title, Properties are above the screen, and scrolling up shows them.
8. Unfolding Video Description shows the details card first; folding hides it.

## Manual test (for Isaiah)

1. On the phone, open a video note. Check the note's big title is gone and the first thing under the
   player's row and the Notes/Description/Transcript strip is the note text, not Properties.
2. Scroll the note up a little: Properties appear under the player.
3. Look at the row under the video: Collapse and the speed on the left, then back-10, a round purple
   Play and forward-10 in the middle (each 10 button is a loop with 10 inside it), then Share and
   Options (sliders) on the right. Tap forward-10, then back-10: the video jumps 10 s each way.
4. Press Play. Watch for the thin purple line along the bottom of the video moving.
5. Tap the video once: PiP in the top-right corner and the seek bar with the fullscreen button at
   the bottom, and nothing in the middle. Wait 3 seconds: they fade. Tap again to hide them sooner.
6. Double-tap the right side: it skips 10 s. Press and hold: it plays at 2× until you let go.
7. Tap Options: there is a "YouTube's player (HD)" switch under Quality. Turn it on: YouTube's player
   takes over at the same spot. Tap the HD button now in Play's place (or the switch) to come back.
8. Tap Collapse: the picture folds away and the row stays, with no progress slider under it.
   Tap Collapse again: the picture is back.
9. Tap Description in the strip: the description opens with a card at its top showing the title,
   length and upload date, and the channel with Subscribe. Fold the description: the card goes too.
9a. Compare the row with Play and the Notes / Description / Transcript line under it: they are the
    same height.
10. Look at the Notes / Description / Transcript line: Hub (grid) is at its far right. Tap it: the
    hub opens.
10a. In the hub, open a video's Preview. Under the picture the tabs read Description, Hub,
    Transcript. Tap Hub: the sheet closes and you are back in the hub.
11. Turn the phone sideways into the full-screen view: no row; tap the video to get Play,
    back-10 and forward-10 in the middle.
