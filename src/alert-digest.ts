/**
 * Who sends alerts, and when (docs/V1-SCOPE-ALERT-DIGEST.md).
 *
 * One device sends. Two devices deduping through one iCloud file cannot close
 * the window while a write is still on its way across, so the fix is a single
 * sender, chosen on the Alerts page and kept in the synced state file so every
 * device agrees who it is.
 *
 * The sender either sends right away (one push per poll that found something)
 * or on a schedule: every hour, every 4 hours, or once a day at an hour. A
 * scheduled send checks every channel first, then sends one push listing every
 * new video it has not announced yet.
 *
 * Everything here is pure. Local time is used for slots, so "8 AM" means 8 AM
 * where the sending device is.
 */

import { pickNotifiable } from "./notify.ts";
import type { HubItem } from "./subscriptions.ts";

export type AlertEvery = "now" | "1h" | "4h" | "daily";

export const ALERT_EVERY: readonly AlertEvery[] = ["now", "1h", "4h", "daily"];

export const DEFAULT_DIGEST_HOUR = 8;

/** The device that sends, and when it was picked. Later pick wins a merge. */
export interface AlertSender {
  id: string;
  label: string;
  at: string;
}

/** When the sender sends. Later choice wins a merge. */
export interface AlertSchedule {
  every: AlertEvery;
  /** 0 to 23, local time of the sending device. Used by "daily" only. */
  hour: number;
  at: string;
}

/**
 * Bytes a digest body may use. ntfy's limit is 4,096; above it the message
 * arrives as an attachment, which is not a notification any more. The rest is
 * headroom for the "+N more" line.
 */
export const DIGEST_BODY_BYTES = 3800;

export function isAlertEvery(value: unknown): value is AlertEvery {
  return typeof value === "string" && (ALERT_EVERY as readonly string[]).includes(value);
}

export function normalizeSender(raw: unknown): AlertSender | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Partial<AlertSender>;
  if (typeof r.id !== "string" || !r.id || typeof r.at !== "string") return undefined;
  return { id: r.id, label: typeof r.label === "string" ? r.label : "", at: r.at };
}

export function normalizeSchedule(raw: unknown): AlertSchedule | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Partial<AlertSchedule>;
  if (!isAlertEvery(r.every) || typeof r.at !== "string") return undefined;
  const hour = typeof r.hour === "number" && Number.isInteger(r.hour) && r.hour >= 0 && r.hour <= 23
    ? r.hour
    : DEFAULT_DIGEST_HOUR;
  return { every: r.every, hour, at: r.at };
}

/** The later of two stamped choices. On a tie, by id, so both devices agree. */
export function laterChoice<T extends { at: string }>(
  mine: T | undefined,
  theirs: T | undefined,
  tie: (x: T) => string = (x) => JSON.stringify(x),
): T | undefined {
  if (!mine) return theirs;
  if (!theirs) return mine;
  if (mine.at !== theirs.at) return mine.at > theirs.at ? mine : theirs;
  return tie(mine) >= tie(theirs) ? mine : theirs;
}

export function laterIso(a: string | undefined, b: string | undefined): string | undefined {
  if (!a) return b;
  if (!b) return a;
  return a > b ? a : b;
}

/**
 * The start of the slot `now` falls in, local time. A digest is due when the
 * last one went out before this.
 */
export function slotStart(every: Exclude<AlertEvery, "now">, hour: number, now: Date): Date {
  const start = new Date(now.getTime());
  start.setMinutes(0, 0, 0);
  if (every === "1h") return start;
  if (every === "4h") {
    start.setHours(start.getHours() - (start.getHours() % 4));
    return start;
  }
  start.setHours(hour);
  if (start.getTime() > now.getTime()) start.setDate(start.getDate() - 1);
  return start;
}

/**
 * Is a scheduled send due? Missed slots collapse into one: a Mac asleep
 * through 8 AM sends once when it wakes, not once per slot it slept through.
 * A schedule just chosen counts from when it was chosen, so picking "Every
 * hour" at 9:40 sends first at 10:00, not at once.
 */
export function digestDue(
  schedule: AlertSchedule | undefined,
  lastDigestAt: string | undefined,
  now: Date,
): boolean {
  if (!schedule || schedule.every === "now") return false;
  const last = laterIso(lastDigestAt, schedule.at);
  const lastMs = Date.parse(last ?? "");
  if (!Number.isFinite(lastMs)) return true;
  return lastMs < slotStart(schedule.every, schedule.hour, now).getTime();
}

/**
 * Every video in the Inbox that has not been announced, seen since this
 * device became the sender. The whole Inbox rather than this poll's additions:
 * a video the other device's poll brought in is just as new to you, and only
 * the sender will ever announce it. The `since` floor is what keeps a new
 * sender from announcing the Inbox it inherited.
 */
export function announceable(
  items: readonly HubItem[],
  notified: ReadonlyArray<{ id: string; at: string }>,
  since: string,
  options: { showWatched?: boolean; includeShorts?: boolean; blocked?: ReadonlySet<string> } = {},
): HubItem[] {
  return pickNotifiable(
    items.filter((item) => item.seenAt >= since),
    items,
    notified,
    options,
  ).sort((a, b) => (a.published > b.published ? -1 : a.published < b.published ? 1 : 0));
}

const encoder = new TextEncoder();

function bytes(text: string): number {
  return encoder.encode(text).length;
}

/**
 * One line per video, newest first, until the body would pass `maxBytes`; then
 * "+N more in the hub". Always under ntfy's limit, whatever the titles hold.
 */
export function digestMessage(
  videos: ReadonlyArray<{ title: string; channelTitle: string }>,
  maxBytes = DIGEST_BODY_BYTES,
): string {
  const lines: string[] = [];
  let used = 0;
  for (let i = 0; i < videos.length; i++) {
    const line = `• ${videos[i].title} — ${videos[i].channelTitle}`;
    const left = videos.length - i - 1;
    const tail = left > 0 ? `\n+${left} more in the hub` : "";
    const cost = bytes(line) + (lines.length ? 1 : 0);
    if (used + cost + bytes(tail) > maxBytes && lines.length > 0) {
      lines.push(`+${videos.length - i} more in the hub`);
      return lines.join("\n");
    }
    lines.push(line);
    used += cost;
  }
  return lines.join("\n");
}

/** What the Alerts page says about who sends. */
export function describeSender(sender: AlertSender | undefined, myId: string): string {
  if (!sender) return "No device sends alerts yet. Tap the button on the device that should.";
  if (sender.id === myId) return "This device sends the alerts.";
  return `${sender.label || "Another device"} sends the alerts. Other devices only fill the Inbox.`;
}
