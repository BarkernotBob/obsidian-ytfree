# V1 scope: Preview on a phone held sideways

Isaiah, 2026-12-02, on the Cinema build: "Preview on phone put into landscape ... makes a really
small video viewer and buttons, like impossible to see and use. This also needs a heavy review."

## What was wrong (measured, iPhone 14 sideways, 844 x 390)

- The picture was capped at 24% of the screen height: **166 x 94 pt**.
- The control bar lives inside the same box, so it was 166 pt wide too. Its seven 40 pt buttons
  were laid out 23 pt apart, so they **overlapped**.
- The close button sat on the column's corner, not the picture's, so it floated beside the video.
- The whole title (Cinema) wrapped to three lines in its half column and ran over the facts line.

## In v1

- Sideways (any phone screen 520 pt tall or less): the player is the left column at the full height
  of the sheet; the right column is the whole title, the facts, Watch / Save / Remove / Share, then
  the Description | Transcript tabs with whatever is open below them.
- The player's column is the smaller of 58% of the sheet's width and 16:9 of the height left after
  the control bar and the strip, and never narrower than the seven controls (328 pt).
  Results: iPhone SE 368 x 207, iPhone 14 416 x 234, iPhone 15 Pro Max 454 x 255 (was 166 x 94).
- Every control keeps its full 40 pt size; none overlap; the close button is on the picture's corner.
- Reading a tab: title, facts and the four buttons step aside and the tab takes the whole right
  column, as upright (#8). Tap the open tab again to bring them back.
- Upright is unchanged (the harness compares it before and after: identical).

## Not in v1

- The strip's Hub button keeps its 56 pt row under the bar. The picture is limited by width on
  every phone measured, so shrinking the strip would not make it bigger.
- Tablets and desktop are untouched.

## How it was checked

`node scripts/preview-landscape-harness.mjs` renders the real `PreviewModal` and the real player
under Obsidian 1.12.7's app.css at iPhone SE, 14 and 15 Pro Max sideways and iPhone 14 upright,
with safe areas, in three states (paused, controls shown, transcript open), and reports sizes and
anything off screen.

## Manual test (phone)

1. Open the hub, tap a video's Preview, and turn the phone sideways.
2. The video fills the left side, roughly 60% of the screen wide, with its controls in one row under
   it. Every control is full size and none touch.
3. The close X sits on the video's top-right corner. Tap the video: Back 10, Play and Forward 10
   appear centred on it, with the seek bar along its foot.
4. On the right: the whole title, the channel line, then Watch, Save, Remove, Share in one row, then
   Description and Transcript.
5. Tap Transcript. The transcript fills the right side from top to bottom and scrolls on its own;
   the video does not move. Tap Transcript again: the title and buttons come back.
6. Turn the phone upright. The Preview looks as it did before this change.
