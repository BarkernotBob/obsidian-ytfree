/**
 * The subscriptions hub: the state file, the poller, and the view.
 *
 * Everything here needs Obsidian or the network. The rules it applies — what
 * merges, what expires, what a note looks like — live in `subscriptions.ts` and
 * are tested there.
 */

import { addPreviewHubTab } from "./preview-hub.ts";
import { botCheck } from "./bot-check.ts";
import { governor } from "./request-governor.ts";
import { DURATIONS_PER_POLL, stalestFirst } from "./feed-schedule.ts";
import {
  App,
  ButtonComponent,
  ItemView,
  Menu,
  Modal,
  Notice,
  Platform,
  Setting,
  TFile,
  TFolder,
  WorkspaceLeaf,
  normalizePath,
  requestUrl,
  setIcon,
} from "obsidian";
import { SEARCH_YT_ICON, YT_ICON } from "./icon";
import type { Channel, HubFilter, HubItem, SubscriptionsState, UnsubscribeUndo, VideoNote } from "./subscriptions";
import {
  buildWatchLaterNote,
  deskSub,
  emptyState,
  extractChannelIdFromHtml,
  forgetVideo,
  hideItem,
  keepItem,
  noteOnlyItem,
  historyOnlyItem,
  parseChannelInput,
  parseSubscriptionsCsv,
  expireItems,
  feedUrl,
  isFirstSight,
  lastUploads,
  noteFeedFailure,
  noteFeedSuccess,
  withRetries,
  FEED_ATTEMPTS,
  FEED_BACKOFF_MS,
  formatDuration,
  applyVideoDetails,
  durationDue,
  isUpcomingPremiere,
  itemAge,
  formatViews,
  mergeItems,
  mergeStates,
  normalizeState,
  parseChannelFeed,
  phoneSubParts,
  relativeAge,
  rememberVideo,
  restoreItem,
  sanitizeFileName,
  searchResultToItem,
  shortsCheck,
  undoUnsubscribe,
  unsubscribeChannel,
  visibleItems,
} from "./subscriptions";
import { SyncedFile, adapterDisk, appLocalCopy } from "./synced-file";
import { listFingerprint } from "./state-sync";
import { PLUGIN_PAGE_URI } from "./update-check.ts";
import type { UpdateChecker } from "./update-check.ts";

/** What the hub needs of the update check. */
export type UpdateNotice = Pick<UpdateChecker, "available" | "dismiss" | "onChange">;
import {
  buildPayload,
  notificationsReady,
  rememberNotified,
  sendNotification,
  testPayload,
  unclaimed,
} from "./notify";
import type { NotificationSettings, Post, SendOutcome } from "./notify";
import {
  DEFAULT_DIGEST_HOUR,
  announceable,
  digestDue,
  type AlertEvery,
  type AlertSchedule,
  type AlertSender,
} from "./alert-digest";
import { deviceId } from "./history-store";
import { FoldTracker } from "./fold";
import { avatarHue, avatarInitial, hubSlots, searchSlots, shownCount, watchedFraction } from "./cards";
import type { CardActionKey, CardFacts, CardSlot } from "./cards";
import {
  browseChannel,
  fetchPublishDate,
  fetchTranscriptCues,
  fetchVideoDetails,
  searchChannels,
  searchYouTube,
} from "./innertube";
import { classifyAddChannelInput, resultButton, searchStatus } from "./channel-search";
import type { ChannelResult } from "./channel-search";
import {
  BACKFILL_MAX_PAGES,
  backfillItem,
  backfillMessage,
  feedWindowRolled,
  horizonDays,
  walkBackfillPage,
} from "./backfill";
import { parseYouTubeLink } from "./handoff";
import { markDestructive } from "./destructive";
import {
  HIDDEN_CHANNELS_LIMIT,
  REMOVED_VIDEOS_LIMIT,
  activeBlocks,
  blockedIds,
  isResultBlocked,
  liftHides,
  setBlocked,
} from "./search-blocklist";
import type { BlockEntry } from "./search-blocklist";
import { AGE_RESTRICTED_LIMIT } from "./age-restricted.ts";
import type { ChannelHeader } from "./channel";
import { nextChannelPage } from "./channel";
import { resolvePreviewChannel } from "./preview";
import { followIndexAt, groupCues, restingScrollTop } from "./transcript";
import type { Paragraph } from "./transcript";
import { collectPages } from "./search";
import type { SearchResult } from "./search";
import {
  DURATION_OPTIONS,
  FEATURE_OPTIONS,
  SORT_OPTIONS,
  UPLOAD_DATE_OPTIONS,
  defaultFilters,
  isDefaultFilters,
  nonDefaultFilters,
} from "./search-params";
import type { SearchFilters } from "./search-params";
import { channelScreen, searchScreen } from "./search-screen";
import {
  MANAGE_EXPLAINER,
  TAKEOUT_STEPS,
  TAKEOUT_URL,
  filterChannels,
  manageRowMeta,
  searchChannelMenu,
  subscribeButton,
  subscribedNotice,
  subscriptionsHeading,
  unsubscribedNotice,
  unsubscribedRow,
} from "./subscribe";
import type { SearchScreenCopy, SearchScreenKind } from "./search-screen";
import { showThumbnail, thumbnailCandidates } from "./thumbnail";
import type { HistoryStore } from "./history-store.ts";
import { statsLine } from "./history.ts";
import { wireClearButton } from "./search-clear.ts";
import { exportSubscriptionsOpml, opmlExportNotice } from "./opml.ts";

export const HUB_VIEW_TYPE = "ytfree-hub";

/**
 * How the hub asks for a player without knowing what one is.
 *
 * The whole engine lives in the plugin — stream resolution, recovery, Smart
 * Speed, the progress store — and the hub's business is cards and lists. This
 * one function is the entire seam between them: give me a player for this video
 * in this box, and give me back the way to stop it.
 */
export type PreviewMount = (
  host: HTMLElement,
  videoId: string,
  /** What the sheet knows about the video, for watch history (GitHub #48). */
  meta?: { title: string; channel: string; channelId: string },
  /** Close the sheet: the player's hub button does this before showing the hub. */
  close?: () => void,
) => Promise<PreviewHandle>;

/**
 * What the hub is allowed to do with the player it asked for.
 *
 * `destroy` is the contract that matters — nothing else will tear a preview
 * down. `seek` and `currentTime` exist for the transcript beside it: a line is
 * a place to jump to, and the line being spoken has to be the one lit up.
 */
export interface PreviewHandle {
  destroy: () => void;
  /**
   * The sheet is closing. Tear the player down *unless* it is in
   * Picture-in-Picture and nothing else is taking the video over, in which case
   * it plays on and this answers `true` — the caller says so and stops holding
   * the handle. `handingOver` is Watch or Remove: something else is about to
   * own this video, so it never keeps playing. See `src/preview.ts`.
   */
  release: (handingOver: boolean) => boolean;
  seek: (seconds: number) => void;
  /** Seek and stay paused: a link's timestamp, not a Play press. */
  cue: (seconds: number) => void;
  currentTime: () => number;
}

/**
 * Offer the two ways to share a video, against the control that was pressed.
 *
 * The same seam the player bar uses, so Preview's Share and the Share on a
 * playing note's control bar are one behaviour with two buttons rather than
 * two behaviours that have to be kept saying the same thing.
 */
export type ShareMenu = (anchor: HTMLElement, videoId: string, seconds: number) => void;

export interface HubSettings {
  pollMinutes: number;
  expiryDays: number;
  includeShorts: boolean;
  watchLaterFolder: string;
  /**
   * Keep items marked watched in the Inbox. Only the removed account sync ever
   * marked an item watched (GitHub #64), so the plugin passes true and any old
   * marks no longer hide anything.
   */
  showWatched: boolean;
  /** Which captions Preview asks for — the same setting the note fetch uses. */
  transcriptLanguage: string;
  /**
   * How long a transcript paragraph runs, in seconds — the same setting the
   * note fetch groups by. Preview used to show raw caption cues, which is a
   * line a second: unreadable, and nothing like the transcript the same video
   * gets in a note.
   */
  transcriptIntervalSeconds: number;
  /** Where a poll announces new Inbox videos, and whether it does at all. */
  notifications: NotificationSettings;
}

/**
 * The webhook POST, through Obsidian's own request layer.
 *
 * `requestUrl` rather than `fetch` for the reason everything else here uses it:
 * it is not subject to the origin checks a renderer's `fetch` is, so an
 * arbitrary user-supplied URL works on the phone as well as the Mac.
 *
 * `throw: true` on purpose — a 4xx or 5xx from the webhook is a failure worth
 * reporting to the test button, and `sendNotification` is what turns any throw
 * from here into a logged line rather than a broken poll.
 */
const postWebhook: Post = async ({ url, body, contentType, headers }) => {
  await requestUrl({
    url,
    method: "POST",
    contentType,
    headers: { ...headers, "Content-Type": contentType },
    body,
    throw: true,
  });
};

/**
 * A vault folder as the user typed it, in the form the vault API wants: one
 * kind of slash, none at either end. Blank stays blank (the vault root).
 */
/**
 * Every search and filter box in the app, built one way: a leading glass, the
 * box, the × that empties it (`wireClearButton`), and optionally a run button,
 * all inside one frame that takes the focus ring. One builder so the boxes
 * cannot drift apart in look or behaviour.
 */
interface SearchFieldOptions {
  placeholder: string;
  label: string;
  value?: string;
  /** A run button at the right edge; left out for boxes that filter as you type. */
  go?: { label: string; onRun: (query: string) => void };
}

interface SearchField {
  field: HTMLElement;
  input: HTMLInputElement;
  /** Shows or hides the × after code changes the text (which fires no event). */
  syncClear: () => void;
}

function buildSearchField(parent: HTMLElement, opts: SearchFieldOptions): SearchField {
  const field = parent.createDiv({ cls: "ytfree-search-field" });
  setIcon(field.createSpan({ cls: "ytfree-search-field-icon" }), "search");
  const input = field.createEl("input", {
    cls: "ytfree-search-field-input",
    type: "search",
    attr: {
      placeholder: opts.placeholder,
      enterkeyhint: "search",
      autocapitalize: "off",
      autocorrect: "off",
      spellcheck: "false",
      "aria-label": opts.label,
    },
  });
  input.value = opts.value ?? "";

  const clear = field.createEl("button", {
    // `clickable-icon` is Obsidian's bare icon button: no box, no shadow,
    // the same treatment as the clear button in Obsidian's own search.
    cls: "ytfree-search-field-clear clickable-icon",
    attr: { type: "button", "aria-label": "Clear search", title: "Clear search" },
  });
  setIcon(clear, "x-circle");
  const syncClear = wireClearButton(input, clear);

  if (opts.go) {
    const { label, onRun } = opts.go;
    const go = field.createEl("button", {
      cls: "ytfree-search-field-go",
      attr: { type: "button", "aria-label": label, title: label },
    });
    setIcon(go, "arrow-right");
    go.addEventListener("click", () => onRun(input.value));
  }
  return { field, input, syncClear };
}

function vaultFolder(typed: string): string {
  const folder = normalizePath(typed.trim());
  return folder === "/" ? "" : folder;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => window.setTimeout(resolve, ms));

/**
 * How long a save waits before trying again after refusing to write.
 *
 * Long enough that an iCloud download has finished, short enough that a device
 * nobody touches again still gets its change out.
 */
const SAVE_RETRY_MS = 20_000;

/**
 * How often an open hub re-reads the state file.
 *
 * The poll is hourly, which is the right interval for asking YouTube what is
 * new and far too long for noticing that the phone removed something a minute
 * ago. A stat every five seconds costs nothing and is the difference between
 * "the two devices agree" and "the two devices agree eventually" (V1-SCOPE-SYNC).
 */
export const HUB_REFRESH_MS = 5_000;

/** Run `worker` over `items`, at most `limit` in flight. */
async function mapLimit<T>(items: T[], limit: number, worker: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  const runners = Array.from({ length: Math.min(limit, queue.length) }, async () => {
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
      await worker(next);
    }
  });
  await Promise.all(runners);
}

/**
 * Why a listener is being told to redraw.
 *
 * A local click already updated its own card, and redrawing the whole list
 * under the finger that clicked it is the one thing the UI must never do. A
 * merge is different: the change came from the other device, nothing on screen
 * reflects it, and the list is exactly what has to be rebuilt. The view needs to
 * tell them apart, so it is told. "channels" is an unsubscribe or its Undo: no
 * card was clicked, and a whole channel's videos came or went, so it redraws
 * like a merge.
 */
export type ChangeReason = "local" | "merge" | "channels";

/**
 * What one save did: whether it reached disk, and what was there before it.
 *
 * Two facts rather than one, because they answer different questions and the
 * old single answer conflated them — see `saveReporting`.
 */
export class SubscriptionsStore {
  polling = false;
  /** Bumped on every change so open views can redraw — see `ChangeReason`. */
  private listeners = new Set<(reason: ChangeReason) => void>();
  /**
   * The file, and the rules for sharing it with the other device — merge on
   * save, write back what it is missing, a device-local copy, conflict copies.
   * See `synced-file.ts` and docs/V1-SCOPE-SYNC.md.
   */
  private file: SyncedFile<SubscriptionsState>;

  constructor(
    private app: App,
    statePath: string,
    private settings: () => HubSettings,
  ) {
    this.file = new SyncedFile(
      adapterDisk(app.vault.adapter),
      statePath,
      { empty: emptyState, parse: normalizeState, merge: mergeStates },
      appLocalCopy(app, "ytfree-sync-subscriptions"),
    );
  }

  /** The live state. One object, mutated in place by the actions below. */
  get state(): SubscriptionsState {
    return this.file.state;
  }

  set state(value: SubscriptionsState) {
    this.file.state = value;
  }

