/**
 * Pure reading of YouTube's InnerTube player response.
 *
 * Split out from `innertube.ts` for one reason: that file imports `obsidian`
 * for `requestUrl`, and `obsidian` only exists inside the app. Everything here
 * is a function from JSON to an answer, so keeping it in its own module lets
 * the tests run it against recorded fixtures under plain `node --test` — which
 * matters more than usual, because the shape of this JSON is the thing most
 * likely to change out from under the plugin.
 *
 * Nothing here may import `obsidian` or a Node builtin.
 */

import { AGE_BLOCKED_MESSAGE, isAgeGatePlayability } from "../age-restricted.ts";
import { isBotCheckText } from "../bot-check.ts";
import { linkSummary, streamLog } from "../stream-log.ts";
import { EXPIRY_SAFETY_MARGIN_MS, parseExpiry } from "../stream.ts";
import type { ResolvedStream } from "../stream.ts";

/**
 * The muxed 360p format — video and audio in one file, and therefore the only
 * thing a bare `<video>` can play. YouTube's old 720p progressive format (itag
 * 22) is effectively gone; everything above 360p arrives as separate video and
 * audio streams and needs MSE, which is issue 005.
 */
export const MUXED_ITAG = 18;

/** The slice of the player response we read. Everything else is ignored. */
export interface PlayerResponse {
  playabilityStatus?: { status?: string; reason?: string };
  streamingData?: {
    formats?: InnerTubeFormat[];
    adaptiveFormats?: InnerTubeFormat[];
    hlsManifestUrl?: string;
  };
  videoDetails?: { title?: string };
}

export interface InnerTubeFormat {
  itag?: number;
  url?: string;
  /** Present when the URL needs `base.js` to descramble. Measured: never. */
  signatureCipher?: string;
  cipher?: string;
}

/**
 * Why a resolve failed, in the terms the user needs.
 *
 * The kind is not decoration: the fallback notice has to say which failure it
 * was, because "age-restricted" and "YouTube changed something" call for
 * completely different reactions and both otherwise look like a dead player.
 */
export type FailureKind = "login" | "age-restricted" | "unplayable" | "no-format" | "network";

export class MobileResolveError extends Error {
  // Written out longhand rather than as a constructor parameter property,
  // because `node --test` strips types instead of compiling them and cannot
  // handle the shorthand.
  readonly kind: FailureKind;

  constructor(kind: FailureKind, message: string) {
    super(message);
    this.name = "MobileResolveError";
    this.kind = kind;
  }
}

/**
 * The playability problem, or null when the video can be played.
 *
 * An age or content gate is `age-restricted` (GitHub #111): blocked, never
 * offered in YouTube. `LOGIN_REQUIRED` otherwise covers members-only videos
 * and the bot check, told apart from an age gate by the reason text.
 */
export function playabilityFailure(response: PlayerResponse): MobileResolveError | null {
  const status = response.playabilityStatus?.status;
  const reason = response.playabilityStatus?.reason?.trim();

  if (!status) {
    return new MobileResolveError("unplayable", "YouTube sent no playability status.");
  }
  if (status === "OK") return null;
  if (isAgeGatePlayability(status, reason)) {
    return new MobileResolveError("age-restricted", AGE_BLOCKED_MESSAGE);
  }
  if (status === "LOGIN_REQUIRED") {
    return new MobileResolveError(
      "login",
      reason || "This video needs a signed-in account (members-only).",
    );
  }
  return new MobileResolveError("unplayable", reason || status);
}

/**
 * The one format a bare `<video>` can play, or null.
 *
 * A format carrying `signatureCipher` instead of `url` is deliberately not
 * unwrapped: descrambling it means running YouTube's `base.js` inside the
 * vault, which is exactly the cost this whole approach exists to avoid. If
 * those start appearing, the right answer is to notice and rethink, not to
 * quietly grow a crypto layer.
 */
export function pickMuxedFormat(response: PlayerResponse): string | null {
  const formats = response.streamingData?.formats ?? [];
  const muxed = formats.find((f) => f.itag === MUXED_ITAG && f.url);
  return muxed?.url ?? null;
}

export function hlsManifest(response: PlayerResponse): string | null {
  return response.streamingData?.hlsManifestUrl ?? null;
}

/** Wrap a resolved URL in the shape the player already understands. */
export function toStream(url: string, isHls: boolean): ResolvedStream {
  return {
    url,
    isHls,
    // Always "fast": 360p is the whole of what this resolver can reach.
    mode: "fast",
    expiresAt: parseExpiry(url) - EXPIRY_SAFETY_MARGIN_MS,
  };
}

