# V1 scope: premieres in the hub

Isaiah, 2026-12-06: "Videos are weird if they premiere later. That doesn't show when the video
first comes out until you click on it. And then that video never showed the video length even
once released. I want both of those fixed."

## Cause

- A channel's RSS feed lists a premiere as soon as it is scheduled, with no hint that it is not
  out yet. The card showed "2 hours ago" like any other video.
- The one player call the hub makes per new video (age check / duration backfill) gets
  `lengthSeconds: "0"` for an upcoming premiere. That was stored as `durationSeconds: null`,
  which means "asked, YouTube would not say", so the hub never asked again.

## v1 (this PR)

1. **Premiere shows on the card.** The same player call that already runs for every new feed
   video now also reads `videoDetails.isUpcoming` and the scheduled start
   (`playabilityStatus.liveStreamability…scheduledStartTime`, or
   `microformat…liveBroadcastDetails.startTimestamp`). The item stores `premiereAt`.
   While that time is in the future the card's thumbnail badge says **Premiere** and the age
   text says **Premieres today, 3:00 PM** / **Premieres tomorrow, …** / **Premieres Sat, Dec 13, …**
   (phone and desktop). No extra requests.
2. **Length appears after release.** An upcoming or still-live answer no longer writes `null`.
   The duration stays "not known yet" and is asked again only when the premiere's start time
   has passed, then at most once an hour while it is still live. Each ask is one player call
   inside the existing 5-per-poll duration budget and the hourly background cap. Once a length
   comes back the card looks like any other video, aged from the premiere time.
3. **Already-stuck videos heal.** Items saved before this fix with `durationSeconds: null` are
   asked once more (lowest priority in the same 5-per-poll budget). If YouTube still gives no
   length they are marked and never asked again.
4. A premiere scheduled further out than the expiry window does not expire before it airs: an
   item ages from the later of its publish time and its premiere time.

## Not in v1

- Live streams (not premieres) get the same "ask again hourly while live" handling but no
  special card label.
- No countdown timer or alert at premiere time.
- Search and channel-page results are untouched (they come from YouTube's own list text,
  which already says "Premieres …").

## Request budget

No new request types. Premieres add at most one extra player call per premiere after it
starts, plus one per hour while it is live; legacy `null` items add one call each, once.

## Manual test (desktop or phone)

1. Find a channel you follow with an upcoming premiere (or subscribe to one that has one on
   its channel page with "Premieres …").
2. Refresh the hub. Expected: the card's thumbnail badge says "Premiere" and the line under
   the title says "Premieres <day>, <time>" in your local time.
3. After the premiere time has passed (give it the premiere's length plus a few minutes),
   refresh the hub. Expected within one or two refreshes: the badge shows the length
   (for example 12:34) and the line says "N minutes ago".
4. A video that was stuck with no length before this build: refresh once or twice. Expected:
   its length appears.
