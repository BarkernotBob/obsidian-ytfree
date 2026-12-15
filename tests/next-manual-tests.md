# Next manual tests — 2026-12-07
Build/version: 1d201af (main)
Setup: On the Mac, Obsidian → Settings → Community plugins → turn ytfree off and on (it was auto-installed). Phone gets it on its next sync. Have one channel with new videos.

## Plugin installs itself after a merge
- [ ] Open Settings → Community plugins → ytfree. **Expect:** it is on and the version matches today's build, with your settings unchanged.

## Cinema player (#146)
- [ ] Play a video and tap the picture. **Expect:** dim overlay with Back 10 / Play / Forward 10 in the centre and a seek bar at the bottom; it fades after 3 s.
- [ ] Double-tap the right third, then press and hold. **Expect:** jumps ahead 10 s; holding plays at 2× until you let go.
- [ ] Drag the seek bar somewhere far. **Expect:** a frame preview while dragging, then a "Back to …" pill for 8 s.
- [ ] Open Transcript. **Expect:** it jumps to the current moment and follows along until you scroll.
- [ ] On the phone, scroll the hub. **Expect:** row cards about five per screen; the header folds away as you scroll down.

## Video starts once (#151)
- [ ] With HD on, play a video you haven't opened before. **Expect:** it starts once (up to a 5 s wait) and doesn't stop and restart a few seconds back.

## Send feedback (#145)
- [ ] Run the command "Send feedback or report a bug". **Expect:** a screen to pick Bug / Idea / Feedback, showing the app info that will be attached.
- [ ] Write a line and tap Copy instead. **Expect:** a toast, and the report is on your clipboard (don't open the GitHub issue unless you want one filed).

## Manage subscriptions filter (#131)
- [ ] In Manage subscriptions, type part of a channel name, then tap ×. **Expect:** the box empties and the full list comes back.

## Regression spot-checks
- [ ] Open a channel, play a video, go back to the hub. **Expect:** the hub is where you left it and the video shows as watched/progressed.

## If something fails
Reply with the step number, what you saw, and a screenshot.
