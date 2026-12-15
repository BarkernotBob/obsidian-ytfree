# Next manual tests — 2026-12-15 (0.2.4 prep, PR #172)
Build/version: main after PR #172
Setup: On the Mac, Obsidian → Settings → Community plugins → turn ytfree off and on. Phone gets it on its next sync. Have one channel with new videos.

## Phone hub (top of the screen)
- [ ] Open the hub on the phone. **Expect:** three equal, larger buttons across the top (Filter, Search YouTube, Sync), then pills Inbox · Saved · Everything · More, then the count. No channel bar.
- [ ] Scroll the list down, then a little up. **Expect:** the buttons, pills and count slide away together; scrolling up brings them all back.
- [ ] Tap More. **Expect:** a menu with In progress, Hidden, History. Pick History. **Expect:** the list shows History and the pill now reads "History" and is highlighted. Tap Inbox to go back.
- [ ] Tap Filter. **Expect:** a panel under the buttons with "Filter these videos" at the top and every channel below; the keyboard does not open by itself.
- [ ] Pick a channel. **Expect:** the panel closes, the list shows that channel, and the Filter button is tinted. Open Filter, pick All channels. **Expect:** the tint goes away.
- [ ] Open Filter, type a word in the box. **Expect:** the list narrows as you type; tap the dimmed list to close the panel; Filter stays tinted until the box is cleared.

## Preview
- [ ] Open a video's Preview. **Expect:** no X over the picture (Picture in Picture is reachable); the bottom row has Close where Share was. Tap Close. **Expect:** the Preview closes.

## Player
- [ ] Play a video (not full screen). **Expect:** no quality label (like "720p") in the corner while it plays; tap the picture and it shows with the controls, then hides with them.
- [ ] Look at the speed button ("1x") on the control row. **Expect:** no grey box behind it, same as the buttons beside it, also right after you tap it.

## Details card in a note
- [ ] In a video note on the phone, open the description and tap the channel name once. **Expect:** the channel opens; the keyboard does not come up.
- [ ] Do the same with Subscribe. **Expect:** it acts on the first tap.

## If something fails
Reply with the step, what you saw, and a screenshot.
