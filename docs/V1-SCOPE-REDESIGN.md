# V1 scope: ground-up redesign

Isaiah, 2026-12-24: drop the Cinema look; list what the app must do (not how it does it), then
show three directions that differ in structure, gestures, layout and colour. Mockup canvas:
https://claude.ai/artifact/8xLZxL7XmdsCa5Boqp3DoM. **Status: three directions, awaiting a pick.
Nothing is built.** (The first proposal, "listings + moment rail", was rejected as too close to
what exists.)

## Requirements (what, not how)

**Watching**
- Play, pause, back and forward 10 s, seek anywhere (with a picture of the frame while seeking).
- Speed; full screen; Picture-in-Picture; keeps playing with the phone locked or the app in the
  background, with lock-screen controls.
- Hide the video while typing; bring it back.
- Starts fast, sharpens to HD; falls back to YouTube's own player when ours can't play a video,
  with a way back.
- Picks up where you left off, on every device.
- Optional: skip the pauses where nobody talks.

**Notes**
- Every video has a note. New lines get a clickable timestamp; insert one on demand.
- Tapping a timestamp (in the note, description or anywhere in the vault) jumps there.
- Share the video, or share it at the current time.

**About the video**
- Whole title, channel (to its screen), upload date, length, subscribe/unsubscribe.
- The description, with its timestamps clickable; its hashtags never become vault tags.

**Transcript**
- In paragraphs, each clickable; follows along with the line being spoken; you can stop it
  following. Most-replayed moments. Chapters where the video has them.

**Subscriptions (the hub)**
- New uploads from your channels land in an Inbox. Also: Saved, In progress, History, Hidden,
  Everything.
- Per video: Preview (look without making a note), Watch, Save, Remove (with undo).
- Whole titles, always. Premieres say when they air.
- Check for new videos now; a notice when a newer plugin version exists.
- Search all of YouTube with filters; hide a channel from search; a channel's full catalogue.
- Manage subscriptions: add, remove, import from YouTube, export OPML.
- Optional new-video alerts to the phone.

**Everywhere**
- iPhone and desktop. Works in any Obsidian theme, light or dark. Nothing is requested from
  YouTube before you press Play. Store linter: no inline styles, `!important` or `:has`.

## The three directions

| | A · Reel | B · Margin | C · Deck |
|---|---|---|---|
| Idea | One video fills the screen; you flick through your inbox | The note is the screen; the video is a small window | An instrument: triage a pile, watch on a tape track |
| Inbox | Full-screen poster per video, progress segments across the top | A shelf per channel, scrolling sideways | One card at a time on a stack, "4 of 12" |
| Triage gestures | Swipe up next, right save, left clear | Tap to open, long-press for Save/Remove | Swipe right keep, left skip, tap to watch, shake to undo |
| Watching | Video stays full size; notes are a sheet pulled up over it | Video floats in a corner you drag it to | Video on top, a track of lanes below a fixed playhead |
| Transcript | Big captions over the picture, the spoken word lit | One timeline with your notes interleaved; a Now line moves down it | Its own lane on the track; the current line quoted large |
| Seeking | Hold anywhere and slide | Scroll the timeline and the video follows | Turn a dial with your thumb; tap its centre to play/pause |
| Colour and type | Electric blue on black; condensed display type | Cool white, forest green; a reading serif | Graphite and amber; a geometric grotesk |
| Theme | Own dark look (ignores the Obsidian theme) | Follows light/dark; green is the only own colour | Own dark look |

Trade-off to weigh: A and C have their own look and will not match a user's Obsidian theme; B
does. A gives up the most screen to the video and the least to the note.

## Next

Isaiah picks one (or mixes parts). Then this doc becomes that direction's full scope, with its
desktop layout and the manual test.