  onChange(listener: (reason: ChangeReason) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(reason: ChangeReason = "local"): void {
    for (const listener of this.listeners) listener(reason);
  }

  async load(): Promise<void> {
    // Owed when this device's local copy held a decision the file lost — the
    // app was killed, or its last write lost a collision with the other device.
    if (await this.file.load()) void this.save();
  }

  /**
   * Write the state — by merging into what is on disk, or not at all.
   *
   * Both devices hold the file open, so a plain write means the last device to
   * save wins the entire file (014); a save is a merge. When the read fails,
   * nothing is written (034). Serialized inside `SyncedFile`.
   *
   * Returns the copy that was on disk *before* the merge, or null if there was
   * none. That is the only place a caller can learn what the other device had
   * decided while it was busy — which is how a poll knows whether the Mac has
   * already sent the notification it was about to send. See `notifyNewItems`.
   */
  save(): Promise<SubscriptionsState | null> {
    return this.saveReporting().then((outcome) => outcome.disk);
  }

  /**
   * The same save, for the one caller that has to know whether it landed: the
   * tidy sweep trashes a note on the strength of the tombstone reaching disk
   * (issue 042). See `sweepAway`.
   */
  private async saveReporting(): Promise<{ written: boolean; disk: SubscriptionsState | null }> {
    const before = listFingerprint(this.state);
    const outcome = await this.file.save();
    if (!outcome.landed) {
      console.error("YouTube for You: state file unreadable, not overwriting it. Will retry.");
      this.scheduleRetry();
      return { written: false, disk: null };
    }
    if (listFingerprint(this.state) !== before) this.emit("merge");
    return { written: true, disk: outcome.disk };
  }

  /** Set when a save was refused, so an unattended device still catches up. */
  private retry: number | null = null;

  private scheduleRetry(): void {
    if (this.retry !== null) return;
    this.retry = window.setTimeout(() => {
      this.retry = null;
      void this.save();
    }, SAVE_RETRY_MS);
  }

  /** Stop the retry timer — the plugin is unloading. */
  dispose(): void {
    if (this.retry !== null) window.clearTimeout(this.retry);
    this.retry = null;
  }

  /**
   * Pick up decisions made on the other device, and send back any this device
   * made that the file has lost.
   *
   * A stat, and a read only when the file has actually moved — cheap enough to
   * call on every hub open, every poll tick, every focus and on a timer while
   * the hub is open.
   */
  async refreshFromDisk(): Promise<void> {
    const before = listFingerprint(this.state);
    await this.file.refresh();
    if (listFingerprint(this.state) !== before) this.emit("merge");
  }

  // ------------------------------------------------------------- channels

  addChannels(incoming: Array<{ id: string; title: string }>): number {
    const before = this.state.channels.length;
    const byId = new Map(this.state.channels.map((c) => [c.id, c]));
    for (const channel of incoming) {
      if (byId.has(channel.id)) continue;
      byId.set(channel.id, {
        id: channel.id,
        title: channel.title,
        addedAt: new Date().toISOString(),
        error: null,
      });
    }
    const fresh = incoming.filter((c) => !this.state.channels.some((k) => k.id === c.id));
    this.state.channels = [...byId.values()];
    this.liftSearchHides(fresh.map((c) => c.id));
    this.emit();
    void this.save();
    return this.state.channels.length - before;
  }

  /**
   * Undo a subscribe made a moment ago in the Add channels sheet (GitHub #108).
   * Not `unsubscribeChannel`, which is the hub's Unsubscribe and takes the channel's
   * undecided videos with it: this only stops polling, with the same tombstone
   * an unsubscribe on YouTube gets, so nothing already in the hub is touched and
   * the other device does not hand the channel back.
   */
  undoSubscribe(channelId: string): void {
    this.state.channels = this.state.channels.filter((c) => c.id !== channelId);
    this.state.unsubscribedChannels = [
      ...(this.state.unsubscribedChannels ?? []).filter((r) => r.id !== channelId),
      { id: channelId, at: new Date().toISOString() },
    ];
    this.emit();
    void this.save();
  }

  // ------------------------------------------------------ search blocklist

  /** Whether a search or channel-screen result stays off the screen (issue 047). */
  isBlockedResult(
    result: { videoId: string; channelId: string },
    where: "search" | "channel",
  ): boolean {
    if (this.isAgeRestricted(result.videoId)) return true;
    return isResultBlocked(
      result,
      where,
      blockedIds(this.state.searchHiddenChannels),
      new Set(this.state.channels.map((c) => c.id)),
    );
  }

  // -------------------------------------------------------- age-restricted

  /** Every video known to be age-restricted (GitHub #111). */
  ageBlocked(): Set<string> {
    return blockedIds(this.state.ageRestricted);
  }

  isAgeRestricted(videoId: string): boolean {
    return this.ageBlocked().has(videoId);
  }

  /**
   * Remember an age-restricted video, wherever it was found: hidden from every
   * list from now on, on both devices, and refused on Play.
   */
  markAgeRestricted(videoId: string): void {
    const item = this.itemFor(videoId);
    if (item) delete item.ageCheck;
    if (this.isAgeRestricted(videoId)) return;
    this.state.ageRestricted = setBlocked(
      this.state.ageRestricted,
      { id: videoId, title: item?.title ?? "" },
      true,
      new Date(),
      AGE_RESTRICTED_LIMIT,
    );
    this.emit();
    void this.save();
  }


  /** Hidden from search: it lists as a text card, and sits on the Hidden list. */
  isHiddenFromSearch(videoId: string): boolean {
    return blockedIds(this.state.searchRemovedVideos).has(videoId);
  }

  /** Hide a search result (lasting, synced), or (with `removed` false) unhide it. */
  setSearchRemoved(video: { videoId: string; title: string }, removed: boolean): void {
    this.state.searchRemovedVideos = setBlocked(
      this.state.searchRemovedVideos,
      { id: video.videoId, title: video.title },
      removed,
      new Date(),
      REMOVED_VIDEOS_LIMIT,
    );
    this.emit();
    void this.save();
  }

  /** Hide a channel from search, or (with `hidden` false) show it again. */
  setSearchHidden(channel: { id: string; title: string }, hidden: boolean): void {
    this.state.searchHiddenChannels = setBlocked(
      this.state.searchHiddenChannels,
      channel,
      hidden,
      new Date(),
      HIDDEN_CHANNELS_LIMIT,
    );
    this.emit();
    void this.save();
  }

  removedSearchVideos(): BlockEntry[] {
    return activeBlocks(this.state.searchRemovedVideos);
  }

  hiddenSearchChannels(): BlockEntry[] {
    return activeBlocks(this.state.searchHiddenChannels);
  }

  /**
   * Subscribing to a channel you hid from search drops the hide, and says so:
   * a channel you follow vanishing from search would read as a bug.
   */
  private liftSearchHides(channelIds: string[]): void {
    const { list, lifted } = liftHides(this.state.searchHiddenChannels, channelIds, new Date());
    if (lifted.length === 0) return;
    this.state.searchHiddenChannels = list;
    const names = lifted.map((entry) => entry.title || entry.id).join(", ");
    new Notice(`YouTube for You: subscribed, so ${names} is no longer hidden from search.`);
  }

  /**
   * Unsubscribe inside YouTube for You: the channel and everything of its we
   * have not kept leave the hub. Notes already made from it stay — the plugin
   * never deletes a file. Returns what Undo needs, or null if it was not here.
   */
  unsubscribeChannel(channelId: string): UnsubscribeUndo | null {
    const undo = unsubscribeChannel(this.state, channelId, new Date());
    if (!undo) return null;
    this.emit("channels");
    void this.save();
    return undo;
  }

  /** Put an unsubscribed channel back, videos and all. */
  undoUnsubscribe(undo: UnsubscribeUndo): void {
    undoUnsubscribe(this.state, undo, new Date());
    this.emit("channels");
    void this.save();
  }

  // ----------------------------------------------------------------- poll

  /**
   * One poll round: the feeds of the channels checked longest ago, at most
   * `ROUND_MAX_CHANNELS` of them, one at a time with a random gap (GitHub #66).
   * A short list is all one round, so nothing changed for it; a big import is
   * spread across the period instead of fetched in one burst. Resolves to how
   * many channels this round checked.
   */
  async poll(): Promise<number> {
    if (this.polling) return 0;
    // Feeds, durations and backfills: the burst a bot-check pause exists to
    // stop (GitHub #31). The hub's status line says why.
    if (botCheck.isPaused()) return 0;
    // Before anything: a poll ends in a save, and a save built on a stale copy
    // of the file is what used to undo the other device's decisions.
    await this.refreshFromDisk();
    if (this.state.channels.length === 0) return 0;
    this.polling = true;
    this.emit();

    const now = new Date();
    // A device that has never polled seeds its notified list without sending:
    // a fresh install importing three hundred channels should not announce
    // itself with a push about fifteen hundred videos it just discovered.
    const seeding = this.state.lastPolledAt === null;
    // Read before this poll overwrites it: lets a phone tell whether a desktop
    // is around before it makes itself the alert sender.
    const desktopAround = this.state.lastPolledBy === "desktop";
    const added: HubItem[] = [];
    // The same rule per channel: a channel fetched for the first time (fresh
    // from an import, whose later rounds are no longer "seeding") fills the
    // hub without a push about every video in its feed.
    const quiet = new Set<string>();
    // Every channel, stalest first (GitHub #66). Rounds and spacing were tried
    // and dropped: 3,710 feeds from one home IP, 300 at once and 1,800 over half
    // an hour, met no failure and no bot check (2026-11-09, scripts/feed-torture.ts).
    const round = stalestFirst(this.state.channels);
    // Channels whose whole feed window rolled since the last poll (048), with
    // what the hub knew before this poll merged anything.
    const gaps: Array<{ channel: Channel; knownBefore: Set<string> }> = [];
    const horizon = horizonDays(this.settings().expiryDays);
    let checked = 0;
    try {
      await mapLimit(round, 5, async (picked) => {
        // A paused breaker stops the poll where it is (a bot check can trip
        // on any request, this one's included).
        if (botCheck.isPaused()) return;
        // Looked up again: a refresh from disk during the poll replaces the
        // state, and a stamp on the old object would be lost.
        const channel = this.state.channels.find((c) => c.id === picked.id);
        if (!channel) return;
        checked += 1;
        const firstSight = isFirstSight(channel, this.state.items);
        // Checked, whether the feed answers or not: a failing channel waits for
        // its turn like the rest instead of heading every round.
        channel.polledAt = now.toISOString();
        try {
          // Retried, because the endpoint fails at random — see FEED_ATTEMPTS.
          const response = await withRetries(
            () => governor.run("feed", () => requestUrl({ url: feedUrl(channel.id), throw: true })),
            FEED_ATTEMPTS,
            FEED_BACKOFF_MS,
            sleep,
          );
          const feed = parseChannelFeed(response.text);
          // The feed's own title is authoritative; a Takeout export goes stale.
          if (feed.channelTitle) channel.title = feed.channelTitle;
          noteFeedSuccess(channel);
          // Before the merge, or every entry is "known" and no gap is ever seen.
          // A failed fetch never gets here, so a flaky endpoint cannot look
          // like an empty window and trigger a backfill.
          const channelItems = this.state.items.filter((item) => item.channelId === channel.id);
          const deleted = this.state.deletedVideos ?? [];
          if (!seeding && feedWindowRolled(feed.entries, channelItems, deleted, now, horizon)) {
            const knownBefore = new Set(this.state.items.map((item) => item.videoId));
            for (const entry of deleted) knownBefore.add(entry.id);
            gaps.push({ channel, knownBefore });
          }
          const merged = mergeItems(
            this.state.items,
            channel,
            feed.entries,
            now,
            this.state.deletedVideos ?? [],
          );
          this.state.items = merged.items;
          added.push(...merged.added);
          if (firstSight) for (const item of merged.added) quiet.add(item.videoId);
        } catch (err) {
          // Counted, and shown only after several polls running have failed. A
          // channel that is genuinely gone still surfaces; a bad afternoon at
          // Google no longer paints half the list red.
          noteFeedFailure(channel, err instanceof Error ? err.message : String(err));
        }
      });

      // One channel at a time, and only the ones that showed a gap. A failure
      // leaves the poll's own results alone, and is not retried: the feed has
      // been merged, so the next poll overlaps and sees no gap.
      for (const gap of gaps) {
        // Background work: stops for the hour at the cap (GitHub #36).
        if (!governor.backgroundRoom()) break;
        try {
          const filled = await this.backfillChannel(gap.channel, gap.knownBefore, horizon, now);
          added.push(...filled);
        } catch (err) {
          console.error(`YouTube for You: backfill for ${gap.channel.title} failed.`, err);
        }
      }

      // Expire before probing: on a fresh import this is the difference between
      // a few dozen probes and fifteen hundred.
      const expired = expireItems(this.state.items, this.settings().expiryDays, now);
      this.state.items = expired.items;

      // Age checks before anything else spends the budget: a new feed item is
      // held out of the Inbox until one has run (GitHub #111).
      added.push(...(await this.checkAges()));

      // Durations first: they decide which videos need the Shorts check.
      await this.backfillDurations(DURATIONS_PER_POLL);

      // Telling a Short from a long-form video meant reading a redirect status
      // with Node's `https`, which went in 0.2.2 (store scan). What is left is
      // the duration rule: a video known to run over 3 minutes is not a Short
      // (GitHub #66 G4). Anything else keeps `isShort` null.
      for (const item of this.state.items) if (shortsCheck(item) === "long") item.isShort = false;

      this.state.lastPolledAt = now.toISOString();
      // Which kind of device polled, so the phone can leave it to the desktop.
      this.state.lastPolledBy = Platform.isDesktopApp ? "desktop" : "phone";
    } finally {
      this.polling = false;
      this.emit();
      // The claim and the send both live here, after the save, so that a feed
      // that threw halfway through still writes what it did get — and so that
      // nothing about a notification can decide whether a poll succeeded.
      await this.notifyNewItems(added, seeding, quiet, desktopAround);
    }
    return checked;
  }

  /**
   * Fill one channel's gap from its Videos tab (048): newest first, from just
   * below what the feed delivered, until a video the hub already knew or the
   * horizon. Real publish dates, so expiry and sorting treat these exactly as
   * feed items. Says what it did, once.
   */
  private async backfillChannel(
    channel: Channel,
    knownBefore: ReadonlySet<string>,
    horizon: number,
    now: Date,
  ): Promise<HubItem[]> {
    const justAdded = new Set(
      this.state.items
        .filter((item) => item.channelId === channel.id && !knownBefore.has(item.videoId))
        .map((item) => item.videoId),
    );
    const identity = { channelId: channel.id, channelTitle: channel.title };
    const found: SearchResult[] = [];
    let continuation: string | null = null;
    for (let page = 0; page < BACKFILL_MAX_PAGES; page++) {
      const result = await browseChannel(identity, null, continuation);
      const walk = walkBackfillPage(result.results, knownBefore, justAdded, horizon);
      found.push(...walk.take);
      continuation = result.continuation;
      if (walk.done || !continuation) break;
    }
    if (found.length === 0) return [];

    const items: HubItem[] = [];
    await mapLimit(found, 3, async (result) => {
      const [details, published] = await Promise.all([
        fetchVideoDetails(result.videoId),
        fetchPublishDate(result.videoId),
      ]);
      items.push(
        backfillItem(result, channel, { ...details, published }, now),
      );
    });
    // Checked again after the round trips: a merge from the other device can
    // have landed one of these meanwhile. Never a duplicate.
    const present = new Set(this.state.items.map((item) => item.videoId));
    const fresh = items.filter((item) => !present.has(item.videoId));
    this.state.items.push(...fresh);
    if (fresh.length) new Notice(`YouTube for You: ${backfillMessage(channel.title, fresh)}`, 10000);
    return fresh;
  }

  /**
   * Tell whatever is on the other end of the webhook that the Inbox moved.
   *
   * Order matters and is the whole dedupe story. The claim is written into
   * `notifiedVideos` *before* the save, and the save returns the copy that was
   * on disk before it merged — so anything the other device had already claimed
   * while this one was fetching feeds is dropped here rather than sent twice.
   * The rules are pure and live in `notify.ts`; this is only the plumbing.
   *
   * Nothing in here can fail the poll. `sendNotification` resolves on every
   * path, and the two awaits around it are the ones the poll was making anyway.
   */
  private async notifyNewItems(
    added: HubItem[],
    seeding: boolean,
    quiet: ReadonlySet<string> = new Set(),
    desktopAround = false,
  ): Promise<void> {
    const settings = this.settings();
    const ready = notificationsReady(settings.notifications);

    // Quiet videos are claimed by whichever device found them, sender or not:
    // a seeding poll or a channel's first fetch, so they never become a push
    // about a feed's whole back catalogue. Held age checks the same way (#111).
    const quietClaims = added
      .filter((item) => seeding || quiet.has(item.videoId))
      .map((item) => item.videoId);
    if (quietClaims.length) {
      this.state.notifiedVideos = rememberNotified(this.state.notifiedVideos ?? [], quietClaims, new Date());
    }

    // Upgrading with alerts already on: the first device to poll becomes the
    // sender, so nobody is left without alerts. A phone defers to a desktop
    // that polls too; the Alerts page can move it either way.
    if (!this.state.alertSender && ready && (Platform.isDesktopApp || !desktopAround)) {
      this.claimAlertSender();
    }

    // Only the sender announces, and only right away here; a schedule sends
    // from `runDigestIfDue`. The rest of the devices just fill the Inbox.
    const sender = this.state.alertSender;
    const every = this.state.alertSchedule?.every ?? "now";
    const candidates =
      !seeding && sender?.id === deviceId() && every === "now"
        ? announceable(this.state.items, this.state.notifiedVideos ?? [], sender.at, this.alertFilters())
        : [];
    if (candidates.length) {
      this.state.notifiedVideos = rememberNotified(
        this.state.notifiedVideos ?? [],
        candidates.map((item) => item.videoId),
        new Date(),
      );
    }

    const disk = await this.save();
    if (!candidates.length || !ready) return;

    // A second guard for the moment the sender changes hands.
    const mine = unclaimed(candidates, disk?.notifiedVideos ?? []);
    if (!mine.length) return;
    await sendNotification(settings.notifications, buildPayload(mine, new Date()), postWebhook);
  }

  private alertFilters(): { showWatched: boolean; includeShorts: boolean; blocked: Set<string> } {
    const settings = this.settings();
    return {
      showWatched: settings.showWatched,
      includeShorts: settings.includeShorts,
      blocked: this.ageBlocked(),
    };
  }

  /** The device that sends alerts, from the synced state. */
  alertSender(): AlertSender | undefined {
    return this.state.alertSender;
  }

  alertSchedule(): AlertSchedule {
    return this.state.alertSchedule ?? { every: "now", hour: DEFAULT_DIGEST_HOUR, at: "" };
  }

  isAlertSender(): boolean {
    return this.state.alertSender?.id === deviceId();
  }

  /** Make this device the one that sends. Saved; the other devices follow. */
  async makeAlertSender(): Promise<void> {
    await this.refreshFromDisk();
    this.claimAlertSender();
    await this.save();
  }

  private claimAlertSender(): void {
    this.state.alertSender = { id: deviceId(), label: deviceLabel(), at: new Date().toISOString() };
  }

  /**
   * Pick when to send. Counted from now, so a new schedule never fires at once
   * for a slot that started before it was chosen.
   */
  async setAlertSchedule(every: AlertEvery, hour: number): Promise<void> {
    await this.refreshFromDisk();
    const at = new Date().toISOString();
    this.state.alertSchedule = { every, hour, at };
    this.state.lastDigestAt = at;
    await this.save();
  }

  /**
   * The scheduled send. On the sender only, when a slot has started since the
   * last one: check every channel first, then one push with every video not
   * announced yet. Says whether it ran, so the minute timer can skip its own
   * poll this time round.
   */
  async runDigestIfDue(now = new Date()): Promise<boolean> {
    const settings = this.settings();
    if (!notificationsReady(settings.notifications) || !this.isAlertSender()) return false;
    if (!digestDue(this.state.alertSchedule, this.state.lastDigestAt, now)) return false;
    await this.refreshFromDisk();
    if (!this.isAlertSender() || !digestDue(this.state.alertSchedule, this.state.lastDigestAt, now)) {
      return false;
    }
    // Stamp first: a digest that throws halfway must not retry every minute.
    this.state.lastDigestAt = now.toISOString();
    await this.save();

    await this.poll();

    const sender = this.state.alertSender;
    if (!sender) return true;
    const videos = announceable(this.state.items, this.state.notifiedVideos ?? [], sender.at, this.alertFilters());
    if (!videos.length) return true;
    this.state.notifiedVideos = rememberNotified(
      this.state.notifiedVideos ?? [],
      videos.map((item) => item.videoId),
      new Date(),
    );
    const disk = await this.save();
    const mine = unclaimed(videos, disk?.notifiedVideos ?? []);
    if (mine.length) {
      await sendNotification(settings.notifications, buildPayload(mine, new Date(), { digest: true }), postWebhook);
    }
    return true;
  }

  /** Prove a webhook URL without waiting for a channel to publish something. */
  async sendTestNotification(): Promise<SendOutcome> {
    // Testing from a device when none sends yet makes it the sender: the one
    // you just proved works is the one you meant.
    if (!this.state.alertSender && notificationsReady(this.settings().notifications)) {
      await this.makeAlertSender();
    }
    return sendNotification(this.settings().notifications, testPayload(new Date()), postWebhook);
  }

  /**
   * Learn how long the videos are, a bounded number of them at a time.
   *
   * Unlike the Shorts probe this runs on the phone too, because it has to: the
   * card that shows a duration is the phone's card, and a phone that only ever
   * read durations written by a Mac would show none at all on a video it added
   * itself. It is the same player call the plugin already makes to play
   * anything, so it is not a new kind of cost — only a bounded amount of it.
   *
   * Newest first, and hidden items never: a tombstone is a line of text with no
   * thumbnail to put a badge on. A refusal is recorded as `null` so a private
   * or deleted video is asked once rather than on every poll forever.
   */
  private async backfillDurations(limit: number): Promise<void> {
    // Never-asked first, then the one more ask a pre-fix `null` gets (a
    // premiere asked before it aired; docs/V1-SCOPE-PREMIERES.md). A premiere
    // not aired yet, or still playing, waits for its retry time.
    const now = new Date();
    const pending = this.state.items
      .map((item) => ({ item, due: durationDue(item, now) }))
      .filter(({ due }) => due !== 0)
      .sort((a, b) => a.due - b.due || (Date.parse(b.item.published) || 0) - (Date.parse(a.item.published) || 0))
      .slice(0, limit)
      .map(({ item }) => item);
    if (pending.length === 0) return;

    // One at a time (GitHub #37), and not past the hourly cap (#36).
    await mapLimit(pending, 1, async (item) => {
      if (!governor.backgroundRoom()) return;
      const details = await fetchVideoDetails(item.videoId);
      // Re-looked-up after the round trip: a click elsewhere can save — and so
      // merge — while these are in flight. See `live`.
      const target = this.live(item);
      if (target.state === "dismissed") return;
      applyVideoDetails(target, details, new Date());
      // Free, and it is the thing the hub exists to hold on to: a Watch Later
      // item arrives without one, and a feed item whose video has since fallen
      // out of the 15-entry window can never get one anywhere else.
      if (!target.description && details.description) target.description = details.description;
    });
  }

  /**
   * The age check for new feed items (GitHub #111): one player call each,
   * newest first, one at a time, inside the background budget. RSS carries no
   * age flag, so this is the only way to know. A pending item stays out of
   * every list until YouTube answers; a network failure or a bot check leaves
   * it pending for the next poll. The same call is cached, so the duration and
   * description come with it. Returns the items it cleared, which are new to
   * the Inbox now and so are notifiable.
   */
  private async checkAges(): Promise<HubItem[]> {
    const pending = this.state.items
      .filter((item) => item.ageCheck === "pending")
      .sort((a, b) => (Date.parse(b.published) || 0) - (Date.parse(a.published) || 0));
    const cleared: HubItem[] = [];
    for (const item of pending) {
      if (!governor.backgroundRoom() || botCheck.isPaused()) break;
      const details = await fetchVideoDetails(item.videoId);
      // Offline or refused: the rest would fail the same way and only spend
      // the hour's budget. They stay pending for the next poll.
      if (!details.answered) break;
      if (details.ageRestricted) {
        // Also reported from `callInnertube`; this covers a hub with no
        // listener attached yet.
        this.markAgeRestricted(item.videoId);
        continue;
      }
      // Re-looked-up after the round trip: a merge can replace or drop it.
      const target = this.itemFor(item.videoId);
      if (!target) continue;
      delete target.ageCheck;
      applyVideoDetails(target, details, new Date());
      if (!target.description && details.description) target.description = details.description;
      cleared.push(target);
    }
    return cleared;
  }

  // --------------------------------------------------------------- search

  isSubscribed(channelId: string): boolean {
    return this.state.channels.some((c) => c.id === channelId);
  }

  hasItem(videoId: string): boolean {
    return this.state.items.some((item) => item.videoId === videoId);
  }

  /**
   * In one of the hub's lists: an item that is not a removal tombstone. A video
   * removed from the hub is not in it any more, so search offers it again as a
   * normal card (docs/V1-SCOPE-HIDE-AND-REMOVE.md).
   */
  isInHub(videoId: string): boolean {
    return this.state.items.some((item) => item.videoId === videoId && item.state !== "dismissed");
  }

  /** The hub's own copy of this video, if it has one. */
  itemFor(videoId: string): HubItem | null {
    return this.state.items.find((item) => item.videoId === videoId) ?? null;
  }

  /** The video whose note lives at this path, if the hub made one. */
  videoIdForNotePath(path: string): string | null {
    return this.state.items.find((item) => item.notePath === path)?.videoId ?? null;
  }

  /** A note for this video exists — which is what Kept means. */
  /**
   * A note for this video is in the vault now. Not just a recorded path: a
   * note deleted by hand, or swept by tidy, leaves the path behind, and Watch
   * and Save drawn as done for a note that is gone is a lie (Isaiah, 2026-10-19).
   */
  hasNote(videoId: string): boolean {
    const path = this.itemFor(videoId)?.notePath;
    return Boolean(path) && this.app.vault.getAbstractFileByPath(path ?? "") instanceof TFile;
  }

  /**
   * Add a search result to the hub. Adds — it does not open, does not create a
   * note and does not play anything. Browse adds; the hub decides.
   *
   * The description is fetched here, one player call, because search carries
   * none and the hub's premise is that the description is cached before it can
   * go stale. `fetchDescription` answers "" rather than throwing, so a video
   * that is private or gone still lands as an item.
   */
  async addSearchResult(result: SearchResult): Promise<"added" | "exists"> {
    if (this.hasItem(result.videoId)) return "exists";
    const details = await fetchVideoDetails(result.videoId);
    // Checked again: the fetch is a round trip, and a poll or a second click
    // can land inside it. Never a duplicate.
    if (this.hasItem(result.videoId)) return "exists";
    rememberVideo(this.state, result.videoId);
    const added = searchResultToItem(result, details.description, new Date(), details.durationSeconds);
    applyVideoDetails(added, details, new Date());
    this.state.items.push(added);
    this.emit();
    void this.save();
    return "added";
  }

  /**
   * Add a video by ID alone — a YouTube link opened in Obsidian (GitHub #3).
   *
   * The same item a search add makes, built from the one player call: the
   * link carries nothing but the ID. Null when YouTube would not name the
   * video (private, removed), so the caller says so instead of making a note
   * titled with an ID.
   */
  async addLinkedVideo(videoId: string): Promise<HubItem | null> {
    const existing = this.itemFor(videoId);
    if (existing) return existing;
    const details = await fetchVideoDetails(videoId);
    if (!details.title) return null;
    const again = this.itemFor(videoId);
    if (again) return again;
    rememberVideo(this.state, videoId);
    const item = searchResultToItem(
      {
        videoId,
        title: details.title,
        channelId: details.channelId,
        channelTitle: details.channelTitle,
        publishedText: "",
        views: null,
        duration: "",
        thumbnail: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
      },
      details.description,
      new Date(),
      details.durationSeconds,
    );
    applyVideoDetails(item, details, new Date());
    this.state.items.push(item);
    this.emit();
    void this.save();
    return item;
  }

  // ----------------------------------------------------------------- note

  /**
   * Turn an item into a Watch Later note. Creates it; does not open it.
   *
   * This is the half of the old `openItem` that Save needs. Splitting it is
   * what lets a card offer "make the note" and "make the note and go there" as
   * two buttons without a fourth item state: Kept still means exactly what it
   * meant — a note exists.
   *
   * Answers the file either way, and says whether this call is the one that
   * made it, because a brand new note is the only one whose cursor should be
   * moved. Nothing here ever overwrites a file.
   */
  async createNote(item: HubItem): Promise<{ file: TFile; created: boolean } | null> {
    const existing = item.notePath
      ? this.app.vault.getAbstractFileByPath(item.notePath)
      : null;
    if (existing instanceof TFile) return { file: existing, created: false };

    const folder = vaultFolder(this.settings().watchLaterFolder);
    if (folder && !(this.app.vault.getAbstractFileByPath(folder) instanceof TFolder)) {
      try {
        await this.app.vault.createFolder(folder);
      } catch {
        // Already there, or the name is taken by a file — createFile says so.
      }
    }

    const base = sanitizeFileName(item.title) || item.videoId;
    let path = folder ? `${folder}/${base}.md` : `${base}.md`;
    let file = this.app.vault.getAbstractFileByPath(path);

    // A name collision is almost always the same video clipped by hand earlier,
    // in which case that note is the one to open. Two different videos sharing a
    // title get the ID appended rather than one of them being lost.
    if (file instanceof TFile) {
      const content = await this.app.vault.cachedRead(file);
      if (!content.includes(item.videoId)) {
        path = folder
          ? `${folder}/${base} [${item.videoId}].md`
          : `${base} [${item.videoId}].md`;
        file = this.app.vault.getAbstractFileByPath(path);
      }
    }

    let created = false;
    if (!(file instanceof TFile)) {
      file = await this.app.vault.create(path, buildWatchLaterNote(item, new Date()));
      created = true;
    }

    keepItem(this.live(item), path, new Date());
    this.emit();
    void this.save();

    return file instanceof TFile ? { file, created } : null;
  }

  /**
   * Make the note and leave it alone — the Save button.
   *
   * Deliberately not "add to a list": the note is the thing, and a video with a
   * note is Kept whether or not you went there. Answers whether anything was
   * created so a caller can tell a fresh save from a second press.
   */
  async saveItem(item: HubItem): Promise<boolean> {
    const made = await this.createNote(item);
    return made?.created ?? false;
  }

  /**
   * Turn an item into a Watch Later note and open it — the Watch button, and
   * what tapping a card used to do.
   *
   * Re-clicking a kept item opens what is already there.
   */
  async openItem(item: HubItem): Promise<void> {
    const made = await this.createNote(item);
    if (!made) return;

    // Opens at the top with no keyboard, new note or not (Isaiah, 2026-11-12):
    // the Notes button is the way into writing. See V1-SCOPE-OPEN-AT-TOP.
    await this.app.workspace.getLeaf(false).openFile(made.file);
  }

  /**
   * A note for this video is open, however it got opened.
   *
   * The hub's own click already keeps an item, but that is not the only way a
   * video gets watched: a note reached from the file explorer, a search result,
   * a link in another note or the phone's recent files left its hub row sitting
   * in the Inbox, undecided, for something that had plainly been decided.
   *
   * Kept is defined as "opened — a note exists", so this is that definition
   * applied to the other doors into the same room. Only ever promotes an
   * undecided item: a hidden video whose note you open stays hidden, because
   * hiding it was the more recent decision and 014 is the whole story of what
   * happens when the two devices disagree about which decision won.
   */
  noteOpened(videoId: string, notePath: string): void {
    const item = this.state.items.find((entry) => entry.videoId === videoId);
    if (!item || item.state !== "new") return;
    keepItem(item, notePath, new Date());
    this.emit();
    void this.save();
  }

  /**
   * Remove a video from the hub — a tombstone, not a deletion; it goes on the
   * Removed list.
   *
   * `hideItem` strips it to a tombstone on the way out; see the note there for
   * why the description goes. The tombstone is what stops the video coming back
   * from a later poll. It does not touch search: a removed video is offered
   * there again like any other (docs/V1-SCOPE-HIDE-AND-REMOVE.md).
   */
  hide(item: HubItem): void {
    hideItem(this.live(item), new Date());
    this.emit();
    void this.save();
  }

  /**
   * The tidy sweep is about to trash this video's note — take it out of Kept.
   *
   * Dismissed, not deleted, and the distinction is the whole design. A deleted
   * row is not a decision, so the next poll finds the video in the channel feed
   * with nothing to say it was ever seen and puts it back in the Inbox within
   * the hour. A tombstone survives that, and it puts the video in the Hidden
   * list, so a sweep that took something wanted has a way back — which a
   * deletion would not.
   *
   * `hideItem` stamps `dismissedAt` from the clock passed in, so a swept item
   * ages out of the tombstone cap exactly like one hidden by hand.
   *
   * Awaits the write and reports it, because the caller trashes a file on the
   * strength of the answer. `absent` for a video the hub never had: an ordinary
   * outcome for a note that came from somewhere other than the hub, and one
   * that still lets the note go.
   */
  async sweepAway(videoId: string, now = new Date()): Promise<"tombstoned" | "absent" | "refused"> {
    const found = this.itemFor(videoId);
    if (!found) return "absent";

    const live = this.live(found);
    // Copied before the mutation and put back verbatim if the write is refused
    // — not `restoreItem`, which stamps a fresh decision. A refused save wrote
    // nothing, so there is nothing on disk to out-decide, and a new stamp would
    // beat the Kept row still sitting in the file and demote it on the next
    // merge. The right undo for a write that never happened is no decision at
    // all. Safe to hold the reference: a refused save leaves `state` untouched,
    // so nothing replaces this object underneath us.
    const before = { ...live };

    hideItem(live, now);
    this.emit();
    const outcome = await this.saveReporting();
    if (outcome.written) return "tombstoned";

    // Put the copy back in place of the object we mutated rather than assigning
    // over it: `hideItem` adds `dismissedAt` where there was none, and an
    // assignment cannot take a key away again. A merge replaces item objects
    // for the same reason, and the views re-look-up by video ID after one.
    const at = this.state.items.indexOf(live);
    if (at >= 0) this.state.items[at] = before;
    this.emit();
    return "refused";
  }

  /**
   * The trash failed after the tombstone was written, so undo the tombstone.
   *
   * Back to the Inbox rather than back to Kept: `restoreItem` is the one path
   * that clears `dismissedAt` and stamps a fresh decision, and an item whose
   * note still exists is picked back up as Kept by `noteOpened` the next time
   * it is opened.
   */
  async unsweep(videoId: string): Promise<void> {
    const item = this.itemFor(videoId);
    if (item) await this.restore(item);
  }

  /**
   * The note for this video was deleted, so the video leaves every list.
   *
   * Not hiding: hiding is a judgement on the video and follows it into search
   * forever, and deleting a note is not that. The tombstone here only stops the
   * channel feed handing the same video back on the next poll — search can
   * still offer it, and adding it back from there clears the tombstone.
   *
   * A no-op when the video was never in the hub, so a deleted note that came
   * from the Web Clipper or a template costs nothing.
   */
  forget(videoId: string): void {
    if (!this.hasItem(videoId)) return;
    forgetVideo(this.state, videoId, new Date());
    this.emit();
    void this.save();
  }

  /**
   * The item in the current state with this video's ID — which is not always
   * the object the caller is holding.
   *
   * A merge rebuilds the items it reconciled, so a card rendered before the
   * last merge closes over an object that is no longer in `state.items`.
   * Mutating that orphan would drop the click on the floor, which is the exact
   * failure `mergeStates` exists to prevent. Identity is the video ID, never
   * the reference.
   *
   * An item that has vanished entirely — its channel was removed elsewhere —
   * is put back rather than silently ignored: you clicked it, so it is real.
   */
  private live(item: HubItem): HubItem {
    const found = this.state.items.find((i) => i.videoId === item.videoId);
    if (found) return found;
    // Putting it back is a re-add, so any tombstone from a deleted note goes —
    // otherwise the next merge would take it straight back out.
    rememberVideo(this.state, item.videoId);
    this.state.items.push(item);
    return item;
  }

  /**
   * Put a hidden video back in the Inbox.
   *
   * The description was dropped when it was hidden, so it is fetched again —
   * one player call, in the background, exactly like adding from search. The
   * item is usable before it lands: an empty description is a note that says so,
   * not a broken one.
   */
  async restore(item: HubItem): Promise<void> {
    const live = this.live(item);
    restoreItem(live);
    this.emit();
    void this.save();

    if (live.description) return;
    const details = await fetchVideoDetails(live.videoId);
    // Re-looked-up, not reused: that save merged, so the object above may have
    // been replaced while the round trip was in flight. Re-checked too — a
    // click during the round trip could have hidden it again, and writing a
    // description onto a tombstone would undo the compaction.
    const now = this.live(live);
    if (details.description && now.state !== "dismissed") {
      now.description = details.description;
      applyVideoDetails(now, details, new Date());
      void this.save();
    }
  }
}

/**
 * Everything a card needs, from either side.
 *
 * The two callers hand over facts, not objects: `buildCard` never learns what
 * a `HubItem` or a `SearchResult` is, which is what keeps one card definition
 * serving both lists.
 */
interface CardSpec {
  videoId: string;
  title: string;
  thumbnail: string;
  /** Keeps the stored thumbnail: a Short's halfway still is a pillarboxed portrait. */
  isShort?: boolean;
  /** Already formatted — "12:04", "Short", or "" for a video with no length. */
  duration: string;
  /** The desktop's one line of facts. */
  deskSubText: string;
  /** The phone's two-part byline: who made it, and when. */
  phoneSub: { channel: string; trailing: string };
  /** How far in playback got, 0–1. Drawn along the foot of the thumbnail. */
  watched: number;
  extraClass?: string;
  /**
   * Hidden from search: the picture box is drawn empty, at the same size, with
   * a "Hidden" label, and no image is requested. Same size so the grid does not
   * jog and Unhide can put the picture back without moving anything.
   */
  textOnly?: boolean;
  /** Re-read on every repaint, so a button reflects the state it caused. */
  slots: () => CardSlot[];
  run: (key: CardActionKey, repaint: () => void) => Promise<void> | void;
}

interface CardButton {
  paint: (slot: CardSlot) => void;
}

/**
 * The lists, in the order they are offered. Hidden (`searchHidden`) is what you
 * hid from search. Videos removed from the hub (`hidden`) have no list.
 *
 * A video is in exactly one of three states — undecided, kept (you opened it),
 * hidden (you turned it down) — and three of the chips are those states.
 * Everything is the union of the first two, and exists for one reason: it is
 * the only list where a video you already watched on YouTube still appears, and
 * the only place a search across both kept and undecided is one search.
 *
 * **In progress is the odd one and sits second on purpose.** Every other chip
 * asks about a *decision*; this one asks about *progress*, and it is the only
 * list of the five with a daily use — a 40-minute video you are twelve minutes
 * into is otherwise Kept, indistinguishable from a hundred other Kept videos,
 * and the way back to it is remembering its title. Second rather than last
 * because that is how often it is the answer. See issue 046.
 */
/** The lists that are pills on a phone; the rest are under More (Isaiah, 2026-12-15). */
const PHONE_PILLS: readonly HubFilter[] = ["new", "kept", "all"];

const FILTER_LABELS: ReadonlyArray<readonly [HubFilter, string]> = [
  ["new", "Inbox"],
  ["progress", "In progress"],
  ["kept", "Saved"],
  // No chip for `hidden` (removed from the hub): Isaiah, 2026-11-12 — a removed
  // video is found again by searching for it.
  ["searchHidden", "Hidden"],
  ["history", "History"],
  ["all", "Everything"],
];

/**
 * What each list contains, said in a sentence rather than implied by a word.
 *
 * This is the fix for "what is the difference between New and All": the
 * difference is one clause, and a chip has no room for a clause, so the status
 * line under the chips carries it.
 */
const FILTER_RULES: Record<HubFilter, string> = {
  new: "not opened, not hidden",
  progress: "started and not finished — most recently watched first",
  kept: "saved — a note exists",
  hidden: "you removed these from the hub",
  searchHidden: "you hid these from search — they show there without a picture",
  history: "everything you watched — most recent first",
  all: "inbox + saved, including already-watched",
};

/**
 * The hub view.
 *
 * Redraws are explicit and never triggered by a click on an item. Clicking a
 * video in the Inbox makes it Kept, which under the filter would remove it
 * from the list and pull everything below it upward — so instead the card stays
 * where it is and only its marker changes. The list re-filters on the next
 * refresh, poll, or filter change.
 */
/** Which screen the hub view is drawing. */
type HubMode = "hub" | "browse" | "channel" | "manage";

/** Everything the channel screen needs, held so a trip away and back restores it. */
interface ChannelState {
  channelId: string;
  /** What we knew the channel as before its header arrived — a card's byline. */
  channelTitle: string;
  header: ChannelHeader | null;
  /** A search inside the channel, or null for its plain catalogue. */
  query: string | null;
  results: SearchResult[];
  continuation: string | null;
  state: "idle" | "loading" | "error";
  error: string;
  /** The screen Back returns to. */
  returnTo: "hub" | "browse" | "manage";
}

export class HubView extends ItemView {
  /**
   * Which screen you are on.
   *
   * "hub" is your own videos; "browse" is YouTube's. They were one screen with
   * one box doing both jobs, and that was the mistake issue 008 fixes: "narrow
   * what I am looking at" and "go and get something new" are different
   * intentions and now have different boxes on different screens.
   *
   * Switching rebuilds the view rather than toggling parts of it. That is a
   * deliberate navigation, not a click landing on a control, so the rule about
   * clicks never moving their neighbours is not in play — and everything either
   * screen needs is held in fields, so coming back restores what you left.
   */
  private mode: HubMode = "hub";