/**
 * How this device can play a client's HLS manifest (GitHub #166). An iPhone
 * plays it in its own `<video>`. The desktop hands it to hls.js with a loader
 * that sends every request through `requestUrl`, as stitched HD already does.
 * Android is left as it was: no manifest from the walk.
 */
export function hlsPlayback(isMobile: boolean, canPlayNative: boolean): "native" | "proxied" | "none" {
  if (isMobile && canPlayNative) return "native";
  return isMobile ? "none" : "proxied";
}

/** The clients asked for the single-file 360p link, in order. */
export const MUXED_CLIENTS = ["android", "visionos", "android_vr"] as const;
// (A client's HLS manifest counts too, in the same order: VISIONOS has one.)
export type ResolveClient = (typeof MUXED_CLIENTS)[number] | "ios";

/**
 * The phone's stream, from whichever client still hands one out.
 *
 * ANDROID (its answer is usually kept already, and it hands out the visitor id
 * the others need), then VISIONOS and ANDROID_VR (2026-12-14: ANDROID no longer
 * offers itag 18 on Isaiah's iPhone), then IOS for its HLS manifest. A refusal that is
 * about the video or the network, an age gate or a bot check, ends the walk at
 * once: asking another client then is more of what flags a network. A bot check
 * from an extra client moves on to the next one, but IOS is not asked after one:
 * it rarely has a manifest, and it would be a fourth app in one Play. Any other
 * refusal or a missing format moves on to the next client. `ask` is the player
 * request, kept out so this runs under plain `node --test`.
 */
export async function resolveFromClients(
  ask: (client: ResolveClient) => Promise<PlayerResponse>,
  /**
   * The device can play a client's HLS manifest: in its own `<video>` (an
   * iPhone), or through hls.js with every request sent by `requestUrl` (the
   * desktop, GitHub #166). Off (Android), a client's manifest is passed over:
   * hls.js's own XHR is refused, as googlevideo sends no CORS header. IOS's
   * manifest at the end is offered as before.
   */
  nativeHls = true,
): Promise<ResolvedStream> {
  let refusal: MobileResolveError | null = null;
  let botCheck: MobileResolveError | null = null;
  for (const client of MUXED_CLIENTS) {
    const response = await ask(client);
    const problem = playabilityFailure(response);
    const formats = response.streamingData?.formats ?? [];
    streamLog(
      `${client}: ${response.playabilityStatus?.status ?? "no status"}` +
        (response.playabilityStatus?.reason ? ` (${response.playabilityStatus.reason})` : "") +
        ` formats=[${formats.map((f) => `${f.itag}${f.url ? "" : f.signatureCipher || f.cipher ? "c" : "-"}`).join(",")}]` +
        ` adaptive=${response.streamingData?.adaptiveFormats?.length ?? 0} hls=${!!response.streamingData?.hlsManifestUrl}`,
    );
    if (problem) {
      if (problem.kind === "age-restricted") throw problem;
      // An extra client's bot check is about that client (2026-12-14): ANDROID
      // still answers the same phone. ANDROID's ends the walk.
      if (isBotCheckText(problem.message)) {
        if (client === "android") throw problem;
        botCheck ??= problem;
      }
      refusal ??= problem;
      continue;
    }
    const muxed = pickMuxedFormat(response);
    if (muxed) {
      streamLog(`using ${client} ${linkSummary(muxed)}`);
      return toStream(muxed, false);
    }
    // VISIONOS answers with an HLS manifest and no itag 18 (Isaiah's iPhone,
    // 2026-12-14); iOS plays it natively, and ANDROID_VR's itag 18 was
    // refused by the video element (error 4). So a manifest wins here.
    const hls = nativeHls ? hlsManifest(response) : null;
    if (hls) {
      streamLog(`using ${client} HLS`);
      return toStream(hls, true);
    }
  }

  if (botCheck) throw botCheck;

  // No itag 18 anywhere: iOS HLS is free 1080p when it exists, and iOS plays it natively.
  const ios = await ask("ios");
  streamLog(`ios: ${ios.playabilityStatus?.status ?? "no status"} hls=${!!ios.streamingData?.hlsManifestUrl}`);
  const hls = playabilityFailure(ios) ? null : hlsManifest(ios);
  if (hls) return toStream(hls, true);

  throw refusal ?? new MobileResolveError("no-format", "YouTube offered no single-file format for this video.");
}
