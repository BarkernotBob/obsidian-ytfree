/**
 * Premieres in the hub (docs/V1-SCOPE-PREMIERES.md).
 *
 * The player answers below are hand-built: no upcoming premiere has been
 * recorded (InnerTube probing from the container is blocked, and bulk probing
 * from the home network is off). The paths are the ones Invidious reads
 * (`src/invidious/videos/parser.cr`): `scheduledStartTime` on the offline
 * slate, `startTimestamp` in `microformat`, `isUpcoming` in `videoDetails`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseScheduledStart, parseVideoDetails } from "../src/video-details.ts";
import {
  applyVideoDetails,
  durationDue,
  expireItems,
  itemAge,
  emptyState,
  mergeStates,
  premiereText,
} from "../src/subscriptions.ts";
import type { HubItem } from "../src/subscriptions.ts";
import { trimPlayerAnswer } from "../src/answer-trim.ts";

const START = Date.UTC(2026, 11, 7, 20, 0, 0); // 2026-12-07T20:00:00Z
const NOW = new Date(Date.UTC(2026, 11, 6, 14, 0, 0));

const upcomingAnswer = {
  playabilityStatus: {
    status: "LIVE_STREAM_OFFLINE",
    reason: "Premieres in 30 hours",
    liveStreamability: {
      liveStreamabilityRenderer: {
        videoId: "abcdefghijk",
        offlineSlate: { liveStreamOfflineSlateRenderer: { scheduledStartTime: String(START / 1000) } },
      },
    },
  },
  videoDetails: { title: "New video", lengthSeconds: "0", isUpcoming: true, isLiveContent: true, shortDescription: "desc" },
};

const liveAnswer = {
  playabilityStatus: { status: "OK" },
  videoDetails: { title: "New video", lengthSeconds: "0", isLive: true, isLiveContent: true },
};

const releasedAnswer = {
  playabilityStatus: { status: "OK" },
  videoDetails: { title: "New video", lengthSeconds: "754", isLiveContent: true },
};

function item(extra: Partial<HubItem> = {}): HubItem {
  return {
    videoId: "abcdefghijk",
    channelId: "UC1234567890123456789012",
    channelTitle: "Channel",
    title: "New video",
    published: new Date(NOW.getTime() - 2 * 3600_000).toISOString(),
    thumbnail: "",
    description: "",
    views: null,
    isShort: null,
    state: "new",
    seenAt: NOW.toISOString(),
    origin: "feed",
    ...extra,
  };
}

test("an upcoming premiere's start time is read from the offline slate", () => {
  const details = parseVideoDetails(upcomingAnswer);
  assert.equal(details.upcoming, true);
  assert.equal(details.premiereAt, new Date(START).toISOString());
  assert.equal(details.durationSeconds, null);
  assert.equal(details.answered, true);
});

test("microformat's startTimestamp is read too, and preferred", () => {
  const answer = {
    ...upcomingAnswer,
    microformat: { playerMicroformatRenderer: { liveBroadcastDetails: { startTimestamp: "2026-12-07T21:00:00+00:00" } } },
  };
  assert.equal(parseScheduledStart(answer), "2026-12-07T21:00:00.000Z");
});

test("a premiere's start time survives the stored-answer trim", () => {
  assert.equal(parseVideoDetails(trimPlayerAnswer(upcomingAnswer)).premiereAt, new Date(START).toISOString());
  assert.equal(parseVideoDetails(trimPlayerAnswer(upcomingAnswer)).upcoming, true);
});

test("a plain video is not upcoming", () => {
  const details = parseVideoDetails(releasedAnswer);
  assert.equal(details.upcoming, false);
  assert.equal(details.premiereAt, "");
  assert.equal(details.durationSeconds, 754);
});

test("an upcoming answer leaves the length unknown and retries after the start", () => {
  const it = item();
  applyVideoDetails(it, parseVideoDetails(upcomingAnswer), NOW);
  assert.equal(it.durationSeconds, undefined);
  assert.equal(it.premiereAt, new Date(START).toISOString());
  assert.ok(Date.parse(it.durationRetryAt ?? "") > START);
  assert.equal(durationDue(it, NOW), 0, "not asked again before the premiere");
  assert.equal(durationDue(it, new Date(START + 15 * 60_000)), 1, "asked once it has aired");
});

test("a premiere still playing is asked again in an hour, not marked as no length", () => {
  const it = item({ premiereAt: new Date(START).toISOString() });
  const during = new Date(START + 15 * 60_000);
  applyVideoDetails(it, parseVideoDetails(liveAnswer), during);
  assert.equal(it.durationSeconds, undefined);
  assert.equal(durationDue(it, new Date(during.getTime() + 30 * 60_000)), 0);
  assert.equal(durationDue(it, new Date(during.getTime() + 61 * 60_000)), 1);
});

test("once released, the length lands and the retry is cleared", () => {
  const it = item({ premiereAt: new Date(START).toISOString(), durationRetryAt: new Date(START).toISOString() });
  applyVideoDetails(it, parseVideoDetails(releasedAnswer), new Date(START + 3600_000));
  assert.equal(it.durationSeconds, 754);
  assert.equal(it.durationRetryAt, undefined);
  assert.equal(durationDue(it, new Date(START + 3600_000)), 0);
});

test("a pre-fix null gets one more ask, and a new null does not", () => {
  const legacy = item({ durationSeconds: null });
  assert.equal(durationDue(legacy, NOW), 2);
  applyVideoDetails(legacy, parseVideoDetails({ playabilityStatus: { status: "UNPLAYABLE" } }), NOW);
  assert.equal(legacy.durationSeconds, null);
  assert.equal(durationDue(legacy, NOW), 0);
});

test("a failed ask (offline) records nothing and waits an hour", () => {
  const it = item();
  applyVideoDetails(it, { answered: false, durationSeconds: null, upcoming: false, live: false, premiereAt: "" }, NOW);
  assert.equal(it.durationSeconds, undefined);
  assert.equal(durationDue(it, NOW), 0);
  assert.equal(durationDue(it, new Date(NOW.getTime() + 3601_000)), 1);
});

test("a known length is never replaced by no length", () => {
  const it = item({ durationSeconds: 300 });
  applyVideoDetails(it, parseVideoDetails(liveAnswer), NOW);
  assert.equal(it.durationSeconds, 300);
});

test("the card says when an upcoming premiere airs, then ages it from the premiere", () => {
  const it = item({ premiereAt: new Date(START).toISOString() });
  assert.match(itemAge(it, NOW), /^Premieres tomorrow, /);
  assert.equal(itemAge(it, new Date(START + 2 * 3600_000)), "2 hours ago");
  assert.equal(itemAge(item(), NOW), "2 hours ago");
});

test("premiereText: today, tomorrow, and a weekday further out", () => {
  const base = new Date(2026, 11, 6, 9, 0); // local time
  assert.match(premiereText(new Date(2026, 11, 6, 15, 0).toISOString(), base), /^Premieres today, /);
  assert.match(premiereText(new Date(2026, 11, 7, 15, 0).toISOString(), base), /^Premieres tomorrow, /);
  const later = premiereText(new Date(2026, 11, 12, 15, 0).toISOString(), base);
  assert.match(later, /^Premieres /);
  assert.doesNotMatch(later, /today|tomorrow/);
  assert.match(later, /12/);
});

test("a premiere further out than the expiry window does not expire before it airs", () => {
  const far = item({
    published: new Date(NOW.getTime() - 10 * 86_400_000).toISOString(),
    premiereAt: new Date(NOW.getTime() + 2 * 86_400_000).toISOString(),
  });
  const plain = item({ videoId: "bbbbbbbbbbb", published: new Date(NOW.getTime() - 10 * 86_400_000).toISOString() });
  const { items } = expireItems([far, plain], 7, NOW);
  assert.deepEqual(items.map((i) => i.videoId), ["abcdefghijk"]);
});

test("merge: a real length from the other device beats a null", () => {
  const mine = item({ durationSeconds: null, durationAskedAt: NOW.toISOString() });
  const theirs = item({ durationSeconds: 754, premiereAt: new Date(START).toISOString() });
  for (const [a, b] of [[mine, theirs], [theirs, mine]] as const) {
    const left = emptyState();
    left.items = [{ ...a }];
    const right = emptyState();
    right.items = [{ ...b }];
    const merged = mergeStates(left, right).items[0];
    assert.equal(merged?.durationSeconds, 754);
    assert.equal(merged?.premiereAt, new Date(START).toISOString());
  }
});
