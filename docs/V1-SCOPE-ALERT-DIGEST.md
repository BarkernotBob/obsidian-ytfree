# v1 scope: one alert sender, and scheduled digest alerts

Gate required before build. Written 2026-12-06 after Isaiah's ask:
fix the duplicate alerts, and "notify me every hour, 4 hours, once a day, etc.
with all the new videos that have come in ... always refresh feed before sending".

Builds on [V1-SCOPE-NOTIFICATIONS.md](V1-SCOPE-NOTIFICATIONS.md).

## Part 1: no more duplicate alerts

**Likely cause (inference, not reproduced):** both the Mac and the iPhone poll and
both may send. Dedupe works by each device reading the other's `notifiedVideos`
from `subscriptions.json`, which only works once iCloud has carried the other
device's write across. iCloud takes seconds to minutes and sometimes drops a
write (see the hub-sync notes), so when both devices poll inside that window the
same video is sent twice. A shared synced file cannot close this; only one sender can.

**Fix: one device sends, picked on the Alerts page.** (Isaiah 2026-12-06: "per
device is good", and it must be a real setting every user can use.)

- New row **Send alerts from**: a line saying who sends ("This device sends the
  alerts." / "Your Mac sends the alerts. Other devices only fill the Inbox.") and
  a **Send from this device** button. Pressing it on any device moves the job there.
- The choice lives in the synced state file (`alertSender: {id, label, at}`), not
  `data.json`, because that file is the one every device re-reads and merges; the
  later pick wins. The device id is the existing per-device `ytfree-device-id`.
- No sender yet: pressing **Send test** picks the device you tested from. A user
  upgrading with alerts already on gets the first device that polls; a phone
  defers if a desktop polled last.
- The sender announces every unannounced Inbox video seen since it was picked,
  not only what its own poll added, so a video the phone found still gets its alert
  (from the Mac, on its next check). Quiet videos (first poll, a new channel's
  backlog) are claimed by whichever device found them, as before.
- Cost, accepted: if the sender is closed, no alerts arrive until it opens (same
  limit as today). Moving the sender to the phone is how to change that.

## Part 2: scheduled digest

**New setting "When to send"** (in the synced state file, like the sender):
Right away (today's behavior, default) · Every hour · Every 4 hours ·
Once a day, with an **hour** picker (default 8 AM, the device's local time).

**At each due time, on the sending device:**

1. Check every channel first (the normal poll, ignoring the poll interval and the
   phone's 2-hour hold), so the digest includes videos that just went up.
2. Collect every video in the Inbox that is still new, would show in the Inbox,
   and has never been announced (`notifiedVideos`). Same filters as today:
   Shorts, watched, age-restricted.
3. Send **one** notification, claim all of them, and record `lastDigestAt`.
4. Nothing new means nothing is sent.

**Missed times:** if Obsidian wasn't running at the due time (Mac asleep), the
digest goes out on the next check after Obsidian opens, once, not once per missed slot.

**The message (ntfy limit: 4,096 bytes per body; above that ntfy turns it into
an attachment):**

- Title: `YouTube for You: 23 new videos`
- Body: one line per video, newest first, `Title — Channel`, until the body would
  pass 3,800 bytes; then a last line `+N more in the hub`. Real titles average
  about 80 bytes a line, so about 40 videos fit before "+N more".
- Tap: one video opens that video, several open the hub (as #149).
- The iPhone lock screen shows only the first few lines; the full list is in the
  ntfy app when you open the alert.

"Right away" keeps today's format (1 to 3 titles, then a count).

## Not in v1 (backlog issues)

- Per-channel schedules or "alert now for these channels, digest for the rest".
- Quiet hours.
- A 24/7 server poller so alerts arrive with the Mac closed (reads the OPML export, #141).
- ntfy action buttons ("Open hub", "Mark all seen").

## Acceptance (also the manual test)

1. Mac is the sender: a new video sends exactly one alert, even with both apps open.
   The iPhone's Alerts page says "Your Mac sends the alerts."
2. Every hour: two new videos within the hour produce one alert at the hour,
   listing both; tapping opens the hub.
3. Once a day at 8: a video from 7:55 is in the 8:00 digest because step 1 refreshed first.
4. 60 new videos: one alert, about 40 lines, ending `+N more in the hub`, body under 4,096 bytes.
5. Mac asleep through 8:00 then woken at 10: one digest goes out within a minute or two; none at 11.
6. Switching back to Right away: the next new video alerts immediately, nothing repeats.
