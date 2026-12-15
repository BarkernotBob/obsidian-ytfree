/**
 * One alert sender and the scheduled digest (docs/V1-SCOPE-ALERT-DIGEST.md).
 * Pure rules only: slots, what is due, what is announced, how a long list fits.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  announceable,
  describeSender,
  digestDue,
  digestMessage,
  laterChoice,
  slotStart,
} from "../src/alert-digest.ts";
import { buildPayload, buildRequest } from "../src/notify.ts";
import { emptyState, mergeStates, normalizeState } from "../src/subscriptions.ts";
import type { HubItem } from "../src/subscriptions.ts";

function item(videoId: string, over: Partial<HubItem> = {}): HubItem {
  return {
    videoId,
    channelId: "UC6107grRI4m0o2-emgoDnAA",
    channelTitle: "A channel",
    title: `Video ${videoId}`,
    published: "2026-12-06T10:00:00.000Z",
    thumbnail: "",
    description: "",
    views: null,
    isShort: false,
    state: "new",
    seenAt: "2026-12-06T10:00:00.000Z",
    ...over,
  };
}

const local = (y: number, mo: number, d: number, h: number, mi = 0) => new Date(y, mo - 1, d, h, mi);

test("slots: top of the hour, every 4 hours from midnight, daily at the hour", () => {
  const now = local(2026, 12, 6, 9, 40);
  assert.equal(slotStart("1h", 8, now).getTime(), local(2026, 12, 6, 9).getTime());
  assert.equal(slotStart("4h", 8, now).getTime(), local(2026, 12, 6, 8).getTime());
  assert.equal(slotStart("daily", 8, now).getTime(), local(2026, 12, 6, 8).getTime());
  // Before today's hour, the slot is yesterday's.
  assert.equal(slotStart("daily", 10, now).getTime(), local(2026, 12, 5, 10).getTime());
});

test("a digest is due once per slot, never for a slot before the schedule was chosen", () => {
  const chosen = local(2026, 12, 6, 9, 40).toISOString();
  const schedule = { every: "1h" as const, hour: 8, at: chosen };
  assert.equal(digestDue(schedule, chosen, local(2026, 12, 6, 9, 59)), false);
  assert.equal(digestDue(schedule, chosen, local(2026, 12, 6, 10, 0)), true);
  const sent = local(2026, 12, 6, 10, 0).toISOString();
  assert.equal(digestDue(schedule, sent, local(2026, 12, 6, 10, 30)), false);
  assert.equal(digestDue({ ...schedule, every: "now" }, undefined, local(2026, 12, 6, 12)), false);
  assert.equal(digestDue(undefined, undefined, local(2026, 12, 6, 12)), false);
});

test("a Mac asleep through 8 AM sends once on waking, not once per missed slot", () => {
  const schedule = { every: "daily" as const, hour: 8, at: local(2026, 12, 1, 12).toISOString() };
  const lastSent = local(2026, 12, 5, 8, 1).toISOString();
  assert.equal(digestDue(schedule, lastSent, local(2026, 12, 6, 7, 59)), false);
  assert.equal(digestDue(schedule, lastSent, local(2026, 12, 6, 10, 0)), true);
  const caughtUp = local(2026, 12, 6, 10, 0).toISOString();
  assert.equal(digestDue(schedule, caughtUp, local(2026, 12, 6, 11, 0)), false);
});

test("announceable: the whole Inbox since the sender was picked, newest first, never twice", () => {
  const since = "2026-12-06T09:00:00.000Z";
  const items = [
    item("old00000000", { seenAt: "2026-12-06T08:00:00.000Z" }),
    item("aaaaaaaaaaa", { published: "2026-12-06T09:30:00.000Z" }),
    item("bbbbbbbbbbb", { published: "2026-12-06T09:45:00.000Z" }),
    item("kept0000000", { state: "kept" }),
    item("sent0000000"),
  ];
  const picked = announceable(items, [{ id: "sent0000000", at: since }], since);
  assert.deepEqual(
    picked.map((i) => i.videoId),
    ["bbbbbbbbbbb", "aaaaaaaaaaa"],
  );
});

test("a long digest stays under ntfy's 4,096 bytes and ends in +N more", () => {
  const videos = Array.from({ length: 60 }, (_, i) => ({
    title: `A fairly long video title number ${i} with some words in it`,
    channelTitle: "Some channel name",
  }));
  const body = digestMessage(videos);
  assert.ok(new TextEncoder().encode(body).length < 4096);
  const lines = body.split("\n");
  assert.match(lines[lines.length - 1], /^\+\d+ more in the hub$/);
  const shown = lines.length - 1;
  assert.equal(Number(lines[lines.length - 1].match(/\d+/)![0]), 60 - shown);
  assert.ok(shown >= 30);
});

test("a short digest lists everything, no +N line", () => {
  const body = digestMessage([
    { title: "One", channelTitle: "A" },
    { title: "Two", channelTitle: "B" },
    { title: "Three", channelTitle: "C" },
    { title: "Four", channelTitle: "D" },
  ]);
  assert.equal(body, "• One — A\n• Two — B\n• Three — C\n• Four — D");
});

test("the digest payload uses the full list; tap opens the hub", () => {
  const items = Array.from({ length: 5 }, (_, i) => item(`vid${String(i).padStart(8, "0")}`));
  const payload = buildPayload(items, new Date(), { digest: true });
  assert.equal(payload.message.split("\n").length, 5);
  assert.equal(buildRequest(payload, "text").headers.Click, "obsidian://ytfree?view=subscriptions");
  // Right away keeps the short form.
  assert.match(buildPayload(items, new Date()).message, /^5 new videos from/);
});

test("sender and schedule survive the file and a merge; the later pick wins", () => {
  const mac = { id: "mac", label: "Your Mac", at: "2026-12-06T10:00:00.000Z" };
  const phone = { id: "phone", label: "Your iPhone", at: "2026-12-06T11:00:00.000Z" };
  const a = { ...emptyState(), alertSender: mac, lastDigestAt: "2026-12-06T12:00:00.000Z" };
  const b = {
    ...emptyState(),
    alertSender: phone,
    alertSchedule: { every: "daily" as const, hour: 8, at: "2026-12-06T09:00:00.000Z" },
    lastDigestAt: "2026-12-06T08:00:00.000Z",
  };
  const merged = mergeStates(a, b);
  assert.equal(merged.alertSender?.id, "phone");
  assert.equal(merged.alertSchedule?.every, "daily");
  assert.equal(merged.lastDigestAt, "2026-12-06T12:00:00.000Z");
  const round = normalizeState(JSON.parse(JSON.stringify(merged)));
  assert.deepEqual(round.alertSender, phone);
  assert.equal(round.alertSchedule?.hour, 8);
  // Junk degrades to nothing, not to a crash.
  const junk = normalizeState({ alertSender: { id: 3 }, alertSchedule: { every: "weekly", at: "x" } });
  assert.equal(junk.alertSender, undefined);
  assert.equal(junk.alertSchedule, undefined);
  assert.equal(laterChoice(undefined, mac), mac);
});

test("the Alerts page says who sends", () => {
  assert.match(describeSender(undefined, "me"), /No device/);
  assert.equal(describeSender({ id: "me", label: "Your Mac", at: "" }, "me"), "This device sends the alerts.");
  assert.match(describeSender({ id: "mac", label: "Your Mac", at: "" }, "me"), /^Your Mac sends/);
});
