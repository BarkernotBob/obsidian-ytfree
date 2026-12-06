/**
 * The audio twin: on the phone, the video's sound comes from a hidden
 * `<audio>` element playing the same video's 360p stream, while the `<video>`
 * plays muted beside it (Isaiah, 2026-12-06: "I'm looking for 0").
 *
 * Why: iOS pauses a `<video>` 0.2-0.35 s before the page even hears that the
 * app is leaving (measured in his log), so any resume leaves a hole. It does
 * not pause an `<audio>` element (his audio-only test: no pause event, its
 * clock kept pace with real time). With the sound in the twin, the video's
 * pause on the way out is silent and the sound never stops.
 *
 * The video stays in charge of everything the reader does (play, pause, seek,
 * speed); the twin follows. The twin is in charge while the app is away, and
 * the video catches up to it on the way back. Any failure hands the sound
 * back to the video, so the worst case is the old behaviour.
 */

/** Past this, the twin is moved to the video's time rather than nudged there. */
export const TWIN_SEEK_DRIFT_S = 0.5;
/** How far ahead of the video a resync seek aims, for the time the seek takes. */
export const TWIN_SEEK_LEAD_S = 0.25;
/** Inside this, the two are in sync and the twin runs at the video's rate. */
export const TWIN_SYNC_DRIFT_S = 0.04;
/** Close enough to hand the sound over without a heard skip or echo. */
export const TWIN_HANDOVER_DRIFT_S = 0.05;
/** The furthest the twin's rate is bent to close a gap: ±5 %. */
export const TWIN_MAX_BEND = 0.05;

/**
 * An unrequested video pause waits this long before it pauses the twin. iOS's
 * own pause on the way out lands up to ~0.35 s before the page hears it is
 * hidden; a reader's pause through our controls is marked and acts at once.
 */
export const TWIN_PAUSE_GRACE_MS = 700;

export type TwinStep = { kind: "seek"; to: number } | { kind: "rate"; rate: number };

/**
 * What to do about the gap between the two clocks. Pure, so the edges are
 * tested here. `drift` is twin minus video, in seconds: positive means the
 * sound is ahead of the picture.
 */
export function twinStep(videoTime: number, twinTime: number, baseRate: number): TwinStep {
  const drift = twinTime - videoTime;
  if (Math.abs(drift) > TWIN_SEEK_DRIFT_S) return { kind: "seek", to: videoTime };
  if (Math.abs(drift) <= TWIN_SYNC_DRIFT_S) return { kind: "rate", rate: baseRate };
  // Ahead: slow down. Behind: speed up. Half a second of gap closes in ~10 s
  // at the full bend, a tenth of a second in ~2 s.
  const bend = Math.max(-TWIN_MAX_BEND, Math.min(TWIN_MAX_BEND, drift * 0.5));
  return { kind: "rate", rate: baseRate * (1 - bend) };
}

export interface TwinHooks {
  debug?: (message: string, extra?: unknown) => void;
  /** The reader's own pause (our controls, the lock screen) or a typing pause: act at once. */
  pauseWasAsked: () => boolean;
  /** A fresh 360p link, when the twin's has died. */
  refreshUrl: () => Promise<string | null>;
}

/** Wraps the twin element; created on the first Play, which is a tap. */
export class AudioTwin {
  readonly el: HTMLAudioElement;
  /** The twin runs beside the video, muted until it is in sync. */
  following = false;
  /** The sound is the twin's (the video is muted). False once anything failed. */
  active = false;
  /** Set when anything failed: the video keeps the sound for this player's life. */
  private failed = false;
  private url: string | null = null;
  private wantMuted = false;
  private syncTimer: number | null = null;
  private pauseTimer: number | null = null;
  private refreshed = false;
  private primed = false;
  private ownMute = false;
  private readonly off: Array<() => void> = [];

  private readonly video: HTMLVideoElement;
  private readonly hooks: TwinHooks;

  constructor(video: HTMLVideoElement, hooks: TwinHooks) {
    this.video = video;
    this.hooks = hooks;
    this.el = new Audio();
    this.el.preload = "auto";
    const el = this.el as HTMLAudioElement & { preservesPitch?: boolean; webkitPreservesPitch?: boolean };
    el.preservesPitch = true;
    el.webkitPreservesPitch = true;
    this.wantMuted = video.muted;
    this.listen();
  }

