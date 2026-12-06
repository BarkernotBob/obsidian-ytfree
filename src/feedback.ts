/**
 * Send feedback (docs/V1-SCOPE-FEEDBACK.md): a bug report, an idea or a
 * comment, handed to a pre-filled GitHub issue form or the clipboard.
 *
 * No `obsidian` import: everything the report says is computed here from plain
 * values, so it can be tested, and the modal (`feedback-modal.ts`) only draws.
 *
 * What it may attach is fixed and shown in full before anything leaves: the
 * plugin and Obsidian versions, the platform, which player played last and
 * whether HD was on, and the last playback error with anything that looks like
 * a video or channel ID taken out. Never titles, channels, notes or the vault.
 */

export const FEEDBACK_REPO = "https://github.com/BarkernotBob/obsidian-ytfree";

export type FeedbackKind = "bug" | "idea" | "other";

export interface KindInfo {
  kind: FeedbackKind;
  /** The button on the screen. */
  label: string;
  /** The issue form in `.github/ISSUE_TEMPLATE/`. */
  template: string;
  /** Title prefix, matching the form's own `title:`. */
  prefix: string;
  placeholder: string;
}

export const FEEDBACK_KINDS: readonly KindInfo[] = [
  {
    kind: "bug",
    label: "Something's broken",
    template: "bug-report.yml",
    prefix: "[Bug] ",
    placeholder:
      "What did you do, what did you expect, and what happened instead? Screenshots can be added on the next page.",
  },
  {
    kind: "idea",
    label: "I have an idea",
    template: "idea.yml",
    prefix: "[Idea] ",
    placeholder: "What would you like it to do, and when would you use it?",
  },
  {
    kind: "other",
    label: "Other feedback",
    template: "feedback.yml",
    prefix: "[Feedback] ",
    placeholder: "Anything you'd like to tell us.",
  },
];

export function kindInfo(kind: FeedbackKind): KindInfo {
  return FEEDBACK_KINDS.find((k) => k.kind === kind) ?? FEEDBACK_KINDS[0];
}

/**
 * How much of the text box a GitHub link can carry, counted as it is sent
 * (percent-encoded: one "é" is six characters). GitHub refuses a new-issue URL
 * much past 8,000 characters, and the title and app info need room too.
 */
export const MAX_ENCODED_TEXT = 6000;

// --------------------------------------------------------------- what happened

/** The player that played last this session, and the last thing that failed. */
export interface PlaybackDiagnostics {
  player: "our stream" | "YouTube's player" | null;
  hd: boolean | null;
  lastError: string | null;
}

const diagnostics: PlaybackDiagnostics = { player: null, hd: null, lastError: null };

export function recordPlayer(player: "our stream" | "YouTube's player", hd: boolean | null): void {
  diagnostics.player = player;
  diagnostics.hd = hd;
}

export function recordPlaybackError(message: string): void {
  diagnostics.lastError = redactIds(message).slice(0, 300);
}

export function currentDiagnostics(): PlaybackDiagnostics {
  return { ...diagnostics };
}

/** Tests only. */
export function resetDiagnostics(): void {
  diagnostics.player = null;
  diagnostics.hd = null;
  diagnostics.lastError = null;
}

/**
 * Take out what could say which video or channel you were watching: URLs,
 * channel IDs (`UC` + 22), and 11-character tokens shaped like a video ID — one
 * that has a digit, `_`, `-`, or a capital after its first letter, so plain
 * words such as "unavailable" survive.
 */
export function redactIds(text: string): string {
  return text
    .replace(/\bhttps?:\/\/\S+/g, "[link]")
    .replace(/\bUC[\w-]{22}\b/g, "[channel]")
    // No lookbehind: older iOS WebKit does not parse it.
    .replace(/(^|[^\w-])([\w-]{11})(?![\w-])/g, (whole, before: string, token: string) =>
      /[\d_-]/.test(token) || /[A-Z]/.test(token.slice(1)) ? `${before}[video]` : whole,
    );
}

// --------------------------------------------------------------- the report

export interface FeedbackEnv {
  pluginVersion: string;
  obsidianVersion: string;
  /** "iOS", "Android", "macOS", "Windows", "Linux" or "Unknown". */
  os: string;
  /** "phone", "tablet" or "desktop". */
  device: string;
}

/** The app info block, one line each, exactly as it will be sent. */
export function appInfoLines(env: FeedbackEnv, d: PlaybackDiagnostics = currentDiagnostics()): string[] {
  const lines = [
    `Plugin: ${env.pluginVersion}`,
    `Obsidian: ${env.obsidianVersion}`,
    `Platform: ${env.os} (${env.device})`,
  ];
  if (d.player) lines.push(`Last player: ${d.player}${d.hd === null ? "" : d.hd ? ", HD" : ", 360p"}`);
  if (d.lastError) lines.push(`Last playback error: ${d.lastError}`);
  return lines;
}

/**
 * The text as the link will carry it: trimmed, and cut to `MAX_ENCODED_TEXT`
 * once encoded. `cut` says whether anything was lost (Copy keeps all of it).
 */
export function trimText(text: string): { text: string; cut: boolean } {
  const clean = text.trim();
  const size = (t: string): number => new URLSearchParams({ d: t }).toString().length - 2;
  if (size(clean) <= MAX_ENCODED_TEXT) return { text: clean, cut: false };
  // The longest prefix that fits: encoded size grows with length, so halve.
  let lo = 0;
  let hi = clean.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (size(clean.slice(0, mid)) <= MAX_ENCODED_TEXT) lo = mid;
    else hi = mid - 1;
  }
  return { text: clean.slice(0, lo), cut: true };
}

/** The issue title: the kind's prefix and the first line, at most 70 characters. */
export function issueTitle(kind: FeedbackKind, text: string): string {
  const first = text.trim().split("\n")[0]?.trim() ?? "";
  const short = first.length > 70 ? `${first.slice(0, 69).trimEnd()}…` : first;
  return kindInfo(kind).prefix + short;
}

/**
 * The new-issue URL. Field names (`details`, `app-info`) are the ids in the
 * issue forms; GitHub fills a form's fields from query parameters of the same
 * name, and the form applies its own labels even for people who could not.
 */
export function issueUrl(kind: FeedbackKind, text: string, info: string[] | null): string {
  const body = trimText(text).text;
  const params = new URLSearchParams();
  params.set("template", kindInfo(kind).template);
  params.set("title", issueTitle(kind, body));
  params.set("details", body);
  if (info) params.set("app-info", info.join("\n"));
  return `${FEEDBACK_REPO}/issues/new?${params.toString()}`;
}

/** The same report as plain text, for Copy. Never cut: a clipboard has room. */
export function reportText(kind: FeedbackKind, text: string, info: string[] | null): string {
  const body = text.trim();
  const parts = [`YouTube for You — ${kindInfo(kind).label}`, "", body];
  if (info) parts.push("", "App info:", ...info);
  return parts.join("\n");
}
