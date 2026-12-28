/**
 * The mobile resolver: YouTube's own InnerTube player endpoint, standing in for
 * yt-dlp.
 *
 * There is no yt-dlp and no Node on iOS, and the embedded player is not an
 * option either — Obsidian iOS runs at `capacitor://localhost`, which is not an
 * http(s) origin, so a framed player refuses to configure itself (error 153,
 * measured on eight parameter variants). What is left is to resolve a stream
 * URL ourselves and hand it to a plain `<video>`, which is what desktop already
 * does.
 *
 * The reason that is cheap rather than "reimplement yt-dlp": the mobile client
 * contexts get back formats with a plain `url` field. Measured 2026-07-27 over
 * ten videos — zero of twenty-seven formats needed signature descrambling, and
 * the URLs served bytes with no PO token. No `base.js`, no `eval`, no crypto.
 * Re-check with `docs/spikes/innertube/probe.mjs`; if that goes red, this file is
 * what has to change.
 *
 * Everything below the fetch is a pure function over the JSON, and lives in
 * `player-response.ts` so it can be tested against recorded fixtures without
 * the app around it. This file is only the request.
 */

import { Platform, requestUrl } from "obsidian";
import { botCheck, isBotCheck } from "../bot-check.ts";
import { CLIENTS, fetchPlayer, okSentAt } from "../innertube.ts";
import { governor } from "../request-governor.ts";
import { streamLog } from "../stream-log.ts";
import type { ResolvedStream, VirtualPlaylist } from "../stream.ts";
import { hlsPlayback, MobileResolveError, resolveFromClients } from "./player-response.ts";
import type { PlayerResponse, ResolveClient } from "./player-response.ts";

export * from "./player-response.ts";

// ---------------------------------------------------------------- the request

/**
 * The client identities and the POST itself live in `../innertube.ts`, shared
 * with search — the player is not the only thing that speaks this protocol any
 * more. All this adds is the resolver's own error type, so a caller here sees
 * one failure vocabulary rather than two.
 */
async function callPlayer(videoId: string, client: keyof typeof CLIENTS): Promise<PlayerResponse> {
  try {
    return (await fetchPlayer(videoId, client)) as PlayerResponse;
  } catch (err) {
    throw new MobileResolveError("network", err instanceof Error ? err.message : String(err));
  }
}

/**
 * Resolve a video to something a `<video>` element can play, on a device with
 * no yt-dlp.
 *
 * Never cache the result into a note or into frontmatter. Googlevideo URLs are
 * IP-locked as well as time-limited, so a URL resolved on the Mac and synced
 * through the vault would 403 the moment the phone is on cellular. Resolution
 * has to happen on the device that plays.
 */
export async function resolveMobileStream(videoId: string): Promise<ResolvedStream> {
  // The same test the player uses for `nativeHls`.
  const playback = hlsPlayback(
    Platform.isMobile,
    createEl("video").canPlayType("application/vnd.apple.mpegurl") !== "",
  );
  // The client that gave the answer is the last one asked: its manifest's
  // requests carry its User-Agent, as stitched HD's do.
  let last: ResolveClient = "android";
  let stream: ResolvedStream;
  try {
    stream = await resolveFromClients((client) => {
      last = client;
      return callPlayer(videoId, client);
    }, playback !== "none");
  } catch (err) {
    // No client had a stream and at least one met the bot check: that is this
    // network's answer, whichever client gave it. Without the pause every Play
    // asked three or four clients again (2026-12-28).
    if (isBotCheck(err)) {
      botCheck.trip();
      streamLog(`no stream and a bot check: paused, ${botCheck.strikeCount()} in a row`);
    }
    throw err;
  }
  // A stream YouTube has just handed over ends a pause (GitHub #66).
  const sentAt = okSentAt(videoId, last);
  if (sentAt !== null) botCheck.succeeded(sentAt);
  if (!stream.isHls || playback !== "proxied") return stream;
  return { ...stream, virtual: proxiedPlaylist(CLIENTS[last].ua) };
}

/**
 * YouTube's own playlists and segments, for hls.js on the desktop (GitHub
 * #166). hls.js would fetch them with XHR, which googlevideo refuses (no CORS
 * header); `requestUrl` goes through Electron's main process, which needs none.
 * It can be neither cancelled nor watched, so the loader's `io` is ignored.
 */
function proxiedPlaylist(ua: string): VirtualPlaylist {
  const get = async (url: string, headers: Record<string, string>) => {
    governor.count("range");
    const response = await requestUrl({ url, headers: { "User-Agent": ua, ...headers }, throw: false });
    if (response.status < 200 || response.status >= 300) {
      throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status });
    }
    return response;
  };
  return {
    files: {},
    fetchUrl: async (url, as) => {
      const response = await get(url, {});
      return as === "arraybuffer" ? response.arrayBuffer : response.text;
    },
    // Only if a playlist names byte ranges (`EXT-X-BYTERANGE`); YouTube's do not.
    fetchRange: async (url, start, end) => (await get(url, { Range: `bytes=${start}-${end}` })).arrayBuffer,
  };
}
