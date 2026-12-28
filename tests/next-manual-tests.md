# Next manual tests — 2026-12-27 (bot check)
Build/version: main after the bot-check PR
Setup: install the build on the Mac, then turn YouTube for You off and on in Community plugins on the Mac and the phone.

The checks from the 0.2.4 round are in this file's history (PR #172) if any are still open.

## Phone, at home on Wi-Fi
- [ ] Play a video from the hub that you haven't opened today. **Expect:** it plays in our player. If YouTube is still blocking your Wi-Fi: a card that starts "YouTube is asking this network to prove it isn't a bot", with two buttons, *Open in YouTube* and *Try our player now*. YouTube's sign-in screen may flash first, but it doesn't stay.
- [ ] If you got the card, play a second video. **Expect:** the card straight away, without YouTube's screen.

## Phone, Wi-Fi off
- [ ] On that card, turn Wi-Fi off, wait a minute, press *Try our player now*. **Expect:** the video plays in our player.
- [ ] Turn Wi-Fi back on and open the hub. **Expect:** no bot-check line at the top.

## Mac
- [ ] Play a video. **Expect:** our player, in HD within a few seconds, not YouTube's. If your Wi-Fi is still blocked: the same card.
- [ ] Press *Open in YouTube* on a card. **Expect:** the video opens in your browser.

## If something fails
Reply with the step and a screenshot. The plugin's log (`youtube-player-log.txt` in its folder) has a line for every try.