  private on<K extends keyof HTMLMediaElementEventMap>(
    target: HTMLMediaElement,
    type: K,
    fn: (event: HTMLMediaElementEventMap[K]) => void,
  ): void {
    target.addEventListener(type, fn);
    this.off.push(() => target.removeEventListener(type, fn));
  }

  private log(message: string, extra?: Record<string, unknown>): void {
    this.hooks.debug?.(`keep playing: twin ${message}`, {
      hidden: activeDocument.hidden,
      video: Math.round(this.video.currentTime * 100) / 100,
      twin: Math.round(this.el.currentTime * 100) / 100,
      ...extra,
    });
  }

  /**
   * Unlock the element inside the tap that pressed Play: iOS refuses a later
   * `play()` from an element no gesture has touched.
   */
  prime(): void {
    if (this.primed || this.following) return;
    this.primed = true;
    void this.el.play().catch(() => undefined);
    this.el.pause();
  }

  /** The 360p link to play. The first one makes the twin the sound. */
  setUrl(url: string): void {
    if (this.url === url) return;
    const at = this.video.currentTime;
    this.url = url;
    this.el.src = at > 0 ? `${url}#t=${at.toFixed(2)}` : url;
    this.log("source set");
  }

  get hasUrl(): boolean {
    return this.url !== null;
  }

  /**
   * Start (or keep) the twin playing. In the app it starts at the video's time,
   * muted, and takes the sound once the two are in step (`syncOnce`). In the
   * background (the lock screen's Play) it simply carries on from its own time.
   */
  play(): void {
    if (!this.url || this.failed) return;
    this.cancelPause();
    if (!this.following) {
      this.following = true;
      this.el.muted = true;
    }
    if (!activeDocument.hidden && Math.abs(this.el.currentTime - this.video.currentTime) > TWIN_SYNC_DRIFT_S) {
      this.seekTo(this.video.currentTime);
    }
    this.el.playbackRate = this.video.playbackRate;
    this.startSync();
    if (!this.el.paused) return;
    this.el.play().then(
      () => this.log("playing", { active: this.active }),
      (err: unknown) => {
        this.log("play refused", { err: String(err) });
        this.giveBackSound();
      },
    );
  }

  pause(): void {
    this.cancelPause();
    this.stopSync();
    if (!this.el.paused) this.el.pause();
  }

  /** Back in the app: the picture jumps to where the sound is. */
  catchUpVideo(): void {
    if (!this.active || this.el.paused) return;
    this.cancelPause();
    const drift = this.el.currentTime - this.video.currentTime;
    this.log("back in the app", { drift: Math.round(drift * 100) / 100, videoPaused: this.video.paused });
    if (Math.abs(drift) > TWIN_SYNC_DRIFT_S) this.video.currentTime = this.el.currentTime;
    if (this.video.paused) void this.video.play().catch(() => undefined);
    this.startSync();
  }

  /** The lock screen's clock, while the video is paused behind it. */
  get time(): number {
    return this.el.currentTime;
  }

  get playing(): boolean {
    return this.active && !this.el.paused;
  }

  private takeSound(): void {
    if (this.active || this.failed) return;
    this.active = true;
    this.wantMuted = this.video.muted;
    this.el.muted = this.wantMuted;
    this.setVideoMuted(true);
    this.log("has the sound");
  }

  /** Anything wrong: the video makes the sound again, as before the twin. */
  giveBackSound(): void {
    this.failed = true;
    this.following = false;
    this.pause();
    if (!this.active) return;
    this.active = false;
    this.setVideoMuted(this.wantMuted);
    this.log("gave the sound back");
  }

  private setVideoMuted(muted: boolean): void {
    if (this.video.muted === muted) return;
    this.ownMute = true;
    this.video.muted = muted;
  }

  /** What the reader set: the twin's mute while it has the sound. */
  get muted(): boolean {
    return this.active ? this.wantMuted : this.video.muted;
  }