  /**
   * Everything, not the Inbox.
   *
   * Opening on the Inbox opens on a list defined by what you have *not* done —
   * it is empty on a good day and full on a bad one, and either way it is a
   * chore list rather than a library. BarkernotBob asked for Everything as the
   * landing list on 2026-09-01: the hub's normal use is "find that video",
   * which the Inbox cannot answer because a video you have already opened has
   * left it.
   */
  private filter: HubFilter = "all";
  /**
   * In progress cards for video notes the hub has no row for, by video ID.
   * Rebuilt with every In progress list; never stored (GitHub #50).
   */
  private noteOnly = new Map<string, HubItem>();
  /** History cards for videos the hub has no row for, rebuilt with each History list. */
  private historyOnly = new Map<string, HubItem>();
  private channelFilter: string | null = null;
  /** The hub's own box: free text over the list you are looking at. */
  private itemQuery = "";
  private unsubscribe: (() => void) | null = null;
  /** Re-reads the state file while this view is open — see `HUB_REFRESH_MS`. */
  private refreshTimer: number | null = null;
  private updateEl: HTMLElement | null = null;
  private unsubscribeUpdates: (() => void) | null = null;
  // Nullable, and re-assigned on every `build()`: a rebuilt view must not be
  // able to draw into the elements of the screen it replaced.
  private listEl: HTMLElement | null = null;
  private channelsEl: HTMLElement | null = null;
  private statusEl: HTMLElement | null = null;
  /** Cards on screen right now, so a click can update one in place. */
  private cards = new Map<string, HTMLElement>();
  /** The columns the cards go in. Not the list: the sentinel sits outside it. */
  private gridEl: HTMLElement | null = null;
  /** How many pages of `CARD_PAGE` cards have been drawn — see `appendPage`. */
  private pages = 1;
  private sentinel: IntersectionObserver | null = null;
  private sentinelEl: HTMLElement | null = null;

  /**
   * Browse state. It outlives a trip back to the hub, so returning to the
   * search screen shows the results you left rather than an empty box.
   */
  private searchQuery: string | null = null;
  private searchResults: SearchResult[] = [];
  /**
   * A video reached by a pasted or clicked link (GitHub #10, #11), which is in
   * neither the hub nor a search. Shaped as a search result so the Preview and
   * its buttons treat it exactly as they treat one.
   */
  private linkedResult: SearchResult | null = null;
  private searchContinuation: string | null = null;
  private searchState: "idle" | "loading" | "error" = "idle";
  private searchError = "";
  private searchInputEl: HTMLInputElement | null = null;
  /** Shows or hides the search box's × after code changes its text. */
  private syncSearchClear: (() => void) | null = null;
  private searchFilters: SearchFilters = defaultFilters();
  /** How many results this search dropped for already being in the hub. */
  private searchSkipped = 0;
  /** The two halves of the results list: the answer, then the related. */
  private resultsEl: HTMLElement | null = null;
  /** Result cards on screen, so Remove and Undo can swap one in place. */
  private results = new Map<string, HTMLElement>();
  /**
   * Results removed by hand on the screen showing now, so they draw as the
   * "Removed — Undo" strip rather than vanish. The removal itself is in the
   * store's blocklist (issue 047); the next search simply never shows them.
   */
  private removedResults = new Set<string>();
  /** Bumped per search, so a slow first page cannot land over a newer one. */
  private searchToken = 0;

  /**
   * The channel screen (issue 045): one channel's whole catalogue, or a search
   * inside it. Null until a channel has been opened. Kept after leaving, like
   * the search state, so Back and forward again shows what you left.
   */
  private channel: ChannelState | null = null;
  /** Same job as `searchToken`, for channel pages. */
  private channelToken = 0;
  private channelFactsEl: HTMLElement | null = null;
  private channelSubscribeEl: HTMLButtonElement | null = null;

  /** Manage subscriptions: what the filter box holds. */
  private manageQuery = "";
  /**
   * Channels unsubscribed on Manage subscriptions, still drawn in place as
   * "Unsubscribed from … · Undo" until you leave the screen.
   */
  private manageUndos = new Map<string, UnsubscribeUndo>();

  /**
   * A phone gets a different menu, not a narrower one. See docs/MOBILE-UX.md:
   * the filter box and the channel list sit behind the Filter button, and any
   * selection closes it again.
   */
  private readonly phone = Platform.isPhone;
  private menuEl: HTMLElement | null = null;
  private scrimEl: HTMLElement | null = null;
  private menuButtonEl: HTMLElement | null = null;
  private menuOpen = false;
  /** Phone hub: whether the top block is folded away (see `fold.ts`). */
  private foldTracker: FoldTracker | null = null;
  /** Phone hub: keeps the list's top padding equal to the floating block. */
  private foldObserver: ResizeObserver | null = null;

  constructor(
    leaf: WorkspaceLeaf,
    private store: SubscriptionsStore,
    private settings: () => HubSettings,
    /** What the toolbar's sync button runs. Null falls back to a feed poll. */
    private sync: (() => Promise<void>) | null = null,
    /** Where playback got to, for the line under a thumbnail. */
    private progressFor: ((videoId: string) => number) | null = null,
    /**
     * Puts an ad-free player inside the Preview modal, and hands back the way
     * to tear it down. Null — no plugin behind this view, which is only ever
     * the case in a test — and Preview is the information sheet it was before
     * the player existed.
     */
    private mountPreview: PreviewMount | null = null,
    /**
     * Unused since 2026-12-15: the Preview sheet's Share button became Close,
     * and Share is on the preview player's own row. Kept so the arguments
     * after it stay in place.
     */
    _shareMenu: ShareMenu | null = null,
    /**
     * Which videos you are part-way through, and when you last watched each.
     * Null — no plugin behind this view — and the In progress list is empty.
     */
    private inProgress: (() => ReadonlyMap<string, string>) | null = null,
    /**
     * Every video note in the vault, read from frontmatter. In progress uses it
     * for notes the hub has no row for (GitHub #50). Null in tests.
     */
    private videoNotes: (() => VideoNote[]) | null = null,
    /** Watch history (GitHub #48). Null in tests: the History list is empty. */
    private history: HistoryStore | null = null,
    /** Opens Send feedback. Null in tests: no link is drawn. */
    private openFeedback: (() => void) | null = null,
    /** "A newer version is out" above the list. Null: never shown. */
    private updates: UpdateNotice | null = null,
  ) {
    super(leaf);
  }

  /**
   * History changed, here or on the other device. Only the History list and
   * its line depend on it; any other list is left exactly as it is.
   */
  historyChanged(): void {
    if (this.mode !== "hub" || this.filter !== "history") return;
    this.renderList(true);
    this.renderStatus();
  }

  getViewType(): string {
    return HUB_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "YouTube for You subscriptions";
  }

  getIcon(): string {
    return YT_ICON;
  }

  async onOpen(): Promise<void> {
    // Only the parts that change are redrawn — see the note on the class.
    this.unsubscribe = this.store.onChange((reason) => {
      this.renderStatus();
      this.renderChannels();
      this.renderMenuLabel();
      this.renderSubscribeButton();
      // A local click has already swapped its own card, and rebuilding the grid
      // under the finger that clicked it is the one thing this UI must never
      // do. A merge is the opposite case: those changes were made on the other
      // device, no card on screen reflects them, and the list is stale until it
      // is rebuilt. Without this the Mac merged the phone's removals correctly
      // and then went on showing the removed videos until something else forced
      // a full redraw — which read, to anyone using it, exactly like the sync
      // having failed.
      if (reason === "channels" && this.channelFilter && !this.store.isSubscribed(this.channelFilter)) {
        this.channelFilter = null;
        this.renderChannels();
        this.renderMenuLabel();
      }
      if (reason === "merge" || reason === "channels") this.renderList(true);
    });
    this.unsubscribeUpdates = this.updates?.onChange(() => this.renderUpdateNotice()) ?? null;
    this.build();
    this.renderAll();
    // The phone may have hidden something since this window last looked. Cheap
    // — a stat — and it redraws itself through `onChange` if anything moved.
    void this.store.refreshFromDisk();
    // And keep looking. The poll is hourly; a removal made on the other device
    // should not wait an hour, or a click, to show up here.
    this.refreshTimer = window.setInterval(() => {
      void this.store.refreshFromDisk();
    }, HUB_REFRESH_MS);
  }

  async onClose(): Promise<void> {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.unsubscribeUpdates?.();
    this.unsubscribeUpdates = null;
    if (this.refreshTimer !== null) window.clearInterval(this.refreshTimer);
    this.refreshTimer = null;
    this.foldObserver?.disconnect();
    this.foldObserver = null;
  }

  private build(): void {
    const root = this.contentEl;
    root.empty();
    root.removeClass("ytfree-hub-compact");
    root.addClass("ytfree-hub");
    // NOT `is-phone`: that is Obsidian's own body class, and its rule block
    // redeclares `--view-top-spacing: 0`. Putting it on the view-content made
    // the element redefine the variable Obsidian's own
    // `.is-phone .mod-root … .view-content { margin-top: var(--view-top-spacing) }`
    // reads, so the hub lost the space reserved for the fixed view header and
    // sat underneath it. Namespaced class, no collision.
    root.toggleClass("ytfree-phone", this.phone);

    // A rebuild throws away the previous screen's elements. Anything the store
    // listener might draw into has to be forgotten with them.
    this.listEl = null;
    this.channelsEl = null;
    this.statusEl = null;
    this.updateEl = null;
    this.resultsEl = null;
    this.searchInputEl = null;
    this.syncSearchClear = null;
    this.channelFactsEl = null;
    this.channelSubscribeEl = null;
    this.menuEl = null;
    this.scrimEl = null;
    this.menuButtonEl = null;
    this.menuOpen = false;
    this.foldTracker = null;
    this.foldObserver?.disconnect();
    this.foldObserver = null;
    this.cards.clear();

    if (this.mode === "browse") this.buildBrowse(root);
    else if (this.mode === "channel") this.buildChannel(root);
    else if (this.mode === "manage") this.buildManage(root);
    else this.buildHub(root);
  }

  // ------------------------------------------------------------ the hub screen

  private buildHub(root: HTMLElement): void {
    // Phone (Isaiah, 2026-12-15): the three buttons are the header, spread
    // across it, and the header folds away with the pills when you scroll —
    // one block, not a fixed row with a block sliding under it. So on a phone
    // it is built inside the fold, further down.
    const phoneBody = this.phone ? root.createDiv({ cls: "ytfree-hub-body" }) : null;
    const phoneFold = phoneBody ? phoneBody.createDiv({ cls: "ytfree-hub-fold" }) : null;
    const header = (phoneFold ?? root).createDiv({ cls: "ytfree-hub-header" });

    // Desktop: the filter chips beside the buttons. Phone: they are pills in the
    // fold, under the buttons.
    if (!this.phone) this.buildFilters(header);

    const actions = header.createDiv({ cls: "ytfree-hub-actions" });

    // Phone: Filter opens the menu — the filter box and every channel — over
    // the list (Isaiah, 2026-12-15: "hide all channels behind the filter
    // button"). Lit while a query or a channel narrows the list.
    if (this.phone) {
      const filterBtn = actions.createEl("button", {
        cls: "ytfree-hub-icon-button ytfree-hub-filter-toggle",
        attr: { type: "button", "aria-expanded": "false" },
      });
      setIcon(filterBtn, "list-filter");
      filterBtn.addEventListener("click", () => {
        this.unfold();
        this.setMenuOpen(!this.menuOpen);
      });
      this.menuButtonEl = filterBtn;
    }

    // The way to YouTube — a button with the words on it, not a bare glyph.
    //
    // It was the YouTube badge alone, which is the same shape as the ribbon
    // icon and the hub's own tab icon: it said "YouTube", three times, and
    // never said "search". Still not a second text field — the thing it opens
    // is a screen, and two boxes side by side is how the two jobs got confused
    // with each other in the first place (issue 008) — but a labelled control
    // beside a box that says "Filter these videos" makes the pair read as what
    // it is: narrow what I have, or go and get something new.
    const browse = actions.createEl("button", {
      cls: "ytfree-hub-browse-button",
      attr: {
        type: "button",
        "aria-label": "Search YouTube for new videos",
        title: "Search YouTube for new videos",
      },
    });
    setIcon(browse.createSpan({ cls: "ytfree-hub-browse-icon" }), SEARCH_YT_ICON);
    browse.createSpan({ cls: "ytfree-hub-browse-label", text: "Search YouTube" });
    browse.addEventListener("click", () => this.setMode("browse"));

    // The same thing the settings pane's "Sync now" runs, notices included, so
    // there is only one meaning of "sync" in the plugin.
    const refresh = actions.createEl("button", { cls: "ytfree-hub-icon-button" });
    refresh.setAttribute("aria-label", "Sync now — check the channel feeds");
    refresh.setAttribute("title", "Sync now — check the channel feeds");
    setIcon(refresh, "refresh-cw");
    refresh.addEventListener("click", () => {
      const run = this.sync ? this.sync() : this.store.poll();
      void run.then(() => this.renderAll());
    });

    this.updateEl = root.createDiv({ cls: "ytfree-hub-update" });
    // Phone: above the list, and outside the block that folds away.
    if (phoneBody) root.insertBefore(this.updateEl, phoneBody);
    this.renderUpdateNotice();

    if (phoneBody && phoneFold) {
      // Phone: the buttons, the pills and the count float over the top of the
      // list and slide away together as you scroll down — see `fold.ts` for why
      // they float rather than sit above it.
      this.buildFilters(phoneFold.createDiv({ cls: "ytfree-hub-pills" }));
      this.statusEl = phoneFold.createDiv({ cls: "ytfree-hub-status" });
      this.buildPhoneBody(phoneBody, phoneFold, header);
      return;
    }

    this.buildItemFilter(root);
    this.statusEl = root.createDiv({ cls: "ytfree-hub-status" });

    const body = root.createDiv({ cls: "ytfree-hub-body" });
    {
      this.channelsEl = body.createDiv({ cls: "ytfree-hub-channels" });
      this.listEl = body.createDiv({ cls: "ytfree-hub-list" });
    }
  }

  /**
   * "YouTube for You 0.2.3 is available. [Update] [×]" — or nothing. Empty
   * hides it (CSS `:empty`). Update is a plain link to Obsidian's own plugin
   * page, which has the real Update button; the plugin installs nothing itself.
   */
  private renderUpdateNotice(): void {
    const el = this.updateEl;
    if (!el) return;
    el.empty();
    const version = this.updates?.available() ?? null;
    if (!version) return;
    el.setAttribute("role", "status");
    el.createSpan({ cls: "ytfree-hub-update-text", text: `YouTube for You ${version} is available.` });
    const link = el.createEl("a", {
      cls: "ytfree-hub-update-link",
      text: "Update",
      href: PLUGIN_PAGE_URI,
      attr: { "aria-label": `Open YouTube for You in Community plugins to update to ${version}` },
    });
    // Handed to the system the way a link in a note is, so the `obsidian://`
    // URI comes back to Obsidian on desktop and phone alike.
    link.addEventListener("click", (evt) => {
      evt.preventDefault();
      window.open(PLUGIN_PAGE_URI);
    });
    const close = el.createEl("button", {
      cls: "ytfree-hub-icon-button ytfree-hub-update-close",
      attr: { type: "button", "aria-label": "Hide until the next version", title: "Hide until the next version" },
    });
    setIcon(close, "x");
    close.addEventListener("click", () => this.updates?.dismiss());
  }

