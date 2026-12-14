/**
 * One line per step of getting our own stream to play (2026-12-14): which
 * client answered what, what the video element refused, and why YouTube's
 * player took over. Written next to the YouTube-player log in the plugin
 * folder, so it syncs off the phone and a fallback can be explained after
 * the fact. No `obsidian` import; the app supplies the writer.
 */

let sink: ((line: string) => void) | null = null;

export function setStreamLog(write: ((line: string) => void) | null): void {
  sink = write;
}

export function streamLog(line: string): void {
  try {
    sink?.(`${new Date().toISOString()} stream: ${line}`);
  } catch {
    // A log must never break playback.
  }
}

/** The `c=` (client) and `itag=` of a googlevideo link, never the link itself. */
export function linkSummary(url: string): string {
  const c = /[?&]c=([^&]+)/.exec(url)?.[1] ?? "?";
  const itag = /[?&]itag=(\d+)/.exec(url)?.[1] ?? "?";
  return `c=${c} itag=${itag}`;
}