  private listen(): void {
    const v = this.video;
    this.on(v, "volumechange", () => {
      if (this.ownMute) {
        this.ownMute = false;
        return;
      }
      if (!this.active || v.muted) return;
      // Unmuted by someone else (the phone's own controls, a source swap
      // restoring its volume): that is a request for sound, and the twin has it.
      this.wantMuted = false;
      this.el.muted = false;
      this.setVideoMuted(true);
    });
    this.on(v, "play", () => {
      // The phone's resume in the background: the twin is already the sound.
      if (activeDocument.hidden && !this.el.paused) return;
      this.play();
    });
    this.on(v, "pause", () => {
      if (!this.following) return;
      if (v.ended || this.hooks.pauseWasAsked()) {
        this.pause();
        return;
      }
      // In the background the video's pause is the phone's: the twin carries on.
      if (activeDocument.hidden) return;
      this.cancelPause();
      this.pauseTimer = window.setTimeout(() => {
        this.pauseTimer = null;
        if (activeDocument.hidden || !v.paused) return;
        this.log("following an unmarked pause");
        this.pause();
      }, TWIN_PAUSE_GRACE_MS);
    });
    this.on(v, "seeking", () => {
      // A seek of ours that only lines the picture up with the sound moves
      // nothing here.
      if (!this.following || Math.abs(this.el.currentTime - v.currentTime) <= TWIN_SYNC_DRIFT_S) return;
      this.seekTo(v.currentTime);
    });
    this.on(v, "ratechange", () => {
      if (this.following) this.el.playbackRate = v.playbackRate;
    });
    this.on(v, "waiting", () => {
      // The picture stalled in the app: hold the sound with it.
      if (this.following && !activeDocument.hidden && !this.el.paused) this.el.pause();
    });
    this.on(v, "playing", () => {
      if (this.following && this.el.paused && !activeDocument.hidden) this.play();
    });
    this.on(v, "ended", () => this.pause());
    this.on(this.el, "error", () => void this.recover());
  }

  /** The twin's link died: one fresh link, then the video takes the sound back. */
  private async recover(): Promise<void> {
    this.log("error", { code: this.el.error?.code ?? -1 });
    const wasPlaying = !this.el.paused || !this.video.paused;
    if (this.refreshed) {
      this.giveBackSound();
      return;
    }
    this.refreshed = true;
    const url = await this.hooks.refreshUrl().catch(() => null);
    if (!url) {
      this.giveBackSound();
      return;
    }
    this.url = null;
    this.setUrl(url);
    if (wasPlaying) this.play();
  }

  private seekTo(at: number): void {
    try {
      this.el.currentTime = at;
    } catch {
      // No metadata yet: the `#t=` on the link carries the start.
    }
  }

  private cancelPause(): void {
    if (this.pauseTimer !== null) {
      window.clearTimeout(this.pauseTimer);
      this.pauseTimer = null;
    }
  }

  private startSync(): void {
    if (this.syncTimer !== null) return;
    this.syncTimer = window.setInterval(() => this.syncOnce(), 250);
  }

  private stopSync(): void {
    if (this.syncTimer === null) return;
    window.clearInterval(this.syncTimer);
    this.syncTimer = null;
  }

  /** Only in the app, with both running: in the background the video is paused on purpose. */
  private syncOnce(): void {
    if (!this.following || activeDocument.hidden || this.el.paused || this.video.paused || this.video.seeking) return;
    const drift = this.el.currentTime - this.video.currentTime;
    if (!this.active && Math.abs(drift) <= TWIN_HANDOVER_DRIFT_S) {
      this.takeSound();
      return;
    }
    const step = twinStep(this.video.currentTime, this.el.currentTime, this.video.playbackRate);
    if (step.kind === "seek") {
      this.log("resync seek", { drift: Math.round(drift * 100) / 100 });
      // A little ahead: the video keeps moving while the twin finds the spot.
      this.seekTo(step.to + TWIN_SEEK_LEAD_S);
      return;
    }
    if (Math.abs(this.el.playbackRate - step.rate) > 1e-3) this.el.playbackRate = step.rate;
  }

  destroy(): void {
    this.cancelPause();
    this.stopSync();
    for (const off of this.off.splice(0)) off();
    this.el.pause();
    this.el.removeAttribute("src");
    this.el.load();
    this.active = false;
    this.following = false;
  }
}