  /**
   * The hub's own box. It filters the list in front of you and touches nothing
   * else — no network, no YouTube, no mode to get out of.
   *
   * Filtering happens on every keystroke because it is free: the items are
   * already in memory, and a list that answers while you are still typing is
   * the entire reason to have this rather than a second search.
   */
  private buildItemFilter(root: HTMLElement): void {
    const row = root.createDiv({ cls: "ytfree-hub-search" });
    const { input, syncClear } = buildSearchField(row, {
      placeholder: "Filter these videos",
      label: "Filter the videos in your hub",
      // Survives a trip to the search screen and back, like everything else here.
      value: this.itemQuery,
    });

    const apply = (): void => {
      this.itemQuery = input.value;
      this.renderList();
      this.renderStatus();
      this.renderMenuLabel();
    };
    input.addEventListener("input", apply);
    input.addEventListener("keydown", (evt) => {
      if (evt.key === "Escape") {
        evt.preventDefault();
        input.value = "";
        syncClear();
        apply();
      }
    });
  }

  /**
   * The filter chips. Same markup either side; only the host differs.
   *
   * The labels are the three things that can have happened to a video, not four
   * adjectives: **Inbox** is what you have not decided about, **Kept** is what
   * you opened, **Hidden** is what you turned down, and **Everything** is the
   * first two in one list. "New" and "All" described the same list to anyone
   * who had not read `visibleItems` — they differ only by Kept items and by
   * ones YouTube says you already watched, which is not a difference two
   * one-word labels can carry. Each chip states its own rule underneath — see
   * `filterRule`.
   */
  private buildFilters(host: HTMLElement): void {
    const filters = host.createDiv({ cls: "ytfree-hub-filters" });
    const pick = (value: HubFilter): void => {
      this.filter = value;
      paint();
      this.renderList();
      this.renderStatus();
      this.renderMenuLabel();
      // A choice made is a menu finished with — that is the space it was
      // borrowing, handed straight back to the list.
      this.setMenuOpen(false);
    };

    // Phone (Isaiah, 2026-12-15): Inbox, Saved and Everything as pills, and
    // History, In progress and Hidden behind More. More says which of them is
    // showing while one is.
    const onPills = this.phone ? PHONE_PILLS : FILTER_LABELS.map(([value]) => value);
    const pills = new Map<HubFilter, HTMLElement>();
    for (const [value, label] of FILTER_LABELS) {
      if (!onPills.includes(value)) continue;
      const button = filters.createEl("button", {
        text: label,
        cls: "ytfree-hub-filter",
        attr: { type: "button", title: FILTER_RULES[value] },
      });
      button.addEventListener("click", () => pick(value));
      pills.set(value, button);
    }

    const behindMore = FILTER_LABELS.filter(([value]) => !onPills.includes(value));
    let more: HTMLElement | null = null;
    let moreLabel: HTMLElement | null = null;
    if (behindMore.length) {
      more = filters.createEl("button", {
        cls: "ytfree-hub-filter ytfree-hub-filter-more",
        attr: { type: "button", "aria-haspopup": "menu" },
      });
      moreLabel = more.createSpan({ cls: "ytfree-hub-filter-more-label" });
      setIcon(more.createSpan({ cls: "ytfree-hub-filter-more-chevron" }), "chevron-down");
      const anchor = more;
      more.addEventListener("click", (evt) => {
        const menu = new Menu();
        for (const [value, label] of behindMore) {
          menu.addItem((item) =>
            item
              .setTitle(label)
              .setChecked(this.filter === value)
              .onClick(() => pick(value)),
          );
        }
        const rect = anchor.getBoundingClientRect();
        if (rect.width || rect.height) menu.showAtPosition({ x: rect.left, y: rect.bottom + 4 });
        else menu.showAtMouseEvent(evt);
      });
    }

    const paint = (): void => {
      for (const [value, button] of pills) button.toggleClass("is-active", this.filter === value);
      if (more && moreLabel) {
        const shown = behindMore.find(([value]) => value === this.filter);
        more.toggleClass("is-active", Boolean(shown));
        moreLabel.setText(shown ? shown[1] : "More");
        more.setAttribute("title", shown ? FILTER_RULES[shown[0]] : "History, In progress and Hidden");
      }
    };
    paint();
  }

  // --------------------------------------------------------- the browse screen

  /**
   * The search screen: a titled header, one search field, four labelled
   * filters, a reserved status line, and the results.
   *
   * Built phone-first, and the phone layout is not the desktop one narrowed:
   * the filters are two rows of two, every control is 40pt or more, every font
   * iOS can focus is 16px, and the field is one box rather than an input with a
   * button parked beside it. The desktop gets four filters across and 32px
   * controls from the same markup — see the `ytfree-phone` block in
   * `styles.css`.
   *
   * Every size on this screen is stated and state-independent. Choosing a
   * filter, typing, searching and failing all repaint inside boxes that were
   * already the size they are.
   */
  private buildBrowse(root: HTMLElement): void {
    const header = root.createDiv({ cls: "ytfree-hub-header ytfree-hub-header-browse" });

    const back = header.createEl("button", {
      cls: "ytfree-hub-icon-button ytfree-hub-back",
      attr: { type: "button", "aria-label": "Back to your hub", title: "Back to your hub" },
    });
    setIcon(back, "arrow-left");
    back.addEventListener("click", () => this.setMode("hub"));

    // The screen's name, with the same glyph as the button that got you here,
    // so the trip has one symbol from end to end.
    const title = header.createDiv({ cls: "ytfree-hub-screen-title" });
    setIcon(title.createSpan({ cls: "ytfree-hub-screen-icon" }), SEARCH_YT_ICON);
    title.createSpan({ cls: "ytfree-hub-screen-name", text: "Search YouTube" });

    // One field, not an input and a button that happen to be adjacent: a
    // leading glyph, the box, and the run control, all inside one border that
    // takes the focus ring. The ring is a box-shadow, so focus cannot resize it.
    const row = root.createDiv({ cls: "ytfree-hub-searchbar" });
    const { input, syncClear } = buildSearchField(row, {
      // Says what the box reaches, which is the difference between it and the
      // hub's own box one screen back.
      placeholder: "Search all of YouTube",
      label: "Search all of YouTube",
      value: this.searchQuery ?? "",
      go: { label: "Run this search", onRun: (query) => this.runSearch(query) },
    });
    this.syncSearchClear = syncClear;
    this.searchInputEl = input;

    input.addEventListener("keydown", (evt) => {
      if (evt.key === "Enter") {
        evt.preventDefault();
        this.runSearch(input.value);
      } else if (evt.key === "Escape") {
        evt.preventDefault();
        this.exitSearch();
      }
    });
    // Emptying the box empties the results — however it was emptied: backspace,
    // the native ×, or a paste of nothing.
    input.addEventListener("input", () => {
      if (input.value.trim() === "" && this.searchQuery !== null) this.exitSearch();
    });


    this.buildSearchFilters(root);
    this.statusEl = root.createDiv({ cls: "ytfree-hub-status ytfree-hub-status-browse" });

    const body = root.createDiv({ cls: "ytfree-hub-body" });
    this.listEl = body.createDiv({ cls: "ytfree-hub-list" });
  }

  /**
   * YouTube's filter panel, as four selects.
   *
   * Selects rather than chips, and one feature rather than YouTube's checkbox
   * set, for the same reason: a `<select>` is a fixed box whose contents change
   * without the control changing size, so choosing a filter cannot move the
   * results underneath it. They are also the one control iOS renders as a
   * proper picker without any help.
   *
   * Every one of these is sent to YouTube — see `search-params.ts`. Nothing is
   * filtered here out of a page we already fetched, which is the difference
   * between "over 20 minutes" meaning it and it meaning "the long ones out of
   * these twenty".
   *
   * Each one now carries its name above it. "Any time" and "Any type" sitting
   * unlabelled in a row of four dropdowns is four controls you have to open to
   * find out what they are; the label is static text, so it costs nothing and
   * moves nothing. A control set away from its default is marked — a colour
   * change on a box whose width and height are already fixed, never a border
   * that appears or a label that goes bold.
   */
  private buildSearchFilters(root: HTMLElement): void {
    const bar = root.createDiv({ cls: "ytfree-hub-filterbar" });

    const select = <T extends string>(
      label: string,
      key: keyof SearchFilters,
      options: Array<[T, string]>,
      current: T,
      onPick: (value: T) => void,
    ): void => {
      const field = bar.createDiv({ cls: "ytfree-hub-filterbar-field" });
      field.createDiv({ cls: "ytfree-hub-filterbar-label", text: label });
      const el = field.createEl("select", {
        cls: "dropdown ytfree-hub-filterbar-select",
        attr: { "aria-label": label, title: label },
      });
      for (const [value, text] of options) {
        el.createEl("option", { value, text });
      }
      el.value = current;
      const mark = (): void => el.toggleClass("is-set", nonDefaultFilters(this.searchFilters)[key]);
      mark();
      el.addEventListener("change", () => {
        onPick(el.value as T);
        mark();
        // A filter change is a different search, not a different reading of the
        // one you already have — so it goes back to YouTube. Only if there is
        // something to search for: changing a filter with an empty box sets it
        // up for the query you have not typed yet.
        if (this.searchQuery) this.runSearch(this.searchQuery);
        else this.renderStatus();
      });
    };

    select(
      "Uploaded",
      "uploadDate",
      UPLOAD_DATE_OPTIONS,
      this.searchFilters.uploadDate,
      (value) => {
        this.searchFilters.uploadDate = value;
      },
    );
    select("Length", "duration", DURATION_OPTIONS, this.searchFilters.duration, (value) => {
      this.searchFilters.duration = value;
    });
    select("Type", "feature", FEATURE_OPTIONS, this.searchFilters.feature, (value) => {
      this.searchFilters.feature = value;
    });
    select("Sort by", "sort", SORT_OPTIONS, this.searchFilters.sort, (value) => {
      this.searchFilters.sort = value;
    });
  }

  /**
   * Land on the search screen, from outside the view.
   *
   * The palette is where you look for a thing by its name, and "Search
   * YouTube" was not findable there — it existed only as a button in a corner
   * of one view. The cursor goes in the box unless this is a phone, where that
   * would raise the keyboard over results you came back to read.
   */
  showSearch(): void {
    this.setMode("browse");
    if (!this.phone) this.searchInputEl?.focus();
  }

  // -------------------------------------------------------- the channel screen

  /**
   * Open one channel's catalogue (issue 045), from Preview or from a note.
   *
   * Opening the channel already on screen is a no-op rather than a reload: the
   * list you were scrolling should not jump back to the top because a link to
   * the same place was pressed.
   */
  showChannel(channelId: string, channelTitle: string): void {
    const same = this.channel?.channelId === channelId;
    const returnTo = this.mode === "channel" ? (this.channel?.returnTo ?? "hub") : this.mode;
    if (!same) {
      this.channel = {
        channelId,
        channelTitle,
        header: null,
        query: null,
        results: [],
        continuation: null,
        state: "loading",
        error: "",
        returnTo,
      };
    } else if (this.channel) {
      this.channel.returnTo = returnTo;
    }
    this.mode = "channel";
    this.build();
    this.renderAll();
    if (!same) this.loadChannel();
  }

  private channelName(): string {
    return this.channel?.header?.title || this.channel?.channelTitle || "";
  }

  private channelCopy(): SearchScreenCopy {
    const channel = this.channel;
    return channelScreen({
      title: this.channelName(),
      query: channel?.query ?? null,
      state: channel?.state ?? "loading",
      error: channel?.error ?? "",
      results: this.shownResults(channel?.results ?? [], "channel"),
      videosText: channel?.header?.videos ?? "",
      ended: channel?.state === "idle" && !channel.continuation,
    });
  }

  /**
   * The channel's header and its search box.
   *
   * Subscribe adds the channel to the hub's own list (GitHub #65): nothing is
   * sent to YouTube, and its videos arrive on the next feed check.
   */
  private buildChannel(root: HTMLElement): void {
    const channel = this.channel;
    const header = root.createDiv({ cls: "ytfree-hub-header ytfree-hub-header-browse" });

    const back = header.createEl("button", {
      cls: "ytfree-hub-icon-button ytfree-hub-back",
      attr: { type: "button", "aria-label": "Back", title: "Back" },
    });
    setIcon(back, "arrow-left");
    back.addEventListener("click", () => this.setMode(this.channel?.returnTo ?? "hub"));

    const title = header.createDiv({ cls: "ytfree-hub-screen-title ytfree-channel-title" });
    const avatar = title.createEl("img", { cls: "ytfree-channel-avatar", attr: { alt: "" } });
    if (channel?.header?.avatar) avatar.src = channel.header.avatar;
    else avatar.addClass("is-empty");
    title.createSpan({ cls: "ytfree-hub-screen-name", text: this.channelName() || "Channel" });

    if (channel) {
      const subscribe = header.createEl("button", {
        cls: "ytfree-channel-subscribe",
        attr: { type: "button" },
      });
      subscribe.addEventListener("click", () => {
        const current = this.channel;
        if (!current) return;
        if (this.store.isSubscribed(current.channelId)) {
          unsubscribeWithUndo(this.store, current.channelId, this.channelName());
          this.renderSubscribeButton();
        } else this.subscribeToChannel(current.channelId, this.channelName());
      });
      this.channelSubscribeEl = subscribe;
      this.renderSubscribeButton();
    }

    this.channelFactsEl = root.createDiv({ cls: "ytfree-channel-facts" });
    this.renderChannelFacts();

    const row = root.createDiv({ cls: "ytfree-hub-searchbar" });
    const label = `Search ${this.channelName() || "this channel"}`;
    const { input, syncClear } = buildSearchField(row, {
      placeholder: label,
      label,
      value: channel?.query ?? "",
      go: { label: "Search this channel", onRun: (query) => this.runChannelSearch(query) },
    });
    input.addEventListener("keydown", (evt) => {
      if (evt.key === "Enter") {
        evt.preventDefault();
        this.runChannelSearch(input.value);
      } else if (evt.key === "Escape") {
        evt.preventDefault();
        input.value = "";
        syncClear();
        this.runChannelSearch("");
      }
    });
    // Emptying the box goes back to the whole catalogue, however it was emptied.
    input.addEventListener("input", () => {
      if (input.value.trim() === "" && this.channel?.query) this.runChannelSearch("");
    });

    this.statusEl = root.createDiv({ cls: "ytfree-hub-status ytfree-hub-status-browse" });
    const body = root.createDiv({ cls: "ytfree-hub-body" });
    this.listEl = body.createDiv({ cls: "ytfree-hub-list" });
  }

  /**
   * The channel screen's Subscribe button, from the store. Both labels share
   * one fixed width (styles.css), so the click that flips it moves nothing.
   */
  private renderSubscribeButton(): void {
    const el = this.channelSubscribeEl;
    const channel = this.channel;
    if (!el || !channel) return;
    const copy = subscribeButton(this.store.isSubscribed(channel.channelId));
    el.setText(copy.text);
    el.title = copy.title;
    el.setAttribute("aria-label", copy.title);
    el.disabled = copy.disabled;
    el.toggleClass("mod-cta", !copy.subscribed);
    el.toggleClass("is-subscribed", copy.subscribed);
  }

  /** Subscribe inside YouTube for You (GitHub #65), from the channel screen or a search card. */
  private subscribeToChannel(channelId: string, title: string): void {
    if (!channelId) return;
    if (!this.store.isSubscribed(channelId)) {
      this.store.addChannels([{ id: channelId, title: title || channelId }]);
    }
    this.renderSubscribeButton();
    new Notice(subscribedNotice(title));
  }

  /** Handle, subscribers, video count — whichever the header has said so far. */
  private renderChannelFacts(): void {
    const el = this.channelFactsEl;
    if (!el) return;
    const header = this.channel?.header;
    // Always present and always one line, so the header arriving never moves
    // the search box below it.
    el.setText(
      [header?.handle, header?.subscribers, header?.videos].filter(Boolean).join(" · ") || "\u00a0",
    );
  }

  /** A search inside the channel, or "" for its plain catalogue. */
  private runChannelSearch(query: string): void {
    const channel = this.channel;
    if (!channel) return;
    const text = query.trim() || null;
    if (text === channel.query && channel.state !== "error") return;
    channel.query = text;
    this.loadChannel();
  }

  /**
   * The first page of whatever the channel screen is showing — the catalogue,
   * or a search inside it. Replaces what is on screen; `loadMoreChannel`
   * appends.
   */
  private loadChannel(): void {
    const channel = this.channel;
    if (!channel) return;
    const token = ++this.channelToken;
    channel.results = [];
    channel.continuation = null;
    channel.state = "loading";
    channel.error = "";
    this.renderList();
    this.renderStatus();

    let headerArrived = false;
    void browseChannel(channel, channel.query)
      .then(
        (page) => {
          if (token !== this.channelToken || this.channel !== channel) return;
          channel.results = page.results;
          channel.continuation = page.continuation;
          if (page.header && !channel.header) {
            channel.header = page.header;
            headerArrived = true;
          }
          channel.state = "idle";
        },
        (err: unknown) => {
          if (token !== this.channelToken || this.channel !== channel) return;
          channel.state = "error";
          channel.error = err instanceof Error ? err.message : String(err);
        },
      )
      .then(() => {
        if (token !== this.channelToken || this.channel !== channel) return;
        if (this.mode !== "channel") return;
        // The header arrives with the first page, and the name in the title and
        // the box's placeholder were drawn before it did — so the first load
        // rebuilds the screen once. A search inside the channel does not, or it
        // would take the cursor out of the box you are typing in.
        if (headerArrived) {
          this.build();
          this.renderAll();
        } else {
          this.renderList();
          this.renderStatus();
        }
      });
  }

  /** One more page of the channel, appended — same rule as `loadMore`. */
  private loadMoreChannel(button: HTMLElement): void {
    const channel = this.channel;
    if (!channel?.continuation || channel.state === "loading") return;
    const token = this.channelToken;
    channel.state = "loading";
    button.setText("Loading…");

    const shown = new Set(channel.results.map((result) => result.videoId));
    void nextChannelPage((next) => browseChannel(channel, channel.query, next), shown, channel.continuation).then(
      ({ fresh, continuation }) => {
        if (token !== this.channelToken || this.channel !== channel) return;
        channel.results = [...channel.results, ...fresh];
        channel.continuation = continuation;
        channel.state = "idle";
        for (const result of fresh) this.renderResult(result);
        button.setText("More videos");
        if (!continuation) button.remove();
        this.renderStatus();
      },
      (err: unknown) => {
        if (token !== this.channelToken || this.channel !== channel) return;
        channel.state = "idle";
        button.setText("More videos");
        new Notice(`YouTube for You: could not load more videos — ${String(err)}`);
      },
    );
  }

  /**
   * The catalogue as cards — the same cards and the same four buttons as
   * search, through the same `renderResult`. Nothing is hidden for already
   * being in the hub: a catalogue answers "what has this channel made", and
   * the cards say which of those you have.
   */
  private renderChannelList(): void {
    const list = this.listEl;
    if (!list) return;
    list.empty();
    this.cards.clear();
    this.results.clear();
    this.resultsEl = null;
    const channel = this.channel;

    const copy = this.channelCopy();
    if (copy.kind !== "results" || !channel) {
      this.renderSearchState(list, copy);
      return;
    }

    this.resultsEl = list.createDiv({ cls: "ytfree-hub-results ytfree-hub-grid" });
    for (const result of channel.results) this.renderResult(result);

    if (channel.continuation) {
      const more = list.createEl("button", {
        cls: "ytfree-hub-more",
        text: "More videos",
        attr: { type: "button" },
      });
      more.addEventListener("click", () => this.loadMoreChannel(more));
    }
  }

  // ------------------------------------------------- manage subscriptions

  /**
   * Manage subscriptions (docs/V1-SCOPE-MANAGE-SUBSCRIPTIONS.md, S1): every
   * channel you follow, each with an Unsubscribe button, and Add channel on top.
   */
  private buildManage(root: HTMLElement): void {
    const header = root.createDiv({ cls: "ytfree-hub-header ytfree-hub-header-browse" });
    const back = header.createEl("button", {
      cls: "ytfree-hub-icon-button ytfree-hub-back",
      attr: { type: "button", "aria-label": "Back to your hub", title: "Back to your hub" },
    });
    setIcon(back, "arrow-left");
    back.addEventListener("click", () => this.setMode("hub"));
    const title = header.createDiv({ cls: "ytfree-hub-screen-title" });
    setIcon(title.createSpan({ cls: "ytfree-hub-screen-icon" }), "settings-2");
    title.createSpan({ cls: "ytfree-hub-screen-name", text: "Manage subscriptions" });
    // Hands every channel's feed to an RSS app for new-video alerts (#141).
    const exportOpml = header.createEl("button", {
      cls: "ytfree-hub-icon-button ytfree-manage-export",
      attr: { type: "button", "aria-label": "Export subscriptions (OPML)", title: "Export subscriptions (OPML)" },
    });
    setIcon(exportOpml, "rss");
    exportOpml.addEventListener("click", () => void exportOpmlWithNotice(this.app, this.store.state));

    const tools = root.createDiv({ cls: "ytfree-manage-tools" });
    const add = tools.createEl("button", {
      cls: "mod-cta ytfree-manage-add",
      attr: { type: "button" },
    });
    setIcon(add.createSpan({ cls: "ytfree-manage-add-icon" }), "plus");
    add.createSpan({ text: "Add channel" });
    add.addEventListener("click", () =>
      new ImportSubscriptionsModal(this.app, this.store, () => this.renderAll()).open(),
    );

    // The same field as every other search box: × to clear, one focus ring (#125).
    const { field, input } = buildSearchField(tools, {
      placeholder: `Filter ${this.store.state.channels.length} channels`,
      label: "Filter your subscriptions",
      // Survives a trip to a channel screen and back, like the hub's own filter.
      value: this.manageQuery,
    });
    field.addClass("ytfree-manage-filter");
    input.addEventListener("input", () => {
      this.manageQuery = input.value;
      this.renderManageList();
    });

    this.statusEl = root.createDiv({ cls: "ytfree-hub-status ytfree-manage-explainer" });
    const body = root.createDiv({ cls: "ytfree-hub-body" });
    this.listEl = body.createDiv({ cls: "ytfree-hub-list ytfree-manage-list" });
  }

