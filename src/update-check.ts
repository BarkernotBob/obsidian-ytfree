/**
 * "A newer YouTube for You is out" — the notice at the top of the hub.
 *
 * For people who keep Obsidian's plugin auto-update off (Isaiah, 2026-12-06).
 * Reads one public file, the `manifest.json` of the latest GitHub release, at
 * most once a day, and links to Obsidian's own plugin page to update. It never
 * downloads or installs anything: Obsidian's developer policies forbid a plugin
 * that updates itself. Scope: `docs/V1-SCOPE-UPDATE-NOTICE.md`.
 *
 * Pure apart from the injected `fetchManifest` and `storage`, so it runs under
 * plain `node --test`.
 */

/** The file Obsidian itself installs, from the newest release. */
export const LATEST_MANIFEST_URL =
  "https://github.com/BarkernotBob/obsidian-ytfree/releases/latest/download/manifest.json";

/** Obsidian's page for this plugin, with its Update button. */
export const PLUGIN_PAGE_URI = "obsidian://show-plugin?id=ytfree";

export const CHECK_EVERY_MS = 24 * 60 * 60 * 1000;

/** What the last check found, kept on this device only. */
export interface UpdateCheckRecord {
  checkedAt: number;
  /** Null until a check has succeeded. */
  latest: string | null;
  minAppVersion: string | null;
}

/** Device-local key/value store — Obsidian's `loadLocalStorage` in the app. */
export interface UpdateStorage {
  read(key: string): unknown;
  write(key: string, value: unknown): void;
}

export const RECORD_KEY = "ytfree-update-check";
export const DISMISSED_KEY = "ytfree-update-dismissed";

/**
 * Compares dotted numeric versions: negative if `a` is older, positive if newer.
 * Anything after a `-` (a pre-release tag) is ignored; a missing or
 * non-numeric part counts as 0.
 */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string): number[] =>
    v
      .trim()
      .split("-")[0]
      .split(".")
      .map((p) => {
        const n = Number.parseInt(p, 10);
        return Number.isFinite(n) ? n : 0;
      });
  const pa = parts(a);
  const pb = parts(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** Strict enough to trust as a version: `1.2.3` style, digits and dots. */
export function looksLikeVersion(value: unknown): value is string {
  return typeof value === "string" && /^\d+(\.\d+){0,3}$/.test(value.trim());
}

/** A stored record, or null if there is none or it is not ours. */
export function readRecord(raw: unknown): UpdateCheckRecord | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.checkedAt !== "number" || !Number.isFinite(r.checkedAt)) return null;
  return {
    checkedAt: r.checkedAt,
    latest: looksLikeVersion(r.latest) ? r.latest.trim() : null,
    minAppVersion: looksLikeVersion(r.minAppVersion) ? r.minAppVersion.trim() : null,
  };
}

/** Due when never checked, a day has passed, or the clock went backwards. */
export function checkDue(record: UpdateCheckRecord | null, now: number): boolean {
  if (!record) return true;
  if (now < record.checkedAt) return true;
  return now - record.checkedAt >= CHECK_EVERY_MS;
}

/**
 * The version to announce, or null. Newer than installed, not dismissed (a
 * dismissal covers that version and anything older), and installable on this
 * Obsidian — Obsidian does not offer an update whose `minAppVersion` it fails.
 */
export function versionToAnnounce(
  installed: string,
  record: UpdateCheckRecord | null,
  dismissed: string | null,
  appVersion: string,
): string | null {
  if (!record?.latest) return null;
  const latest = record.latest;
  if (compareVersions(latest, installed) <= 0) return null;
  if (dismissed && compareVersions(latest, dismissed) <= 0) return null;
  if (record.minAppVersion && compareVersions(appVersion, record.minAppVersion) < 0) return null;
  return latest;
}

/** Reads `version` and `minAppVersion` from a fetched manifest. */
export function parseManifest(body: unknown): { version: string; minAppVersion: string | null } | null {
  if (typeof body !== "object" || body === null) return null;
  const m = body as Record<string, unknown>;
  if (m.id !== "ytfree" || !looksLikeVersion(m.version)) return null;
  return {
    version: m.version.trim(),
    minAppVersion: looksLikeVersion(m.minAppVersion) ? m.minAppVersion.trim() : null,
  };
}

export interface UpdateCheckerOptions {
  installed: string;
  appVersion: string;
  storage: UpdateStorage;
  /** GETs `LATEST_MANIFEST_URL` and returns its parsed JSON. Throws on failure. */
  fetchManifest: () => Promise<unknown>;
  enabled: () => boolean;
  now?: () => number;
  log?: (message: string) => void;
}

/**
 * Holds the answer and tells listeners (the hub) when it changes. One per
 * plugin load.
 */
export class UpdateChecker {
  private listeners = new Set<() => void>();
  private running: Promise<void> | null = null;

  private readonly opts: UpdateCheckerOptions;

  constructor(opts: UpdateCheckerOptions) {
    this.opts = opts;
  }

  /** The version the hub should announce right now, or null. */
  available(): string | null {
    if (!this.opts.enabled()) return null;
    return versionToAnnounce(
      this.opts.installed,
      readRecord(this.opts.storage.read(RECORD_KEY)),
      this.dismissedVersion(),
      this.opts.appVersion,
    );
  }

  dismiss(): void {
    const version = this.available();
    if (!version) return;
    this.opts.storage.write(DISMISSED_KEY, version);
    this.emit();
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** The setting was switched: the notice appears or goes without a check. */
  settingChanged(): void {
    this.emit();
    void this.checkIfDue();
  }

  /** Runs the check when a day has passed. Never throws; one at a time. */
  checkIfDue(): Promise<void> {
    if (!this.opts.enabled()) return Promise.resolve();
    const now = (this.opts.now ?? Date.now)();
    if (!checkDue(readRecord(this.opts.storage.read(RECORD_KEY)), now)) return Promise.resolve();
    this.running ??= this.check(now).finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async check(now: number): Promise<void> {
    const before = this.available();
    // A failed check keeps the last good answer: being offline should not
    // hide a notice that was right yesterday.
    const previous = readRecord(this.opts.storage.read(RECORD_KEY));
    let record: UpdateCheckRecord = {
      checkedAt: now,
      latest: previous?.latest ?? null,
      minAppVersion: previous?.minAppVersion ?? null,
    };
    try {
      const parsed = parseManifest(await this.opts.fetchManifest());
      if (parsed) record = { checkedAt: now, latest: parsed.version, minAppVersion: parsed.minAppVersion };
      else this.opts.log?.("update check: release manifest not understood");
    } catch (error) {
      this.opts.log?.(`update check failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    this.opts.storage.write(RECORD_KEY, record);
    if (this.available() !== before) this.emit();
  }

  private dismissedVersion(): string | null {
    const raw = this.opts.storage.read(DISMISSED_KEY);
    return looksLikeVersion(raw) ? raw.trim() : null;
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}
