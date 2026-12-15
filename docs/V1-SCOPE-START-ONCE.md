# V1 scope: a video starts once (#150)

**Written:** 2026-12-04, from Isaiah's report: "whenever I start a video there's like a blip where it
plays, then a short delay, then it plays again. Sometimes when it plays again it's at a slight pop
back in time."

## Cause (read from main 20ead14, not measured on a device)

Isaiah's settings: HD on the phone on, Start in HD off, warm-up on.

1. **The blip.** HD is looked up on the first Play (#66). Play starts 360p at once; HD answers a
   few seconds later and `upgrade()` replaces the source mid-play. Any source swap stalls while
   the new stream loads: play, stop, play.
2. **The pop back.** The HD stream's hls.js was made with `startPosition: -1`. Our resume seek is
   made before the element has metadata, so hls.js loaded the opening fragment first, and where
   the element dropped that early seek it started from the top. A swap a few seconds in therefore
   replayed those few seconds.

## Fix

1. The first Play with HD wanted (and HD not yet looked up) waits up to **5 s** for HD, with the
   Play button in its starting state and "Waiting for HD…" in the status line. HD in time: it is
   attached where the video stands and starts once. HD failed: 360p starts at once. HD slower
   than 5 s: 360p starts then, and the late HD swaps in as before (the only case with a blip).
2. A Pause during the wait cancels the start; HD still attaches, paused.
3. Every hls.js stream attached at a position > 0 gets `startPosition` = that position, so it
   loads and starts there (recoveries, quality toggles, "Start in HD" resume too).
4. Unchanged: HD off, Start in HD, nothing looked up before Play (#66), request counts (still one
   HD lookup per video), Play from media keys / lock screen (they keep the old swap path).

## Test on the phone (vault build)

1. Open a note with a video you have not started. Tap Play once.
   Expect: a short wait, then the video starts and keeps playing, no stop after a few seconds.
2. Open a video you left part-way (poster says "Resume m:ss"). Tap Play.
   Expect: it starts at that time and never jumps back a few seconds.
3. Tap Play, then Pause within a second. Expect: it stays paused.
4. ⋯ pop-out, Quality 360p, open another video, Play. Expect: starts at once, as before.
