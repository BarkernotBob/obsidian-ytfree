/**
 * What one player answer says about a video, for the hub: description,
 * length, uploader, and whether it is a premiere not aired yet
 * (docs/V1-SCOPE-PREMIERES.md).
 *
 * No `obsidian` import: tested directly.
 */
import { isAgeGatedAnswer } from "./age-restricted.ts";
import { isBotCheckPlayability } from "./bot-check.ts";

/** What one player call is worth to the hub: the two facts a feed lacks. */
export interface VideoDetails {
  description: string;
  /** Seconds, or null when the video would not answer. */
  durationSeconds: number | null;
  /** The uploader, for "open this video's channel" from a note. "" when unknown. */
  channelId: string;
  channelTitle: string;
  /** The video's title, for a link opened with no hub item behind it. "" when unknown. */
  title: string;
  /**
   * YouTube answered at all (any playability status), so the age check of a
   * feed item is done. False on a network failure or a bot-check pause: ask
   * again later (GitHub #111).
   */
  answered: boolean;
  /** The answer was an age or content gate (GitHub #111). */
  ageRestricted: boolean;
  /**
   * A premiere or stream that has not started. Its `lengthSeconds` is "0", which
   * is "not yet", not "no length" (docs/V1-SCOPE-PREMIERES.md).
   */
  upcoming: boolean;
  /** Live right now (a premiere playing, or a stream). No final length yet either. */
  live: boolean;
  /** ISO scheduled start of an upcoming premiere or stream, "" when unknown or not upcoming. */
  premiereAt: string;
}

/**
 * When an upcoming premiere or stream starts, as an ISO string, or "".
 *
 * Two places carry it: the offline slate's `scheduledStartTime` (Unix seconds,
 * as a string; on every client) and `microformat`'s `startTimestamp` (ISO; WEB
 * only). The same two Invidious reads, in the same order of trust.
 */
export function parseScheduledStart(response: unknown): string {
  const r = response as {
    playabilityStatus?: {
      liveStreamability?: {
        liveStreamabilityRenderer?: {
          offlineSlate?: { liveStreamOfflineSlateRenderer?: { scheduledStartTime?: unknown } };
        };
      };
    };
    microformat?: { playerMicroformatRenderer?: { liveBroadcastDetails?: { startTimestamp?: unknown } } };
  } | null;
  const stamp = r?.microformat?.playerMicroformatRenderer?.liveBroadcastDetails?.startTimestamp;
  if (typeof stamp === "string" && Number.isFinite(Date.parse(stamp))) return new Date(stamp).toISOString();
  const slate =
    r?.playabilityStatus?.liveStreamability?.liveStreamabilityRenderer?.offlineSlate?.liveStreamOfflineSlateRenderer
      ?.scheduledStartTime;
  const seconds = Number(slate);
  if ((typeof slate === "string" || typeof slate === "number") && Number.isFinite(seconds) && seconds > 0) {
    return new Date(seconds * 1000).toISOString();
  }
  return "";
}

/** The pure half of `fetchVideoDetails`, so a recorded answer can be tested. */
export function parseVideoDetails(response: unknown): VideoDetails {
  const playability = (response as { playabilityStatus?: { status?: unknown; reason?: unknown } })
    ?.playabilityStatus;
  // A bot check is no answer about the video itself: ask again later.
  const answered =
    typeof playability?.status === "string" && !isBotCheckPlayability(playability.status, playability.reason);
  const details = (response as {
    videoDetails?: {
      shortDescription?: unknown;
      lengthSeconds?: unknown;
      channelId?: unknown;
      author?: unknown;
      title?: unknown;
      isUpcoming?: unknown;
      isLive?: unknown;
    };
  })?.videoDetails;
  // `lengthSeconds` is a *string* of digits in every player response measured.
  const length = Number(details?.lengthSeconds);
  const premiereAt = parseScheduledStart(response);
  // `isUpcoming` is the flag; an offline slate with a start time is the same
  // fact on an answer that left the flag out.
  const upcoming =
    details?.isUpcoming === true || (playability?.status === "LIVE_STREAM_OFFLINE" && premiereAt !== "");
  return {
    description: typeof details?.shortDescription === "string" ? details.shortDescription : "",
    durationSeconds: Number.isFinite(length) && length > 0 && !upcoming ? length : null,
    channelId: typeof details?.channelId === "string" ? details.channelId : "",
    channelTitle: typeof details?.author === "string" ? details.author : "",
    title: typeof details?.title === "string" ? details.title : "",
    answered,
    ageRestricted: isAgeGatedAnswer(response),
    upcoming,
    live: details?.isLive === true,
    premiereAt: upcoming ? premiereAt : "",
  };
}