  private renderManageList(): void {
    const list = this.listEl;
    if (!list) return;
    list.empty();
    const { channels, items } = this.store.state;
    const counts = new Map<string, number>();
    for (const item of items) {
      if (item.state !== "new") continue;
      counts.set(item.channelId, (counts.get(item.channelId) ?? 0) + 1);
    }
    const uploads = lastUploads(items);
    const now = new Date();
    // An unsubscribed row keeps its place in the list until you leave, so the
    // rows under your finger never move.
    const shown = filterChannels(
      [
        ...channels.map((channel) => ({ channel, undo: null as UnsubscribeUndo | null })),
        ...[...this.manageUndos.values()]
          .filter((undo) => !channels.some((c) => c.id === undo.channel.id))
          .map((undo) => ({ channel: undo.channel, undo })),
      ].map((row) => ({ ...row, title: row.channel.title })),
      this.manageQuery,
    );
    if (shown.length === 0) {
      list.createDiv({
        cls: "ytfree-hub-empty",
        text: channels.length === 0 ? "No subscriptions yet. Add a channel above." : "No channel matches that.",
      });
      return;
    }
    for (const { channel, undo } of shown) {
      const row = list.createDiv({ cls: "ytfree-manage-row" });
      const text = row.createDiv({ cls: "ytfree-manage-text" });
      if (undo) {
        row.addClass("is-unsubscribed");
        text.createDiv({ cls: "ytfree-manage-name", text: unsubscribedRow(channel.title) });
        text.createDiv({ cls: "ytfree-manage-meta", text: "New videos stopped" });
        const button = row.createEl("button", {
          cls: "ytfree-manage-undo",
          text: "Undo",
          attr: { type: "button", "aria-label": `Undo: subscribe to ${channel.title} again` },
        });
        button.addEventListener("click", () => {
          this.manageUndos.delete(channel.id);
          this.store.undoUnsubscribe(undo);
        });
        continue;
      }
      // The name opens the channel's videos, like a Preview's channel link.
      const name = text.createEl("button", {
        cls: "ytfree-manage-name ytfree-manage-open",
        text: channel.title,
        attr: { type: "button", title: `See everything from ${channel.title}` },
      });
      name.addEventListener("click", () => this.showChannel(channel.id, channel.title));
      const age = uploads.get(channel.id);
      text.createDiv({
        cls: "ytfree-manage-meta",
        text: manageRowMeta(counts.get(channel.id) ?? 0, age ? relativeAge(age, now) : ""),
      });
      const button = row.createEl("button", {
        cls: "ytfree-manage-unsubscribe",
        text: "Unsubscribe",
        attr: { type: "button", "aria-label": `Unsubscribe from ${channel.title}` },
      });
      button.addEventListener("click", () => {
        const done = this.store.unsubscribeChannel(channel.id);
        if (done) this.manageUndos.set(channel.id, done);
        this.renderManageList();
      });
    }
  }

  /** Swap screens. Everything either one needs is in a field, so this is safe. */
  private setMode(mode: HubMode): void {
    if (this.mode === mode) return;
    // Leaving Manage settles its unsubscribes: the Undo rows go with it.
    if (this.mode === "manage" && mode !== "channel") {
      this.manageUndos.clear();
      this.manageQuery = "";
    }
    this.mode = mode;
    this.build();
    this.renderAll();
    // Landing on the search screen with an empty box should put the cursor in
    // it. Not on a phone: that would raise the keyboard over the results you
    // came back to look at.
    if (mode === "browse" && !this.phone && !this.searchQuery) this.searchInputEl?.focus();
  }

  /**
   * List first, menu over the top of it.
   *
   * The menu is absolutely positioned and toggled with `visibility`, so opening
   * or closing it cannot resize the list or move a single card. Its height is
   * fixed whichever section you are reading, so it cannot resize itself either.
   */
  private buildPhoneBody(body: HTMLElement, fold: HTMLElement, header: HTMLElement): void {
    // After the fold in the DOM, so the fold (z-index 1, absolutely placed)
    // still paints over the list's top.
    this.listEl = body.createDiv({ cls: "ytfree-hub-list" });

    // Scrolling down the list folds the filter box, the pills and the count
    // away, leaving the one header row; a deliberate scroll back up brings them
    // back. The rules, and why they are what they are, are in `fold.ts`.
    const root = this.contentEl;
    const list = this.listEl;
    const tracker = new FoldTracker();
    this.foldTracker = tracker;
    let foldHeight = 0;

    // The list's top padding is the block's height, so the first card starts
    // under it rather than behind it. Measured, because the block is one row
    // or three depending on the filter box and how the pills wrap.
    const measure = (): void => {
      // The menu opens under the buttons, so they stay there to close it with.
      body.style.setProperty("--ytfree-hub-head-height", `${Math.ceil(header.getBoundingClientRect().height)}px`);
      const h = Math.ceil(fold.getBoundingClientRect().height);
      if (h === foldHeight) return;
      foldHeight = h;
      list.style.setProperty("--ytfree-fold-height", `${h}px`);
    };
    measure();
    if (typeof ResizeObserver !== "undefined") {
      this.foldObserver = new ResizeObserver(measure);
      this.foldObserver.observe(fold);
    }

    list.addEventListener(
      "scroll",
      () => {
        // While the menu is open the block stays where it is.
        if (this.menuOpen || fold.contains(activeDocument.activeElement)) {
          tracker.reset(list.scrollTop);
        } else {
          tracker.update({
            top: list.scrollTop,
            scrollHeight: list.scrollHeight,
            clientHeight: list.clientHeight,
            foldHeight,
          });
        }
        root.toggleClass("ytfree-hub-compact", tracker.folded);
      },
      { passive: true },
    );

    this.scrimEl = body.createDiv({ cls: "ytfree-hub-scrim" });
    this.scrimEl.addEventListener("click", () => this.setMenuOpen(false));

    // Filter's menu: the box that narrows the list, then the channels.
    this.menuEl = body.createDiv({ cls: "ytfree-hub-menu" });
    this.buildItemFilter(this.menuEl);
    this.channelsEl = this.menuEl.createDiv({ cls: "ytfree-hub-channels" });
  }

  private setMenuOpen(open: boolean): void {
    if (!this.menuEl || !this.scrimEl) return;
    this.menuOpen = open;
    this.menuEl.toggleClass("is-open", open);
    this.scrimEl.toggleClass("is-open", open);
    this.menuButtonEl?.toggleClass("is-open", open);
    this.menuButtonEl?.setAttribute("aria-expanded", String(open));
    // Reopening starts at the top rather than wherever the channel list was
    // left, which is what makes the filter chips reachable every time.
    if (open) this.menuEl.scrollTop = 0;
  }

  /** Bring the phone hub's top block back now, wherever the list is. */
  private unfold(): void {
    this.contentEl.removeClass("ytfree-hub-compact");
    this.foldTracker?.reset(this.listEl?.scrollTop ?? 0);
  }

  /**
   * The phone's Filter button: lit while a query or a channel narrows the
   * list, and its label says which channel.
   */
  private renderMenuLabel(): void {
    const button = this.menuButtonEl;
    if (!button) return;
    const channel = this.channelFilter
      ? (this.store.state.channels.find((c) => c.id === this.channelFilter)?.title ?? "Channel")
      : null;
    button.toggleClass("is-set", Boolean(channel) || this.itemQuery.trim().length > 0);
    const label = channel ? `Filter and channels — showing ${channel}` : "Filter and channels";
    button.setAttribute("aria-label", label);
    button.setAttribute("title", label);
  }

  renderAll(): void {
    this.renderStatus();
    this.renderChannels();
    this.renderMenuLabel();
    this.renderList();
  }

  private renderStatus(): void {
    if (!this.statusEl) return;
    if (this.mode === "browse") {
      this.statusEl.setText(this.searchCopy().status);
      return;
    }
    if (this.mode === "channel") {
      this.statusEl.setText(this.channelCopy().status);
      return;
    }
    if (this.mode === "manage") {
      this.statusEl.setText(MANAGE_EXPLAINER);
      return;
    }

    const { channels, lastPolledAt } = this.store.state;
    const shown =
      this.filter === "searchHidden" ? this.searchHiddenEntries().length : this.currentItems().length;
    const parts: string[] = [];
    const paused = botCheck.message();
    if (paused) parts.push(paused);
    if (this.store.polling) parts.push("Checking channels…");
    else if (channels.length === 0) parts.push("No channels yet — import your subscriptions.");
    else if (this.filter === "history" && this.history) {
      // The stats are the whole history; a search narrows the list, not them.
      parts.push(statsLine(this.history.stats()));
      if (this.itemQuery) parts.push(`${shown} match${shown === 1 ? "" : "es"} for “${this.itemQuery}”`);
    } else if (this.itemQuery) {
      parts.push(`${shown} match${shown === 1 ? "" : "es"} for “${this.itemQuery}”`);
    } else {
      // The count, then the rule that produced it. Which list you are on and
      // what it means are the same question, so they get the same line — and
      // the count is of this list, not of the hub, which is what made "42 of
      // 264 videos" read as an arbitrary slice.
      const noun = shown === 1 ? "video" : "videos";
      parts.push(`${shown} ${noun} · ${FILTER_RULES[this.filter]}`);
      if (this.filter === "hidden" && shown > 0) parts.push("put one back with the arrow");
    }
    if (
      lastPolledAt &&
      !this.store.polling &&
      this.filter !== "hidden" &&
      this.filter !== "searchHidden" &&
      this.filter !== "history"
    ) {
      parts.push(`checked ${relativeAge(lastPolledAt, new Date())}`);
    }
    this.statusEl.setText(parts.join(" · "));
  }

  /**
   * What the search screen says right now — the status strip and the block
   * behind it, from one pure function so the two cannot disagree. They did:
   * the strip said "Nothing found for “x”." while the block said "No results.".
   */
  /** Results that draw as something: a card, or this screen's Removed strip. */
  private shownResults(results: SearchResult[], where: "search" | "channel"): number {
    return results.filter(
      (result) =>
        this.removedResults.has(result.videoId) || !this.store.isBlockedResult(result, where),
    ).length;
  }

  private searchCopy(): SearchScreenCopy {
    return searchScreen({
      query: this.searchQuery,
      state: this.searchState,
      error: this.searchError,
      results: this.shownResults(this.searchResults, "search"),
      skipped: this.searchSkipped,
      filtersSet: !isDefaultFilters(this.searchFilters),
    });
  }

  private renderChannels(): void {
    if (!this.channelsEl) return;
    this.channelsEl.empty();

    // The list's name says what these are — subscriptions — and Manage beside
    // it is where you unsubscribe (docs/V1-SCOPE-MANAGE-SUBSCRIPTIONS.md, S1).
    const heading = this.channelsEl.createDiv({ cls: "ytfree-hub-subs-heading" });
    heading.createSpan({
      cls: "ytfree-hub-subs-title",
      text: subscriptionsHeading(this.store.state.channels.length),
    });
    const manage = heading.createEl("button", {
      cls: "ytfree-hub-subs-manage",
      attr: { type: "button", "aria-label": "Manage subscriptions", title: "Manage subscriptions" },
    });
    setIcon(manage.createSpan({ cls: "ytfree-hub-subs-manage-icon" }), "settings-2");
    manage.createSpan({ text: "Manage" });
    manage.addEventListener("click", () => {
      this.setMenuOpen(false);
      this.setMode("manage");
    });

    const all = this.channelsEl.createDiv({ cls: "ytfree-hub-channel" });
    all.toggleClass("is-active", this.channelFilter === null);
    all.createSpan({ text: "All channels", cls: "ytfree-hub-channel-name" });
    all.addEventListener("click", () => this.selectChannel(null));

    const counts = new Map<string, number>();
    // Counted like the list counts them: no age-restricted or still-unchecked video.
    const ageBlocked = this.store.ageBlocked();
    for (const item of this.store.state.items) {
      if (item.state !== "new" || item.ageCheck === "pending" || ageBlocked.has(item.videoId)) continue;
      counts.set(item.channelId, (counts.get(item.channelId) ?? 0) + 1);
    }

    const sorted = [...this.store.state.channels].sort((a, b) =>
      a.title.localeCompare(b.title, undefined, { sensitivity: "base" }),
    );
    for (const channel of sorted) {
      const row = this.channelsEl.createDiv({ cls: "ytfree-hub-channel" });
      row.toggleClass("is-active", this.channelFilter === channel.id);
      row.createSpan({ text: channel.title, cls: "ytfree-hub-channel-name" });
      // Reserved either way, so a count appearing never re-lays out the row.
      const badge = row.createSpan({ cls: "ytfree-hub-channel-count" });
      badge.setText(channel.error ? "!" : String(counts.get(channel.id) ?? ""));
      if (channel.error) {
        row.addClass("is-broken");
        row.setAttribute("aria-label", `Feed failed: ${channel.error}`);
        row.setAttribute("title", `Feed failed: ${channel.error}`);
      }
      row.addEventListener("click", () => {
        if (row.dataset.longPressed) {
          delete row.dataset.longPressed;
          return;
        }
        this.selectChannel(channel.id);
      });
      this.addUnsubscribeMenu(row, channel);
    }

    // At the foot of the menu: out of the way of the list, but where you
    // already are when something in the hub looks wrong (docs/V1-SCOPE-FEEDBACK.md).
    if (this.openFeedback) {
      const open = this.openFeedback;
      const feedback = this.channelsEl.createEl("button", {
        cls: "ytfree-hub-feedback",
        attr: { type: "button" },
      });
      setIcon(feedback.createSpan({ cls: "ytfree-hub-feedback-icon" }), "message-square");
      feedback.createSpan({ text: "Send feedback" });
      feedback.addEventListener("click", () => {
        this.setMenuOpen(false);
        open();
      });
    }
  }

  /**
   * Right-click on a desktop, a long press on a phone: Unsubscribe from that
   * channel, without going to Manage. The long press is timed by hand because
   * iOS sends no `contextmenu` for a held tap on a plain element.
   */
  private addUnsubscribeMenu(row: HTMLElement, channel: Channel): void {
    const show = (position: { x: number; y: number }) => {
      const menu = new Menu();
      menu.addItem((item) =>
        item
          .setTitle(`Unsubscribe from ${channel.title}`)
          .setIcon("user-minus")
          .onClick(() => {
            this.setMenuOpen(false);
            unsubscribeWithUndo(this.store, channel.id, channel.title);
          }),
      );
      menu.showAtPosition(position);
    };
    row.addEventListener("contextmenu", (evt) => {
      evt.preventDefault();
      show({ x: evt.clientX, y: evt.clientY });
    });
    if (!this.phone) return;
    let timer: number | null = null;
    const cancel = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
    };
    row.addEventListener("touchstart", (evt) => {
      const touch = evt.touches[0];
      if (!touch) return;
      const at = { x: touch.clientX, y: touch.clientY };
      cancel();
      timer = window.setTimeout(() => {
        timer = null;
        // The click that ends this press must not also pick the channel.
        row.dataset.longPressed = "1";
        show(at);
      }, 500);
    }, { passive: true });
    row.addEventListener("touchmove", cancel, { passive: true });
    row.addEventListener("touchend", cancel);
    row.addEventListener("touchcancel", cancel);
  }

  private selectChannel(channelId: string | null): void {
    this.channelFilter = channelId;
    this.renderChannels();
    this.renderList();
    this.renderStatus();
    this.renderMenuLabel();
    this.setMenuOpen(false);
  }

  private currentItems(): HubItem[] {
    if (this.filter === "history") return this.historyItems();
    const inProgress = this.filter === "progress" ? this.inProgress?.() : undefined;
    this.noteOnly = new Map();
    if (inProgress && this.videoNotes) {
      for (const note of this.videoNotes()) {
        if (!inProgress.has(note.videoId) || this.store.hasItem(note.videoId)) continue;
        if (this.noteOnly.has(note.videoId)) continue;
        this.noteOnly.set(note.videoId, noteOnlyItem(note));
      }
    }
    const items = this.noteOnly.size
      ? [...this.store.state.items, ...this.noteOnly.values()]
      : this.store.state.items;
    return visibleItems(items, {
      filter: this.filter,
      channelId: this.channelFilter,
      includeShorts: this.settings().includeShorts,
      showWatched: this.settings().showWatched,
      query: this.itemQuery,
      // Read on every call rather than cached: a position written by the player
      // a second ago, or merged in from the phone, has to be in this list the
      // next time it is drawn. Only computed for the list that uses it.
      inProgress,
      hasNote: (item) => this.noteFile(item) !== null,
      blocked: this.store.ageBlocked(),
    });
  }

  /**
   * The History list: every video in history, as the hub's own row where it
   * has one, else a card built from the history entry (and its note's title,
   * for the old entries that came over without one).
   */
  private historyItems(): HubItem[] {
    this.historyOnly = new Map();
    const history = this.history;
    if (!history) return [];
    const order = history.order();
    const entries = history.entries();
    let notes: Map<string, VideoNote> | null = null;
    const noteFor = (videoId: string): VideoNote | undefined => {
      if (!notes) {
        notes = new Map();
        for (const note of this.videoNotes?.() ?? []) if (!notes.has(note.videoId)) notes.set(note.videoId, note);
      }
      return notes.get(videoId);
    };
    const items: HubItem[] = [];
    for (const videoId of order.keys()) {
      const own = this.store.itemFor(videoId);
      if (own) {
        items.push(own);
        continue;
      }
      const entry = entries[videoId];
      if (!entry) continue;
      const note = entry.title && entry.channel ? undefined : noteFor(videoId);
      const item = historyOnlyItem(
        videoId,
        {
          ...entry,
          title: entry.title || note?.title || "",
          channel: entry.channel || note?.channelTitle || "",
        },
        note?.path,
      );
      this.historyOnly.set(videoId, item);
      items.push(item);
    }
    return visibleItems(items, {
      filter: "history",
      channelId: this.channelFilter,
      // Every video you watched, Shorts included: this is a record, not a feed.
      includeShorts: true,
      query: this.itemQuery,
      history: order,
      blocked: this.store.ageBlocked(),
    });
  }

  /** The note this item points at, if it is still in the vault. */
  private noteFile(item: HubItem): TFile | null {
    const file = item.notePath ? this.app.vault.getAbstractFileByPath(item.notePath) : null;
    return file instanceof TFile ? file : null;
  }

  /**
   * The video is out of the hub's own lists and only its note keeps it in In
   * progress, so its Remove says Delete (GitHub #50). Read live: Remove on a
   * Saved card in In progress turns it into one of these without a redraw.
   */
  private isNoteOnly(videoId: string): boolean {
    const item = this.store.itemFor(videoId) ?? this.noteOnly.get(videoId);
    return Boolean(item && item.state === "dismissed" && this.noteFile(item));
  }

  /**
   * Delete on an In progress card: ask once, then trash the note.
   *
   * `trashFile` follows Obsidian's "Deleted files" setting, so the note is
   * recoverable. The plugin's delete listener then forgets the hub row, which
   * is what takes the video out of In progress for good — here the card just
   * goes now rather than a few seconds later.
   */
  private async deleteNote(item: HubItem): Promise<void> {
    const file = this.noteFile(item);
    if (!file) return;
    const confirmed = await new Promise<boolean>((resolve) =>
      new ConfirmDeleteModal(this.app, file.basename, resolve).open(),
    );
    if (!confirmed) return;
    await this.app.fileManager.trashFile(file);
    this.noteOnly.delete(item.videoId);
    const card = this.cards.get(item.videoId);
    card?.remove();
    this.cards.delete(item.videoId);
    if (this.cards.size === 0) this.renderList();
    this.renderStatus();
  }

  // --------------------------------------------------------------- search

  /**
   * Drop the results you have already dealt with.
   *
   * Only repeats: a result already on screen from an earlier page. Everything
   * else lists — Inbox, Saved and removed videos as normal cards (their Save
   * and Watch read done where that is true), and videos hidden from search as
   * text cards (Isaiah, 2026-11-12; docs/V1-SCOPE-HIDE-AND-REMOVE.md).
   *
   * This runs when a page *lands*, not when a card is drawn, which is what
   * keeps it compatible with the no-reflow rule: a result you add while looking
   * at it stays exactly where it is, with a tick, because it was already in
   * `searchResults` before you clicked.
   */
  private acceptable(results: SearchResult[]): SearchResult[] {
    const shown = new Set(this.searchResults.map((result) => result.videoId));
    return results.filter(
      (result) => !shown.has(result.videoId),
    );
  }

  /**
   * One search action's pages, merged: two for a new search, one for "More
   * results", and up to four when everything is already in the hub. The rules
   * live in `collectPages` (`src/search.ts`) so they are tested without a view.
   */
  private fetchPage(
    query: string,
    continuation: string | null,
  ): Promise<{ results: SearchResult[]; continuation: string | null; skipped: number }> {
    const filters = this.searchFilters;
    return collectPages(
      (token) => searchYouTube(query, filters, token),
      (result) => this.acceptable([result]).length > 0,
      continuation,
      continuation === null ? 2 : 1,
    );
  }

  /**
   * Empty the search. The box is cleared and the results are dropped; the
   * filters are not, because they are a setting for this screen rather than
   * part of the query.
   */
  private clearSearch(): void {
    if (this.searchQuery === null) return;
    // Any page still in flight belongs to a search that no longer exists.
    this.searchToken++;
    this.searchQuery = null;
    this.searchResults = [];
    this.searchContinuation = null;
    this.searchState = "idle";
    this.searchError = "";
    this.searchSkipped = 0;
    this.removedResults.clear();
    if (this.searchInputEl) this.searchInputEl.value = "";
    this.syncSearchClear?.();
  }

  private exitSearch(): void {
    this.clearSearch();
    this.renderList();
    this.renderStatus();
  }

  private runSearch(query: string): void {
    const text = query.trim();
    if (!text) {
      this.exitSearch();
      return;
    }

    // A pasted video link is a video, not a query (GitHub #10). Channel and
    // playlist links name no video, so they still search.
    const link = parseYouTubeLink(text);
    if (link) {
      void this.previewVideo(link.videoId, link.seconds);
      return;
    }

    const token = ++this.searchToken;
    this.searchQuery = text;
    this.searchResults = [];
    this.searchContinuation = null;
    this.searchState = "loading";
    this.searchError = "";
    this.searchSkipped = 0;
    this.removedResults.clear();
    this.renderList();
    this.renderStatus();

    void this.fetchPage(text, null)
      .then(
        (page) => {
          if (token !== this.searchToken) return;
          this.searchResults = page.results;
          this.searchContinuation = page.continuation;
          this.searchSkipped = page.skipped;
          this.searchState = "idle";
        },
        (err: unknown) => {
          if (token !== this.searchToken) return;
          this.searchState = "error";
          this.searchError = err instanceof Error ? err.message : String(err);
        },
      )
      .then(() => {
        if (token !== this.searchToken) return;
        this.renderList();
        this.renderStatus();
      });
  }

  /**
   * One more page, appended.
   *
   * Appended rather than re-rendered: the results you were reading must not
   * move, and re-running `renderSearch` would rebuild the list under your
   * scroll position.
   */
  private loadMore(button: HTMLElement): void {
    const query = this.searchQuery;
    const continuation = this.searchContinuation;
    if (!query || !continuation || this.searchState === "loading") return;

    const token = this.searchToken;
    this.searchState = "loading";
    button.setText("Loading…");

    void this.fetchPage(query, continuation).then(
      (page) => {
        if (token !== this.searchToken) return;
        this.searchResults = [...this.searchResults, ...page.results];
        this.searchContinuation = page.continuation;
        this.searchSkipped += page.skipped;
        this.searchState = "idle";
        for (const result of page.results) this.renderResult(result);
        button.setText("More results");
        // The end of the road: YouTube stopped offering a token, or answered
        // with nothing new. Either way there is no page after this one.
        if (!page.continuation || page.results.length === 0) button.remove();
        this.renderStatus();
      },
      (err: unknown) => {
        if (token !== this.searchToken) return;
        this.searchState = "idle";
        button.setText("More results");
        new Notice(`YouTube for You: could not load more results — ${String(err)}`);
      },
    );
  }

  private renderSearch(): void {
    const list = this.listEl;
    if (!list) return;
    list.empty();
    this.cards.clear();
    this.results.clear();
    this.resultsEl = null;

    const copy = this.searchCopy();
    if (copy.kind !== "results") {
      this.renderSearchState(list, copy);
      return;
    }

    // One host, so an appended page lands at the end without anything above it
    // being redrawn. A card grid — two-up on a phone, a column on a desktop.
    this.resultsEl = list.createDiv({ cls: "ytfree-hub-results ytfree-hub-grid" });

    for (const result of this.searchResults) this.renderResult(result);

    if (this.searchContinuation) {
      const more = list.createEl("button", {
        cls: "ytfree-hub-more",
        text: "More results",
        attr: { type: "button" },
      });
      more.addEventListener("click", () => this.loadMore(more));
    }
  }

