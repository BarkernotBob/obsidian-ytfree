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

**Fix: one device sends.**

- New per-device toggle on the Alerts page: **Send alerts from this device**.
  Stored in this device's `localStorage` (`ytfree-alert-sender`), not in synced
  settings, so turning it on for the Mac doesn't turn it on for the phone.
- Default: **on for desktop, off for phone/tablet.** The existing dedupe stays as
  a second layer.
- A device with it off still polls and fills the Inbox as today, and still claims
  nothing (so the sender announces those videos on its next send).
- Cost, accepted: if the Mac is closed, no alerts arrive until it opens (same limit
  as today). Turning the toggle on for the phone is how to change that.

## Part 2: scheduled digest

**New setting "When to send"** (synced, so every sender follows it):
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

1. Mac sender on, iPhone off: a new video sends exactly one alert, even with both apps open.
2. Every hour: two new videos within the hour produce one alert at the hour,
   listing both; tapping opens the hub.
3. Once a day at 8: a video from 7:55 is in the 8:00 digest because step 1 refreshed first.
4. 60 new videos: one alert, about 40 lines, ending `+N more in the hub`, body under 4,096 bytes.
5. Mac asleep through 8:00 then woken at 10: one digest goes out within a minute or two; none at 11.
6. Switching back to Right away: the next new video alerts immediately, nothing repeats.
