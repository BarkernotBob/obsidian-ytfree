# V1 scope: seamless background audio on the phone

**Written:** 2026-12-06, from Isaiah's report:

1. Leaving the app (home screen, another app, lock) keeps playing, but with a short stutter.
   Wanted: no gap at all.
2. Fullscreen, then lock: the video pauses and needs Play. It used to keep playing (PR #123).
3. Paused, then later Play on the headphones or the lock screen should resume this video, like a
   podcast app, if it was the last thing paused, even with the phone locked.

## What iOS allows (and what it does not)

- iOS pauses a `<video>` element with sound when Obsidian leaves the foreground (WebKit's
  background restriction for video-with-audio). The plugin cannot stop that pause. Today the
  plugin presses Play again right after it (#30), and the gap between the two is the stutter.
- An `<audio>` element is not paused (WebKit has no background restriction for audio-only
  elements; our silent hold already plays while hidden). So a gap-free switch needs the sound to
  already be coming from an `<audio>` element at the moment the app hides. See part 3.
- A native app keeps its Now Playing slot forever. A web page keeps it only while it has an
  audio session, so a paused video holds the slot with a silent loop, capped at one hour.

## Part 1: paused stays on the lock screen (feasible)

- Today the silent hold starts only for a pause made while the app is hidden (lock screen or
  AirPods). New: the app going to the background with the video **paused** (not ended) also
  starts the hold, if this video was the last one played (it owns the lock-screen tile).
- Play from the headphones, the lock screen or Control Centre resumes it. Coming back to the app
  stops the hold. Another app taking over the tile ends it as usual. Cap stays one hour.
- Cost: a silent loop playing while held (small battery use).

## Part 2: fullscreen then lock keeps playing (regression)

- Cause not proven from code; the debug log never recorded these events (they went to the console
  only, which the phone does not keep). Changes:
  1. With **Debug log** on, every `keep playing`, `background hold` and `fullscreen` line also goes
     to `youtube-player-log.txt`, so the next failure shows what iOS did and when.
  2. Fullscreen counts as fullscreen through every API (`webkitDisplayingFullscreen`, presentation
     mode, `document.fullscreenElement`, `webkitFullscreenElement`).
  3. A pause that lands up to 4 s after the app hides (was 1 s) is still treated as the phone's,
     when the video was fullscreen at the moment it hid. The lock pause can arrive late.
  4. If the resume after leaving fullscreen is refused, one more try 1 s later.

## Part 3: no stutter (pending Isaiah's choice)

- "Audio twin": on the phone, while a video plays, a hidden `<audio>` element plays the same
  video's 360p stream, muted and kept in sync. When the app hides, the twin is unmuted and the
  video muted in the same instant, so iOS's pause of the video makes no sound. Back in the app, the
  video jumps to the twin's time, unmutes, and the twin is muted.
- Cost: the 360p stream downloads a second time while playing on the phone (about 0.3 GB per hour).
- Without it, the gap stays (the resume is already immediate).

## Unchanged

Desktop, YouTube's player (its own frame), reader pauses (they stay paused), the one-hour cap.

## Test on the phone (vault build)

Before: Settings, YouTube for You, Advanced, turn on Debug log.

1. Play a video inline. Swipe home. Expect: keeps playing (part 3 decides the gap).
2. Play, tap Fullscreen, lock the phone. Expect: keeps playing, no Play needed.
3. Play, tap Pause in the app, swipe home, lock. Wait 2 minutes. Press Play on the headphones.
   Expect: this video resumes where it was.
4. Same as 3, but pause from the lock screen. Expect: the same.
5. Play to the end, lock. Expect: nothing held, the tile does not resume it.

## Round 2 (2026-12-06, after Isaiah's first phone test and log)

What the log showed:
- Inline, leaving the app fires **no pause at all**. The stutter happens inside iOS's own video
  pipeline, so pausing/resuming is not its cause and the audio twin is unproven.
- Fullscreen, lock: iOS paused 215 ms before the page went hidden, we resumed, closing fullscreen
  paused it again 290 ms later, we resumed again: two gaps. It did keep playing.
- Paused in the app: the silent loop made iOS show the card as playing with its clock running.

Isaiah chose an **accurate card** over resume-much-later. So:
1. No silent loop for a paused video at all (in-app pause, lock-screen pause, AirPods pause).
   The card shows paused. iOS suspends Obsidian a while after the sound stops, so a Play much later
   may find nothing. Part 1 above is dropped.
2. Fullscreen, lock: after leaving fullscreen the resume waits 300 ms for fullscreen to finish
   closing (its second pause is swallowed), so there is one gap instead of two.
3. Developer command "Test background audio (audio only)" (palette, Debug log on): plays the
   video's sound from an `<audio>` element, to test whether audio elements avoid the hiccup.

### Test on the phone (round 2)

1. Play inline, pause in the app. Pull down Control Centre. Expect: the card shows paused, clock still.
2. Play, tap Fullscreen, lock. Expect: keeps playing, one short gap at most (not two).
3. Play a video at 360p (⋯ pop-out, Quality 360p). Open the command palette, run "Test background
   audio (audio only)". Expect a notice and the sound continuing. Swipe home, then lock. Listen:
   is there a hiccup? Come back, run the command again to stop.

## Round 3 (2026-12-06, second log)

The log showed iOS pausing an inline video 194-344 ms **before** the page hears it is hidden, and
the resume landing 35-90 ms after. That hole is the stutter. Change: a pause on the phone, inline,
within 1 s of the window losing focus (the earliest sign the app is leaving) is resumed at once.
Logged as `keep playing: window blur` and `keep playing: pause while visible` so the next log shows
whether blur arrives before the pause (if it does not, nothing changes). Still not zero: only an
`<audio>` element can skip the pause, which is what the audio-only test checks.

## Round 4: the audio twin (2026-12-06)

Evidence: Isaiah's audio-only test (log 09:30:57) — an `<audio>` element got **no pause** leaving the
app, and its clock kept real time (8.7 s in 8.7 s). The video gets paused 0.2-0.35 s before every
exit. Isaiah: "I'm looking for 0."

Built (`src/audio-twin.ts`, setting **Gap-free background audio**, Playback › Quality, phone only,
off by default):
1. First Play (a tap) makes and unlocks a hidden `<audio>` on the video's 360p progressive link.
   It starts muted at the video's time; once the two are within 50 ms, the video is muted and the
   twin has the sound. A 250 ms loop keeps them in step (rate bent ±5 %, seek past 0.5 s).
2. The video leads in the app: play, pause (ours at once, unmarked after 0.7 s unless the app
   left), seek, speed, buffering. The twin leads in the background; the lock screen's Pause/Play
   and ±10 s act on it. Back in the app the picture jumps to the sound's time.
3. Any twin failure (refused play, dead link after one refresh) gives the sound back to the video.
4. Not with YouTube's player, local files, or the desktop.

Cost: the 360p stream is downloaded a second time while playing (about 0.3 GB/hour).
Known risk: lip sync is only as good as the 250 ms loop; watch for sound ahead/behind the picture.

### Test on the phone (round 4)

1. Settings › YouTube for You › Playback: turn on **Gap-free background audio**. Close and reopen
   the note (it takes effect on the next video opened).
2. Play a video. After a second or two, check lips match the sound.
3. Swipe home. Expect: no gap at all. Lock. Expect: no gap.
4. Come back. Expect: the picture is where the sound is, still playing, lips in sync.
5. Play, tap Fullscreen, lock. Expect: no gap.
6. Pause in the app. Expect: sound stops at once. Play. Expect: resumes in sync.
7. Lock while playing, pause from the lock screen, then Play from the lock screen within 30 s.
   Expect: pauses and resumes.