  /**
   * Which glyph goes with each thing the screen can be saying.
   *
   * Deliberately drawn from the handful of Lucide names this plugin already
   * uses successfully, plus our own. Obsidian ships a *subset* of Lucide and a
   * name it does not know renders nothing at all — which is how the YouTube
   * badge came to be shipped by hand in `icon.ts`. A blank 48px circle is worse
   * than a plainer symbol, so the plainer symbol wins: `refresh-cw` spun by CSS
   * for the wait, and colour carrying the difference between the rest.
   */
  private static readonly STATE_ICONS: Record<SearchScreenKind, string> = {
    idle: SEARCH_YT_ICON,
    loading: "refresh-cw",
    error: "x",
    none: "search",
    allInHub: "check",
    // Never drawn: `renderSearch` returns before this on "results".
    results: SEARCH_YT_ICON,
  };

  /**
   * Everything the screen shows when it is not showing results: the first
   * visit, the wait, the failure, and the two kinds of nothing.
   *
   * One block with a glyph, a headline and a line of what to do next, rather
   * than the single grey sentence all four used to be. It is centred in a box
   * with a stated minimum height, so a search that fails after one that
   * succeeded does not change the height of the region it lands in.
   */
  private renderSearchState(list: HTMLElement, copy: SearchScreenCopy): void {
    const block = list.createDiv({ cls: "ytfree-hub-state" });
    block.addClass(`is-${copy.kind}`);

    const glyph = block.createDiv({ cls: "ytfree-hub-state-icon" });
    setIcon(glyph, HubView.STATE_ICONS[copy.kind]);

    block.createDiv({ cls: "ytfree-hub-state-headline", text: copy.headline });
    // Always created, empty or not: a state with no help line must leave the
    // same hole as one with a help line, or the glyph above it jumps.
    block.createDiv({ cls: "ytfree-hub-state-help", text: copy.help });

    // Reserved, not conditional. Only the failure offers a retry, and a button
    // that arrives would push the two lines above it upward — `visibility`
    // keeps the space, and takes it out of the tab order and out of hit
    // testing while it is not on offer.
    const retry = block.createEl("button", {
      cls: "ytfree-hub-state-retry",
      text: "Try again",
      attr: { type: "button" },
    });
    retry.toggleClass("is-hidden", !copy.retry);
    retry.addEventListener("click", () => {
      if (this.mode === "channel") this.loadChannel();
      else if (this.searchQuery) this.runSearch(this.searchQuery);
    });
  }

  /**
   * A search result card.
   *
   * The same card as the hub's, with the same four buttons in the same four
   * positions, and different meanings underneath: Save adds to the Inbox and
   * makes no note, Watch adds it as Kept and goes to the note, and Remove takes
   * it out of the results rather than out of the hub. There is still no link,
   * no anchor and no `<video>` here — see `docs/V1-SCOPE-BROWSE.md`.
   */
  private renderResult(result: SearchResult): void {
    const host = this.resultsEl;
    if (!host) return;
    if (this.removedResults.has(result.videoId)) {
      host.appendChild(this.buildRemovedStrip(result));
      return;
    }
    const where = this.mode === "channel" ? "channel" : "search";
    if (this.store.isBlockedResult(result, where)) return;

    const hidden = this.store.isHiddenFromSearch(result.videoId);
    const facts = (): CardFacts => ({
      inHub: this.store.isInHub(result.videoId),
      noteExists: this.store.hasNote(result.videoId),
      hiddenFromSearch: hidden,
    });

    const card = this.buildCard({
      extraClass: "ytfree-hub-result",
      textOnly: hidden,
      videoId: result.videoId,
      title: result.title,
      thumbnail: result.thumbnail,
      duration: result.duration,
      // Search knows the view count; the hub's own feed does not. It is the
      // segment a phone drops — see the byline below.
      deskSubText: [result.channelTitle, result.publishedText, formatViews(result.views)]
        .filter(Boolean)
        .join(" · "),
      phoneSub: { channel: result.channelTitle, trailing: result.publishedText },
      watched: 0,
      slots: () => searchSlots(facts()),
      run: (key, repaint) => this.runResultAction(key, result, repaint),
    });
    // A search card is not tracked in `cards` — a results list is rebuilt whole
    // — but Remove has to find this one element to swap it for the strip, and
    // Undo has to swap it back without redrawing anything above it.
    // The channel menu lives on search cards only: on a channel screen you went
    // to that channel on purpose, and its own header has Subscribe.
    if (where === "search" && result.channelId) {
      this.addChannelChip(card, result);
    }
    this.results.set(result.videoId, card);
    host.appendChild(card);
  }

  /**
   * The `⋯` chip in a search card's thumbnail corner. A menu rather than a
   * fifth button, so secondary actions have somewhere to go without competing
   * with the four. Built at click time, so it reflects a subscribe made since
   * the card was drawn (`searchChannelMenu`).
   */
  private addChannelChip(card: HTMLElement, result: SearchResult): void {
    const thumb = card.querySelector<HTMLElement>(".ytfree-hub-thumb");
    if (!thumb) return;
    const chip = thumb.createEl("button", {
      cls: "ytfree-hub-chip",
      text: "⋯",
      attr: { type: "button", "aria-label": "More" },
    });
    chip.addEventListener("click", (evt) => {
      evt.preventDefault();
      evt.stopPropagation();
      const menu = new Menu();
      for (const entry of searchChannelMenu(this.store.isSubscribed(result.channelId))) {
        menu.addItem((item) => {
          item.setTitle(entry.title).setIcon(entry.icon);
          if (entry.key === "unsubscribe") {
            item.onClick(() => unsubscribeWithUndo(this.store, result.channelId, result.channelTitle));
          } else if (entry.key === "subscribe") {
            item.onClick(() => this.subscribeToChannel(result.channelId, result.channelTitle));
          } else item.onClick(() => this.hideChannelFromSearch(result));
        });
      }
      menu.showAtMouseEvent(evt);
    });
  }

  /**
   * Take a channel out of search. Its cards go one by one rather than through
   * a redraw, so the list keeps its scroll position; the undo is in Settings.
   */
  private hideChannelFromSearch(result: SearchResult): void {
    const title = result.channelTitle || result.channelId;
    this.store.setSearchHidden({ id: result.channelId, title }, true);
    for (const other of this.searchResults) {
      if (other.channelId !== result.channelId) continue;
      this.results.get(other.videoId)?.remove();
      this.results.delete(other.videoId);
    }
    new Notice(`YouTube for You: ${title} is hidden from search. Undo it in Settings → Subscriptions hub.`);
  }

  /**
   * One search action, from the card or from inside the preview.
   *
   * Save and Watch both have to get the video into the hub first — a result is
   * not an item until something adds it — so both go through `addSearchResult`
   * and then look the item up by ID rather than holding the object across the
   * round trip.
   */
  private async runResultAction(
    key: CardActionKey,
    result: SearchResult,
    repaint: () => void,
  ): Promise<void> {
    if (key === "preview") {
      this.openPreview(result.videoId, repaint);
      return;
    }
    if (key === "remove") {
      if (this.store.isHiddenFromSearch(result.videoId)) this.unhideResult(result);
      else this.removeResult(result);
      return;
    }

    await this.store.addSearchResult(result);
    let item = this.store.itemFor(result.videoId);
    if (!item) return;
    // Removed from the hub earlier: a tombstone with no picture or description.
    // Put it back properly first, so the note and the card are whole again.
    if (item.state === "dismissed") {
      await this.store.restore(item);
      item = this.store.itemFor(result.videoId);
      if (!item) return;
    }
    if (key === "save") await this.store.saveItem(item);
    else await this.store.openItem(item);
    this.renderStatus();
  }

  /**
   * Hide on a search card: lasting, and undoable where it happened.
   *
   * The card collapses in place to a strip of the same height, so hiding the
   * third result does not pull the fourth up under your thumb. The hide is
   * stored (issue 047) and syncs; later searches show the video as a text card
   * with Unhide, and the hub's Hidden list has it too.
   */
  private removeResult(result: SearchResult): void {
    this.removedResults.add(result.videoId);
    this.store.setSearchRemoved(result, true);
    const card = this.results.get(result.videoId);
    if (!card?.isConnected) return;
    const strip = this.buildRemovedStrip(result);
    // Measured, not guessed: "same height" is the whole point of the strip, and
    // a card's height depends on how many lines its title took.
    strip.style.height = `${card.offsetHeight}px`;
    card.replaceWith(strip);
    this.results.set(result.videoId, strip);
  }

  /**
   * Unhide on a hidden search card: the picture comes back where the card is.
   * The card is rebuilt in place rather than the list redrawn, for the same
   * no-reflow reason as the strip.
   */
  private unhideResult(result: SearchResult): void {
    this.store.setSearchRemoved(result, false);
    const card = this.results.get(result.videoId);
    const host = card?.parentElement;
    if (!card || !host) return;
    const marker = card.nextSibling;
    card.remove();
    this.results.delete(result.videoId);
    this.renderResult(result);
    const rebuilt = this.results.get(result.videoId);
    if (rebuilt && marker) host.insertBefore(rebuilt, marker);
  }

  /**
   * "Hidden — Undo", at the height of the card it replaced.
   *
   * Undo swaps the card straight back in rather than re-rendering the results:
   * a redraw of the list under a finger that has just pressed Undo is the same
   * reflow the strip exists to avoid.
   */
  private buildRemovedStrip(result: SearchResult): HTMLElement {
    const strip = createDiv({ cls: "ytfree-hub-card ytfree-hub-removed" });
    strip.createDiv({ cls: "ytfree-hub-removed-text", text: "Hidden" });
    const undo = strip.createEl("button", {
      cls: "ytfree-hub-removed-undo",
      text: "Undo",
      attr: { type: "button" },
    });
    undo.addEventListener("click", (evt) => {
      evt.stopPropagation();
      this.removedResults.delete(result.videoId);
      this.store.setSearchRemoved(result, false);
      const host = strip.parentElement;
      if (!host) return;
      const marker = strip.nextSibling;
      strip.remove();
      this.results.delete(result.videoId);
      this.renderResult(result);
      // `renderResult` appends; put it back where the strip was.
      const rebuilt = this.results.get(result.videoId);
      if (rebuilt && marker) host.insertBefore(rebuilt, marker);
    });
    return strip;
  }

  /**
   * Draw the list.
   *
   * `keepPages` is for the one caller that is not a deliberate navigation: a
   * merge arriving from the other device. Everything else — a filter, a tab, a
   * channel — means "show me the start of a different list", but a merge means
   * "the list you are looking at was slightly wrong", and dropping someone
   * eight pages down back to the top for it would be worse than the staleness.
   */
  private renderList(keepPages = false): void {
    const list = this.listEl;
    if (!list) return;
    if (this.mode === "browse") {
      this.renderSearch();
      return;
    }
    if (this.mode === "channel") {
      this.renderChannelList();
      return;
    }
    if (this.mode === "manage") {
      this.renderManageList();
      return;
    }
    list.empty();
    this.cards.clear();
    this.stopSentinel();
    if (!keepPages) this.pages = 1;

    if (this.filter === "searchHidden") {
      const entries = this.searchHiddenEntries();
      if (entries.length === 0) {
        list.createDiv({ cls: "ytfree-hub-empty", text: this.emptyMessage() });
        return;
      }
      const now = new Date();
      for (const entry of entries) this.renderSearchHiddenRow(entry, now);
      return;
    }

    const items = this.currentItems();
    if (items.length === 0) {
      list.createDiv({ cls: "ytfree-hub-empty", text: this.emptyMessage() });
      return;
    }

    const now = new Date();
    if (this.filter === "hidden") {
      for (const item of items) this.renderHiddenRow(item, now);
      return;
    }

    // A two-up grid roughly triples the cards on a screen, so the list is
    // drawn a page at a time. The grid is a real element rather than the list
    // itself, because the sentinel below has to sit outside the columns.
    const grid = list.createDiv({ cls: "ytfree-hub-grid" });
    this.gridEl = grid;
    for (const item of items.slice(0, shownCount(items.length, this.pages))) {
      this.renderCard(item, now);
    }
    this.armSentinel(list, () => this.appendPage());
  }

  /**
   * The next page of hub cards, appended.
   *
   * Re-reads `currentItems()` rather than closing over the array from the first
   * render: a poll can land between two scrolls, and appending from a stale
   * list would draw a card the current filter no longer contains.
   */
  private appendPage(): void {
    const grid = this.gridEl;
    if (!grid?.isConnected) return;
    const items = this.currentItems();
    const from = shownCount(items.length, this.pages);
    if (from >= items.length) {
      this.stopSentinel();
      return;
    }
    this.pages += 1;
    const now = new Date();
    for (const item of items.slice(from, shownCount(items.length, this.pages))) {
      this.renderCard(item, now);
    }
    if (shownCount(items.length, this.pages) >= items.length) this.stopSentinel();
  }

