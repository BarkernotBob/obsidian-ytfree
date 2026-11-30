/**
 * Export your subscriptions as OPML (GitHub #141), so a phone RSS app such as
 * Reeder or NetNewsWire can poll each channel's YouTube feed and ping you when
 * a new video goes up. The plugin makes no YouTube request for this: it only
 * writes the feed list it already has into one vault file.
 *
 * Vault API only — no Node `fs`, no `Blob` download link — so it works the same
 * on iOS and Android, where the file is opened from Files and shared to the app.
 */
import type { Vault } from "obsidian";
import { feedUrl } from "./subscriptions.ts";
import type { Channel, SubscriptionsState } from "./subscriptions.ts";

/** Vault root, overwritten on every export. */
export const OPML_EXPORT_PATH = "YouTube for You subscriptions.opml";

/** The one folder outline every channel sits under. */
const FOLDER = "YouTube for You";

/** Characters XML 1.0 forbids outright; one in a title would sink the whole file. */
const NOT_XML = /[^\t\n\r\x20-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu;

/** Escape text for an XML attribute value. */
export function escapeXml(text: string): string {
  return text
    .replace(NOT_XML, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
    // Attribute normalisation would turn these into spaces otherwise.
    .replace(/\t/g, "&#9;")
    .replace(/\n/g, "&#10;")
    .replace(/\r/g, "&#13;");
}

/**
 * The channels you are subscribed to right now, sorted by name. A channel with
 * a removal or unsubscribe tombstone newer than its `addedAt` is left out — the
 * same rule `mergeStates` uses — so a channel the other device unsubscribed
 * from, not merged yet, is not exported.
 */
export function subscribedChannels(state: SubscriptionsState): Channel[] {
  const gone = new Map<string, string>();
  for (const entry of [...(state.removedChannels ?? []), ...(state.unsubscribedChannels ?? [])]) {
    const prior = gone.get(entry.id);
    if (!prior || entry.at > prior) gone.set(entry.id, entry.at);
  }
  // The newest `addedAt` any copy carries is the one a tombstone has to beat.
  const latestAdded = new Map<string, string>();
  for (const channel of state.channels) {
    const prior = latestAdded.get(channel.id);
    if (!prior || channel.addedAt > prior) latestAdded.set(channel.id, channel.addedAt);
  }
  const seen = new Set<string>();
  const channels: Channel[] = [];
  for (const channel of state.channels) {
    if (seen.has(channel.id)) continue;
    seen.add(channel.id);
    const at = gone.get(channel.id);
    if (at !== undefined && !((latestAdded.get(channel.id) ?? "") > at)) continue;
    channels.push(channel);
  }
  return channels.sort(
    (a, b) =>
      channelName(a).localeCompare(channelName(b), undefined, { sensitivity: "base" }) ||
      a.id.localeCompare(b.id),
  );
}

function channelName(channel: Channel): string {
  return channel.title.trim() || channel.id;
}

/** OPML 2.0 for the given state's subscribed channels. */
export function buildSubscriptionsOpml(state: SubscriptionsState, now: Date): string {
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    "  <head>",
    `    <title>${escapeXml(`${FOLDER} subscriptions`)}</title>`,
    `    <dateCreated>${now.toUTCString()}</dateCreated>`,
    "  </head>",
    "  <body>",
    `    <outline text="${FOLDER}" title="${FOLDER}">`,
  ];
  for (const channel of subscribedChannels(state)) {
    const name = escapeXml(channelName(channel));
    const id = encodeURIComponent(channel.id);
    lines.push(
      `      <outline type="rss" text="${name}" title="${name}" xmlUrl="${escapeXml(feedUrl(channel.id))}" htmlUrl="https://www.youtube.com/channel/${escapeXml(id)}"/>`,
    );
  }
  lines.push("    </outline>", "  </body>", "</opml>", "");
  return lines.join("\n");
}

export interface OpmlExport {
  count: number;
  path: string;
}

/** Write the OPML file to the vault root, replacing any earlier export. */
export async function exportSubscriptionsOpml(
  vault: Pick<Vault, "getFileByPath" | "create" | "modify">,
  state: SubscriptionsState,
  now = new Date(),
): Promise<OpmlExport> {
  const text = buildSubscriptionsOpml(state, now);
  const existing = vault.getFileByPath(OPML_EXPORT_PATH);
  if (existing) await vault.modify(existing, text);
  else {
    try {
      await vault.create(OPML_EXPORT_PATH, text);
    } catch (err) {
      // A second tap that landed while the first was still creating the file.
      const made = vault.getFileByPath(OPML_EXPORT_PATH);
      if (!made) throw err;
      await vault.modify(made, text);
    }
  }
  return { count: subscribedChannels(state).length, path: OPML_EXPORT_PATH };
}

/** The Notice both export buttons show. */
export function opmlExportNotice(result: OpmlExport): string {
  const what = `${result.count} ${result.count === 1 ? "channel" : "channels"}`;
  return `YouTube for You: exported ${what} to “${result.path}” in your vault root. Open it in your RSS app to get new-video alerts.`;
}