  /**
   * A one-pixel element at the foot of the list, watched rather than polled.
   *
   * `root: list` because the hub's scroller is the list element, not the
   * window: on a phone the view is inside Obsidian's own layout and the
   * viewport never moves.
   */
  private armSentinel(list: HTMLElement, onSeen: () => void): void {
    this.sentinelEl = list.createDiv({ cls: "ytfree-hub-sentinel" });
    this.sentinel = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) onSeen();
      },
      { root: list, rootMargin: "400px" },
    );
    this.sentinel.observe(this.sentinelEl);
  }

  /** Nothing may append into a list that has been replaced. */
  private stopSentinel(): void {
    this.sentinel?.disconnect();
    this.sentinel = null;
    this.sentinelEl?.remove();
    this.sentinelEl = null;
    this.gridEl = null;
  }

  private emptyMessage(): string {
    if (this.itemQuery) return `Nothing in this list matches “${this.itemQuery}”.`;
    if (this.filter === "hidden") {
      return "Nothing removed. Removing a video from the hub puts it here.";
    }
    if (this.filter === "searchHidden") {
      return "Nothing hidden. Hide on a search result puts it here.";
    }
    if (this.filter === "history") {
      return "Nothing watched yet. A video lands here once you have watched 2 minutes or a tenth of it.";
    }
    return this.store.state.channels.length === 0
      ? "Run “YouTube for You: Import YouTube subscriptions” to get started."
      : "Nothing here. Try Everything, or check for new videos.";
  }

  /** The Hidden list: videos hidden from search, filtered by the hub's search box. */
  private searchHiddenEntries(): BlockEntry[] {
    const query = this.itemQuery.trim().toLowerCase();
    const all = this.store.removedSearchVideos();
    return query ? all.filter((entry) => entry.title.toLowerCase().includes(query)) : all;
  }

  /**
   * One video hidden from search: its title and Unhide. Built like a Removed
   * row — a search hide stores only the ID and the title.
   */
  private renderSearchHiddenRow(entry: BlockEntry, now: Date): void {
    const list = this.listEl;
    if (!list) return;
    const row = list.createDiv({ cls: "ytfree-hub-card ytfree-hub-hidden-row" });
    this.cards.set(entry.id, row);

    const meta = row.createDiv({ cls: "ytfree-hub-meta" });
    meta.createDiv({ cls: "ytfree-hub-title", text: entry.title || entry.id });
    const age = relativeAge(entry.at, now);
    meta.createDiv({ cls: "ytfree-hub-sub", text: age ? `hidden from search ${age}` : "hidden from search" });

    const actions = row.createDiv({ cls: "ytfree-hub-dismiss" });
    const unhide = new ButtonComponent(actions)
      .setIcon("eye")
      .setTooltip("Unhide: show its picture in search again")
      .onClick((evt) => {
        evt.stopPropagation();
        this.store.setSearchRemoved({ videoId: entry.id, title: entry.title }, false);
        row.remove();
        this.cards.delete(entry.id);
        if (this.cards.size === 0) this.renderList();
        this.renderStatus();
      });
    unhide.buttonEl.addClass("ytfree-hub-icon-button");
    unhide.buttonEl.setAttribute("aria-label", "Unhide");
  }

  /**
   * One removed video: a line of text and a way back.
   *
   * Deliberately not a card. A hidden item has no thumbnail stored — see
   * `hideItem` — and drawing one would mean rebuilding the URL and fetching an
   * image per row for a list whose entire job is to be cheap. The title and the
   * channel are what you came to recognise it by.
   */
  private renderHiddenRow(item: HubItem, now: Date): void {
    const list = this.listEl;
    if (!list) return;
    const row = list.createDiv({ cls: "ytfree-hub-card ytfree-hub-hidden-row" });
    this.cards.set(item.videoId, row);

    const meta = row.createDiv({ cls: "ytfree-hub-meta" });
    meta.createDiv({ cls: "ytfree-hub-title", text: item.title });
    const hiddenAge = relativeAge(item.dismissedAt ?? "", now);
    meta.createDiv({
      cls: "ytfree-hub-sub",
      text: [item.channelTitle, hiddenAge ? `removed ${hiddenAge}` : "removed"]
        .filter(Boolean)
        .join(" · "),
    });

    const actions = row.createDiv({ cls: "ytfree-hub-dismiss" });
    const restore = new ButtonComponent(actions)
      .setIcon("rotate-ccw")
      .setTooltip("Put back in the Inbox")
      .onClick((evt) => {
        evt.stopPropagation();
        void this.store.restore(item).catch((err: unknown) => {
          new Notice(`YouTube for You: could not restore that video — ${String(err)}`);
        });
        // It is no longer hidden, so it no longer belongs in this list. Same
        // as removing one from the Inbox: the row you acted on goes, and
        // nothing else is redrawn.
        row.remove();
        this.cards.delete(item.videoId);
        if (this.cards.size === 0) this.renderList();
        this.renderStatus();
      });
    restore.buttonEl.addClass("ytfree-hub-icon-button");
  }

  /**
   * One video in the list.
   *
   * The same card as a search result's, with the hub's meanings on the four
   * buttons. The dismiss column, the marker column and the phone's badge are
   * all gone: Remove is one of the four now, and what used to be a tick in a
   * reserved column is a state on the button that caused it.
   */
  private renderCard(item: HubItem, now: Date): void {
    const grid = this.gridEl;
    if (!grid) return;

    const facts = (): CardFacts => ({
      inHub: true,
      noteExists: this.store.hasNote(item.videoId) || this.noteFile(item) !== null,
      noteOnly: this.isNoteOnly(item.videoId),
    });

    // "Short" only where there is no length to state — a 45-second video says
    // 0:45, which is the same fact more precisely.
    // A premiere not aired yet has no length to state; say what it is instead
    // (docs/V1-SCOPE-PREMIERES.md). The line under the title says when.
    const length = isUpcomingPremiere(item, now) ? "Premiere" : formatDuration(item.durationSeconds);
    const { channel, trailing } = phoneSubParts(item, now);

    const card = this.buildCard({
      videoId: item.videoId,
      title: item.title,
      thumbnail: item.thumbnail,
      isShort: item.isShort === true,
      duration: length || (item.isShort ? "Short" : ""),
      deskSubText: deskSub(item, now),
      phoneSub: { channel, trailing },
      watched: watchedFraction(this.resumeAt(item.videoId), item.durationSeconds),
      slots: () => this.slotsFor(item, facts()),
      run: (key, repaint) => this.runItemAction(key, item, repaint),
    });
    card.toggleClass("is-watched", Boolean(item.watched));

    this.cards.set(item.videoId, card);
    grid.appendChild(card);
  }

  /**
   * The four buttons. On History, Remove means "out of my history", never
   * Delete: removing a history row must not trash a note.
   */
  private slotsFor(item: HubItem, facts: CardFacts): CardSlot[] {
    if (this.filter !== "history") return hubSlots(facts);
    return hubSlots({
      ...facts,
      inHub: this.store.hasItem(item.videoId),
      noteExists: facts.noteExists || this.noteFile(item) !== null,
      noteOnly: false,
    });
  }

  /** Remove on a History card: out of history on every device; the hub and notes are untouched. */
  private async removeFromHistory(item: HubItem): Promise<void> {
    await this.history?.remove(item.videoId);
    this.historyOnly.delete(item.videoId);
    const card = this.cards.get(item.videoId);
    card?.remove();
    this.cards.delete(item.videoId);
    if (this.cards.size === 0) this.renderList();
    this.renderStatus();
  }

  /** One hub action, from the card or from inside the preview. */
  private async runItemAction(
    key: CardActionKey,
    item: HubItem,
    repaint: () => void,
  ): Promise<void> {
    if (key === "preview") {
      this.openPreview(item.videoId, repaint);
      return;
    }
    if (key === "remove" && this.filter === "history") {
      await this.removeFromHistory(item);
      return;
    }
    if (!this.store.hasItem(item.videoId)) {
      // A History card for a video the hub never had: its note if there is
      // one, otherwise the same path as a search result — into the hub, then
      // saved or opened.
      const file = this.noteFile(item);
      if (key === "watch" && file) {
        await this.app.workspace.getLeaf(false).openFile(file);
        return;
      }
      if (key === "save" && file) return;
      await this.runResultAction(key, historyResult(item), repaint);
      return;
    }
    if (key === "remove" && this.isNoteOnly(item.videoId)) {
      await this.deleteNote(item);
      return;
    }
    if (key === "remove") {
      this.store.hide(item);
      // In progress keeps a removed video while its note exists, and its
      // button now says Delete; everywhere else the card goes.
      if (this.currentItems().some((entry) => entry.videoId === item.videoId)) {
        repaint();
        this.renderStatus();
        return;
      }
      const card = this.cards.get(item.videoId);
      card?.remove();
      this.cards.delete(item.videoId);
      // The empty state is part of the list, so an emptied list is re-rendered
      // rather than left blank.
      if (this.cards.size === 0) this.renderList();
      this.renderStatus();
      return;
    }
    if (this.isNoteOnly(item.videoId)) {
      // Out of the hub's lists, kept only by its note: Watch opens that note
      // and Save has nothing left to do. Neither puts it back in the hub —
      // removing it was the more recent decision.
      const file = this.noteFile(item);
      if (key === "watch" && file) await this.app.workspace.getLeaf(false).openFile(file);
      return;
    }
    if (key === "save") {
      // Saving makes the video Kept, so it no longer belongs in the Inbox and
      // leaves it at once — same as Remove and Watch. A card that answers a
      // filter it no longer matches is a lie about the list; the list is what
      // it says it is, immediately. On the Kept list the item still matches, so
      // `dropIfFiltered` leaves it alone.
      await this.store.saveItem(item);
      this.dropIfFiltered(item.videoId);
      this.renderStatus();
      return;
    }
    await this.store.openItem(item);
    this.dropIfFiltered(item.videoId);
    this.renderStatus();
  }

  /**
   * The card, once, for both lists.
   *
   * Picture, two lines of title, a byline and four buttons — see
   * `docs/V1-SCOPE-CARD-CONTROLS.md`. The shape is identical on both surfaces
   * and on both platforms; what differs is the stylesheet (two-up grid on a
   * phone, a row on a desktop) and what the four buttons do, which the caller
   * supplies. Nothing here knows what a hub item or a search result is.
   */
  private buildCard(spec: CardSpec): HTMLElement {
    const card = createDiv({ cls: "ytfree-hub-card" });
    if (spec.extraClass) card.addClass(spec.extraClass);

    const thumb = card.createDiv({ cls: "ytfree-hub-thumb" });
    // The halfway frame rather than the uploader's picture, falling back to the
    // stored thumbnail — see `src/thumbnail.ts`.
    const pictures = spec.textOnly ? [] : thumbnailCandidates(spec.videoId, spec.thumbnail, spec.isShort);
    if (spec.textOnly) {
      card.addClass("ytfree-hub-textonly");
      const blank = thumb.createDiv({ cls: "ytfree-hub-thumb-hidden" });
      setIcon(blank.createSpan(), "eye-off");
      blank.createSpan({ text: "Hidden" });
    } else if (pictures.length > 0) {
      const img = thumb.createEl("img");
      img.loading = "lazy";
      img.alt = "";
      showThumbnail(img, pictures);
    }
    // Bottom-right of the picture, where a YouTube reader already looks. Empty
    // is hidden rather than absent, so a video with no stated length leaves the
    // thumbnail exactly the same size.
    thumb.createSpan({ cls: "ytfree-hub-duration", text: spec.duration });

    // How far in you got, as a line along the bottom edge of the thumbnail —
    // YouTube's own convention, and the only progress indicator that costs a
    // 178px card no height. Always drawn; a fresh video's line is zero wide.
    const fill = thumb
      .createDiv({ cls: "ytfree-hub-progress" })
      .createDiv({ cls: "ytfree-hub-progress-fill" });
    fill.style.width = `${Math.round(spec.watched * 100)}%`;

    // The byline: the channel's initial in a coloured circle, then the whole
    // title and who made it. The circle stands in for a channel picture the hub
    // does not store (#139); its colour comes from the name, so one channel is
    // always the same colour. A class per colour, not an inline style.
    const meta = card.createDiv({ cls: "ytfree-hub-meta ytfree-hub-byline" });
    const channelName = spec.phoneSub.channel;
    const avatar = meta.createSpan({
      cls: `ytfree-hub-avatar ytfree-avatar-${avatarHue(channelName)}`,
      attr: { "aria-hidden": "true" },
    });
    avatar.setText(avatarInitial(channelName));
    const text = meta.createDiv({ cls: "ytfree-hub-text" });
    text.createDiv({ cls: "ytfree-hub-title", text: spec.title });
    if (this.phone) this.renderPhoneSub(text, spec.phoneSub.channel, spec.phoneSub.trailing);
    else text.createDiv({ cls: "ytfree-hub-sub", text: spec.deskSubText });

    const actions = card.createDiv({ cls: "ytfree-card-actions" });
    const buttons = new Map<CardActionKey, CardButton>();
    const repaint = (): void => {
      for (const slot of spec.slots()) buttons.get(slot.key)?.paint(slot);
    };
    for (const slot of spec.slots()) {
      buttons.set(slot.key, this.buildAction(actions, slot, spec.run, repaint));
    }
    repaint();

    // The card body is Preview: the safe, reversible action gets the largest
    // target on the screen, and the three consequential ones have their own
    // buttons. A click that started on a button never reaches here — see
    // `buildAction`.
    card.addEventListener("click", () => {
      void Promise.resolve(spec.run("preview", repaint)).then(repaint, (err: unknown) => {
        new Notice(`YouTube for You: ${String(err)}`);
      });
    });

    return card;
  }

  /**
   * One button, in the one shape every state of it shares.
   *
   * Idle and working are two layers stacked in a single grid cell and swapped
   * with `visibility`, and the border is present in both. Done is not a layer at
   * all: the label stays put and only its colour changes. That is the whole
   * no-reflow story — a button cannot change its own size, so pressing one
   * cannot move the card it is on or any card beside it.
   */
  private buildAction(
    host: HTMLElement,
    initial: CardSlot,
    run: (key: CardActionKey, repaint: () => void) => Promise<void> | void,
    repaint: () => void,
  ): CardButton {
    const button = host.createEl("button", {
      cls: "ytfree-card-act",
      attr: { type: "button" },
    });

    const idle = button.createSpan({ cls: "ytfree-card-state ytfree-card-idle" });
    const icon = idle.createSpan({ cls: "ytfree-card-icon" });
    const label = idle.createSpan({ cls: "ytfree-card-label" });

    const busy = button.createSpan({ cls: "ytfree-card-state ytfree-card-busy" });
    busy.createDiv({ cls: "ytfree-card-spinner" });

    let painted = "";
    const paint = (slot: CardSlot): void => {
      // Only a real change touches the DOM: a repaint runs on every action, and
      // re-rendering an icon that has not changed is a needless reflow risk.
      const key = `${slot.icon}|${slot.label}|${slot.done}`;
      if (key !== painted) {
        painted = key;
        icon.empty();
        setIcon(icon, slot.icon);
        label.setText(slot.label);
        button.toggleClass("is-done", slot.done);
      }
      button.toggleClass("is-danger", Boolean(slot.danger));
      button.setAttribute("aria-label", slot.label);
      button.setAttribute("title", slot.label);
    };
    paint(initial);

    button.addEventListener("click", (evt) => {
      // The card body is Preview, so every button has to stop its own click
      // from also being a tap on the card.
      evt.stopPropagation();
      if (button.hasClass("is-busy")) return;
      button.addClass("is-busy");
      void Promise.resolve(run(initial.key, repaint)).then(
        () => {
          button.removeClass("is-busy");
          repaint();
        },
        (err: unknown) => {
          button.removeClass("is-busy");
          repaint();
          new Notice(`YouTube for You: ${String(err)}`);
        },
      );
    });

    return { paint };
  }

  /** Where playback got to on this video, in seconds. Zero if it has not. */
  private resumeAt(videoId: string): number {
    return this.progressFor?.(videoId) ?? 0;
  }

  /**
   * A card the current list no longer contains goes, now rather than at the next
   * refresh.
   *
   * The Inbox is "not opened, not hidden", so opening a video takes it out of
   * that list — but until this, only the tick on the card changed and the row
   * stayed until something else redrew the view. BarkernotBob's report is the obvious
   * consequence: the hub in a side pane still showed everything he had worked
   * through.
   *
   * This does move the rows below it, which the Hide button already does for the
   * same reason. It is not the case the no-reflow rule is about: the click that
   * triggers it has just opened a note, so the thing under your finger is the
   * note, not the list.
   */
  private dropIfFiltered(videoId: string): void {
    const card = this.cards.get(videoId);
    if (!card) return;
    if (this.currentItems().some((item) => item.videoId === videoId)) return;

    card.remove();
    this.cards.delete(videoId);
    // The empty state is part of the list, so an emptied list is re-rendered
    // rather than left blank.
    if (this.cards.size === 0) this.renderList();
    this.renderStatus();
  }

  /**
   * The phone byline: who made it, and when.
   *
   * Two spans, not one string. The channel is the only part allowed to
   * ellipsize — it is the one you still recognise from its first two thirds —
   * and the age is a fixed-width track beside it that nothing can eat into. A
   * single joined string could only ever cut the end, which is the age.
   */
  private renderPhoneSub(host: HTMLElement, channel: string, trailing: string): void {
    const sub = host.createDiv({ cls: "ytfree-hub-sub" });
    sub.createSpan({ cls: "ytfree-hub-sub-name", text: channel });
    // Created either way — an empty span reserves the same nothing — so an item
    // with no date is the same row minus one fact.
    sub.createSpan({
      cls: "ytfree-hub-sub-age",
      text: trailing ? (channel ? `· ${trailing}` : trailing) : "",
    });
  }

  /**
   * Preview any video by ID, at a second (GitHub #10, #11): a link pasted in
   * the search box, the clipboard command, or a YouTube link routed here.
   *
   * A video already in the hub or on screen previews as it always has. Any
   * other is looked up first, so the sheet has a title, a channel and a length
   * like every other Preview; one YouTube will not describe (private, removed)
   * gets a Notice and no sheet.
   */
  async previewVideo(videoId: string, seconds = 0): Promise<void> {
    const known =
      this.store.itemFor(videoId) ??
      this.searchResults.find((entry) => entry.videoId === videoId) ??
      this.channel?.results.find((entry) => entry.videoId === videoId) ??
      (this.linkedResult?.videoId === videoId ? this.linkedResult : null);
    if (!known) {
      const details = await fetchVideoDetails(videoId);
      if (!details.title) {
        new Notice("YouTube for You: YouTube would not say what that video is. It may be private or removed.");
        return;
      }
      this.linkedResult = {
        videoId,
        title: details.title,
        channelId: details.channelId,
        channelTitle: details.channelTitle,
        publishedText: "",
        views: null,
        duration: details.durationSeconds ? formatDuration(details.durationSeconds) : "",
        thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      };
    }
    this.openPreview(videoId, () => undefined, seconds);
  }

  /**
   * Preview: everything the card had no room for, in a modal.
   *
   * A modal rather than an inline expansion or a second pane, and that is what
   * keeps the list's scroll position — the list never unmounts, so previewing
   * eight results in a row costs no re-scroll, which is also what makes the
   * paging above safe.
   *
   * It plays, since 024. The full engine minus the note-coupled features —
   * Smart Speed, silence skipping, seek and speed all work; transcript,
   * timestamp capture and pinning do not, and withholding those is what keeps
   * Watch worth pressing.
   */
  private openPreview(videoId: string, repaintCard: () => void, startAt = 0): void {
    const item = this.store.itemFor(videoId) ?? this.noteOnly.get(videoId) ?? this.historyOnly.get(videoId);
    const result =
      this.searchResults.find((entry) => entry.videoId === videoId) ??
      this.channel?.results.find((entry) => entry.videoId === videoId) ??
      (this.linkedResult?.videoId === videoId ? this.linkedResult : null);
    if (!item && !result) return;
    // What the buttons fall back to if the item leaves the hub while the sheet
    // is open: a deleted note's video is forgotten a few seconds after the
    // delete, and Watch pressed after that found neither and did nothing.
    const fallback: SearchResult | null =
      result ??
      (item
        ? {
            videoId,
            title: item.title,
            channelId: item.channelId,
            channelTitle: item.channelTitle,
            publishedText: itemAge(item, new Date()),
            views: null,
            duration: formatDuration(item.durationSeconds),
            thumbnail: item.thumbnail || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
          }
        : null);
    const channelId = item?.channelId || result?.channelId || "";
    const channelTitle = item?.channelTitle || result?.channelTitle || "";

    const facts = (): CardFacts => ({
      inHub: this.store.hasItem(videoId),
      noteExists: this.store.hasNote(videoId) || (item ? this.noteFile(item) !== null : false),
      noteOnly: this.isNoteOnly(videoId),
    });

    new PreviewModal(this.app, {
      videoId,
      startAt,
      mount: this.mountPreview,
      title: item?.title ?? result?.title ?? "",
      channel: item?.channelTitle ?? result?.channelTitle ?? "",
      channelId,
      facts: [
        item ? formatDuration(item.durationSeconds) : (result?.duration ?? ""),
        result ? formatViews(result.views) : "",
        item ? itemAge(item, new Date()) : (result?.publishedText ?? ""),
      ].filter(Boolean),
      // A search result carries no description — search never returns one — so
      // the modal fetches it once, on open, and says so until it lands.
      description: item?.description ?? "",
      fetchDescription: item?.description
        ? null
        : () => fetchVideoDetails(videoId).then((details) => details.description),
      // Grouped here rather than in the modal, and with the note's own setting:
      // Preview's transcript and the note's transcript are the same text at the
      // same granularity, so a paragraph you learned to read in one is the same
      // shape in the other.
      fetchTranscript: () =>
        fetchTranscriptCues(videoId, this.settings().transcriptLanguage).then((cues) =>
          groupCues(cues, this.settings().transcriptIntervalSeconds),
        ),
      // The way from a video to everything else its channel has made — the
      // question that follows a good video (045). Not offered from inside the
      // channel it would open: that is where you already are.
      // Always a link when there is a name (2026-11-14): a video with no
      // channel id (a note-only or History card) looks it up on the tap. On
      // the channel's own screen the tap just closes Preview: you are there.
      openChannel: channelTitle
        ? () =>
            void resolvePreviewChannel({ channelId, channelTitle }, () => fetchVideoDetails(videoId)).then(
              (found) => {
                if (!found) {
                  new Notice("YouTube for You: YouTube would not say whose video this is.");
                  return;
                }
                if (this.mode === "channel" && this.channel?.channelId === found.channelId) return;
                this.showChannel(found.channelId, found.channelTitle);
              },
            )
        : null,
      // The hub is the tab behind this sheet: closing it and showing this leaf
      // is the same as the player's old Hub button (close, then reveal).
      openHub: () => void this.app.workspace.revealLeaf(this.leaf),
      slots: () => (item ? hubSlots(facts()) : searchSlots(facts())),
      run: async (key, repaint) => {
        // Re-looked-up: the modal outlives the card that opened it, and a poll
        // can replace the item object while it is open.
        const live = this.store.itemFor(videoId) ?? this.noteOnly.get(videoId);
        if (live) await this.runItemAction(key, live, repaint);
        else if (fallback) await this.runResultAction(key, fallback, repaint);
        repaintCard();
      },
    }).open();
  }
}

/**
 * The preview sheet. Same four buttons at the foot as the card that opened it,
 * so a decision can be made from in here without dismissing first.
 */
interface PreviewSpec {
  videoId: string;
  /** Where the player starts, from a link's `t=`. 0 for the remembered position. */
  startAt?: number;
  /** Absent, the sheet is information only — see `PreviewMount`. */
  mount: PreviewMount | null;
  title: string;
  channel: string;
  channelId: string;
  /** Length, views, age — whichever of them this video has. */
  facts: string[];
  description: string;
  /** Fetches the description for a video that arrived without one. */
  fetchDescription: (() => Promise<string>) | null;
  /**
   * Fetches the transcript, already grouped into paragraphs. Started on open,
   * not on expand — see `mountTranscript`.
   */
  fetchTranscript: (() => Promise<Paragraph[]>) | null;
  /** Opens the video's channel screen. Null and the channel name is plain text. */
  openChannel: (() => void) | null;
  /** Hub, between the Description and Transcript tabs. The sheet closes first. */
  openHub: (() => void) | null;
  slots: () => CardSlot[];
  run: (key: CardActionKey, repaint: () => void) => Promise<void>;
}

/** How often the transcript re-checks which line is being spoken. */
const TRANSCRIPT_TICK_MS = 400;

export class PreviewModal extends Modal {
  /** The live player, once it has one. */
  private player: PreviewHandle | null = null;
  /** Set by `onClose`, so a mount that lands after the sheet is gone is dropped. */
  private closed = false;
  /** The `setInterval` that lights the spoken line, while the transcript is open. */
  private tick: number | null = null;
  /** One row per paragraph, in order, so the highlight is an index and not a search. */
  private cueRows: HTMLElement[] = [];
  /** The same paragraphs' start seconds, so the tick allocates nothing. */
  private cueStarts: number[] = [];
  private litRow = -1;
  /** The scroller the rows live in — what autoscroll moves, and what a hand moves. */
  private cueScroller: HTMLElement | null = null;
  /**
   * Whether the transcript still follows the video.
   *
   * On until a hand moves the list, off from then on, and back on when a
   * paragraph is clicked. Scrolling away means "I am reading somewhere else",
   * and a list that drags itself back four times a minute makes that
   * impossible; clicking a line means "take me back to the video", which is
   * exactly the moment following becomes wanted again.
   */
  private follow = true;
  /**
   * Set by the two buttons that close the sheet in order to hand the video to
   * something else — Watch, which opens the note and mounts its own player, and
   * Remove, which throws the video away. Either way the preview must stop, even
   * if it is in Picture-in-Picture. See `previewCloseAction`.
   */
  private handingOver = false;
  /**
   * The setters for the sheet's disclosures, in the order they were built.
   *
   * The bottom of the sheet is one region, not two stacked ones: whichever of
   * the description and the transcript is open gets all of it, and opening one
   * shuts the other. Two half-height boxes was the alternative and it is worse
   * at both jobs — a description is paragraphs and a transcript is an hour of
   * speech, and neither is readable through a letterbox.
   *
   * A list rather than two fields so a third region costs nothing.
   */
  private regions: ((open: boolean) => void)[] = [];

  constructor(
    app: App,
    private spec: PreviewSpec,
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl, modalEl } = this;
    modalEl.addClass("ytfree-preview-modal");
    contentEl.empty();

    this.mountPlayer(contentEl);
    contentEl.createDiv({ cls: "ytfree-preview-title", text: this.spec.title });
    const factsEl = contentEl.createDiv({ cls: "ytfree-preview-facts" });
    const openChannel = this.spec.openChannel;
    if (openChannel && this.spec.channel) {
      // A link-styled button, not an anchor: there is no href to follow, and
      // an anchor in Obsidian invites its external-link handling.
      const link = factsEl.createEl("button", {
        cls: "ytfree-preview-channel",
        text: this.spec.channel,
        attr: { type: "button", title: `See everything from ${this.spec.channel}` },
      });
      link.addEventListener("click", () => {
        this.handingOver = true;
        this.close();
        openChannel();
      });
      const rest = this.spec.facts.filter(Boolean).join(" · ");
      if (rest) factsEl.appendText(` · ${rest}`);
    } else {
      factsEl.setText([this.spec.channel, ...this.spec.facts].filter(Boolean).join(" · "));
    }

    // One box holding both disclosures, because they are one region — see
    // "the foot of the sheet is one" in styles.css. It earns its place off a
    // phone, where the sheet is two columns and this is the right-hand one: the
    // picture and the facts do not have to be re-laid-out to give the reading
    // its own full-height column.
    const read = contentEl.createDiv({ cls: "ytfree-preview-read" });
    // Cinema: the two headers are one row of tabs at the top of the region,
    // and the sections under it are only their bodies. Moved rather than built
    // there, so `disclose` and everything it wires stay exactly as they were.
    const tabs = read.createDiv({ cls: "ytfree-preview-tabs" });
    this.mountDescription(read);

    this.mountTranscript(read);
    for (const head of Array.from(
      read.querySelectorAll(".ytfree-preview-disclose, .ytfree-preview-transcript-head"),
    )) {
      tabs.appendChild(head);
    }
    const openHub = this.spec.openHub;
    if (openHub) {
      addPreviewHubTab(tabs, () => {
        this.close();
        openHub();
      });
    }

    // The starting state of the same flag `disclose` maintains. Exactly one
    // region opens by default — the transcript on a phone, the description off
    // one — so this is normally false, and true only for a video with no
    // transcript to offer at all.
    this.paintRegions();

    const actions = contentEl.createDiv({ cls: "ytfree-card-actions ytfree-preview-actions" });
    const buttons = new Map<CardActionKey, HTMLButtonElement>();
    const repaint = (): void => {
      for (const slot of this.spec.slots()) {
        const button = buttons.get(slot.key);
        if (!button) continue;
        button.toggleClass("is-done", slot.done);
        button.setAttribute("aria-label", slot.label);
        button.setAttribute("title", slot.label);
        const label = button.querySelector(".ytfree-card-label");
        if (label) label.textContent = slot.label;
        const icon = button.querySelector<HTMLElement>(".ytfree-card-icon");
        if (icon) {
          icon.empty();
          setIcon(icon, slot.icon);
        }
      }
    };

    for (const slot of this.spec.slots()) {
      // Preview is what you are already looking at, so it is not offered again.
      if (slot.key === "preview") continue;
      const button = actions.createEl("button", {
        cls: "ytfree-card-act",
        attr: { type: "button" },
      });
      button.toggleClass("is-danger", Boolean(slot.danger));
      const idle = button.createSpan({ cls: "ytfree-card-state ytfree-card-idle" });
      idle.createSpan({ cls: "ytfree-card-icon" });
      idle.createSpan({ cls: "ytfree-card-label" });
      const busy = button.createSpan({ cls: "ytfree-card-state ytfree-card-busy" });
      busy.createDiv({ cls: "ytfree-card-spinner" });
      buttons.set(slot.key, button);

      button.addEventListener("click", () => {
        if (button.hasClass("is-busy")) return;
        button.addClass("is-busy");
        // Watch closes *first*, and that ordering is the whole of "one player
        // at a time": closing tears this player down, and tearing it down is
        // what writes the position the note's player is about to read. Run it
        // the other way round and the note opens against a preview that is
        // still playing, at the position the preview had five seconds ago.
        if (slot.key === "watch") {
          this.handingOver = true;
          this.close();
        }
        void this.spec.run(slot.key, repaint).then(
          () => {
            button.removeClass("is-busy");
            repaint();
            // Remove has just taken the video out of the list it was in, so
            // there is nothing here left worth reading either.
            if (slot.key === "remove") {
              this.handingOver = true;
              this.close();
            }
          },
          (err: unknown) => {
            button.removeClass("is-busy");
            repaint();
            new Notice(`YouTube for You: ${String(err)}`);
          },
        );
      });
    }

    // Last, and outside the slot loop: Close, where Share used to be
    // (Isaiah, 2026-12-15: the corner X covered Picture-in-Picture, and Share
    // is already on the player's own row). It does nothing to the video, so it
    // has no busy or done state; it is drawn as the same kind of button because
    // it sits in the same row.
    const close = actions.createEl("button", {
      cls: "ytfree-card-act ytfree-preview-close-act",
      attr: { type: "button", "aria-label": "Close", title: "Close the preview" },
    });
    const closeIdle = close.createSpan({ cls: "ytfree-card-state ytfree-card-idle" });
    setIcon(closeIdle.createSpan({ cls: "ytfree-card-icon" }), "x");
    closeIdle.createSpan({ cls: "ytfree-card-label", text: "Close" });
    close.addEventListener("click", () => this.close());

    repaint();
  }

  /**
   * The player, in a box that is the right size before it holds anything.
   *
   * The box is a fixed 16:9 slot at the top of the sheet, drawn whether the
   * stream resolves or not: a player that appeared a second after the sheet did
   * would push the title, the facts and the four buttons down the screen just
   * as you reached for one of them.
   */
  private mountPlayer(contentEl: HTMLElement): void {
    if (!this.spec.mount) return;
    const stage = contentEl.createDiv({ cls: "ytfree-preview-player" });
    void this.spec
      .mount(stage, this.spec.videoId, {
        title: this.spec.title,
        channel: this.spec.channel,
        channelId: this.spec.channelId,
      }, () => this.close())
      .then(
      (handle) => {
        // Dismissed while the stream was resolving. Nobody will call the
        // teardown later, so it is called now — otherwise a sheet closed during
        // a slow resolve leaves a stream running for the rest of the session.
        if (this.closed) {
          handle.destroy();
          return;
        }
        this.player = handle;
        if (this.spec.startAt) handle.cue(this.spec.startAt);
      },
      (err: unknown) => {
        console.error("YouTube for You: preview player could not be built.", err);
        stage.setText("This video could not be played here.");
        stage.addClass("ytfree-preview-player-failed");
      },
    );
  }

  /**
   * Wire a header button to its section, one open at a time.
   *
   * Returns the setter as well as registering it, so a caller that has to shut
   * its own region later — an empty transcript is the case — goes through the
   * same path and cannot leave the chevron pointing at a body nobody can see.
   *
   * `onChange` is for what the region does rather than for how it looks: the
   * transcript's highlight ticks only while it is on screen.
   */
  private disclose(
    section: HTMLElement,
    header: HTMLElement,
    chevron: HTMLElement,
    onChange?: (open: boolean) => void,
  ): (open: boolean) => void {
    const setOpen = (open: boolean): void => {
      if (section.hasClass("is-open") === open) return;
      section.toggleClass("is-open", open);
      header.setAttribute("aria-expanded", String(open));
      setIcon(chevron, open ? "chevron-down" : "chevron-right");
      // The sheet needs to know, not just the section — see `paintRegions`.
      this.paintRegions();
      onChange?.(open);
    };
    this.regions.push(setOpen);

    header.addEventListener("click", () => {
      const open = !section.hasClass("is-open");
      // Shut the others first, so the sheet only ever has to lay one region out
      // at its full height — opening before closing would give both of them the
      // space for a frame, which on a phone is a visible jump.
      if (open) for (const other of this.regions) if (other !== setOpen) other(false);
      setOpen(open);
    });

    return setOpen;
  }

  /**
   * Tell the sheet which of its two regions is open, if either.
   *
   * Two flags, and each pays for itself:
   *
   * `ytfree-sheet-shut` is the "neither" case. With nothing open the buttons
   * are pushed to the foot of the sheet by an auto margin — and an auto margin
   * takes all the positive free space before `flex-grow` is resolved, so it can
   * only be applied when there is no open region waiting to grow into it.
   *
   * `ytfree-sheet-reading` is the other one: while a region is open, the *other*
   * region's header is not drawn at all. On the sheet as it was, an open
   * transcript still spent a row on a Description header nobody was reading,
   * and the same in reverse — two headers, always, for one region. Collapsing
   * what you are reading brings both headers back, which is also how you get to
   * the other one. See `.ytfree-sheet-reading` in styles.css.
   */
  private paintRegions(): void {
    const open = Boolean(
      this.contentEl.querySelector(
        ".ytfree-preview-describe.is-open, .ytfree-preview-transcript.is-open",
      ),
    );
    this.contentEl.toggleClass("ytfree-sheet-shut", !open);
    this.contentEl.toggleClass("ytfree-sheet-reading", open);
  }

  /**
   * The description, as a disclosure.
   *
   * 039 made it one on a phone: it is arbitrarily long — a sponsor block, a
   * chapter list and a wall of hashtags is several screens — and every screen of
   * it was a screen between the reader and the words being spoken. It is one
   * everywhere now, because the sheet has a single region at its foot and a
   * region that is always open is a region the transcript can never have.
   *
   * Shut on open, everywhere (Isaiah, 2026-11-12: "open preview with neither
   * selected"). See docs/V1-SCOPE-OPEN-AT-TOP.md.
   */
  private mountDescription(host: HTMLElement): void {
    const section = host.createDiv({ cls: "ytfree-preview-describe" });
    const start = false;
    section.toggleClass("is-open", start);

    const header = section.createEl("button", {
      cls: "ytfree-preview-disclose",
      attr: { type: "button", "aria-expanded": String(start) },
    });
    const chevron = header.createSpan({ cls: "ytfree-preview-disclose-chevron" });
    setIcon(chevron, start ? "chevron-down" : "chevron-right");
    header.createSpan({ cls: "ytfree-preview-disclose-label", text: "Description" });
    const body = section.createDiv({ cls: "ytfree-preview-description" });
    this.disclose(section, header, chevron);

    body.setText(this.spec.description || (this.spec.fetchDescription ? "Loading…" : "No description."));
    if (this.spec.fetchDescription) {
      void this.spec.fetchDescription().then(
        (text) => body.setText(text || "No description."),
        () => body.setText("No description."),
      );
    }
  }

  /**
   * The transcript, under the description.
   *
   * **Fetched on open, shown on demand.** The two are deliberately not the same
   * event: a transcript is two round trips and it is not what the sheet is for,
   * so it must not be something you press a button and then wait for. It starts
   * the moment the sheet does and lands while the stream is still resolving, so
   * by the time anyone wants it, it is already there.
   *
   * The header is a full-width row that says the same thing at the same size in
   * both states — only the chevron and the body's visibility change — so
   * opening the transcript never moves the buttons under the pointer.
   */
  private mountTranscript(host: HTMLElement): void {
    if (!this.spec.fetchTranscript) return;

    // Shut on open, like the description (Isaiah, 2026-11-12). It still
    // fetches now, so it is there the moment its header is tapped.
    const start = false;
    const section = host.createDiv({ cls: "ytfree-preview-transcript" });
    section.toggleClass("is-open", start);
    const header = section.createEl("button", {
      cls: "ytfree-preview-transcript-head",
      attr: { type: "button", "aria-expanded": String(start) },
    });
    const chevron = header.createSpan({ cls: "ytfree-preview-transcript-chevron" });
    setIcon(chevron, start ? "chevron-down" : "chevron-right");
    const label = header.createSpan({
      cls: "ytfree-preview-transcript-label",
      text: "Transcript",
    });
    const body = section.createDiv({ cls: "ytfree-preview-transcript-body" });

    // The tick only runs while anyone can see what it lights up — including
    // when the *description* is what closed this, which is why it hangs off the
    // shared setter rather than off the click.
    const setOpen = this.disclose(section, header, chevron, (open) => {
      if (open) this.startTicking();
      else this.stopTicking();
    });

    // Nothing to show: shut the section rather than leaving a phone's filling
    // region holding an empty box. `is-open` is what claims the space (039), so
    // dropping it hands the sheet back to the description in one move.
    const nothing = (why: string): void => {
      label.setText(why);
      header.setAttribute("disabled", "true");
      setOpen(false);
    };

    void this.spec.fetchTranscript().then(
      (cues) => {
        if (this.closed) return;
        if (cues.length === 0) {
          nothing("No transcript");
          return;
        }
        label.setText("Transcript");
        this.fillTranscript(body, cues);
        if (section.hasClass("is-open")) this.startTicking();
      },
      (err: unknown) => {
        console.error("YouTube for You: preview transcript could not be fetched.", err);
        if (this.closed) return;
        nothing("Transcript failed");
      },
    );
  }

  /** One row per paragraph: a timestamp that seeks, and the words that were said. */
  private fillTranscript(body: HTMLElement, cues: Paragraph[]): void {
    body.empty();
    this.cueScroller = body;
    this.cueStarts = cues.map((cue) => cue.seconds);

    // Hand-driven scrolling, caught at the *input* rather than at the `scroll`
    // event: our own autoscroll fires `scroll` too, and telling the two apart
    // afterwards means guessing with a timer. A wheel, a drag and an arrow key
    // are unambiguously a person.
    const released = (): void => {
      this.follow = false;
    };
    for (const event of ["wheel", "touchmove", "pointerdown", "keydown"]) {
      body.addEventListener(event, released, { passive: true });
    }

    this.cueRows = cues.map((cue) => {
      const row = body.createEl("button", {
        cls: "ytfree-preview-cue",
        attr: { type: "button" },
      });
      row.createSpan({ cls: "ytfree-preview-cue-time", text: formatDuration(cue.seconds) });
      row.createSpan({ cls: "ytfree-preview-cue-text", text: cue.text });
      row.addEventListener("click", () => {
        // Clicking a paragraph is asking to be where the video is, so following
        // resumes — it is the way back from having scrolled off somewhere.
        // After `released` above, which the same tap fires on pointerdown.
        this.follow = true;
        this.player?.seek(cue.seconds);
      });
      return row;
    });
  }

  /**
   * Light the line being spoken, and keep it in view.
   *
   * Polled rather than driven by `timeupdate`, because the handle the hub holds
   * is deliberately three functions wide — the seam between the hub and the
   * player engine is not a place to grow an event bus for one highlight.
   */
  private startTicking(): void {
    if (this.tick !== null || this.cueRows.length === 0) return;
    // Opening the transcript is asking where the video is, so it follows again
    // however it was left last time.
    this.follow = true;
    if (this.litRow >= 0) this.revealRow(this.cueRows[this.litRow]);
    const paint = (): void => {
      const at = this.player?.currentTime() ?? 0;
      // Lagged by three seconds — see `FOLLOW_LAG_SECONDS`. The paragraph's own
      // timestamp is when its first caption appears, which is ahead of the
      // speech, so lighting it on that number lit the words before they were
      // said. The same rule the note's follow uses, from the same function.
      const index = followIndexAt(this.cueStarts, at);
      if (index === this.litRow) return;
      if (this.litRow >= 0) this.cueRows[this.litRow]?.removeClass("is-now");
      this.litRow = index;
      if (index < 0) return;
      const row = this.cueRows[index];
      row.addClass("is-now");
      if (this.follow) this.revealRow(row);
    };
    paint();
    this.tick = window.setInterval(paint, TRANSCRIPT_TICK_MS);
  }

  /**
   * Bring a row to the top of the transcript box, moving nothing else.
   *
   * `scrollIntoView` was doing this before and it scrolls every ancestor that
   * can scroll — including the sheet itself, which is what used to drag the
   * video off the top of the screen. This touches one `scrollTop`, on the one
   * element that is supposed to move.
   *
   * The middle of the box was the resting place until 040. See
   * `restingScrollTop` for why the top is the right one, and why the end of a
   * transcript is allowed to simply bottom out.
   */
  private revealRow(row: HTMLElement): void {
    const box = this.cueScroller;
    if (!box) return;
    const offset = row.getBoundingClientRect().top - box.getBoundingClientRect().top;
    box.scrollTop = restingScrollTop(box, offset);
  }

  private stopTicking(): void {
    if (this.tick === null) return;
    window.clearInterval(this.tick);
    this.tick = null;
  }

  /**
   * Closing, from any of the four ways there are: the X, Escape, the background,
   * or one of the sheet's own buttons.
   *
   * Overridden rather than left to `onClose` because the ordering matters and
   * `onClose` does not promise one: Picture-in-Picture is a window over an
   * element that is still in the page, and handing that element over has to
   * happen while it demonstrably still is. Every route into dismissal goes
   * through `Modal.close()`, so this is the one place all four meet.
   */
  close(): void {
    this.hand();
    super.close();
  }

  onClose(): void {
    this.closed = true;
    this.stopTicking();
    // The backstop, for a close that somehow did not come through `close()`.
    // Idempotent: `hand` drops the handle, so a second call has nothing to do.
    this.hand();
    this.contentEl.empty();
  }

  /**
   * Give the player up — to Picture-in-Picture if it is in it, otherwise to the
   * teardown. Runs once; after it the sheet no longer has a player.
   */
  private hand(): void {
    const player = this.player;
    if (!player) return;
    this.player = null;
    this.stopTicking();
    if (player.release(this.handingOver)) {
      // Said, because a floating window that outlives the sheet it came from is
      // a surprise the first time, and because the way to stop it is now the
      // window's own close button rather than anything in here.
      new Notice("Still playing in Picture-in-Picture.");
    }
  }
}

/** The Add channels sheet's results region before a search, or after a failed one. */
const ADD_CHANNELS_EMPTY = "Search by name, like “smarter every day”. One search per tap.";

/**
 * Getting channels in — a Takeout CSV, or one channel at a time.
 *
 * The CSV is read through the file input's own `text()` rather than a path,
 * because recent Electron no longer exposes `File.path` to the renderer. We
 * only ever wanted the bytes anyway.
 *
 * There is no sync here and there cannot be one: YouTube exposes no supported
 * way to read a subscription list, which is exactly why this is a manual dump.
 */
export class ImportSubscriptionsModal extends Modal {
  /** Channels subscribed from this sheet's results, which tapping again undoes. */
  private addedHere = new Set<string>();
  /** Of `addedHere`, the ones that were hidden from search: an undo hides them again. */
  private wasHidden = new Set<string>();
  /** Bumped per search or added link, so a slow answer to an old query is dropped. */
  private searchToken = 0;
  /**
   * A Subscribe tap only marks this; `onDone` (which can open the hub and poll
   * every channel) runs once, when the sheet closes, not once per tap.
   */
  private changed = false;

  constructor(
    app: App,
    private store: SubscriptionsStore,
    private onDone: () => void,
  ) {
    super(app);
  }

  /**
   * The Add channels sheet (GitHub #108, docs/V1-SCOPE-MANAGE-SUBSCRIPTIONS.md
   * S3): one box that searches channels or takes a pasted link, a Subscribe
   * toggle per result, and the Google Takeout import at the foot.
   */
  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    this.modalEl.addClass("ytfree-add-channels-modal");
    contentEl.createEl("h2", { text: "Add channels" });

    const form = contentEl.createEl("form", { cls: "ytfree-add-channels-form" });
    const { field, input } = buildSearchField(form, {
      placeholder: "Search channels, or paste a channel link",
      label: "Search channels, or paste a channel link",
    });
    field.addClass("ytfree-add-channels-input");
    const go = form.createEl("button", { cls: "mod-cta", text: "Search", attr: { type: "submit" } });
    go.title = "One search per tap. A pasted link is added directly.";

    // A reserved status line: filling it in must not resize the dialog.
    const status = contentEl.createDiv({ cls: "ytfree-hub-modal-status" });
    // A fixed-height region from the start, so a search fills it rather than
    // pushing the Takeout section down.
    const results = contentEl.createDiv({ cls: "ytfree-add-channels-results" });
    results.createDiv({
      cls: "ytfree-add-channels-empty",
      text: ADD_CHANNELS_EMPTY,
    });

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const what = classifyAddChannelInput(input.value);
      if (what.kind === "empty") return;
      if (what.kind === "link") {
        void this.addOne(what.value, status, ++this.searchToken);
      }
      else void this.runChannelSearch(what.query, status, results);
    });

    contentEl.createEl("h3", { cls: "ytfree-add-channels-foot", text: "Import from Google Takeout…" });
    contentEl.createEl("p", {
      cls: "ytfree-hub-hint",
      text: "Your YouTube subscriptions come out of Google Takeout as one file, subscriptions.csv:",
    });
    const steps = contentEl.createEl("ol", { cls: "ytfree-takeout-steps" });
    TAKEOUT_STEPS.forEach((step, index) => {
      const li = steps.createEl("li");
      // The first step's site is a link, so nobody has to type it.
      if (index === 0) {
        const [before, after] = step.split("takeout.google.com");
        li.appendText(before);
        li.createEl("a", { text: "takeout.google.com", href: TAKEOUT_URL });
        li.appendText(after);
      } else li.setText(step);
    });
    contentEl.createEl("p", {
      cls: "ytfree-hub-hint",
      text:
        "Importing again later adds new channels and changes nothing else. " +
        "You can also subscribe from a channel's screen, or from a search result's ⋯ menu.",
    });

    const picker = contentEl.createEl("input", { type: "file" });
    picker.accept = ".csv,text/csv";
    picker.addClass("ytfree-hub-file");
    // Its own reserved line, beside the picker: the top one can be scrolled away.
    const takeoutStatus = contentEl.createDiv({ cls: "ytfree-hub-modal-status" });
    picker.addEventListener("change", () => {
      const file = picker.files?.[0];
      if (!file) return;
      void file
        .text()
        .then((text) => {
          const parsed = parseSubscriptionsCsv(text);
          if (parsed.length === 0) {
            takeoutStatus.setText("No channel IDs found in that file. Is it subscriptions.csv?");
            return;
          }
          const added = this.store.addChannels(parsed);
          takeoutStatus.setText(
            `${parsed.length} channels in the file — ${added} new, ${parsed.length - added} already here.`,
          );
          this.onDone();
        })
        .catch((err: unknown) => takeoutStatus.setText(`Could not read that file — ${String(err)}`));
    });

    new Setting(contentEl).addButton((button) =>
      button
        .setButtonText("Done")
        .setCta()
        .onClick(() => this.close()),
    );
    input.focus();
  }

  /** One channel search, its results drawn as rows with a Subscribe toggle each. */
  private async runChannelSearch(query: string, status: HTMLElement, list: HTMLElement): Promise<void> {
    const token = ++this.searchToken;
    status.setText("Searching channels…");
    let found: ChannelResult[];
    try {
      found = await searchChannels(query);
    } catch (err) {
      if (token !== this.searchToken) return;
      status.setText(`Could not search channels — ${err instanceof Error ? err.message : String(err)}`);
      // The last query's rows would sit under this error with live buttons.
      list.empty();
      list.createDiv({ cls: "ytfree-add-channels-empty", text: ADD_CHANNELS_EMPTY });
      return;
    }
    if (token !== this.searchToken) return;
    status.setText(searchStatus(query, found.length));
    list.empty();
    for (const channel of found) this.renderChannelResult(list, channel, status);
  }

  private renderChannelResult(list: HTMLElement, channel: ChannelResult, status: HTMLElement): void {
    const row = list.createDiv({ cls: "ytfree-add-channels-row" });
    const avatar = row.createDiv({ cls: "ytfree-add-channels-avatar" });
    if (channel.avatar) {
      avatar.createEl("img", { attr: { src: channel.avatar, alt: "", loading: "lazy", referrerpolicy: "no-referrer" } });
    } else avatar.setText(channel.title.slice(0, 1).toUpperCase());
    const words = row.createDiv({ cls: "ytfree-add-channels-words" });
    words.createDiv({ cls: "ytfree-add-channels-name", text: channel.title });
    words.createDiv({
      cls: "ytfree-add-channels-meta",
      // A non-breaking space keeps the row two lines tall when both are missing.
      text: [channel.handle, channel.subscribers].filter(Boolean).join(" · ") || "\u00a0",
    });
    const button = row.createEl("button", { cls: "ytfree-add-channels-subscribe", attr: { type: "button" } });
    const paint = () => {
      const copy = resultButton(this.store.isSubscribed(channel.channelId), this.addedHere.has(channel.channelId));
      button.setText(copy.text);
      button.title = copy.title;
      button.disabled = copy.disabled;
      button.toggleClass("mod-cta", !copy.subscribed);
      button.toggleClass("is-subscribed", copy.subscribed);
    };
    button.addEventListener("click", () => {
      const id = channel.channelId;
      if (!this.store.isSubscribed(id)) {
        if (this.store.hiddenSearchChannels().some((entry) => entry.id === id)) this.wasHidden.add(id);
        this.store.addChannels([{ id, title: channel.title }]);
        this.addedHere.add(id);
        status.setText(`Subscribed to ${channel.title}. Its videos arrive in the hub on the next check.`);
      } else if (this.addedHere.has(id)) {
        this.store.undoSubscribe(id);
        if (this.wasHidden.delete(id)) this.store.setSearchHidden({ id, title: channel.title }, true);
        this.addedHere.delete(id);
        status.setText(`Undone: not subscribed to ${channel.title}.`);
      } else return;
      this.changed = true;
      paint();
    });
    paint();
  }

  /** `token` is this lookup's `searchToken`: a later search or link owns the status line. */
  private async addOne(input: string, status: HTMLElement, token: number): Promise<void> {
    const text = input.trim();
    if (!text) return;

    let id = parseChannelInput(text);
    if (!id && /youtube\.com/.test(text)) {
      status.setText("Looking up that channel…");
      try {
        const page = await requestUrl({ url: text, throw: true });
        id = extractChannelIdFromHtml(page.text);
      } catch {
        id = null;
      }
      if (token !== this.searchToken) return;
    }
    if (!id) {
      status.setText("No channel ID in that. Try the channel's URL, or its UC… ID.");
      return;
    }
    const added = this.store.addChannels([{ id, title: id }]);
    status.setText(added ? "Channel added. It will fill in on the next check." : "Already added.");
    this.onDone();
  }

  onClose(): void {
    this.contentEl.empty();
    if (this.changed) {
      this.changed = false;
      this.onDone();
    }
  }
}

/**
 * The Settings list that undoes search removals or channel hides (issue 047).
 * One row per entry, newest first, each with its own undo. Undoing a row takes
 * it out of the list in place rather than redrawing, for the same no-reflow
 * reason the Removed strip exists.
 */
export class SearchBlocklistModal extends Modal {
  constructor(
    app: App,
    private store: SubscriptionsStore,
    private kind: "videos" | "channels",
    private onDone: () => void,
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    const videos = this.kind === "videos";
    contentEl.createEl("h2", { text: videos ? "Removed from search" : "Hidden from search" });
    const entries = videos ? this.store.removedSearchVideos() : this.store.hiddenSearchChannels();
    if (entries.length === 0) {
      contentEl.createEl("p", {
        cls: "ytfree-hub-hint",
        text: videos ? "No videos removed." : "No channels hidden.",
      });
      return;
    }
    for (const entry of entries) {
      new Setting(contentEl)
        .setName(entry.title || entry.id)
        .setDesc(`${videos ? "Removed" : "Hidden"} ${entry.at.slice(0, 10)}`)
        .addButton((button) =>
          button.setButtonText(videos ? "Show in search" : "Unhide").onClick(() => {
            if (videos) this.store.setSearchRemoved({ videoId: entry.id, title: entry.title }, false);
            else this.store.setSearchHidden({ id: entry.id, title: entry.title }, false);
            button.setDisabled(true).setButtonText("Undone");
          }),
        );
    }
  }

  onClose(): void {
    this.contentEl.empty();
    this.onDone();
  }
}

/**
 * "Delete this note?" — the one question Delete asks (GitHub #50). A note can
 * hold your own writing, so this is never a single tap.
 */
class ConfirmDeleteModal extends Modal {
  private answered = false;

  constructor(
    app: App,
    private noteName: string,
    private answer: (confirmed: boolean) => void,
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h3", { text: "Delete note?" });
    contentEl.createEl("p", {
      text: `“${this.noteName}” goes to your trash, and the video leaves In progress.`,
    });
    const row = contentEl.createDiv({ cls: "modal-button-container" });
    new ButtonComponent(row).setButtonText("Cancel").onClick(() => this.finish(false));
    markDestructive(new ButtonComponent(row).setButtonText("Delete").onClick(() => this.finish(true)));
  }

  onClose(): void {
    this.contentEl.empty();
    if (!this.answered) this.answer(false);
  }

  private finish(confirmed: boolean): void {
    this.answered = true;
    this.answer(confirmed);
    this.close();
  }
}

/** A History card's video as a search result, so Watch and Save can add it to the hub. */
function historyResult(item: HubItem): SearchResult {
  return {
    videoId: item.videoId,
    title: item.title,
    channelId: item.channelId,
    channelTitle: item.channelTitle,
    publishedText: "",
    views: null,
    duration: formatDuration(item.durationSeconds),
    thumbnail: item.thumbnail,
  };
}

/**
 * Export subscriptions as OPML (#141) — Manage subscriptions and Settings >
 * Subscriptions both run this, so the file and the Notice are the same.
 */
export async function exportOpmlWithNotice(app: App, state: SubscriptionsState): Promise<void> {
  try {
    new Notice(opmlExportNotice(await exportSubscriptionsOpml(app.vault, state)), 8000);
  } catch (err) {
    new Notice(`YouTube for You: could not export subscriptions — ${String(err)}`);
  }
}

/**
 * Unsubscribe from anywhere but Manage subscriptions (which keeps its own Undo
 * row): the channel screen, a search card's menu, a long press in the hub menu,
 * a note's channel row. The Notice carries the Undo.
 */
export function unsubscribeWithUndo(store: SubscriptionsStore, channelId: string, title: string): boolean {
  const undo = store.unsubscribeChannel(channelId);
  if (!undo) return false;
  const fragment = createFragment();
  fragment.appendText(unsubscribedNotice(title || undo.channel.title));
  fragment.appendText(" ");
  const button = fragment.createEl("button", { cls: "ytfree-notice-undo", text: "Undo" });
  const notice = new Notice(fragment, 8000);
  button.addEventListener("click", (evt) => {
    evt.stopPropagation();
    store.undoUnsubscribe(undo);
    notice.hide();
  });
  return true;
}

/** A name for this device on the Alerts page. Obsidian has no device name to give. */
function deviceLabel(): string {
  if (Platform.isMacOS && Platform.isDesktopApp) return "Your Mac";
  if (Platform.isWin) return "Your Windows PC";
  if (Platform.isLinux) return "Your Linux PC";
  if (Platform.isIosApp) return Platform.isTablet ? "Your iPad" : "Your iPhone";
  if (Platform.isAndroidApp) return Platform.isTablet ? "Your Android tablet" : "Your Android phone";
  return "Another device";
}
