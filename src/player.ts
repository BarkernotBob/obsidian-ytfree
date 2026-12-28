import Hls from "hls.js";
import { streamLog } from "./stream-log.ts";
import { Platform, setIcon } from "obsidian";
import { botCheck, isBotCheck } from "./bot-check.ts";
import { isAgeRestricted } from "./age-restricted.ts";
import { formatTimestamp } from "./format.ts";
import { playedSpanMs } from "./history.ts";
import { BACK10_ICON, FORWARD10_ICON, HD_ICON, PAUSE_SOLID_ICON, PLAY_SOLID_ICON, SHARE_ICON } from "./icon.ts";
import { anchorVisible, panelPlacement } from "./panel.ts";
import type { SectionName } from "./sections.ts";
import { compressibleWindows, moveFor, secondsSaved, secondsSkipped } from "./silence.ts";
import type { PlaybackWindow, SilenceSource } from "./silence.ts";
// Type-only, and it has to stay that way. A value import of these names pulled
// the whole resolver — and its `child_process` import — into every bundle that
// touches the player, which is one of the two reasons the plugin could not load
// on mobile.
import { isProxiedHls } from "./stream.ts";
import type { ResolvedStream, StreamProvider } from "./stream.ts";
import { isRefusalCode } from "./youtube-player.ts";
import { fullscreenPress } from "./fullscreen.ts";
import { recordPlaybackError, recordPlayer } from "./feedback.ts";
import { dropOnJump, VIRTUAL_FRAG_POLICY, virtualLoader } from "./virtual-loader.ts";
import { badgeText, bufferedAhead, HD_PLAY_WAIT_MS, HD_WAIT_MS, hdStartPhase, rungPhase, within } from "./hd-status.ts";
import type { HdState } from "./hd-status.ts";
import { LATE_LOCK_PAUSE_MS, shouldLeaveFullscreenForBackground, shouldResumeSystemPause } from "./keep-playing.ts";
import { KEEPALIVE_MAX_MS, silentWav } from "./silent-audio.ts";
import { AudioTwin } from "./audio-twin.ts";

export type { StreamProvider };

const MAX_CONSECUTIVE_RECOVERIES = 3;
/** How long a settled quality badge stays before it fades. */
const QUALITY_SETTLED_MS = 4000;
/** What the badge counts as full quality for a natively played manifest. */
const NATIVE_HLS_TOP = 1080;
const RECOVERY_COOLDOWN_MS = 2000;

export interface PlayerOptions {
  /** Phone: play the sound from an audio twin (`src/audio-twin.ts`). */
  audioTwin?: boolean;
  /**
   * Where the `<video>` goes, when it is not the container itself. Mobile docks
   * the player in a fixed-aspect box that also holds the poster and the
   * fallback, so the media has its own host.
   */
  mediaHost?: HTMLElement;
  /**
   * Shown at the end of the control row. Mobile uses it to collapse the video
   * out of sight — the player keeps running and keeps its position, so this is
   * a view toggle, not a teardown.
   */
  onToggleCollapse?: () => void;
  /**
   * Mobile resolves the stream lazily, and until it has there is nothing for
   * Play, PiP or Fullscreen to act on. Every control that needs media calls
   * this first; it resolves immediately once the stream is up.
   */
  ensureLoaded?: () => Promise<void>;
  /**
   * Somewhere to say what the player just did, when the reader has asked for it
   * (Settings → Troubleshooting). Absent, nothing is logged — this exists for
   * the fullscreen and keyboard paths (038, 041), which fail by doing nothing
   * on a device with no console attached.
   */
  debug?: (message: string, extra?: unknown) => void;
  /**
   * Jump the note to one of its own sections. Draws the second row of the
   * control bar; absent, there is no second row at all — a fenced block in a
   * note with no video frontmatter has no sections to offer.
   */
  onJump?: (section: SectionName) => void;
  /**
   * Where this video got to last time, in seconds. Read at load time rather
   * than at construction, because on mobile the player is mounted long before
   * anything is resolved and the answer can change in between.
   */
  resumeAt?: () => number;
  /**
   * Where it has got to now. Called often — every few seconds of playback, on
   * pause, on seek, and once on teardown — so the receiver is the one that
   * decides what is worth writing down.
   */
  onProgress?: (seconds: number, duration: number) => void;
  /**
   * Seconds of real time spent playing since the last call (GitHub #48): paused,
   * buffering and seeking time does not count, and 2× speed counts at the clock
   * rate, so ten minutes of video at 2× is five. Called just before each
   * `onProgress`, so the receiver sees the time before it sees the position.
   */
  onWatchTime?: (seconds: number) => void;
  /**
   * Smart Speed. Absent, the control is not drawn at all and the engine does
   * not exist; present, the toggle is always drawn — availability changes how
   * it looks, never whether it is there, so the row's geometry is fixed from
   * the moment it is built.
   */
  smartSpeed?: SmartSpeedOptions;
  /**
   * What to tell the operating system is playing. Read at play time rather than
   * captured, because on mobile the player is built before the note's metadata
   * has necessarily been read.
   */
  nowPlaying?: () => NowPlaying | null;
  /**
   * Open the plugin's own settings tab. Absent, the row is not drawn —
   * reaching Obsidian's settings is an app API, not a player one. It lives at
   * the foot of the pop-out rather than on the bar: a screen you visit twice a
   * year does not deserve a permanent thumb-sized target next to Play.
   */
  onOpenSettings?: () => void;
  /** Send feedback, the last line of the pop-out. Absent, not drawn. */
  onFeedback?: () => void;
  /**
   * Back to the hub: the grid button, first on the left of the bar (Isaiah,
   * 2026-11-12). A note's player brings the hub tab forward and keeps playing;
   * Preview's also closes its sheet, by the sheet's own close rule. Absent,
   * no button.
   */
  onOpenHub?: () => void;
  /**
   * Share this video. One button on the bar, not two — the choice between a
   * plain link and a link at this moment is made *after* pressing it, in a menu
   * the host draws. The player supplies the anchor to draw it against and the
   * position to offer, and knows nothing about clipboards or share sheets.
   */
  share?: (anchor: HTMLElement, seconds: number) => void;
  /**
   * Jump the note to the transcript paragraph covering a moment in the video.
   *
   * The second row's "Transcript" link goes to the top of the section, which is
   * the wrong end of a two-hour lecture; the peaks jump to their own moment,
   * which only helps at the five moments the crowd happened to replay. This is
   * the same jump for the moment you are actually at, so it takes the position
   * as an argument — the host reads the note, the player knows the second.
   */
  onJumpToMoment?: (seconds: number) => void;
  /** The pop-out of per-video controls. Absent, there is no pop-out button. */
  quick?: QuickPanelOptions;
  /**
   * The pop-out is positioned against the viewport rather than against the
   * control bar. Phones only — see `src/panel.ts` for why the bar's own
   * coordinate space cannot hold it inside the Preview sheet at any height.
   */
  panelAnchored?: boolean;
  /**
   * Dragging left and right across the picture seeks. Mobile only: on a phone
   * a horizontal swipe belongs to the host app, and over a video it should not.
   */
  dragSeek?: boolean;
  /**
   * How this video was left the last time a player was built for it, and where
   * to report changes to. Absent, the player starts at 1× and the element's own
   * volume, which is what a first sight of a video should do.
   */
  session?: SessionOptions;
  /**
   * Our controls instead of the platform's: no `controls` attribute, and
   * `buildOwnTransport` draws Back, Play, Forward and the seek row on the
   * picture, with the tools on its top row, YouTube's way (Isaiah: ours
   * 2026-11-27, the top row 2026-12-06).
   */
  ownTransport?: boolean;
}

/**
 * The settings that belong to the video rather than to this instance of the
 * player.
 *
 * A player is destroyed and rebuilt for reasons that have nothing to do with
 * the video — the pin toggled, the note reopened, the view's DOM replaced — and
 * every one of those used to put the speed back to 1× and the volume back to
 * full. The host holds these across the rebuild; the player reads them once at
 * construction and reports every change.
 */
export interface SessionOptions {
  /** Playback speed, as the picker's own values: 0.5 to 2. */
  rate?: number;
  volume?: number;
  muted?: boolean;
  onRate?: (rate: number) => void;
  onVolume?: (volume: number, muted: boolean) => void;
}

/**
 * The controls that belong to *this* video rather than to the plugin.
 *
 * Everything here is a per-player override that lasts as long as the note is
 * open: changing it must never write a global setting, because "no music
 * skipping on this lecture" and "no music skipping ever" are different
 * decisions and only one of them was made.
 */
export interface QuickPanelOptions {
  /**
   * The player's height, in vh, and where to put a new one. Absent — a fenced
   * block, which sizes itself — and the size control is not drawn.
   */
  heightVh?: number;
  onHeight?: (vh: number) => void;
  /**
   * Whether non-speech audio is skipped along with the silence. Decided when
   * the windows are combined, so the player cannot apply it alone: it hands the
   * answer back and is given a fresh map.
   */
  skipNonSpeech?: boolean;
  onSkipNonSpeech?: (value: boolean) => void;
  /**
   * Whether typing in the note pauses this video. The global default is a
   * setting; this is the answer for the note in front of you, and like
   * everything else in here it dies with it.
   */
  pauseWhileTyping?: boolean;
  onPauseWhileTyping?: (value: boolean) => void;
  /**
   * HD or 360p for this video, when the reader already picked one here.
   * Absent, `load`'s argument (the setting) decides. `onQuality` hears every
   * pick so a rebuilt player opens on it.
   */
  hd?: boolean;
  onQuality?: (hd: boolean) => void;
  /** What the setting will say, so the row reads right before `load` runs. */
  hdDefault?: boolean;
  /**
   * YouTube's own player over the picture, from the second given at the speed
   * given, started or only cued (`play`). Every platform has it as the last
   * playback tier (#43) and as the YouTube button on the bar.
   */
  youtubePlayer?: (
    host: HTMLElement,
    at: number,
    rate: number,
    onStatus: (status: { time: number; duration: number; playing: boolean }) => void,
    play: boolean,
    onError: (code: string | number) => void,
  ) => Promise<YouTubeEmbedHandle>;
  /**
   * The YouTube button is for the reader: the phone, and a desktop without
   * yt-dlp. Without it, the button only appears while YouTube's player is up
   * as the fallback tier, as the way back. `setYouTubeToggle` changes it later.
   */
  youtubeToggle?: boolean;
  /**
   * "Try our stream again" from YouTube's player (#43): forget this video's
   * failed stream tiers, so the next resolve starts from the top.
   */
  forgetStreamFailures?: () => void;
}

/** YouTube's player mounted over the picture; `close` answers where it got to. */
export interface YouTubeEmbedHandle {
  close(): number;
  time(): number;
  seek(seconds: number): void;
  play(): void;
  pause(): void;
  /** Hidden but kept loaded, so a later switch back can start it without a tap. */
  setParked(parked: boolean): void;
}

/**
 * Errors after which YouTube's player plays the video (#43): every stream tier
 * failed for it, YouTube just answered with a bot check, or a bot-check pause
 * is on. Tier failure by name, so the player needs no provider import.
 */
export function needsYouTubePlayer(err: unknown): boolean {
  if (err == null) return false;
  // Blocked, never handed to YouTube's player (GitHub #111).
  if (isAgeRestricted(err)) return false;
  const name = (err as { name?: unknown }).name;
  return name === "AllTiersFailedError" || name === "BotCheckPausedError" || isBotCheck(err);
}

/** The lock screen's three fields. */
export interface NowPlaying {
  title: string;
  artist?: string;
  /** A thumbnail URL, or nothing — the OS draws its own placeholder. */
  artwork?: string;
}

export interface SmartSpeedOptions {
  /** Starting state, from the global setting. The toggle overrides it. */
  enabled: boolean;
  /** How fast a pause plays. Never slower than the user's chosen speed. */
  silenceRate: number;
  /** Told when the reader flips the toggle, so the setting can follow. */
  onToggle?: (enabled: boolean) => void;
  /**
   * The minimum silence length, in seconds — the user's setting, applied at the
   * last moment rather than baked into the map, so changing it takes effect on
   * the next frame with nothing to recompute.
   */
  minGap: number;
}

/** How often playback reports its position while it is running. */
const PROGRESS_INTERVAL_MS = 5000;

/**
 * How much video a full-width drag across the picture covers.
 *
 * Not the whole video: a proportional scrub is unusable on an hour-long lecture
 * — a thumb's width is two minutes — and the thing you actually want on a phone
 * is "back a bit, forward a bit". Ninety seconds across the picture makes a
 * single point of movement about a quarter of a second.
 */
const DRAG_SEEK_SECONDS = 90;

/** How far a finger has to travel before a touch is a seek rather than a tap. */
const DRAG_SEEK_THRESHOLD_PX = 12;

/**
 * The bottom strip of the picture belongs to the platform's own controls, and
 * its scrubber is a horizontal drag too. Touches starting in here are left
 * alone so the native bar still works.
 */
const NATIVE_CONTROLS_BAND_PX = 56;

/**
 * A frame gap longer than this is not playback, it is a window that was hidden
 * or a laptop that was asleep. Counted as zero rather than as two minutes of
 * saved listening.
 */
const MAX_FRAME_SECONDS = 0.5;

/**
 * How long the native control panel stays blacked out after a resume nobody
 * pressed — see `hushNativeControls`.
 *
 * Comfortably past both engines' own auto-hide (about three seconds in WebKit,
 * three in Chromium), so the panel that was hidden has decided to go on its own
 * before the blackout lifts. Lift it earlier and the controls would appear for
 * the remainder of their timer, which is the whole thing being avoided.
 */
const CONTROLS_HUSH_MS = 6000;

/** A failed HD resolve, in the few words the badge's hover text has room for. */
function hdReason(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  return message.length > 80 ? `${message.slice(0, 77)}…` : message;
}

/**
 * Which player currently owns `navigator.mediaSession` — there is one of those
 * per document, and a vault can have several players open at once. Held as
 * each player's own key object rather than the player itself, so no module
 * variable aliases `this`.
 */
let nowPlayingOwner: object | null = null;

/** A pause this soon after the window lost focus is the app leaving, not the reader. */
const LEAVING_PAUSE_MS = 1000;

/** How long fullscreen gets to finish closing, in the background, before the resume. */
const FULLSCREEN_SETTLE_MS = 300;


/**
 * One silent, looping `<audio>` per document, playing only while a video was
 * paused in the background — see `holdBackgroundSession`. It is unlocked by a
 * real tap (`primeSilence`) because iOS refuses a first `play()` from an
 * element no gesture has touched, and the pause it is needed for arrives with
 * the app already hidden.
 */
let silence: HTMLAudioElement | null = null;
let silencePrimed = false;
let silenceStopTimer: number | null = null;
/** The player (its `nowPlayingKey`) the silence is playing for, so another player's return leaves it alone. */
let silenceFor: object | null = null;

function silenceElement(): HTMLAudioElement {
  if (silence) return silence;
  const url = URL.createObjectURL(new Blob([silentWav()], { type: "audio/wav" }));
  silence = new Audio(url);
  silence.loop = true;
  silence.preload = "auto";
  return silence;
}

function primeSilence(): void {
  if (silencePrimed || !Platform.isMobile) return;
  silencePrimed = true;
  const el = silenceElement();
  // The call is what the gesture unlocks; the pause right behind it means
  // nothing is ever heard or shown.
  void el.play().catch(() => undefined);
  el.pause();
}

function silencePlaying(): boolean {
  return Boolean(silence && !silence.paused);
}

function startSilence(for_: object, debug?: (message: string, extra?: unknown) => void): void {
  if (!silencePrimed || !silence) {
    debug?.("background hold: silence not unlocked by a tap yet");
    return;
  }
  silenceFor = for_;
  const el = silence;
  void el.play().then(
    () => debug?.("background hold: silence playing"),
    (err: unknown) => debug?.("background hold: silence refused", String(err)),
  );
  if (silenceStopTimer !== null) window.clearTimeout(silenceStopTimer);
  silenceStopTimer = window.setTimeout(stopSilence, KEEPALIVE_MAX_MS);
}

function stopSilence(): void {
  silenceFor = null;
  if (silenceStopTimer !== null) {
    window.clearTimeout(silenceStopTimer);
    silenceStopTimer = null;
  }
  silence?.pause();
}

/**
 * Wraps a native <video> element and keeps it playing across stream-URL expiry.
 *
 * Resolved googlevideo URLs are both time-limited and IP-locked, so they die in
 * two ordinary situations: a long session crossing the expiry window, and the
 * laptop changing networks. Both surface as a load error, and both are fixed the
 * same way — re-resolve, seek back, resume. The user should never see the seam.
 */
export class YtFreePlayer {
  /** Identifies this player as the owner of the media session (see `nowPlayingOwner`). */
  private readonly nowPlayingKey = {};

  readonly video: HTMLVideoElement;
  private hls: Hls | null = null;
  private unhookJump: (() => void) | null = null;
  private recoveries = 0;
  private recovering = false;
  private destroyed = false;
  private lastRecoveryAt = 0;
  private upgraded = false;
  /**
   * The source is an HLS manifest that iOS's own player is playing (#25):
   * googlevideo sends no CORS header, so hls.js's XHR is refused from
   * `capacitor://localhost`, and the native player needs none.
   */
  private nativeHls = false;
  /**
   * The first stream is already an HLS manifest the phone plays itself
   * (VISIONOS's, 0.2.3): iOS climbs to HD on its own, so the HD lookup is
   * skipped rather than swapping in a stitched stream that stops early. The
   * same on the desktop when hls.js plays that manifest (GitHub #166).
   */
  private fastHls = false;
  /** Where the picture is: the host YouTube's player mounts over. */
  private stage!: HTMLElement;
  /** YouTube's own player, while it stands in for ours (#25). */
  private ytEmbed: YouTubeEmbedHandle | null = null;
  /**
   * YouTube's player after the YouTube button took the reader back to ours:
   * paused and hidden, not torn down. iOS lets a frame start media only after
   * a tap inside it (measured 2026-11-11: even a muted scripted start is
   * refused), so the first switch to YouTube's player needs a tap on its play
   * button; keeping that same frame means every later switch starts by itself.
   */
  private ytParked: YouTubeEmbedHandle | null = null;
  /** YouTube's player is there because our stream could not play (#43), not picked. */
  private ytFallback = false;
  private ytToggle: HTMLButtonElement | null = null;
  /** The Options switch that stands for `ytToggle` (2026-12-13). */
  private ytSwitch: HTMLElement | null = null;
  /** Last report from YouTube's player, for progress and watch time. */
  private ytLast: { at: number; playing: boolean } | null = null;
  private ytDuration = 0;
  private ytOpening = false;
  /**
   * Shows "YouTube is blocking this network" over the picture, from the host
   * that owns the poster. Absent, the status line says it.
   */
  onBlocked: ((at: number) => void) | null = null;
  /** Survives source swaps; the <video> element resets these on every load. */
  private playbackRate = 1;
  /** True only while playback is paused *by us* because the user is typing. */
  private pausedByTyping = false;
  /**
   * True only while playback is paused *by the system* — the phone locked, the
   * app was switched away from, the home screen appeared. Set from the `pause`
   * event rather than from a call, because nothing on this side asked for it.
   */
  private pausedWhileHidden = false;
  /**
   * While `Date.now()` is under this, a `play` we did not ask for is WebKit
   * undoing its own background pause, and gets undone in turn. Armed on the way
   * back to visible and cleared by the first play either way, so a tap on the
   * native controls a second later is the reader's and is left alone.
   */
  private resumeGuardUntil = 0;
  /** When the reader last asked for a pause — see `keepPlayingThroughSystemPauses`. */
  private readerPauseAt = 0;
  /** Takes our controls' document listener and timer away on `destroy`. */
  private transportCleanup: (() => void) | null = null;
  /** Shows the "Back to 12:04" pill after a jump; set by `buildOwnTransport`. */
  private offerJumpBack: ((from: number, to: number) => void) | null = null;
  private transportLayer: HTMLElement | null = null;
  private showTransport: (() => void) | null = null;
  private seekRowEl: HTMLElement | null = null;
  /** The strip's Transcript button, lit while the note follows along. */
  private followBtn: HTMLButtonElement | null = null;
  /** When the last `pause` event fired, and whether it has already been answered. */
  private lastPauseAt = 0;
  private lastPauseAnswered = true;
  private fullscreenEndListener: (() => void) | null = null;
  private onKeepPlayingVisibility: (() => void) | null = null;
  private onKeepPlayingBlur: (() => void) | null = null;
  /** Paused from the lock screen or AirPods and not played since. */
  private heldInBackground = false;
  /** The phone's audio twin, from the first Play, when the setting is on. */
  private twin: AudioTwin | null = null;
  /** The 360p (non-HLS) link the twin plays. */
  private twinUrl: string | null = null;
  /** The developer's audio-only test element, while it runs; see `toggleAudioOnlyTest`. */
  private audioTest: HTMLAudioElement | null = null;
  private onKeepPlayingAudioTest: (() => void) | null = null;
  /** Has this player ever started? Stops an untouched note stamping 0:00. */
  private started = false;
  /**
   * Playing a file off disk. Local files do not expire and are not IP-locked,
   * so the whole recovery path is inert — and must stay inert, or a transient
   * decode error would drag the player back onto the network.
   */
  private local = false;
  private downloadBtn: HTMLButtonElement | null = null;
  private collapseBtn: HTMLButtonElement | null = null;
  /** The purple line along the bottom of the picture, and the part that fills. */
  private progressBar: HTMLElement | null = null;
  private progressFill: HTMLElement | null = null;
  /** The lighter band under the fill: how far ahead the stream has loaded. */
  private progressBuffered: HTMLElement | null = null;
  /** The quality chip on the picture's top-left corner — see `paintQuality`. */
  private qualityBadge: HTMLElement | null = null;
  private hdState: HdState = { phase: "off" };
  /**
   * HD or 360p for this player: the reader's pick in the pop-out, else the
   * setting `load` was given. Null until one of those has spoken.
   */
  private wantHd: boolean | null = null;
  /** The pick came from the pop-out, not from the setting. */
  private qualityPicked = false;
  /** Bumped on every pick, so an HD resolve started before it is ignored. */
  private qualityGen = 0;
  /** A source has been attached: before that, a pick is only remembered. */
  private sourced = false;
  /** Ends "Start in HD"'s wait early when 360p is picked during it. */
  private onPick: (() => void) | null = null;
  private qualitySelect: HTMLSelectElement | null = null;
  /** Fades a settled badge; cleared by any change that unsettles it. */
  private qualityTimer: number | null = null;
  /** The Play/Pause button, repainted from one place — see `paintPlay`. */
  private playBtn: HTMLButtonElement | null = null;
  /**
   * Play was pressed before there was anything to play.
   *
   * The button toggles anyway — the reader asked, and an unresponsive control is
   * worse than a slow one — but the video is started by whatever finishes
   * loading rather than by the tap, so the state on the button is never a lie
   * about what the player is doing.
   */
  private pendingPlay = false;
  /**
   * The timer that lifts the native-controls blackout — see `hushNativeControls`.
   * Non-null only while a blackout is in force.
   */
  private hushTimer: number | null = null;
  // --- Drag-to-seek. Null between gestures.
  private drag: { id: number; x: number; y: number; from: number; to: number; live: boolean } | null =
    null;
  /** The time a drag is heading for, painted instead of `currentTime`. */
  private dragReadout: HTMLElement | null = null;
  // --- The per-video pop-out.
  private panel: HTMLElement | null = null;
  private panelBtn: HTMLButtonElement | null = null;
  private panelOpen = false;
  /**
   * The tap-catcher behind the pop-out. Built with the panel and never inserted
   * or removed on a click — only its `visibility` changes, so a menu opening
   * cannot move anything, and a tap meant for "close the menu" cannot fall
   * through to the modal underneath and close that too.
   */
  private panelScrim: HTMLElement | null = null;
  /** Where the pop-out lives while shut; it is on `document.body` while open on a phone. */
  private panelHome: HTMLElement | null = null;
  /**
   * Kept so an open anchored panel can be re-placed while the surface behind it
   * scrolls, and taken off again the moment it closes. See `placePanel`.
   */
  private onPanelReflow: (() => void) | null = null;
  private smartSwitch: HTMLButtonElement | null = null;
  /** The plugin's own fullscreen — see `setImmersive`. */
  private immersive = false;
  /** Kept so it can be dimmed while there is nothing to show — see `paintFullscreen`. */
  private fullscreenBtn: HTMLButtonElement | null = null;
  /** Kept so `destroy` can take them off `document`, which outlives this player. */
  private onDocPointer: ((event: Event) => void) | null = null;
  private onDocKey: ((event: KeyboardEvent) => void) | null = null;
  /** The lazy resolve, once asked for. Every later caller awaits the same one. */
  private loading: Promise<void> | null = null;
  /** Throttle for the position reports — see `trackProgress`. */
  private lastProgressAt = 0;
  /**
   * Watch-time clock (GitHub #48): where the unbanked span of playing started
   * and the latest sighting inside it, as wall-clock ms and media seconds.
   * Null while not playing.
   */
  private watchFrom: { wall: number; media: number } | null = null;
  private watchTick: { wall: number; media: number } | null = null;
  /** Playing time banked since the last report, in ms. */
  private playedMs = 0;
  private reportProgress: (() => void) | null = null;

  // --- Smart Speed. All inert unless `options.smartSpeed` was supplied.
  private smartBadge: HTMLElement | null = null;
  private smartOn = false;
  /** Raw silence intervals from whichever producer last spoke. */
  private silenceWindows: PlaybackWindow[] = [];
  /** The same, filtered and trimmed at the current setting — what the loop reads. */
  private activeWindows: PlaybackWindow[] = [];
  private silenceSource: SilenceSource | null = null;
  /** Set once a producer has answered "there is no map and there won't be one". */
  private smartReason: string | null = null;
  private savedSeconds = 0;
  private smartRaf: number | null = null;
  private lastFrameAt = 0;
  /**
   * Has the engine ever written `playbackRate`? The guarantee is that a Smart
   * Speed that was never switched on leaves the rate strictly alone, so the
   * restore on toggle-off must not run for a toggle that was never on.
   */
  private smartTouchedRate = false;
  /** Kept so `destroy` can take it off `document`, which outlives this player. */
  private onVisibility: (() => void) | null = null;
  /** Same, for the background-pause guard — it is registered unconditionally. */
  private onBackgroundVisibility: (() => void) | null = null;

  constructor(
    private container: HTMLElement,
    private provider: StreamProvider,
    private onStatus: (message: string | null) => void,
    private onDownload?: () => void,
    private options: PlayerOptions = {},
  ) {
    // The picture and the line under it share a box, so the line can sit on the
    // video's bottom edge without being in the flow — a 3px element in the
    // column would push the note text down by 3px, and nothing here is allowed
    // to move the note. Mobile already has such a box (the fixed-aspect media
    // host); the desktop gets a bare one that is exactly the video's size.
    const stage = options.mediaHost ?? container.createDiv({ cls: "ytfree-stage" });
    this.stage = stage;
    this.video = stage.createEl("video", {
      cls: "ytfree-video",
      attr: options.ownTransport
        ? { playsinline: "", preload: "metadata" }
        : { controls: "", playsinline: "", preload: "metadata" },
    });
    this.buildProgressBar(stage);
    if (options.ownTransport) this.buildOwnTransport(stage);
    if (options.dragSeek) this.bindDragSeek(stage);

    // Before anything can set a rate above 1: without this a 3× pause is a
    // chipmunk, and Chromium and WebKit spell the property differently.
    this.preservePitch();

    // How loud this video was left, before anything can be heard at the wrong
    // volume. Both are read here rather than at `attach`, which already carries
    // the element's own values across a source swap — this is the case where
    // there is no element to carry them from, because the last one was
    // destroyed with the player it belonged to.
    const session = options.session;
    if (session?.volume !== undefined && Number.isFinite(session.volume)) {
      this.video.volume = Math.min(1, Math.max(0, session.volume));
    }
    if (session?.muted !== undefined) this.video.muted = session.muted;
    if (session?.onVolume) {
      // With the twin carrying the sound the video is muted on purpose; what
      // the reader set is the twin's.
      this.video.addEventListener("volumechange", () =>
        session.onVolume?.(this.video.volume, this.twin ? this.twin.muted : this.video.muted),
      );
    }

    this.buildControls();
    if (options.ownTransport) this.layoutRow();
    this.trackSmartSpeed();

    // Native error path (direct mp4, and some HLS failures).
    this.video.addEventListener("error", () => {
      if (!this.video.error) return;
      if (this.nativeHls && this.upgraded) {
        // Same rule as stitched HD: a failed HD stream goes back to 360p where
        // the reader is, rather than retrying HD into "failed repeatedly".
        console.warn("YouTube for You: native HD stream failed", this.video.error.code, this.video.error.message);
        this.upgraded = false;
        this.setHd({ phase: "none", height: 360, reason: "HD stream failed" });
        void this.recover("HD unavailable, back to 360p");
        return;
      }
      // MEDIA_ERR_ABORTED: the fetch was stopped on this side (a source swap,
      // iOS suspending it), not refused by YouTube. Re-resolved, never counted
      // as a dead link (GitHub #121).
      if (this.video.error.code === 1) {
        void this.recover("playback interrupted");
        return;
      }
      streamLog(`video error code ${this.video.error.code} ${this.video.error.message || ""}`.trim());
      void this.recover("playback error");
    });

    // iOS picks the HLS height itself; the picture's size is the only report.
    this.video.addEventListener("resize", () => {
      const height = this.video.videoHeight;
      if (!this.nativeHls || !(this.upgraded || this.fastHls) || !height) return;
      const top = Math.max(height, NATIVE_HLS_TOP);
      this.setHd({ phase: rungPhase(height, top), height, top });
    });

    // Any play the user starts themselves ends our ownership of the pause, so a
    // later idle timer can't claim credit for a state it didn't cause.
    this.video.addEventListener("play", () => {
      this.pausedByTyping = false;
      this.started = true;
    });

    // The two ways a blackout ends before its timer: a hand on the picture,
    // which is a request for the controls, and a pause, which is a state the
    // native bar is supposed to be visible in. See `hushNativeControls`.
    for (const event of ["pointerdown", "pause"]) {
      this.video.addEventListener(event, () => this.unhushNativeControls());
    }

    this.trackBackgroundPause();
    this.keepPlayingThroughSystemPauses();
    this.trackProgress();
    this.trackNowPlaying();
  }

  /**
   * How far along you are, as a line across the foot of the picture.
   *
   * The native scrubber answers this too, but it is hidden the moment playback
   * starts on iOS and it is the thing you have to reach for on a phone. A line
   * you never touch says the one number you keep wanting — and because it lives
   * inside the media box rather than in the column, it costs the note no height
   * whether it is drawn or not.
   *
   * Nothing hides it in fullscreen because nothing has to: fullscreen is
   * requested on the `<video>` element itself, and a sibling of a fullscreen
   * element is not rendered. The rule in `styles.css` is a belt on top of that,
   * for the day something fullscreens the wrapper instead.
   */
  private buildProgressBar(stage: HTMLElement): void {
    const bar = stage.createDiv({ cls: "ytfree-progress" });
    // Before the fill, so the fill paints over it: the band only shows from
    // the playhead on, which is the part that answers "how far has it loaded".
    this.progressBuffered = bar.createDiv({ cls: "ytfree-progress-buffered" });
    this.progressFill = bar.createDiv({ cls: "ytfree-progress-fill" });
    this.progressBar = bar;

    // Built here because it sits on the picture, like the line. Hidden until
    // there is something to say; never in the flow, so it moves nothing.
    this.qualityBadge = stage.createDiv({ cls: "ytfree-quality" });

    const paint = (): void => this.paintProgress();
    // `seeked` matters as much as `timeupdate` here: a Smart Speed jump moves
    // the position without playing through it, and a line that only advanced
    // with playback would lag by the length of every skip. `progress` is the
    // one that moves the buffered band while playback is paused.
    for (const event of ["timeupdate", "seeked", "loadedmetadata", "durationchange", "emptied", "progress"]) {
      this.video.addEventListener(event, paint);
    }
    paint();
  }

  /** `scaleX`, never `width`: a transform is composited and reflows nothing. */
  private paintProgress(): void {
    const fill = this.progressFill;
    if (!fill || !this.progressBar) return;
    const duration = this.video.duration;
    const live = Number.isFinite(duration) && duration > 0;
    // Hidden until there is a real duration, so an unresolved player does not
    // show a track over its poster with nothing in it.
    this.progressBar.toggleClass("is-live", live);
    // A drag in progress is the position the reader is choosing, not the one
    // the video is still playing: the line is the preview of where they will
    // land, which is the only feedback a paused frame can give them.
    const at = this.drag?.live ? this.drag.to : this.video.currentTime;
    const fraction = live ? Math.min(1, Math.max(0, at / duration)) : 0;
    fill.style.transform = `scaleX(${fraction.toFixed(5)})`;
    if (this.progressBuffered) {
      const ahead = live && !this.local ? bufferedAhead(this.video.buffered, this.video.currentTime) : 0;
      const loaded = live ? Math.min(1, Math.max(0, ahead / duration)) : 0;
      this.progressBuffered.style.transform = `scaleX(${loaded.toFixed(5)})`;
    }
  }

  /**
   * Say where HD has got to (GitHub issue: HD progress). Shown while anything
   * is still happening; once settled it stays a few seconds and then fades,
   * coming back on hover — a permanent "1080p" over the picture is noise.
   */
  private setHd(next: HdState): void {
    if (this.destroyed) return;
    this.hdState = next;
    this.paintQuality();
  }

  private paintQuality(): void {
    const badge = this.qualityBadge;
    if (!badge) return;
    if (this.qualityTimer !== null) window.clearTimeout(this.qualityTimer);
    this.qualityTimer = null;
    if (this.local) {
      badge.removeClass("is-visible", "has-text");
      return;
    }
    const { text, title, settled } = badgeText(this.hdState);
    badge.setText(text);
    badge.setAttr("title", title);
    badge.setAttr("aria-label", title);
    badge.addClass("has-text", "is-visible");
    badge.toggleClass("is-settled", settled);
    if (settled) {
      this.qualityTimer = window.setTimeout(() => {
        this.qualityTimer = null;
        badge.removeClass("is-visible");
      }, QUALITY_SETTLED_MS);
    }
  }

  /** The HD state to show, read off hls.js's levels for the rung now playing. */
  /**
   * A client's manifest played by hls.js (desktop, GitHub #166) is the 360p
   * stream and HD at once: with HD off for this video it is held to the
   * highest rung at or under 360p, with HD on it climbs freely.
   */
  private capRungs(hls: Hls): void {
    if (!this.fastHls || this.nativeHls) return;
    hls.autoLevelCapping = this.wantHd === false ? sdRung(hls.levels.map((l) => l.height)) : -1;
  }

  private hdFromLevel(hls: Hls, level: number): void {
    const heights = hls.levels.map((l) => l.height).filter((h) => h > 0);
    const height = hls.levels[level]?.height;
    if (!height || !heights.length) return;
    const top = Math.max(...heights);
    this.setHd({ phase: rungPhase(height, top), height, top });
  }

  /**
   * Left and right across the picture is seeking, and nothing else.
   *
   * On a phone this gesture belonged to Obsidian — a horizontal swipe over the
   * video opened the sidebar, which is never what a video means. The host is
   * told to keep out with `data-ignore-swipe` on the wrapper (Obsidian walks up
   * from the touch target and abandons the gesture on the first element that
   * has it); this is the other half, which puts the movement to use.
   *
   * The seek is committed on release, not while the finger moves: one seek
   * instead of sixty, which on an HLS stream is the difference between a scrub
   * and a stall. The purple line and the readout follow the finger, so the
   * feedback is immediate even though the video does not move until you let go.
   */
  private bindDragSeek(stage: HTMLElement): void {
    this.dragReadout = stage.createDiv({ cls: "ytfree-seek" });

    const duration = (): number => {
      const value = this.video.duration;
      return Number.isFinite(value) && value > 0 ? value : 0;
    };

    stage.addEventListener(
      "touchstart",
      (event) => {
        // A second finger is a pinch or the platform's own gesture. Whatever it
        // is, it is not this one, so an in-flight drag is abandoned rather than
        // fought over.
        if (event.touches.length !== 1) {
          this.endDrag(false);
          return;
        }
        if (duration() === 0) return; // nothing resolved yet: the poster's tap
        const touch = event.touches[0];
        // The platform's own control bar lives along the bottom edge and its
        // scrubber is a horizontal drag too. Leave that strip alone.
        const box = stage.getBoundingClientRect();
        if (touch.clientY > box.bottom - NATIVE_CONTROLS_BAND_PX) return;
        this.drag = {
          id: touch.identifier,
          x: touch.clientX,
          y: touch.clientY,
          from: this.video.currentTime,
          to: this.video.currentTime,
          live: false,
        };
      },
      { passive: true },
    );

    stage.addEventListener(
      "touchmove",
      (event) => {
        const drag = this.drag;
        if (!drag) return;
        const touch = Array.from(event.touches).find((t) => t.identifier === drag.id);
        if (!touch) return;

        const dx = touch.clientX - drag.x;
        const dy = touch.clientY - drag.y;
        if (!drag.live) {
          if (Math.abs(dx) < DRAG_SEEK_THRESHOLD_PX) return;
          // Mostly vertical: the reader is scrolling the note past the player,
          // and taking that away would trap them at the top of it.
          if (Math.abs(dx) <= Math.abs(dy)) {
            this.drag = null;
            return;
          }
          drag.live = true;
        }

        // Once it is a seek it is only a seek: no scrolling, and no native
        // scrubber picking the same movement up underneath us.
        event.preventDefault();
        const width = stage.clientWidth || 1;
        const total = duration();
        drag.to = Math.min(total, Math.max(0, drag.from + (dx / width) * DRAG_SEEK_SECONDS));
        this.paintProgress();
        this.paintSeekReadout();
      },
      { passive: false },
    );

    for (const event of ["touchend", "touchcancel"]) {
      stage.addEventListener(event, (e) => {
        const drag = this.drag;
        if (!drag) return;
        const changed = (e as TouchEvent).changedTouches;
        if (changed && !Array.from(changed).some((t) => t.identifier === drag.id)) return;
        this.endDrag(event === "touchend");
      });
    }
  }

  /** Land the drag where the finger left it, or throw it away. */
  private endDrag(commit: boolean): void {
    const drag = this.drag;
    this.drag = null;
    if (this.dragReadout) this.dragReadout.removeClass("is-visible");
    if (!drag) return;
    if (commit && drag.live) {
      this.video.currentTime = drag.to;
      this.offerJumpBack?.(drag.from, drag.to);
    }
    this.paintProgress();
  }

  /** `12:40  +1:05` over the picture, while the finger is down. */
  private paintSeekReadout(): void {
    const el = this.dragReadout;
    const drag = this.drag;
    if (!el || !drag) return;
    const delta = Math.round(drag.to - drag.from);
    const sign = delta < 0 ? "−" : "+";
    el.setText(`${formatTimestamp(drag.to)}  ${sign}${formatTimestamp(Math.abs(delta))}`);
    el.addClass("is-visible");
  }

  /**
   * Tell the OS what is playing, so the lock screen and Control Centre show
   * this video with working buttons instead of nothing.
   *
   * What this cannot do is keep the audio running once the phone is locked or
   * the app is switched away from. That is the host app's audio session and its
   * background-audio entitlement — Obsidian's, not the plugin's — and no amount
   * of JavaScript reaches it. Everything on this side of that line is here, so
   * if the answer is ever yes, the controls are already right.
   */
  private trackNowPlaying(): void {
    const session = navigator.mediaSession;
    if (!session) return;

    this.video.addEventListener("play", () => {
      this.publishNowPlaying();
      session.playbackState = "playing";
    });
    for (const event of ["pause", "ended"]) {
      this.video.addEventListener(event, () => {
        session.playbackState = this.video.ended ? "none" : "paused";
      });
    }
    this.video.addEventListener("loadedmetadata", () => this.publishPosition());
  }

  private publishNowPlaying(): void {
    const session = navigator.mediaSession;
    if (!session) return;
    // There is one media session per document and any number of players, so
    // whoever started playing last owns it — and only that player may clear it.
    nowPlayingOwner = this.nowPlayingKey;

    const now = this.options.nowPlaying?.();
    if (now && typeof MediaMetadata === "function") {
      session.metadata = new MediaMetadata({
        title: now.title,
        artist: now.artist ?? "",
        artwork: now.artwork ? [{ src: now.artwork }] : [],
      });
    }

    // Each in its own `try`: an OS that has never heard of an action throws on
    // that one alone, and the rest are still worth having.
    const handlers: Array<[MediaSessionAction, MediaSessionActionHandler]> = [
      // Through `withMedia`, like the Play button: on a phone the stream may
      // still be unresolved, and a lock-screen Play is as good a reason to
      // resolve it as a tap on the player.
      ["play", () => void this.withMedia(() => this.play())],
      ["pause", () => {
        // While the background hold plays silence, iOS may think something is
        // still playing and send Pause for an AirPods tap that means Play.
        if (this.video.paused && silencePlaying() && !this.twin?.playing) {
          void this.withMedia(() => this.play());
          return;
        }
        this.readerPauseAt = Date.now();
        // In the background the video is already paused (the phone did it) and
        // the sound is the twin's: pause that, and say so, since no `pause`
        // event from the video will.
        if (this.twin?.playing) {
          this.twin.pause();
          session.playbackState = "paused";
        }
        this.video.pause();
      }],
      ["seekbackward", () => this.seekBy(-10)],
      ["seekforward", () => this.seekBy(10)],
      [
        "seekto",
        (details) => {
          if (typeof details.seekTime === "number") this.video.currentTime = details.seekTime;
        },
      ],
    ];
    for (const [action, handler] of handlers) {
      try {
        session.setActionHandler(action, handler);
      } catch {
        // Unsupported action. Nothing to do and nothing to say.
      }
    }
    this.publishPosition();
  }

  /** Keeps the lock screen's scrubber honest. Called on the progress report. */
  private publishPosition(): void {
    const session = navigator.mediaSession;
    const duration = this.video.duration;
    if (!session?.setPositionState || !Number.isFinite(duration) || duration <= 0) return;
    try {
      session.setPositionState({
        duration,
        playbackRate: this.video.playbackRate || 1,
        position: Math.min(Math.max(0, this.soundTime()), duration),
      });
    } catch {
      // WebKit throws if position and duration disagree, which they briefly do
      // mid-seek. The next report is a hundredth of a second away.
    }
  }

  /** Leave the lock screen empty rather than pointing at a closed note. */
  private clearNowPlaying(): void {
    const session = navigator.mediaSession;
    if (!session || nowPlayingOwner !== this.nowPlayingKey) return;
    nowPlayingOwner = null;
    session.metadata = null;
    session.playbackState = "none";
    for (const action of ["play", "pause", "seekbackward", "seekforward", "seekto"] as const) {
      try {
        session.setActionHandler(action, null);
      } catch {
        // Same as setting them: an action the OS does not know is not an error.
      }
    }
  }

  /**
   * Where the sound is: the twin's time while it plays on in the background
   * (the video is paused behind the lock screen), the video's otherwise.
   */
  private soundTime(): number {
    return this.twin?.playing && activeDocument.hidden ? this.twin.time : this.video.currentTime;
  }

  /**
   * The audio twin (`src/audio-twin.ts`), made and unlocked inside the tap that
   * pressed Play. Phone only, our own stream only, and only with the setting.
   */
  private startTwin(): void {
    if (!this.options.audioTwin || !Platform.isMobile || this.local || this.ytEmbed || this.destroyed) return;
    if (!this.twin) {
      this.twin = new AudioTwin(this.video, {
        debug: this.options.debug,
        pauseWasAsked: () => this.pausedByTyping || Date.now() - this.readerPauseAt <= 400,
        refreshUrl: async () => {
          const stream = await this.provider("fast", true);
          if (stream.isHls) return null;
          this.twinUrl = stream.url;
          return stream.url;
        },
      });
    }
    const twin = this.twin;
    if (this.twinUrl) twin.setUrl(this.twinUrl);
    twin.prime();
    if (this.twinUrl) return;
    // Started straight in HD: the 360p link is looked up now, once.
    void this.provider("fast", false)
      .then((stream) => {
        if (this.destroyed || this.twin !== twin || stream.isHls) return;
        this.twinUrl = stream.url;
        twin.setUrl(stream.url);
        if (!this.video.paused) twin.play();
      })
      .catch(() => undefined);
  }

  private seekBy(seconds: number): void {
    const duration = this.video.duration;
    const target = this.soundTime() + seconds;
    this.video.currentTime = Number.isFinite(duration)
      ? Math.min(Math.max(0, target), duration)
      : Math.max(0, target);
  }

  /** Note that the video is playing right now, starting the clock if it was stopped. */
  private sightPlaying(): void {
    const v = this.video;
    if (v.paused || v.ended || v.seeking) return;
    const seen = { wall: Date.now(), media: v.currentTime };
    if (!this.watchFrom) this.watchFrom = seen;
    this.watchTick = seen;
  }

  /**
   * Move the clock's span into `playedMs` and carry on from its last sighting.
   *
   * The span counts the smaller of the wall clock and the media time it
   * covered at the current speed. Wall clock alone would count a phone that
   * was suspended mid-play (the clock moved, the video did not); media time
   * alone would count 2× as double. The `seeking` handler banks before the
   * jump using the last sighting, so a seek adds nothing.
   */
  private bankPlaying(): void {
    const from = this.watchFrom;
    const tick = this.watchTick;
    if (!from || !tick) return;
    this.playedMs += playedSpanMs(tick.wall - from.wall, tick.media - from.media, this.video.playbackRate);
    this.watchFrom = tick;
  }

  /**
   * Report where playback has got to, often enough to survive being killed.
   *
   * Closing Obsidian on a phone is not a teardown you get told about — iOS can
   * end the process outright — so waiting for `destroy()` would lose the last
   * however-many minutes. `timeupdate` fires about four times a second, which
   * is why it is throttled to one report every few seconds; `pause`, `ended`
   * and `seeked` are reported immediately, because each is a moment the reader
   * has just decided something about where they are.
   */
  private trackProgress(): void {
    const report = (): void => {
      const onProgress = this.options.onProgress;
      if (!onProgress || this.destroyed) return;
      // Nothing to report from a player nobody has started: the position is 0
      // and reporting it would clear a real one recorded on another device.
      if (!this.started) return;
      this.lastProgressAt = Date.now();
      this.sightPlaying();
      this.bankPlaying();
      if (this.playedMs >= 1000) {
        const whole = Math.floor(this.playedMs / 1000);
        this.playedMs -= whole * 1000;
        this.options.onWatchTime?.(whole);
      }
      onProgress(this.video.currentTime, this.video.duration);
    };

    // Watch time: the clock runs only while the picture is actually moving.
    this.video.addEventListener("playing", () => this.sightPlaying());
    this.video.addEventListener("timeupdate", () => this.sightPlaying());
    for (const event of ["pause", "waiting", "seeking", "ended", "emptied", "error"]) {
      this.video.addEventListener(event, () => {
        this.bankPlaying();
        this.watchFrom = null;
        this.watchTick = null;
      });
    }

    // The OS scrubber rides on the same events but is not throttled with them:
    // it is two numbers handed to the system, it costs nothing, and it is the
    // one thing on the lock screen that looks broken the moment it lags.
    this.video.addEventListener("timeupdate", () => this.publishPosition());
    this.video.addEventListener("seeked", () => this.publishPosition());

    this.video.addEventListener("timeupdate", () => {
      if (Date.now() - this.lastProgressAt < PROGRESS_INTERVAL_MS) return;
      report();
    });
    for (const event of ["pause", "ended", "seeked"]) {
      this.video.addEventListener(event, report);
    }
    this.reportProgress = report;
  }

  /**
   * The control bar.
   *
   * Chromium hides Picture-in-Picture and playback speed behind the native
   * overflow ("...") menu, and iOS's native controls have no 10-second skip, no
   * speed picker short of a long-press, and vanish once the video is playing —
   * so both platforms need a bar of our own alongside the native scrubber.
   *
   * It is one design now, not two. The desktop used to get a left-packed row of
   * seven text buttons of seven different widths, which read as a debug panel
   * next to the phone's; the phone got symbols on a grid. The grid is the one
   * that was right, so it is what both get: a single surface, `1fr auto 1fr`,
   * with the transport in the middle cell so Play is centred on the *player*
   * rather than on whatever happens to sit beside it. Every control is the same
   * square, in the same colour, at the same spacing, except the one you reach
   * for most — Play, which is round, larger and in the accent colour.
   *
   * Under it, when the note has sections to go to, a second row of three named
   * links. They are text, not symbols, because there is no icon for "the
   * transcript" and a control that navigates somewhere should say where.
   *
   * Every control has a fixed size and no layout-affecting state change, so
   * pressing one never moves its neighbours or the note content around it.
   */
  private buildControls(): void {
    const bar = this.container.createDiv({ cls: "ytfree-controls" });

    // Every control is a direct child of the bar, tagged with its side, and
    // CSS orders them. The sides used to be wrapper divs drawn with
    // `display: contents`, which the store scan flags (0.2.2). The break is
    // the phone's line between the transport row and the side row; the
    // desktop hides it.
    bar.createDiv({ cls: "ytfree-controls-break" });
    const button = (
      side: "left" | "mid" | "right",
      label: string,
      icon: string,
      title: string,
      onClick: () => void,
    ) => {
      const el = bar.createEl("button", {
        cls: `ytfree-btn ytfree-side-${side}`,
        attr: { title, "aria-label": title },
      });
      el.type = "button";
      this.paint(el, label, icon);
      el.addEventListener("click", (e) => {
        e.preventDefault();
        onClick();
      });
      return el;
    };

    const playBtn = button("mid", "Play", "play", "Play or pause", () => {
      // Pressed while it is still starting: the reader has changed their mind,
      // and the load carries on without playing at the end of it.
      if (this.pendingPlay) {
        this.setPendingPlay(false);
        return;
      }
      if (!this.video.paused) {
        this.readerPauseAt = Date.now();
        this.video.pause();
        return;
      }
      void this.withMedia(() => this.play());
    });
    playBtn.addClass("ytfree-btn-play");
    this.playBtn = playBtn;
    // Content swap only — the button keeps a fixed size, so nothing shifts.
    for (const event of ["play", "pause", "ended"]) {
      this.video.addEventListener(event, () => this.paintPlay());
    }
    this.paintPlay();

    const back = button("mid", "−10s", "rewind", "Back 10 seconds", () => {
      this.video.currentTime = Math.max(0, this.video.currentTime - 10);
    });
    back.addClass("ytfree-btn-back");
    const forward = button("mid", "+10s", "fast-forward", "Forward 10 seconds", () => {
      this.video.currentTime = this.video.currentTime + 10;
    });
    forward.addClass("ytfree-btn-forward");
    // A double chevron says "skip", not "skip how far". The numeral is a static
    // corner badge inside a fixed-size button, so it costs no layout.
    for (const el of [back, forward]) el.createSpan({ cls: "ytfree-btn-badge", text: "10" });

    // The way back to the hub, first of all: the top-left is where a way back
    // is looked for. On a phone the side row has no room for a ninth 40pt
    // target, so CSS lifts it to the left end of the transport row — the same
    // top-left corner, a row higher. It stays visible over YouTube's player.
    if (this.options.onOpenHub && !this.options.ownTransport) {
      const hub = button("left", "Hub", "layout-grid", "Back to the hub", () => this.options.onOpenHub?.());
      hub.addClass("ytfree-btn-hub");
    }

    // Left is how the picture plays and where it plays: the speed picker, then
    // the two ways out of the note — Picture-in-Picture and Fullscreen, which
    // are the same decision at two sizes and belong beside each other.
    const speed = bar.createEl("select", {
      cls: "ytfree-speed ytfree-side-left",
      attr: { title: "Playback speed", "aria-label": "Playback speed" },
    });
    for (const rate of [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]) {
      speed.createEl("option", { text: `${rate}×`, value: String(rate) });
    }
    // Where this video was left, not 1× — see `SessionOptions`. The picker only
    // offers these seven values, so a stored rate that is not one of them (an
    // older record, a hand-edited file) would leave the `<select>` blank; it is
    // taken only when it matches something on the list.
    const stored = this.options.session?.rate;
    if (stored !== undefined && speed.querySelector(`option[value="${stored}"]`)) {
      this.playbackRate = stored;
      this.video.playbackRate = stored;
      speed.value = String(stored);
    } else {
      speed.value = "1";
    }
    // "1.25×" is a character longer than "1×" or "2×": it closes up in CSS
    // instead of asking for a wider cell, so nothing beside it moves.
    const paintSpeedLength = (): void => speed.toggleClass("is-long", speed.value.length >= 4);
    paintSpeedLength();
    speed.addEventListener("change", paintSpeedLength);
    speed.addEventListener("change", () => {
      this.playbackRate = Number(speed.value);
      this.video.playbackRate = this.playbackRate;
      this.options.session?.onRate?.(this.playbackRate);
    });

    // Smart Speed is no longer a button here. It was the ninth control on a
    // row that had run out of width, and it is a setting you change once a
    // video rather than a transport you reach for — so it lives in the pop-out,
    // and the pop-out's own icon turns purple while it is on. One glance still
    // answers "is this thing speeding through my silence", which was the only
    // job the button on the bar was doing.
    if (this.options.smartSpeed) this.smartOn = this.options.smartSpeed.enabled;

    button("left", "PiP", "picture-in-picture", "Picture-in-Picture", () => {
      void this.withMedia(() => this.togglePip());
    }).addClass("ytfree-btn-pip");

    this.fullscreenBtn = button("left", "Fullscreen", "maximize", "Fullscreen", () => {
      this.fullscreenPressed();
    });
    this.fullscreenBtn.addClass("ytfree-btn-fullscreen");
    // Dimmed until there is media to show (GitHub #9). These are the events
    // that move `readyState` across the line `fullscreenPress` draws.
    for (const event of ["loadstart", "loadedmetadata", "emptied", "error"]) {
      this.video.addEventListener(event, () => this.paintFullscreen());
    }
    this.paintFullscreen();

    // Right is what this player does to the *note*: keep a copy of it,
    // fold it away — and the pop-out, last, because an overflow menu belongs at
    // the end of the run.
    //
    // No Timestamp button. Stamps arrive by typing (flow capture) or through
    // the command, on both platforms now: reaching for a button means taking
    // your hands off the note you were writing, which is the one thing the
    // stamp is supposed to save you.
    if (this.options.quick?.youtubePlayer) {
      // One tap between ours and YouTube's player, either way, keeping the
      // second and whether it was playing. First on the right and the only
      // control left showing while YouTube's player is up (the rest are
      // hidden in place, not removed), so it never moves under the thumb.
      const open = this.options.quick.youtubePlayer;
      this.ytToggle = button("right", "HD", HD_ICON, "Switch to YouTube's player (HD)", () => {
        if (this.ytFallback) void this.retryOurStream();
        else if (this.ytEmbed) this.leaveYouTubePlayer();
        else void this.enterYouTubePlayer(open);
      });
      this.ytToggle.addClass("ytfree-btn-youtube");
      if (!this.options.quick.youtubeToggle) this.ytToggle.addClass("is-fallback-only");
    }

    if (this.options.onToggleCollapse) {
      // Fixed size in CSS, because the content is the state: "Collapse" (or a
      // chevron pointing up) while the video is showing, the opposite while
      // it is not.
      this.collapseBtn = button("right", "Collapse", "chevrons-up", "Collapse the video", () =>
        this.options.onToggleCollapse?.(),
      );
      this.collapseBtn.addClass("ytfree-btn-collapse");
    }

    if (this.onDownload) {
      // The one button whose contents change to something that is not an icon:
      // a running download reads "12%" inside the same square. Fixed size, so
      // the row cannot reflow while it ticks.
      this.downloadBtn = button("right", "Download", "download", "Download this video for offline", () => {
        this.onDownload?.();
      });
      this.downloadBtn.addClass("ytfree-btn-download");
    }

    if (this.options.share) {
      // One button, and the fork lives in the menu it opens. Two buttons on the
      // bar would be two thumb-sized targets for one decision, and the second
      // of them ("share at 12:04") would be a control whose meaning changes
      // every second it is not pressed.
      const shareBtn = button("right", "Share", SHARE_ICON, "Share this video", () => {
        this.options.share?.(shareBtn, this.video.currentTime);
      });
      shareBtn.addClass("ytfree-btn-share");
    }

    if (this.options.quick) {
      // The pop-out and the button that opens it. Both are built now, closed —
      // a panel that is created on the click that opens it is a panel that
      // cannot be positioned before it is seen, and this one has to open
      // upwards over the video without moving anything.
      this.panelBtn = button("right", "Options", "sliders-horizontal", "This video's settings", () =>
        this.togglePanel(),
      );
      this.panelBtn.addClass("ytfree-btn-panel");
      this.panelBtn.setAttribute("aria-expanded", "false");
      this.buildQuickPanel(bar, this.options.quick);
      this.paintSmart();
      this.paintYouTubeToggle();
    }

    if (this.options.ownTransport) this.buildStrip();
    else this.buildSectionLinks();
  }

  /**
   * Our controls on the picture, in place of the platform's (Isaiah,
   * 2026-11-27, after the built-in vs ours spike): a dimming scrim with solid
   * white Back, Play and Forward at its centre and the seek row along its foot.
   * Hidden until the picture is tapped; a tap anywhere that is not a control
   * puts them away again, and while playing they fade on their own after 3s.
   *
   * Dragging the seek bar shows the frame you would land on, and letting go
   * somewhere new offers a way back to where you were — see `offerJumpBack`.
   */
  private buildOwnTransport(stage: HTMLElement): void {
    this.container.addClass("ytfree-own-transport");
    const layer = stage.createDiv({ cls: "ytfree-transport" });
    let fade: number | null = null;
    const clearFade = (): void => {
      if (fade !== null) window.clearTimeout(fade);
      fade = null;
    };
    const setShown = (on: boolean): void => {
      layer.toggleClass("is-shown", on);
      this.container.toggleClass("is-transport-shown", on);
    };
    const show = (): void => {
      setShown(true);
      clearFade();
      if (!this.isPlaying) return;
      fade = window.setTimeout(() => {
        fade = null;
        if (this.isPlaying && !scrub) setShown(false);
      }, 3000);
    };
    const hide = (): void => {
      clearFade();
      setShown(false);
    };

    const make = (parent: HTMLElement, cls: string, icon: string, title: string, run: () => void) => {
      const el = parent.createEl("button", {
        cls: `ytfree-transport-btn ${cls}`,
        attr: { title, "aria-label": title },
      });
      el.type = "button";
      setIcon(el, icon);
      el.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        run();
        show();
      });
      return el;
    };
    const row = layer.createDiv({ cls: "ytfree-transport-row" });
    make(row, "ytfree-transport-back", BACK10_ICON, "Back 10 seconds", () => this.seekBy(-10));
    const play = make(row, "ytfree-transport-play", PLAY_SOLID_ICON, "Play or pause", () => {
      if (this.pendingPlay) {
        this.setPendingPlay(false);
        return;
      }
      if (!this.video.paused) {
        this.readerPauseAt = Date.now();
        this.video.pause();
        return;
      }
      void this.withMedia(() => this.play());
    });
    make(row, "ytfree-transport-forward", FORWARD10_ICON, "Forward 10 seconds", () => this.seekBy(10));

    for (const event of ["play", "pause", "ended"]) {
      this.video.addEventListener(event, () => {
        if (scrub) return; // the scrub's own pause, not the reader's
        setIcon(play, this.isPlaying ? PAUSE_SOLID_ICON : PLAY_SOLID_ICON);
        // Playing on: start the fade if they are up. Paused: leave them as
        // they are — a pause is not a request to see them.
        if (layer.hasClass("is-shown")) show();
      });
    }

    // Taps on the picture, YouTube's way (2026-11-27 spike): one tap shows or
    // hides the controls; a double tap on the left or right third skips 10s
    // back or forward, and each further tap there adds 10s more; pressing and
    // holding plays at 2x until you let go. A single tap waits a beat so a
    // double tap can claim it.
    const onControl = (target: EventTarget | null): boolean => {
      const node = target as Node | null;
      return Boolean(
        node?.instanceOf(HTMLElement) &&
          node.closest(".ytfree-transport-btn, .ytfree-seekrow, .ytfree-jumpback, .ytfree-transport-top"),
      );
    };
    const ripple = stage.createDiv({ cls: "ytfree-tapseek" });
    const holdBadge = stage.createDiv({ cls: "ytfree-hold2x", text: "2× ▸▸" });
    let single: number | null = null;
    let lastTap = { at: 0, side: 0 };
    let streak = { side: 0, total: 0, until: 0 };
    let rippleTimer: number | null = null;
    let holdTimer: number | null = null;
    let holding: { rate: number } | null = null;
    let swallowClick = false;
    // The click a hold or a swipe may end with is not a tap. Not every
    // platform sends one, so the flag also expires rather than eating the
    // next real tap.
    const swallowNextClick = (): void => {
      swallowClick = true;
      window.setTimeout(() => {
        swallowClick = false;
      }, 400);
    };
    const sideOf = (x: number): number => {
      const box = stage.getBoundingClientRect();
      const third = box.width / 3;
      if (x < box.left + third) return -1;
      if (x > box.right - third) return 1;
      return 0;
    };
    const showRipple = (side: number, total: number): void => {
      ripple.setText(`${side < 0 ? "−" : "+"}${total}s`);
      ripple.toggleClass("is-left", side < 0);
      ripple.toggleClass("is-right", side > 0);
      ripple.addClass("is-shown");
      if (rippleTimer !== null) window.clearTimeout(rippleTimer);
      rippleTimer = window.setTimeout(() => ripple.removeClass("is-shown"), 700);
    };
    stage.addEventListener("click", (e) => {
      if (swallowClick) {
        swallowClick = false;
        return;
      }
      if (onControl(e.target)) return;
      const now = Date.now();
      const side = sideOf(e.clientX);
      const ready = this.video.readyState > 0;
      // Already in a run of skips on this side: every tap is another 10s.
      const inStreak = ready && side !== 0 && side === streak.side && now < streak.until;
      const isDouble = ready && side !== 0 && side === lastTap.side && now - lastTap.at < 300;
      lastTap = { at: now, side };
      if (inStreak || isDouble) {
        if (single !== null) window.clearTimeout(single);
        single = null;
        const before = this.video.currentTime;
        this.seekBy(10 * side);
        streak = {
          side,
          total: inStreak ? streak.total + 10 : 10,
          until: now + 700,
        };
        showRipple(side, streak.total);
        if (!inStreak) this.offerJumpBack?.(before, before + 10 * side);
        return;
      }
      if (single !== null) window.clearTimeout(single);
      single = window.setTimeout(() => {
        single = null;
        if (layer.hasClass("is-shown")) hide();
        else show();
      }, 250);
    });
    const endHold = (): void => {
      if (holdTimer !== null) window.clearTimeout(holdTimer);
      holdTimer = null;
      if (!holding) return;
      this.video.playbackRate = holding.rate;
      holding = null;
      holdBadge.removeClass("is-shown");
      swallowNextClick();
    };
    let holdStart = { x: 0, y: 0 };
    stage.addEventListener("pointerdown", (e) => {
      if (onControl(e.target) || !this.isPlaying) return;
      holdStart = { x: e.clientX, y: e.clientY };
      if (holdTimer !== null) window.clearTimeout(holdTimer);
      holdTimer = window.setTimeout(() => {
        holdTimer = null;
        if (!this.isPlaying) return;
        holding = { rate: this.video.playbackRate };
        this.video.playbackRate = 2;
        holdBadge.addClass("is-shown");
      }, 500);
    });
    stage.addEventListener("pointermove", (e) => {
      if (holdTimer === null) return;
      if (Math.abs(e.clientX - holdStart.x) > 10 || Math.abs(e.clientY - holdStart.y) > 10) {
        window.clearTimeout(holdTimer);
        holdTimer = null;
      }
    });
    for (const event of ["pointerup", "pointercancel", "pointerleave"]) {
      stage.addEventListener(event, endHold);
    }
    // Swipes that start on the picture (Isaiah, 2026-11-27): up for full
    // screen; down leaves full screen, or goes to Picture-in-Picture when it
    // is not full screen. Only from the picture: the note below scrolls as ever.
    let swipe: { id: number; x: number; y: number } | null = null;
    stage.addEventListener(
      "touchstart",
      (e) => {
        if (e.touches.length !== 1 || onControl(e.target)) {
          swipe = null;
          return;
        }
        const t = e.touches[0];
        swipe = { id: t.identifier, x: t.clientX, y: t.clientY };
      },
      { passive: true },
    );
    stage.addEventListener("touchend", (e) => {
      const start = swipe;
      swipe = null;
      if (!start) return;
      const t = Array.from(e.changedTouches).find((c) => c.identifier === start.id);
      if (!t) return;
      const dx = t.clientX - start.x;
      const dy = t.clientY - start.y;
      if (Math.abs(dy) < 50 || Math.abs(dy) < Math.abs(dx) * 1.5) return;
      swallowNextClick();
      if (holdTimer !== null) window.clearTimeout(holdTimer);
      holdTimer = null;
      const full = this.immersive || Boolean(activeDocument.fullscreenElement);
      if (dy < 0) {
        if (!full) this.fullscreenPressed();
      } else if (full) {
        void this.exitFullscreen();
      } else {
        // Down and out of the way, still playing: Picture-in-Picture, like
        // YouTube's mini-player (Isaiah, 2026-11-27).
        void this.withMedia(() => this.togglePip());
      }
    });

    // iOS: no long-press callout or text selection over the picture.
    stage.addEventListener("contextmenu", (e) => {
      if (holding || holdTimer !== null) e.preventDefault();
    });
    // And a tap anywhere else on the page, like the platform's own.
    const outside = (e: Event): void => {
      if (!layer.hasClass("is-shown")) return;
      const target = e.target as Node | null;
      if (target && stage.contains(target)) return;
      hide();
    };
    activeDocument.addEventListener("pointerdown", outside, true);

    // The way back after a jump: a pill over the foot of the picture, there
    // whether or not the controls are, until it is used, closed, or 8s pass.
    const back = stage.createDiv({ cls: "ytfree-jumpback" });
    const backGo = back.createEl("button", { cls: "ytfree-jumpback-go", attr: { type: "button" } });
    setIcon(backGo.createSpan({ cls: "ytfree-jumpback-icon" }), "undo-2");
    const backLabel = backGo.createSpan({ cls: "ytfree-jumpback-label" });
    const backClose = back.createEl("button", {
      cls: "ytfree-jumpback-close",
      attr: { type: "button", "aria-label": "Dismiss", title: "Dismiss" },
    });
    setIcon(backClose, "x");
    let backTimer: number | null = null;
    let backTo = 0;
    const dismissBack = (): void => {
      if (backTimer !== null) window.clearTimeout(backTimer);
      backTimer = null;
      back.removeClass("is-shown");
    };
    this.offerJumpBack = (from: number, to: number): void => {
      if (Math.abs(to - from) < 5) return;
      backTo = from;
      backLabel.setText(`Back to ${formatTimestamp(Math.floor(from))}`);
      backGo.setAttribute("aria-label", `Go back to ${formatTimestamp(Math.floor(from))}`);
      back.addClass("is-shown");
      if (backTimer !== null) window.clearTimeout(backTimer);
      backTimer = window.setTimeout(dismissBack, 8000);
    };
    backGo.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.video.currentTime = backTo;
      dismissBack();
    });
    backClose.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      dismissBack();
    });

    this.transportCleanup = () => {
      clearFade();
      dismissBack();
      activeDocument.removeEventListener("pointerdown", outside, true);
    };

    this.transportLayer = layer;
    this.showTransport = show;
    const seek = layer.createDiv({ cls: "ytfree-seekrow" });
    this.seekRowEl = seek;
    const now = seek.createSpan({ cls: "ytfree-seekrow-time", text: "0:00" });
    const range = seek.createEl("input", {
      cls: "ytfree-seekrow-range",
      attr: { type: "range", min: "0", max: "1000", step: "1", value: "0", "aria-label": "Seek" },
    });
    const total = seek.createSpan({ cls: "ytfree-seekrow-time", text: "0:00" });
    // A drag in progress: where it started, and whether it was playing.
    let scrub: { from: number; wasPlaying: boolean } | null = null;
    const fill = (value: number): void => {
      range.style.setProperty("--ytfree-seek-fill", `${value / 10}%`);
    };
    const paintSeek = (): void => {
      const d = this.video.duration;
      const known = Number.isFinite(d) && d > 0;
      total.setText(known ? formatTimestamp(Math.floor(d)) : "0:00");
      if (scrub) return;
      now.setText(formatTimestamp(Math.floor(this.video.currentTime)));
      const value = known ? Math.round((this.video.currentTime / d) * 1000) : 0;
      range.value = String(value);
      fill(value);
    };
    for (const event of ["timeupdate", "durationchange", "loadedmetadata", "seeked", "emptied"]) {
      this.video.addEventListener(event, paintSeek);
    }
    const target = (): number | null => {
      const d = this.video.duration;
      return Number.isFinite(d) && d > 0 ? (Number(range.value) / 1000) * d : null;
    };
    range.addEventListener("input", () => {
      clearFade();
      const to = target();
      if (to === null) return;
      if (!scrub) {
        scrub = { from: this.video.currentTime, wasPlaying: this.isPlaying };
        // Held still while the finger is down, so the picture is the frame
        // under it rather than the video running on from there.
        if (scrub.wasPlaying) this.video.pause();
      }
      fill(Number(range.value));
      now.setText(formatTimestamp(Math.floor(to)));
      const v = this.video as HTMLVideoElement & { fastSeek?: (t: number) => void };
      if (typeof v.fastSeek === "function") v.fastSeek(to);
      else this.video.currentTime = to;
    });
    range.addEventListener("change", () => {
      const started = scrub;
      scrub = null;
      const to = target();
      if (to !== null) this.video.currentTime = to;
      if (started) {
        if (to !== null) this.offerJumpBack?.(started.from, to);
        if (started.wasPlaying) void this.video.play().catch(() => undefined);
      }
      paintSeek();
      show();
    });
  }

  /**
   * One row under the picture (Isaiah, 2026-12-13): Collapse and the speed on
   * the left, Back 10 / Play / Forward 10 in the middle, Share and Options on
   * the right (Hub moved to the far right of the sections line below it, and
   * Back/Forward onto the row, 2026-12-14). The picture keeps only what a tap
   * brings up — Picture-in-Picture in its top-right corner and the seek row with
   * Fullscreen at its end — and the purple progress line while those are down.
   * YouTube's player (the old HD button) is a switch in Options now.
   *
   * Every control stays a direct child of the bar, placed by CSS: the store
   * scan flags `display: contents` wrappers (0.2.2).
   */
  private layoutRow(): void {
    const layer = this.transportLayer;
    const seek = this.seekRowEl;
    const bar = this.container.querySelector<HTMLElement>(".ytfree-controls");
    if (!layer || !seek || !bar) return;
    this.container.addClass("ytfree-layout-row");
    const pick = (cls: string): HTMLElement | null => bar.querySelector<HTMLElement>(`:scope > .${cls}`);

    const top = layer.createDiv({ cls: "ytfree-transport-top" });
    const pip = pick("ytfree-btn-pip");
    if (pip) top.appendChild(pip);
    const full = pick("ytfree-btn-fullscreen");
    if (full) seek.appendChild(full);
    // Back 10 and Forward 10 on the row, either side of Play (Isaiah,
    // 2026-12-14: "move the forward backwards 10 seconds buttons onto the
    // controls bar"). The same 10-second arrows the picture used; the picture
    // keeps its own pair only in the plugin's fullscreen, where the row is gone.
    for (const [cls, icon] of [
      ["ytfree-btn-back", BACK10_ICON],
      ["ytfree-btn-forward", FORWARD10_ICON],
    ] as const) {
      // The loop with 10 inside it, and no text beside it (Isaiah, 2026-12-14).
      const el = pick(cls);
      if (!el || el.tagName !== "BUTTON") continue;
      el.querySelector(".ytfree-btn-badge")?.remove();
      this.paint(el as HTMLButtonElement, cls === "ytfree-btn-back" ? "−10s" : "+10s", icon);
    }
    // Pressing either is using the controls, so they stay up.
    for (const host of [top, seek]) {
      host.addEventListener("click", () => this.showTransport?.());
    }

    // Collapsed, the picture folds away and the row stays, with no seek bar
    // under it (Isaiah, 2026-12-14: "remove the progress slider from the
    // collapsed video viewer").
  }

  /**
   * The Transcript button is lit while the note follows the transcript. The
   * host says when a follow starts and ends; the player only draws it.
   */
  setFollowing(on: boolean): void {
    this.followBtn?.toggleClass("is-on", on);
  }

  private paintStripButton(el: HTMLElement, label: string, icon: string): void {
    el.empty();
    setIcon(el.createSpan({ cls: "ytfree-strip-icon" }), icon);
    el.createSpan({ cls: "ytfree-strip-label", text: label });
  }

  /**
   * The row under the bar, with our controls: the note's sections — icon over
   * label, no outline (Isaiah's pick, 2026-11-26) — then Hub at the far right
   * (2026-12-14; it was on the row under the picture for a day).
   */
  private buildStrip(): void {
    const jump = this.options.onJump;
    const moment = this.options.onJumpToMoment;
    if (!jump) return;
    const row = this.container.createDiv({ cls: "ytfree-sections ytfree-strip" });
    const add = (label: string, icon: string, title: string, run: () => void): HTMLButtonElement => {
      const el = row.createEl("button", {
        cls: "ytfree-section-link ytfree-strip-btn",
        attr: { type: "button", title, "aria-label": title },
      });
      this.paintStripButton(el, label, icon);
      el.addEventListener("click", (e) => {
        e.preventDefault();
        run();
      });
      return el;
    };
    if (jump) {
      const links: Array<[SectionName, string, string]> = [
        ["notes", "Notes", "pencil-line"],
        ["description", "Description", "file-text"],
        ["transcript", "Transcript", "captions"],
      ];
      for (const [section, label, icon] of links) {
        // Transcript always lands on the paragraph being spoken and follows
        // along until the reader scrolls (Isaiah, 2026-11-27) — the job "This
        // moment" used to do, so that button is gone.
        const run =
          section === "transcript" && moment
            ? () => moment(this.video.currentTime)
            : () => jump(section);
        const el = add(label, icon, `Go to ${label}`, run);
        // main.ts tells Notes apart by this: it is the one button that keeps the
        // keyboard up rather than putting it away.
        el.dataset.ytfreeSection = section;
        if (section === "transcript" && moment) {
          this.followBtn = el;
          el.setAttribute("title", "Go to this moment in the transcript and follow along");
          el.setAttribute("aria-label", "Go to this moment in the transcript and follow along");
        }
      }
    }
    // Hub at the far right of this line, after Transcript (Isaiah, 2026-12-14:
    // "it sits on the description line on the far right side, not the
    // controls line").
    const hub = this.options.onOpenHub;
    if (hub) {
      const el = add("Hub", "layout-grid", "Back to the hub", hub);
      el.addClass("ytfree-btn-hub");
    }
    row.style.setProperty("--ytfree-strip-count", String(row.querySelectorAll(":scope > button").length));
  }

  /**
   * The Play button's three states: playing, stopped, and starting.
   *
   * One place, because the button used to be painted by the `<video>`'s own
   * events alone — and an element with no source at all answers `paused` with
   * *false* after a refused `play()`, so it read "Pause" while nothing was
   * playing and nothing ever would. The button now says what the player is
   * doing, which during a resolve is "starting", not "playing".
   */
  private paintPlay(): void {
    const el = this.playBtn;
    if (!el) return;
    el.toggleClass("is-waiting", this.pendingPlay);
    if (this.pendingPlay) {
      this.paint(el, "Pause", "pause", "Starting… tap again to cancel");
      return;
    }
    if (this.isPlaying) this.paint(el, "Pause", "pause", "Pause");
    else this.paint(el, "Play", "play", "Play or pause");
  }

  private setPendingPlay(pending: boolean): void {
    if (this.pendingPlay === pending) return;
    this.pendingPlay = pending;
    this.paintPlay();
  }

  /**
   * Forget a Play that was asked for before the media existed.
   *
   * Called when the load it was waiting on fails: without this the button would
   * sit at "starting" for as long as the note stayed open, which is the same
   * lie in slower motion.
   */
  cancelPendingPlay(): void {
    this.setPendingPlay(false);
  }

  /**
   * Is there a source for `play()` to act on?
   *
   * The bug this answers: `play()` on an element with no source does not throw
   * and does not fire `pause` — it sets `paused` to false, rejects its promise,
   * and leaves the element in a state that a later `load()` does not reset,
   * because the reset step is skipped while `readyState` is HAVE_NOTHING. The
   * video then never starts, and the next tap only pauses the thing that was
   * never playing.
   */
  private get hasSource(): boolean {
    return this.hls !== null || this.video.readyState > 0 || this.video.currentSrc !== "";
  }

  /**
   * Notes, Video Description, Video Transcript, This moment — where the note's
   * own headings are, one tap away.
   *
   * A phone note with a docked player and a transcript in it is thousands of
   * lines long, and the only way to the description was to scroll past the
   * notes. Text rather than symbols, equal widths, and the same surface as the
   * bar above them so the two rows read as one control.
   *
   * "This moment" is here rather than up among the icons for two reasons: it
   * navigates the *note*, which is what this row is for and what none of the
   * icons above do, and the right-hand icon group on a phone is already four
   * 40pt targets in half a screen — a fifth would not fit without shrinking the
   * things a thumb reaches for while a video plays.
   */
  private buildSectionLinks(): void {
    const jump = this.options.onJump;
    const moment = this.options.onJumpToMoment;
    if (!jump) return;

    const row = this.container.createDiv({ cls: "ytfree-sections" });
    const links: Array<[SectionName, string]> = [
      ["notes", "Notes"],
      ["description", "Description"],
      ["transcript", "Transcript"],
    ];
    for (const [section, label] of links) {
      const el = row.createEl("button", {
        cls: "ytfree-section-link",
        text: label,
        attr: { title: `Go to ${label}`, "aria-label": `Go to ${label}` },
      });
      el.type = "button";
      // main.ts tells Notes apart by this: it is the one button that keeps the
      // keyboard up rather than putting it away.
      el.dataset.ytfreeSection = section;
      el.addEventListener("click", (e) => {
        e.preventDefault();
        jump(section);
      });
    }

    if (!moment) return;
    row.addClass("ytfree-sections-four");
    const title = "Jump to this moment in the transcript";
    const here = row.createEl("button", {
      cls: "ytfree-section-link ytfree-section-moment",
      text: "This moment",
      attr: { title, "aria-label": title },
    });
    here.type = "button";
    here.addEventListener("click", (e) => {
      e.preventDefault();
      // Read at the click, not captured: the whole point is where the video is
      // now, and "now" is a different answer every time this is pressed.
      moment(this.video.currentTime);
    });
  }

  /**
   * The pop-out: the dials you change *for this video*, where you are watching
   * it, instead of in a settings screen two taps and a context switch away.
   *
   * Nothing in here writes a setting. "No music skipping on this lecture" and
   * "no music skipping ever" are different decisions, and the player is the
   * wrong place to make the second one — the Settings button beside it is the
   * right place, which is why both exist.
   *
   * It is built at construction and hidden with `visibility`, not created on
   * the click and not `display: none`: it is absolutely positioned out of the
   * flow, so opening it moves nothing, and the row it belongs to has the same
   * geometry whether it is open or shut.
   */
  private buildQuickPanel(bar: HTMLElement, quick: QuickPanelOptions): void {
    // The scrim first, so it is behind the panel in paint order without either
    // needing a z-index against the other. Phones only: on a desktop the panel
    // is small and beside its own button, and click-outside already works.
    //
    // Invisible on purpose. It is a tap-catcher, not a modal backdrop: with the
    // pop-out anchored to its button rather than rising from the foot of the
    // screen, dimming everything behind it would claim the whole screen for a
    // menu that only owns a corner of it.
    if (this.options.panelAnchored) {
      const scrim = bar.createDiv({ cls: "ytfree-panel-scrim" });
      this.panelScrim = scrim;
      // On `click`, not `pointerdown`. The scrim's whole job is to be the thing
      // the tap lands on, and a scrim that hides itself on pointerdown is gone
      // by the time the browser picks a click target — the tap then falls
      // through to the modal's own background and closes the Preview as well.
      scrim.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.togglePanel(false);
      });
      scrim.addEventListener("pointerdown", (event) => event.stopPropagation());
    }

    const panel = bar.createDiv({
      cls: "ytfree-panel",
      attr: { role: "dialog", "aria-label": "This video's settings" },
    });
    // Decided once, at construction: the shape of the pop-out is a property of
    // the device, not of the click that opens it, and a class added on a click
    // is a layout change on a click.
    if (this.options.panelAnchored) panel.addClass("ytfree-panel-anchored");
    this.panel = panel;

    const row = (label: string): HTMLElement => {
      const el = panel.createDiv({ cls: "ytfree-panel-row" });
      el.createSpan({ cls: "ytfree-panel-label", text: label });
      return el;
    };

    /** A switch whose knob slides. Fixed box, transform only — no reflow. */
    const toggle = (label: string, on: boolean, onChange: (value: boolean) => void) => {
      const el = row(label).createEl("button", {
        cls: "ytfree-switch",
        attr: { role: "switch", "aria-checked": String(on), "aria-label": label },
      });
      el.type = "button";
      el.createSpan({ cls: "ytfree-switch-knob" });
      el.toggleClass("is-on", on);
      el.addEventListener("click", (e) => {
        e.preventDefault();
        const next = el.getAttribute("aria-checked") !== "true";
        el.setAttribute("aria-checked", String(next));
        el.toggleClass("is-on", next);
        onChange(next);
      });
      return el;
    };

    const choice = (
      label: string,
      values: number[],
      current: number,
      format: (value: number) => string,
      onChange: (value: number) => void,
    ) => {
      const el = row(label).createEl("select", {
        cls: "ytfree-panel-select",
        attr: { "aria-label": label },
      });
      for (const value of values) el.createEl("option", { text: format(value), value: String(value) });
      el.value = String(current);
      el.addEventListener("change", () => onChange(Number(el.value)));
      return el;
    };

    {
      // First, because it is the one that changes what you see. A select, not
      // a switch: "HD" and "360p" are two answers, not a feature on and off.
      if (quick.hd !== undefined) {
        this.wantHd = quick.hd;
        this.qualityPicked = true;
      }
      const el = row("Quality").createEl("select", {
        cls: "ytfree-panel-select ytfree-panel-quality",
        attr: { "aria-label": "Quality for this video" },
      });
      el.createEl("option", { text: "HD", value: "hd" });
      el.createEl("option", { text: "360p", value: "sd" });
      // YouTube's player is not on this list any more: the YouTube button on
      // the bar is one tap where this was three (Isaiah, 2026-11-10).
      el.addEventListener("change", () => this.setQuality(el.value === "hd"));
      this.qualitySelect = el;
      this.paintQualityChoice();
    }

    if (this.ytToggle) {
      // The old HD button on the bar (Isaiah, 2026-12-13: "put HD inside the
      // more settings dropdown"). The bar keeps the real toggle, shown only
      // while YouTube's player is up, as the way back; this switch presses it.
      const real = this.ytToggle;
      this.ytSwitch = toggle("YouTube's player (HD)", !!this.ytEmbed, () => real.click());
      this.ytSwitch.parentElement?.addClass("ytfree-panel-youtube");
    }

    if (this.options.smartSpeed) {
      // Smart Speed's only control now, and the pop-out button on the bar is
      // its only indicator — both painted from `paintSmart`, so the switch, the
      // icon's colour and the engine can never disagree.
      this.smartSwitch = toggle("Smart Speed", this.smartOn, (on) => {
        this.setSmartSpeed(on);
        this.options.smartSpeed?.onToggle?.(on);
      });
      // The time saved, in the label column. The column is `1fr` in a
      // `1fr auto` grid, so a readout that ticks from "" to "−1:04:37" cannot
      // move the switch beside it or resize the panel.
      this.smartBadge = this.smartSwitch.parentElement?.querySelector<HTMLElement>(
        ".ytfree-panel-label",
      )?.createSpan({ cls: "ytfree-panel-value" }) ?? null;

      // No "Skip music too" or "Pause speed" since 0.2.2: both act on the
      // music ffmpeg measured, and ffmpeg is not run any more. Captions alone
      // only ever skip (`combineSilence`), so neither control could change
      // anything.

      choice(
        "Shortest pause",
        [0.2, 0.3, 0.5, 0.8, 1.2],
        this.options.smartSpeed.minGap,
        (value) => `${value}s`,
        (value) =>
          this.setSilenceSettings(value, this.options.smartSpeed?.silenceRate ?? 3),
      );
    }

    if (quick.onPauseWhileTyping) {
      // The other thing that happens to playback without being asked. It was a
      // settings-screen toggle only, which is the wrong place for a decision
      // you make about one video — "let this one run while I write" is a
      // sentence about the lecture in front of you, not about the plugin.
      toggle("Pause while typing", quick.pauseWhileTyping ?? true, (on) =>
        quick.onPauseWhileTyping?.(on),
      );
    }

    if (quick.heightVh !== undefined && quick.onHeight) {
      const el = row("Player size").createEl("input", {
        cls: "ytfree-panel-range",
        attr: { type: "range", min: "20", max: "70", step: "5", "aria-label": "Player size" },
      });
      el.value = String(quick.heightVh);

      /*
       * The panel hangs off the control bar, and the control bar sits under the
       * picture — so resizing the picture moves the panel, and the slider slides
       * out from under the finger that is dragging it. The height still changes
       * live (that is the point of the slider), but the panel is held where it
       * was for as long as the pointer is down: after each change it measures
       * how far it moved and cancels that with a transform. `transform` only, so
       * holding it still reflows nothing. Released on pointerup, where it snaps
       * to the position its new anchor gives it.
       */
      let anchorTop: number | null = null;
      let shift = 0;
      const hold = () => {
        if (anchorTop === null) return;
        shift += anchorTop - panel.getBoundingClientRect().top;
        panel.style.transform = `translateY(${shift.toFixed(2)}px)`;
      };
      const grab = () => {
        // Key repeat fires keydown over and over: re-anchoring on each one
        // would hand back the movement already cancelled.
        if (anchorTop !== null) return;
        shift = 0;
        panel.style.removeProperty("transform");
        anchorTop = panel.getBoundingClientRect().top;
      };
      const release = () => {
        if (anchorTop === null) return;
        anchorTop = null;
        shift = 0;
        panel.style.removeProperty("transform");
      };
      el.addEventListener("pointerdown", grab);
      el.addEventListener("pointerup", release);
      el.addEventListener("pointercancel", release);
      // A keyboard change has no pointer to slide out from under, but it also
      // has no "done" — so it gets the same treatment for the length of the key.
      el.addEventListener("keydown", grab);
      el.addEventListener("keyup", release);
      el.addEventListener("blur", release);
      el.addEventListener("input", () => {
        quick.onHeight?.(Number(el.value));
        hold();
      });
    }

    panel.createDiv({ cls: "ytfree-panel-note", text: "This video only" });

    if (this.options.onOpenSettings) {
      // The way out to the decisions that *do* outlive this note. At the foot
      // of the pop-out, under the line that says everything above it is
      // temporary, because that is exactly the distinction it exists for.
      const el = panel.createEl("button", {
        cls: "ytfree-panel-link",
        text: "All YouTube for You settings…",
        attr: { "aria-label": "Open YouTube for You settings" },
      });
      el.type = "button";
      el.addEventListener("click", (event) => {
        event.preventDefault();
        this.togglePanel(false);
        this.options.onOpenSettings?.();
      });
    }

    if (this.options.onFeedback) {
      // Beside the way to settings, for the moment something in the player
      // just went wrong (Isaiah, 2026-12-06).
      const el = panel.createEl("button", {
        cls: "ytfree-panel-link",
        text: "Send feedback or report a bug…",
        attr: { "aria-label": "Send feedback or report a bug" },
      });
      el.type = "button";
      el.addEventListener("click", (event) => {
        event.preventDefault();
        this.togglePanel(false);
        this.options.onFeedback?.();
      });
    }

    // Anywhere else, and Escape. Registered on the document because a tap on
    // the note behind the panel is the commonest way to mean "done", and it
    // never reaches this element.
    this.onDocPointer = (event: Event) => {
      if (!this.panelOpen) return;
      const target = event.target as Node | null;
      if (target && (panel.contains(target) || this.panelBtn?.contains(target))) return;
      // The scrim closes itself, on `click`, and it has to stay on screen until
      // then — see above. Closing it here would defeat the point of having it.
      if (target && this.panelScrim?.contains(target)) return;
      this.togglePanel(false);
    };
    this.onDocKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // The panel first: Escape means "close the thing on top", and with both
      // open the panel is the thing on top.
      if (this.panelOpen) this.togglePanel(false);
      else if (this.immersive) this.setImmersive(false);
    };
    document.addEventListener("pointerdown", this.onDocPointer, true);
    document.addEventListener("keydown", this.onDocKey);
  }

  private togglePanel(open?: boolean): void {
    const panel = this.panel;
    if (!panel) return;
    this.panelOpen = open ?? !this.panelOpen;

    if (this.panelOpen) {
      this.liftPanel(true);
      this.placePanel();
      // Placing can close it (the button was off screen); that call already
      // set every class and put the panel back.
      if (!this.panelOpen) return;
      this.watchPanelAnchor(true);
    } else {
      this.watchPanelAnchor(false);
      this.liftPanel(false);
    }

    this.panelScrim?.toggleClass("is-open", this.panelOpen);
    panel.toggleClass("is-open", this.panelOpen);
    this.panelBtn?.toggleClass("is-active", this.panelOpen);
    this.panelBtn?.setAttribute("aria-expanded", String(this.panelOpen));
  }

  /**
   * On a phone, move the open pop-out (and its tap-catcher) to `document.body`,
   * and put both back under the control bar when it closes.
   *
   * `position: fixed` alone does not escape a note on a phone (#52). Obsidian
   * gives every pane `contain: strict` and every Live Preview embed
   * `contain: paint`, and either one makes that box the containing block for
   * fixed descendants *and* clips them to it — so the menu was placed against
   * the player's own widget and cut at its edges. The floating nav's
   * `mask-image` on the root and the view fades it too. Nothing on `body` has
   * any of that. Moving it back on close means a player torn down while shut
   * leaves nothing behind.
   */
  private liftPanel(up: boolean): void {
    const panel = this.panel;
    if (!panel || !this.options.panelAnchored) return;
    if (up) {
      if (panel.parentElement === document.body) return;
      this.panelHome = panel.parentElement;
      panel.addClass("is-lifted");
      if (this.panelScrim) document.body.appendChild(this.panelScrim);
      document.body.appendChild(panel);
      return;
    }
    const home = this.panelHome;
    this.panelHome = null;
    panel.removeClass("is-lifted");
    if (!home) return;
    // Scrim before panel, the order they were built in: paint order is what
    // keeps the panel above its own tap-catcher.
    if (this.panelScrim) home.appendChild(this.panelScrim);
    home.appendChild(panel);
  }

  /**
   * Put the pop-out where it belongs, against whatever it is measured against.
   *
   * Docked (the desktop): the panel is a child of the bar and hangs off it in
   * the bar's own coordinates, so the only measurement is the ceiling. Seven
   * rows on a player a couple of hundred points down the screen would run off
   * the top of it, so it is capped at the room there actually is — measured at
   * the moment it opens, because the bar has a different height in portrait, in
   * landscape and in the immersive view. It scrolls past that.
   *
   * Anchored (the phone): the panel is fixed to the viewport, so everything is
   * measured — which way it opens, how wide it is, and where its left edge sits
   * — from the button's rect and the visible viewport. The inline properties are
   * cleared first: a cap left over from the last open is a cap the natural
   * height would be measured through, and the panel would ratchet smaller every
   * time it was opened lower down the screen.
   *
   * Called again on scroll and resize, which is why it is idempotent and why it
   * measures rather than remembers.
   */
  private placePanel(): void {
    const panel = this.panel;
    if (!panel) return;

    if (!this.options.panelAnchored) {
      const placement = panelPlacement({
        anchored: false,
        barTop: (panel.parentElement ?? this.container).getBoundingClientRect().top,
      });
      panel.style.maxHeight = placement.mode === "docked" ? `${placement.maxHeight}px` : "";
      return;
    }

    const button = this.panelBtn;
    if (!button) return;
    const anchor = button.getBoundingClientRect();

    // The visual viewport, when there is one: on iOS the keyboard and the URL
    // bar shrink what you can see without changing `innerHeight`, and a panel
    // placed against the layout viewport is placed behind them.
    const visual = window.visualViewport;
    const viewport = {
      width: visual?.width ?? window.innerWidth,
      height: visual?.height ?? window.innerHeight,
      offsetTop: visual?.offsetTop ?? 0,
      offsetLeft: visual?.offsetLeft ?? 0,
    };
    // The status bar / notch and the home indicator. Obsidian publishes both as
    // variables on the body; a menu row under the clock cannot be tapped.
    const inset = safeAreaInsets();

    if (!button.isConnected || !anchorVisible(anchor, viewport, inset)) {
      // Scrolled past. Repositioning would park the menu over unrelated content
      // with nothing on screen to say where it came from.
      if (this.panelOpen) this.togglePanel(false);
      return;
    }

    panel.style.removeProperty("max-height");
    panel.style.removeProperty("width");
    const natural = panel.getBoundingClientRect();

    const placement = panelPlacement({
      anchored: true,
      anchor,
      panel: { width: natural.width, height: natural.height },
      viewport,
      inset,
    });
    if (placement.mode !== "anchored") return;

    panel.style.left = `${placement.left}px`;
    panel.style.top = `${placement.top}px`;
    panel.style.width = `${placement.width}px`;
    panel.style.maxHeight = `${placement.maxHeight}px`;
    panel.toggleClass("is-below", placement.side === "down");
  }

  /**
   * Follow the button while the pop-out is open, or stop following it.
   *
   * The price of leaving the ancestor's coordinate space: a fixed panel does not
   * move when the Preview sheet scrolls under it. `scroll` is listened for in
   * the capture phase because scroll does not bubble — the sheet's own scroller
   * is the element that fires it, not the window.
   *
   * Nothing here runs while the panel is shut, and `destroy` cannot leave one
   * behind: `togglePanel(false)` is the only way out and it always unhooks.
   */
  private watchPanelAnchor(on: boolean): void {
    if (on) {
      if (this.onPanelReflow || !this.options.panelAnchored) return;
      const reflow = () => this.placePanel();
      this.onPanelReflow = reflow;
      window.addEventListener("scroll", reflow, true);
      window.addEventListener("resize", reflow);
      window.visualViewport?.addEventListener("resize", reflow);
      window.visualViewport?.addEventListener("scroll", reflow);
      return;
    }

    const reflow = this.onPanelReflow;
    if (!reflow) return;
    window.removeEventListener("scroll", reflow, true);
    window.removeEventListener("resize", reflow);
    window.visualViewport?.removeEventListener("resize", reflow);
    window.visualViewport?.removeEventListener("scroll", reflow);
    this.onPanelReflow = null;
  }

  /**
   * Fill a control with its symbol.
   *
   * The label fallback is not decoration. `setIcon` with a name this Obsidian
   * build does not know leaves the element empty, and an empty button is a
   * control nobody can use — so an icon that did not render becomes its word
   * instead, and the button grows to hold it rather than sitting there blank.
   */
  private paint(el: HTMLButtonElement, label: string, icon: string, title?: string): void {
    if (title) {
      el.setAttribute("title", title);
      el.setAttribute("aria-label", title);
    }
    const badge = el.querySelector(".ytfree-btn-badge");
    el.empty();
    el.removeClass("ytfree-btn-text");
    setIcon(el, icon);
    if (!el.firstElementChild) {
      el.setText(label);
      el.addClass("ytfree-btn-text");
    }
    if (badge) el.appendChild(badge);
  }

  // ----------------------------------------------------------- Smart Speed

  /**
   * Keep the pitch where it belongs, on both engines.
   *
   * `preservesPitch` is the standard; iOS Safari has only ever had the
   * `webkit`-prefixed one, and it is the platform where a 3× pause without it
   * is most obviously wrong. Re-applied after every source swap, because the
   * element resets it along with everything else on `load()`.
   */
  private preservePitch(): void {
    const el = this.video as HTMLVideoElement & { webkitPreservesPitch?: boolean };
    el.preservesPitch = true;
    el.webkitPreservesPitch = true;
  }

  /**
   * The engine runs on `requestAnimationFrame`, not on `timeupdate`.
   *
   * `timeupdate` fires about four times a second, and a quarter of a second at
   * 1× is a quarter of a second of pause played at speech rate on the way in
   * and a clipped syllable on the way out. A frame is 16 ms, which is under the
   * threshold where the rate change is audible as a seam. It only runs while
   * something is playing — a paused player costs nothing.
   */
  private trackSmartSpeed(): void {
    if (!this.options.smartSpeed) return;
    this.video.addEventListener("play", () => this.startSmartLoop());
    for (const event of ["pause", "ended"]) {
      this.video.addEventListener(event, () => this.stopSmartLoop());
    }

    // A hidden window gets no animation frames, so locking the phone or
    // switching apps freezes this engine wherever it happened to be. If that
    // was inside an instrumental, the 3× it had just applied would stay applied
    // for as long as the screen was off — audio still running, at chipmunk
    // speed, with nothing left awake to put it back. So hand the rate back
    // before the frames stop, and pick the loop up when the screen returns.
    this.onVisibility = () => {
      if (document.hidden) {
        this.stopSmartLoop();
        if (this.smartTouchedRate) this.applyRate(this.playbackRate);
      } else if (!this.video.paused && !this.destroyed) {
        this.startSmartLoop();
      }
    };
    document.addEventListener("visibilitychange", this.onVisibility);
  }

  // ----------------------------------------------------- Background pausing

  /**
   * A pause the system caused stays paused.
   *
   * Locking the phone or switching apps pauses the video, which is right — the
   * host has no background-audio session, so the sound stops either way. What
   * is wrong is what WebKit does on the way back: it replays its own pause in
   * reverse and starts the audio again, in a note the reader is no longer
   * looking at, with no tap anywhere in the story. So mark the pause as ours
   * the moment it arrives while the document is hidden, and undo the resume
   * that follows it.
   *
   * Ownership is the same idea as `pausedByTyping`, and the same rule applies:
   * the flag is only ever set for a pause this did not request, so a pause the
   * reader performed themselves is never claimed and a play they perform
   * themselves is never cancelled. `play()` clears both the flag and the guard
   * before it starts anything, which is what keeps a lock-screen Play — the one
   * play that legitimately arrives while hidden — from being undone.
   */
  private trackBackgroundPause(): void {
    this.video.addEventListener("pause", () => {
      if (document.hidden && !this.pausedByTyping) this.pausedWhileHidden = true;
    });

    this.video.addEventListener("play", () => {
      const unrequested =
        (document.hidden && this.pausedWhileHidden) || Date.now() < this.resumeGuardUntil;
      if (!unrequested) return;
      // One shot: whatever happens next is the reader's.
      this.pausedWhileHidden = false;
      this.resumeGuardUntil = 0;
      this.video.pause();
    });

    // The resume can land either just before the document goes visible or just
    // after it, so the guard covers both: the flag catches the early one, this
    // window the late one. A second and a half is far longer than the gap and
    // far shorter than a reader reaching for the screen.
    this.onBackgroundVisibility = () => {
      if (document.hidden || !this.pausedWhileHidden) return;
      this.pausedWhileHidden = false;
      this.resumeGuardUntil = Date.now() + 1500;
    };
    document.addEventListener("visibilitychange", this.onBackgroundVisibility);
  }

  /**
   * Leaving fullscreen, leaving Obsidian and locking the phone do not stop the
   * video (Isaiah, 2026-11-04).
   *
   * iOS pauses a playing `<video>` at each of those moments on its own. This
   * notices a pause that lands within a second of one of them, either side,
   * and presses Play again. A pause the reader asked for — our Play button, the
   * player's own `pause()`, the lock screen's Pause — marks itself first and
   * is left alone; see `shouldResumeSystemPause`.
   *
   * Whether WebKit lets a play through while Obsidian is in the background is
   * the open question (`docs/spikes/lock-audio`). If it refuses, the pause stands
   * exactly as before and the background guard's flag is put back, so the
   * reader is no worse off: the lock screen's Play still works.
   */
  private keepPlayingThroughSystemPauses(): void {
    let hiddenAt = 0;
    let fullscreenEndAt = 0;
    const el = this.video as HTMLVideoElement & {
      webkitDisplayingFullscreen?: boolean;
      webkitPresentationMode?: string;
      webkitExitFullscreen?: () => void;
      webkitSetPresentationMode?: (mode: string) => void;
    };
    let wasFullscreen = false;
    // Set while the player is leaving the phone's fullscreen because the app
    // went to the background (Isaiah, 2026-11-25); see `leaveFullscreenForBackground`.
    let leavingForBackground = false;
    let leaveTimer: number | null = null;
    // Fullscreen (any kind) when the app hid: the lock's pause may come late
    // (`LATE_LOCK_PAUSE_MS`), and a refused resume gets one more try.
    let fullscreenAtHide = false;
    // When the window last lost focus: on a phone, the first sign the app is
    // leaving. iOS pauses the video 0.2-0.35 s before the page hears it is
    // hidden (Isaiah's log, 2026-12-06), so waiting for `visibilitychange`
    // is the whole of the stutter.
    let blurAt = 0;
    let settling = false;
    let retried = false;
    const lateMs = (cause: "background" | "fullscreen"): number =>
      cause === "background" && fullscreenAtHide ? LATE_LOCK_PAUSE_MS : 0;

    const consider = (cause: "background" | "fullscreen", causeAt: number): void => {
      if (this.destroyed || this.lastPauseAnswered || !this.video.paused) return;
      const resume = shouldResumeSystemPause({
        pauseAt: this.lastPauseAt,
        readerPauseAt: this.readerPauseAt,
        pausedByTyping: this.pausedByTyping,
        causeAt,
        ended: this.video.ended,
        lateMs: lateMs(cause),
      });
      if (!resume) return;
      // One answer per pause, so the phone and this never take turns.
      this.lastPauseAnswered = true;
      const claimedByGuard = this.pausedWhileHidden;
      this.pausedWhileHidden = false;
      this.resumeGuardUntil = 0;
      this.options.debug?.(`keep playing: resuming after a ${cause} pause`, {
        hidden: document.hidden,
        gap: this.lastPauseAt - causeAt,
      });
      this.video.play().then(
        () => this.options.debug?.(`keep playing: ${cause} resume played`),
        (err: unknown) => {
          // Refused: leave things as the background guard would have had them.
          this.pausedWhileHidden = claimedByGuard;
          this.options.debug?.(`keep playing: ${cause} resume refused`, String(err));
          if (cause === "background" && activeDocument.hidden && !retried) {
            // Once more, a second later: right after fullscreen closes, the
            // player can still be settling when the first try lands.
            retried = true;
            const pauseAt = this.lastPauseAt;
            window.setTimeout(() => {
              if (this.destroyed || !this.video.paused || this.lastPauseAt !== pauseAt) return;
              if (this.readerPauseAt > pauseAt) return;
              this.options.debug?.("keep playing: trying the resume again");
              this.video.play().then(
                () => this.options.debug?.("keep playing: second resume played"),
                (again: unknown) => {
                  this.options.debug?.("keep playing: second resume refused", String(again));
                  if (activeDocument.hidden) this.holdBackgroundSession();
                },
              );
            }, 1000);
            return;
          }
          // Not playing, but the lock screen's Play can still pick it up.
          if (activeDocument.hidden) this.holdBackgroundSession();
        },
      );
    };

    const doc = activeDocument as Document & { webkitFullscreenElement?: Element | null };
    const nativeFullscreen = (): boolean =>
      Boolean(el.webkitDisplayingFullscreen) ||
      el.webkitPresentationMode === "fullscreen" ||
      doc.fullscreenElement === this.video ||
      doc.webkitFullscreenElement === this.video;

    // Inline, a video keeps playing behind the lock screen; in the phone's own
    // fullscreen player iOS pauses it and our `play()` does not stick. So go
    // inline first, then resume (`shouldLeaveFullscreenForBackground`).
    const leaveFullscreenForBackground = (): boolean => {
      if (!Platform.isMobile || leavingForBackground) return leavingForBackground;
      const systemPaused =
        this.video.paused &&
        !this.lastPauseAnswered &&
        shouldResumeSystemPause({
          pauseAt: this.lastPauseAt,
          readerPauseAt: this.readerPauseAt,
          pausedByTyping: this.pausedByTyping,
          causeAt: hiddenAt,
          ended: this.video.ended,
          lateMs: lateMs("background"),
        });
      const leave = shouldLeaveFullscreenForBackground({
        nativeFullscreen: nativeFullscreen(),
        playing: !this.video.paused,
        systemPaused,
      });
      if (!leave) return false;
      leavingForBackground = true;
      this.options.debug?.("keep playing: app hidden in fullscreen, leaving fullscreen", {
        paused: this.video.paused,
      });
      try {
        if (doc.fullscreenElement === this.video) void doc.exitFullscreen().catch(() => undefined);
        else if (typeof el.webkitExitFullscreen === "function") el.webkitExitFullscreen();
        else el.webkitSetPresentationMode?.("inline");
      } catch (err) {
        this.options.debug?.("keep playing: leaving fullscreen refused", String(err));
      }
      // `webkitendfullscreen` may not arrive while the app is hidden; don't
      // count on it to finish the job.
      if (leaveTimer !== null) window.clearTimeout(leaveTimer);
      leaveTimer = window.setTimeout(() => {
        leaveTimer = null;
        if (leavingForBackground) resumeAfterLeaving();
      }, 600);
      return true;
    };

    // Out of fullscreen for the background: play again if the phone paused it.
    // The pause may have landed a while before fullscreen closed, so it is
    // judged against the moment the app went hidden, not the moment it closed.
    const resumeAfterLeaving = (): void => {
      if (leaveTimer !== null) {
        window.clearTimeout(leaveTimer);
        leaveTimer = null;
      }
      if (settling) return;
      // Fullscreen closing pauses the video once more a few hundred ms later
      // (Isaiah's log, 2026-12-06: resumed, paused 210 ms later, resumed).
      // Wait that out, still "leaving", so the pause is swallowed and there is
      // one gap instead of two.
      settling = true;
      window.setTimeout(() => {
        settling = false;
        leavingForBackground = false;
        if (this.destroyed) return;
        settled();
      }, FULLSCREEN_SETTLE_MS);
    };
    const settled = (): void => {
      this.options.debug?.("keep playing: left fullscreen for the background", {
        paused: this.video.paused,
        stillFullscreen: nativeFullscreen(),
        hidden: document.hidden,
      });
      if (!this.video.paused) return;
      // A resume tried while fullscreen was still up does not count.
      this.lastPauseAnswered = false;
      consider("background", hiddenAt);
    };

    this.video.addEventListener("pause", () => {
      this.lastPauseAt = Date.now();
      this.lastPauseAnswered = false;
      if (activeDocument.hidden || this.lastPauseAt - hiddenAt < 5000) {
        this.options.debug?.("keep playing: pause", {
          hidden: activeDocument.hidden,
          sinceHide: hiddenAt ? this.lastPauseAt - hiddenAt : -1,
          fullscreen: nativeFullscreen(),
          fullscreenAtHide,
          reader: this.lastPauseAt - this.readerPauseAt <= 400,
          ended: this.video.ended,
        });
      }
      // Still visible, but the app is on its way out: resume now rather than
      // when the page hears it is hidden. Inline only; the phone's own
      // fullscreen player has its own Pause button and its own path.
      if (!activeDocument.hidden && Platform.isMobile && !nativeFullscreen()) {
        const sinceBlur = blurAt > 0 ? this.lastPauseAt - blurAt : -1;
        const leaving = sinceBlur >= 0 && sinceBlur <= LEAVING_PAUSE_MS;
        this.options.debug?.("keep playing: pause while visible", {
          sinceBlur,
          focus: activeDocument.hasFocus(),
          leaving,
          reader: this.lastPauseAt - this.readerPauseAt <= 400,
          ended: this.video.ended,
        });
        if (leaving) consider("background", this.lastPauseAt);
      }
      // Paused while hidden and still in fullscreen: leave it, and the resume
      // happens once it has closed.
      if (document.hidden && leaveFullscreenForBackground()) return;
      if (document.hidden) consider("background", hiddenAt);
      consider("fullscreen", fullscreenEndAt);
      // Still paused after all that, and in the background: the reader paused
      // from the lock screen or their AirPods. Keep the session for their Play.
      if (document.hidden && !this.lastPauseAnswered && !this.video.ended) this.holdBackgroundSession();
    });
    this.video.addEventListener("play", () => {
      this.heldInBackground = false;
      if (silencePlaying()) stopSilence();
    });
    this.video.addEventListener("ended", () => {
      this.heldInBackground = false;
      if (silenceFor === this.nowPlayingKey) stopSilence();
    });

    this.onKeepPlayingBlur = () => {
      blurAt = Date.now();
      this.options.debug?.("keep playing: window blur", { paused: this.video.paused });
    };
    if (Platform.isMobile) activeWindow.addEventListener("blur", this.onKeepPlayingBlur);

    this.onKeepPlayingVisibility = () => {
      if (!document.hidden) {
        // Back in the app: it is awake on its own, so the hold has no job.
        // (Playing silence while visible made the lock-screen card read
        // "playing" for a paused video; Isaiah, 2026-12-06.)
        fullscreenAtHide = false;
        // The sound ran on in the twin: the picture catches up to it. That
        // play is ours, so the background guard has no claim on it.
        if (this.twin?.playing) {
          this.pausedWhileHidden = false;
          this.resumeGuardUntil = 0;
          this.twin.catchUpVideo();
        }
        if (silencePlaying() && (silenceFor === null || silenceFor === this.nowPlayingKey)) stopSilence();
        return;
      }
      hiddenAt = Date.now();
      retried = false;
      fullscreenAtHide = nativeFullscreen() || this.immersive;
      this.options.debug?.("keep playing: app hidden", {
        paused: this.video.paused,
        ended: this.video.ended,
        fullscreen: nativeFullscreen(),
        immersive: this.immersive,
        readyState: this.video.readyState,
        hls: this.hls ? "hls.js" : this.nativeHls ? "native" : "file",
        owner: nowPlayingOwner === this.nowPlayingKey,
        silence: silencePlaying(),
      });
      // YouTube's player was playing: its video is in another frame we can't
      // touch, so all we can do is keep the app's audio session open while
      // the hosted page resumes it (GitHub #25, a test; see youtube-player-log.txt).
      if (this.ytEmbed && this.ytLast?.playing && Platform.isMobile) {
        this.options.debug?.("youtube player: app hidden while playing, holding the session");
        startSilence(this.nowPlayingKey, this.options.debug);
        return;
      }
      if (leaveFullscreenForBackground()) return;
      consider("background", hiddenAt);
    };
    document.addEventListener("visibilitychange", this.onKeepPlayingVisibility);

    // Three spellings of "fullscreen ended": the iPhone's own player, Safari's
    // presentation mode, and the standard API on iPad and desktop.
    const ended = (): void => {
      wasFullscreen = false;
      fullscreenEndAt = Date.now();
      if (leavingForBackground) {
        resumeAfterLeaving();
        return;
      }
      consider("fullscreen", fullscreenEndAt);
    };
    this.video.addEventListener("webkitendfullscreen", ended);
    this.video.addEventListener("webkitbeginfullscreen", () => (wasFullscreen = true));
    this.video.addEventListener("webkitpresentationmodechanged", () => {
      const now = el.webkitPresentationMode === "fullscreen";
      if (wasFullscreen && !now) ended();
      else if (now) wasFullscreen = true;
    });
    this.fullscreenEndListener = () => {
      const now = document.fullscreenElement === this.video;
      if (wasFullscreen && !now && !el.webkitDisplayingFullscreen) ended();
      if (now) wasFullscreen = true;
    };
    document.addEventListener("fullscreenchange", this.fullscreenEndListener);
  }

  /**
   * A video paused in the background (lock screen, AirPods) stays the lock
   * screen's video for the Now playing button.
   *
   * No silent loop any more (Isaiah, 2026-12-06): it kept Obsidian awake for
   * a much later Play, but iOS then showed the card as playing, its clock
   * running, for a paused video. He chose an accurate card; the cost is that
   * iOS suspends Obsidian a little while after the sound stops, and a Play
   * after that finds nothing.
   */
  private holdBackgroundSession(): void {
    if (!Platform.isMobile || nowPlayingOwner !== this.nowPlayingKey) return;
    this.heldInBackground = true;
    this.options.debug?.("background hold: paused while hidden (no silent loop)");
    if (navigator.mediaSession) navigator.mediaSession.playbackState = "paused";
  }

  private stopAudioTestLog(): void {
    if (!this.onKeepPlayingAudioTest) return;
    activeDocument.removeEventListener("visibilitychange", this.onKeepPlayingAudioTest);
    this.onKeepPlayingAudioTest = null;
  }

  /**
   * Developer test (Debug log on, command palette): play this video's sound
   * from an `<audio>` element instead of the video, so leaving the app or
   * locking shows whether an audio element plays through without the hiccup
   * the video has (Isaiah, 2026-12-06). Run again to stop; the video is left
   * at the audio's time. Needs a stream an `<audio>` can open: not hls.js.
   */
  toggleAudioOnlyTest(): string {
    const running = this.audioTest;
    if (running) {
      const at = running.currentTime;
      running.pause();
      running.removeAttribute("src");
      running.load();
      this.audioTest = null;
      this.stopAudioTestLog();
      if (at > 0) this.video.currentTime = at;
      this.options.debug?.("keep playing: audio test stopped", { at: Math.round(at) });
      return "Audio-only test stopped.";
    }
    const src = this.video.currentSrc;
    if (!src || src.startsWith("blob:")) return "Audio-only test: start the video first (and pick 360p if HD won't work).";
    const at = this.video.currentTime;
    this.readerPauseAt = Date.now();
    this.video.pause();
    const el = new Audio();
    el.preload = "auto";
    el.src = at > 0 ? `${src}#t=${at.toFixed(1)}` : src;
    this.audioTest = el;
    const log = (event: string): void =>
      this.options.debug?.(`keep playing: audio test ${event}`, {
        hidden: activeDocument.hidden,
        at: Math.round(el.currentTime * 10) / 10,
      });
    for (const event of ["playing", "pause", "waiting", "stalled", "error"]) {
      el.addEventListener(event, () => log(event));
    }
    el.addEventListener("loadedmetadata", () => {
      if (at > 0 && Math.abs(el.currentTime - at) > 1) el.currentTime = at;
    }, { once: true });
    this.onKeepPlayingAudioTest = () => log(activeDocument.hidden ? "app hidden" : "app visible");
    activeDocument.addEventListener("visibilitychange", this.onKeepPlayingAudioTest);
    void el.play().catch((err: unknown) => log(`refused ${String(err)}`));
    return "Audio-only test playing. Go to the home screen or lock, and listen for a hiccup. Run the command again to stop.";
  }

  /**
   * Is this the video on the lock-screen tile: playing, or paused from the
   * lock screen or AirPods and not played since? The Now playing button shows
   * for exactly this.
   */
  isNowPlaying(): boolean {
    if (this.destroyed || nowPlayingOwner !== this.nowPlayingKey || this.video.ended) return false;
    return !this.video.paused || this.heldInBackground || Boolean(this.twin?.playing);
  }

  private startSmartLoop(): void {
    if (this.smartRaf !== null || this.destroyed) return;
    this.lastFrameAt = 0;
    const tick = (now: number): void => {
      if (this.destroyed) return;
      this.smartRaf = window.requestAnimationFrame(tick);
      this.smartFrame(now);
    };
    this.smartRaf = window.requestAnimationFrame(tick);
  }

  private stopSmartLoop(): void {
    if (this.smartRaf === null) return;
    cancelAnimationFrame(this.smartRaf);
    this.smartRaf = null;
  }

  /**
   * One frame: decide the rate, apply it if it changed, and count what the
   * change bought.
   *
   * The early return is the acceptance criterion "toggle off → the engine never
   * touches `playbackRate`", spelled out in the one place it could be violated.
   */
  private smartFrame(now: number): void {
    if (!this.smartOn || this.activeWindows.length === 0) return;
    // A seek already in flight is a decision in progress — the reader's, or the
    // one this made last frame. Landing a second one on top of it is how a jump
    // turns into a stutter.
    if (this.video.seeking) {
      this.lastFrameAt = now;
      return;
    }

    const base = this.playbackRate;
    const at = this.video.currentTime;
    const move = moveFor(
      at,
      this.activeWindows,
      base,
      this.options.smartSpeed?.silenceRate ?? base,
    );

    if (move.kind === "skip" && this.canSeekTo(move.to)) {
      // The rate goes back first: a seek out of a window the player was already
      // speeding through must not land at 3× on the far side of it.
      this.applyRate(base);
      this.video.currentTime = move.to;
      this.lastFrameAt = now;
      const saved = secondsSkipped(move.to - at, base);
      if (saved > 0) {
        this.savedSeconds += saved;
        this.paintSavedTime();
      }
      return;
    }

    // Either an instrumental, or a skip this player cannot honour because the
    // target is not buffered. Only the first of those plays fast: a `skip` move
    // carries the *base* rate precisely so that a vetoed jump degrades into
    // doing nothing rather than into audible speed-up. 022's rule — when
    // playback is not confident enough to seek, it fails silent.
    const rate = move.rate;
    this.applyRate(rate);

    const elapsed = this.lastFrameAt ? (now - this.lastFrameAt) / 1000 : 0;
    this.lastFrameAt = now;
    if (elapsed > 0 && elapsed <= MAX_FRAME_SECONDS) {
      const saved = secondsSaved(elapsed, base, rate);
      if (saved > 0) {
        this.savedSeconds += saved;
        this.paintSavedTime();
      }
    }
  }

  private applyRate(rate: number): void {
    if (Math.abs(this.video.playbackRate - rate) <= 0.001) return;
    this.video.playbackRate = rate;
    this.smartTouchedRate = true;
  }

  /**
   * Is there data at `target`, or would jumping there stall?
   *
   * The whole point of a skip is that it is inaudible, and a seek past the end
   * of the buffer is a spinner — worse than the pause it removed. `buffered` is
   * the only thing that answers this cheaply, and it is answered honestly for a
   * direct stream, a local file and an HLS media source alike.
   *
   * Half a second of headroom past the target, so a jump does not land on the
   * very edge of what has arrived and stall on the next frame instead.
   */
  private canSeekTo(target: number): boolean {
    const ranges = this.video.buffered;
    for (let i = 0; i < ranges.length; i++) {
      if (target >= ranges.start(i) && target + 0.5 <= ranges.end(i)) return true;
      // The tail of the video is a legitimate landing place even with less than
      // half a second of it left.
      if (target >= ranges.start(i) && ranges.end(i) >= this.video.duration - 0.05) {
        return target <= ranges.end(i);
      }
    }
    return false;
  }

  /**
   * Hand the player a silence map. Safe to call repeatedly — the ffmpeg
   * producer calls it every time a batch of windows lands, mid-playback, and
   * replacing the windows under a running loop is a one-frame change of mind.
   */
  setSilenceWindows(windows: PlaybackWindow[], source: SilenceSource): void {
    if (this.destroyed) return;
    this.silenceWindows = windows;
    this.silenceSource = source;
    this.smartReason = null;
    this.refreshWindows();
  }

  /**
   * There is no map for this video and there is not going to be one — no
   * captions, and no ffmpeg to fall back on. The toggle dims and says why; it
   * does not disappear, and it does not change size.
   */
  setSmartSpeedUnavailable(reason: string): void {
    if (this.destroyed) return;
    this.silenceWindows = [];
    this.activeWindows = [];
    this.silenceSource = null;
    this.smartReason = reason;
    this.paintSmart();
  }

  /** The user moved the minimum-silence slider. No refetch — just re-filter. */
  setSilenceSettings(minGap: number, silenceRate: number): void {
    if (!this.options.smartSpeed) return;
    this.options.smartSpeed.minGap = minGap;
    this.options.smartSpeed.silenceRate = silenceRate;
    this.refreshWindows();
  }

  private refreshWindows(): void {
    const minGap = this.options.smartSpeed?.minGap ?? 0;
    this.activeWindows = compressibleWindows(this.silenceWindows, minGap);
    this.paintSmart();
  }

  /** Flip the engine. Turning it off puts the rate back where the user had it. */
  setSmartSpeed(on: boolean): void {
    if (this.smartOn === on) return;
    this.smartOn = on;
    if (!on && this.smartTouchedRate) {
      // Undoing our own change, not touching a rate we never moved.
      this.video.playbackRate = this.playbackRate;
    }
    this.paintSmart();
  }

  get isSmartSpeedOn(): boolean {
    return this.smartOn;
  }

  /**
   * Smart Speed's three states — on, off, and nothing-to-compress — across the
   * switch that sets it and the pop-out icon that reports it. Colour, wording
   * and disabled-ness only; no box anywhere changes size.
   */
  private paintSmart(): void {
    const usable = this.activeWindows.length > 0;
    // The switch in the pop-out is the control; the pop-out's own button is the
    // indicator. Both are painted here rather than by whoever was pressed, so
    // they cannot disagree with the engine or with each other.
    if (this.smartSwitch) {
      this.smartSwitch.toggleClass("is-on", this.smartOn);
      this.smartSwitch.setAttribute("aria-checked", String(this.smartOn));
      this.smartSwitch.disabled = !usable && this.smartReason !== null;
    }

    const source = this.silenceSource === "ffmpeg" ? "measured audio" : "caption timing";
    // Two sentences because there are now two behaviours, and which one you get
    // is the thing a reader wonders about when a video jumps.
    const speeds = this.activeWindows.some((window) => window.action === "speed");
    const title = !usable
      ? this.smartReason
        ? `Smart Speed unavailable — ${this.smartReason}`
        : "Smart Speed — looking for pauses…"
      : this.smartOn
        ? `Smart Speed on (${source}) — silence is skipped${
            speeds ? `, non-speech audio plays at ${this.options.smartSpeed?.silenceRate ?? 3}×` : ""
          }`
        : "Smart Speed off";

    this.smartSwitch?.setAttribute("title", title);
    this.smartSwitch?.setAttribute("aria-label", title);

    const el = this.panelBtn;
    if (el) {
      // Purple while Smart Speed is running, and nothing while it is not. It is
      // the one thing in the pop-out that changes what you hear, so it is the
      // one thing the closed menu has to be able to say.
      el.toggleClass("is-smart", this.smartOn && usable);
      const label = `This video's settings — ${title}`;
      el.setAttribute("title", label);
      el.setAttribute("aria-label", label);
    }
    this.paintSavedTime();
  }

  /**
   * `−1:20` beside the pop-out's Smart Speed label. Blank below a second,
   * because a readout that starts at "−0:00" reads as broken rather than as new.
   */
  private paintSavedTime(): void {
    if (!this.smartBadge) return;
    const text = this.savedSeconds >= 1 ? `−${formatTimestamp(this.savedSeconds)}` : "";
    if (this.smartBadge.textContent !== text) this.smartBadge.setText(text);
  }

  /**
   * Run something that needs actual media, resolving the stream first if it has
   * not been fetched yet.
   *
   * Mobile mounts the player without resolving anything, so before the poster
   * was tapped every control acting on the `<video>` was acting on an empty
   * element: Play did nothing, PiP had no picture. They all come through here
   * now, so the first tap on any of them is the tap that starts the video.
   *
   * `primeForGesture` has to happen synchronously, inside the tap, or iOS will
   * refuse to play once the resolve returns — and only when there is nothing
   * loaded, since `load()` on a playing element would restart it.
   */
  private async withMedia(run: () => void | Promise<void>): Promise<void> {
    const ensure = this.options.ensureLoaded;
    if (ensure && this.video.readyState === 0) {
      this.primeForGesture();
      this.loading ??= ensure().finally(() => {
        this.loading = null;
        this.paintFullscreen();
      });
      this.paintFullscreen();
      try {
        await this.loading;
      } catch {
        return; // The failure is already on screen as the fallback panel.
      }
    }
    await run();
  }

  /** Reflect collapsed state in the button that toggles it. */
  setCollapsed(collapsed: boolean): void {
    if (!this.collapseBtn) return;
    this.paint(
      this.collapseBtn,
      collapsed ? "Show video" : "Collapse",
      collapsed ? "chevrons-down" : "chevrons-up",
      collapsed ? "Show the video again" : "Collapse the video",
    );
  }

  /**
   * Progress feedback on the Download button itself.
   *
   * Running, it is the percentage in place of the icon — inside the same square,
   * at a size "100%" fits in. Done, it is a tick: the button has nothing left to
   * do and a tick says so without needing to be read.
   */
  setDownloadState(state: "idle" | "running" | "done", percent?: number): void {
    const el = this.downloadBtn;
    if (!el) return;
    el.toggleClass("is-progress", state === "running");
    if (state === "running") {
      el.empty();
      el.setText(percent === undefined ? "…" : `${Math.round(percent)}%`);
      el.setAttribute("title", "Downloading…");
      el.setAttribute("aria-label", "Downloading…");
      el.disabled = true;
    } else if (state === "done") {
      this.paint(el, "Downloaded", "check", "Downloaded for offline");
      el.disabled = true;
    } else {
      this.paint(el, "Download", "download", "Download this video for offline");
      el.disabled = false;
    }
  }

  /** Say something for a few seconds, then go quiet again. */
  private flashStatus(message: string): void {
    this.onStatus(message);
    window.setTimeout(() => this.onStatus(null), 4000);
  }

  /**
   * Picture-in-Picture, on both engines.
   *
   * iOS implements none of the standard API on a `<video>` — no
   * `requestPictureInPicture`, no `document.pictureInPictureElement`. It has
   * WebKit's presentation-mode API instead, which does the same job.
   */
  private async togglePip(): Promise<void> {
    const el = this.video as HTMLVideoElement & {
      webkitSetPresentationMode?: (mode: string) => void;
      webkitSupportsPresentationMode?: (mode: string) => boolean;
      webkitPresentationMode?: string;
    };
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
        return;
      }
      if (typeof this.video.requestPictureInPicture === "function") {
        await this.video.requestPictureInPicture();
        return;
      }
    } catch {
      // Standard API present but refused — fall through to WebKit's.
    }

    if (el.webkitSupportsPresentationMode?.("picture-in-picture")) {
      el.webkitSetPresentationMode?.(
        el.webkitPresentationMode === "picture-in-picture" ? "inline" : "picture-in-picture",
      );
      return;
    }
    this.flashStatus("Picture-in-Picture is unavailable for this video.");
  }

  /**
   * Does this video own the Picture-in-Picture window right now?
   *
   * Both engines, for the same reason `togglePip` needs both: iOS implements
   * none of the standard API on a `<video>`, and answers with WebKit's
   * presentation mode instead. Asked at the moment a Preview sheet closes, to
   * decide whether closing it should also stop the video — see `src/preview.ts`.
   */
  inPictureInPicture(): boolean {
    if (document.pictureInPictureElement === this.video) return true;
    const el = this.video as HTMLVideoElement & { webkitPresentationMode?: string };
    return el.webkitPresentationMode === "picture-in-picture";
  }

  /**
   * Call `done` once this video has left Picture-in-Picture.
   *
   * The signal that a kept-alive preview is finished with. Both engines again,
   * and both are checked rather than trusted: `webkitpresentationmodechanged`
   * fires on the way *into* PiP and on the way into fullscreen as well, so the
   * mode is read back before anything is torn down.
   */
  onPictureInPictureEnd(done: () => void): void {
    const fire = (): void => {
      if (this.inPictureInPicture()) return;
      this.video.removeEventListener("leavepictureinpicture", fire);
      this.video.removeEventListener("webkitpresentationmodechanged", fire);
      done();
    };
    this.video.addEventListener("leavepictureinpicture", fire);
    this.video.addEventListener("webkitpresentationmodechanged", fire);
  }

  /**
   * The Fullscreen button, and the one control that must not go through
   * `withMedia` (038).
   *
   * `webkitEnterFullscreen` is honoured only inside the task that handled the
   * tap, so when there is media the call is made here with nothing in front of
   * it. When there is not — the stream is still resolving, or nobody has
   * started it — the press waits rather than going fullscreen late (GitHub #9):
   * the late path is the one that left the player mis-sized and broken. It
   * starts the resolve if nothing has, so the next press is the real thing.
   */
  private fullscreenPressed(): void {
    const el = this.video as HTMLVideoElement & { webkitSupportsFullscreen?: boolean };
    const decision = fullscreenPress({
      inFullscreen: this.immersive || Boolean(document.fullscreenElement),
      readyState: this.video.readyState,
      resolving: this.loading !== null,
    });
    this.options.debug?.("fullscreen: pressed", {
      decision,
      readyState: this.video.readyState,
      resolving: this.loading !== null,
      webkitSupportsFullscreen: el.webkitSupportsFullscreen ?? null,
      hasRequestFullscreen: typeof this.video.requestFullscreen === "function",
      immersive: this.immersive,
    });

    if (decision !== "wait") {
      void this.toggleFullscreen();
      return;
    }

    if (this.loading === null && this.video.readyState === 0) {
      void this.withMedia(() => undefined);
    }
    this.onStatus("Full screen is ready once the video has loaded");
    window.setTimeout(() => {
      if (!this.destroyed) this.onStatus(null);
    }, 3000);
  }

  /**
   * Dim the Fullscreen button while a press would only wait.
   *
   * Dimmed, not `disabled`: a disabled button swallows the tap, and the tap is
   * what starts the resolve and puts the "once it has loaded" line on screen.
   */
  private paintFullscreen(): void {
    const btn = this.fullscreenBtn;
    if (!btn || this.destroyed) return;
    const waiting =
      fullscreenPress({
        inFullscreen: this.immersive || Boolean(document.fullscreenElement),
        readyState: this.video.readyState,
        resolving: this.loading !== null,
      }) === "wait";
    btn.toggleClass("is-waiting", waiting);
    btn.setAttribute("aria-disabled", String(waiting));
  }

  /**
   * Fullscreen, on both engines.
   *
   * An iPhone has no element-level Fullscreen API at all — only the video's own
   * `webkitEnterFullscreen`, and that one refuses until there is loaded media
   * to show, which is why the fallback message says so rather than failing
   * silently.
   */
  private async toggleFullscreen(): Promise<void> {
    if (this.immersive || document.fullscreenElement) {
      await this.exitFullscreen();
      return;
    }
    await this.enterFullscreen();
  }

  /** Out of whichever kind of fullscreen this player is in. */
  async exitFullscreen(): Promise<void> {
    if (this.immersive) this.setImmersive(false);
    if (!document.fullscreenElement) return;
    try {
      await document.exitFullscreen();
    } catch {
      // Already gone, or refused. Either way there is nothing to say.
    }
  }

  /**
   * Go fullscreen — the whole screen, whatever the platform will give.
   *
   * The native APIs first, because a native fullscreen video is the better
   * thing: the OS scrubber, the OS rotation, the OS gestures. But an iPhone
   * refuses `webkitEnterFullscreen` when there is no user gesture behind the
   * call, and a phone being turned sideways is not a gesture — which is why
   * rotating did nothing at all before this. So the fallback is the plugin's
   * own: the player is taken out of the note and laid over the screen with CSS,
   * which needs no permission from anyone and cannot be refused.
   */
  async enterFullscreen(): Promise<void> {
    const el = this.video as HTMLVideoElement & {
      webkitEnterFullscreen?: () => void;
      webkitSupportsFullscreen?: boolean;
      webkitDisplayingFullscreen?: boolean;
      webkitPresentationMode?: string;
    };
    if (this.immersive || document.fullscreenElement) return;
    if (el.webkitPresentationMode === "fullscreen" || el.webkitDisplayingFullscreen) return;

    try {
      if (typeof this.video.requestFullscreen === "function") {
        await this.video.requestFullscreen();
        return;
      }
    } catch {
      // Fall through rather than dead-ending.
    }

    try {
      if (el.webkitSupportsFullscreen) {
        el.webkitEnterFullscreen?.();
        this.options.debug?.("fullscreen: called webkitEnterFullscreen", {
          readyState: this.video.readyState,
        });
        // It reports failure by doing nothing, so ask a frame later whether it
        // actually happened and cover the case where it did not.
        window.setTimeout(() => {
          if (this.destroyed) return;
          const native = el.webkitDisplayingFullscreen || el.webkitPresentationMode === "fullscreen";
          this.options.debug?.("fullscreen: 250ms later", {
            webkitDisplayingFullscreen: el.webkitDisplayingFullscreen ?? null,
            webkitPresentationMode: el.webkitPresentationMode ?? null,
          });
          if (native) return;
          this.substitute();
        }, 250);
        return;
      }
    } catch {
      // Media not loaded yet, or no gesture behind this call.
    }
    this.options.debug?.("fullscreen: no native path", {
      readyState: this.video.readyState,
      webkitSupportsFullscreen: el.webkitSupportsFullscreen ?? null,
      hasWebkitEnter: typeof el.webkitEnterFullscreen === "function",
    });
    this.substitute();
  }

  /**
   * The CSS fullscreen, entered where the phone's own was wanted (038).
   *
   * Landing here is reasonable; landing here without being told is not — the
   * two look different enough that the reader thinks the button is broken. The
   * message is only for the phone: on a desktop, where `requestFullscreen`
   * exists and works, this is never reached as a substitute.
   */
  private substitute(): void {
    this.setImmersive(true);
    const el = this.video as HTMLVideoElement & { webkitEnterFullscreen?: () => void };
    if (typeof el.webkitEnterFullscreen !== "function") return;
    this.onStatus("Full screen in the app — the phone's own needs the video playing first");
    window.setTimeout(() => {
      if (!this.destroyed) this.onStatus(null);
    }, 4000);
  }

  /**
   * The plugin's own fullscreen: the player, fixed over everything, and nothing
   * else on screen.
   *
   * A class on the wrapper, so the picture, the progress line and the control
   * bar all come with it and every control keeps working — which is more than
   * the native one offers on a phone, where our bar disappears behind Apple's.
   * The note underneath is left alone; the wrapper is out of the flow while
   * this is on and drops straight back into it when it goes.
   */
  setImmersive(on: boolean): void {
    if (this.destroyed || this.immersive === on) return;
    this.immersive = on;
    this.container.toggleClass("is-immersive", on);
    document.body.toggleClass("ytfree-immersive-open", on);
    if (!on) this.togglePanel(false);
  }

  get isImmersive(): boolean {
    return this.immersive;
  }

  /**
   * Load in two stages so playback starts in ~4s instead of ~28s.
   *
   * Stage 1 is the fast 360p resolve, awaited so the caller can report a real
   * failure. Stage 2 fetches the 1080p HLS manifest in the background and swaps
   * it in at the same playback position — deliberately not awaited.
   */
  async load(upgradeToHighQuality: boolean, waitForHd = false): Promise<void> {
    // A pick in the pop-out (this time or a rebuilt player's) beats the setting.
    if (this.wantHd === null) this.wantHd = upgradeToHighQuality;
    this.paintQualityChoice();
    if (this.wantHd && waitForHd && Hls.isSupported()) return this.loadHdFirst();
    const stream = await this.provider("fast", false);
    if (!stream.isHls) this.twinUrl = stream.url;
    // Where this video was left, if it was left anywhere. `attach` seeks once
    // the media reports metadata, so this costs nothing when it is 0 and does
    // not race a timestamp link tapped a moment later — that seek is registered
    // afterwards and therefore lands last. For HLS, hls.js also starts loading
    // here (#150); a seek before it has buffered enough to start replaces that
    // start position (its `onMediaSeeking`), so the link still wins.
    this.attach(stream, this.resumeSeconds(), false);
    // Read after the await: a pick made while 360p resolved counts.
    if (this.wantHd) {
      this.startUpgrade(stream.height);
    } else {
      this.setHd(this.sdState(stream.height));
    }
  }

  /**
   * Look up HD now if the video has played, otherwise on its first Play
   * (GitHub #66): opening a note costs no HD resolve, and the badge says "HD
   * on Play" meanwhile rather than "finding HD…". A newer pick (`gen`) or a
   * destroyed player cancels the wait.
   */
  private startUpgrade(height: number | undefined, gen = this.qualityGen): void {
    if (hdStartPhase(this.started) === "finding") {
      this.setHd({ phase: "finding", height });
      void this.upgrade(undefined, gen);
      return;
    }
    this.setHd({ phase: "on-play", height });
    // One waiting listener at most: a Quality toggle before Play replaces it.
    if (this.hdOnPlay) this.video.removeEventListener("play", this.hdOnPlay);
    const onPlay = (): void => {
      this.hdOnPlay = null;
      if (this.destroyed || this.local || this.upgraded || gen !== this.qualityGen || !this.wantHd) return;
      this.setHd({ phase: "finding", height: this.hdState.height });
      void this.upgrade(undefined, gen);
    };
    this.hdOnPlay = onPlay;
    this.video.addEventListener("play", onPlay, { once: true });
  }

  /** The HD lookup waiting for the first Play (GitHub #66), if one is. */
  private hdOnPlay: (() => void) | null = null;

  /** The badge for 360p by choice: the setting's, or this video's pick. */
  private sdState(height?: number): HdState {
    return this.qualityPicked
      ? { phase: "off", height, reason: "360p, chosen for this video. Change it in the ⋯ pop-out." }
      : { phase: "off", height };
  }

  /**
   * HD or 360p for this video only (the pop-out's Quality row). Never writes
   * a setting. Before anything is attached the pick is only remembered: the
   * load in flight reads it once its first resolve is back.
   */
  setQuality(hd: boolean): void {
    if (this.destroyed || this.local || hd === this.wantHd) return;
    this.qualityPicked = true;
    this.wantHd = hd;
    const gen = ++this.qualityGen;
    this.paintQualityChoice();
    this.options.quick?.onQuality?.(hd);
    // "Start in HD" is waiting: 360p ends the wait now.
    if (!hd) this.onPick?.();
    if (!this.sourced) return;
    if (hd) {
      if (this.upgraded) return;
      this.startUpgrade(this.hdState.height, gen);
    } else {
      void this.downgrade(gen);
    }
  }

  /** 360p in place of HD, at the same second and play state. */
  private async downgrade(gen: number): Promise<void> {
    if (!this.upgraded) {
      // 360p already plays; only an HD lookup may be in flight, and `gen`
      // has already told it to stand down. A client's manifest through hls.js
      // (desktop, #166) climbs by itself, so it is held at 360p.
      if (this.hls) this.capRungs(this.hls);
      this.setHd(this.sdState(this.hdState.height));
      return;
    }
    this.onStatus("Switching to 360p…");
    let stream: ResolvedStream;
    try {
      stream = await this.provider("fast", false);
    } catch (err) {
      if (gen !== this.qualityGen || this.destroyed) return;
      this.onStatus(`Could not switch to 360p: ${hdReason(err)}`);
      window.setTimeout(() => {
        if (!this.destroyed) this.onStatus(null);
      }, 6000);
      return;
    }
    if (gen !== this.qualityGen || this.destroyed || this.local || this.recovering) return;
    this.onStatus(null);
    const resumeAt = this.video.currentTime;
    const wasPlaying = !this.video.paused && !this.video.ended;
    this.upgraded = false;
    this.setHd(this.sdState(stream.height));
    this.attach(stream, resumeAt, wasPlaying);
  }

  /**
   * Hand the video to YouTube's own player and take it back where the reader
   * left off. Not a quality pick: the row goes back to what it said.
   */
  private async openYouTubePlayer(
    open: NonNullable<QuickPanelOptions["youtubePlayer"]>,
    fallback: boolean,
    at = this.video.currentTime,
    play = true,
  ): Promise<boolean> {
    if (this.ytEmbed || this.ytOpening) return !!this.ytEmbed;
    this.ytOpening = true;
    // The Quality pick is a tap: unlock the silent hold for the background test.
    primeSilence();
    this.setPendingPlay(false);
    this.twin?.pause();
    this.video.pause();
    this.togglePanel(false);
    try {
      const embed = await open(this.stage, at, this.playbackRate, (st) => this.onYouTubeStatus(st), play, (code) =>
        this.onYouTubeError(code),
      );
      if (this.destroyed) {
        embed.close();
        return false;
      }
      this.ytEmbed = embed;
      this.ytFallback = fallback;
      this.ytLast = null;
      this.container.addClass("is-youtube");
      this.paintYouTubeToggle();
      return true;
    } catch {
      return false;
    } finally {
      this.ytOpening = false;
      this.paintQualityChoice();
      this.paintYouTubeToggle();
    }
  }

  /**
   * The YouTube button, from ours: YouTube's player at this second, started
   * only if ours was playing (or a Play was pending).
   */
  private async enterYouTubePlayer(open: NonNullable<QuickPanelOptions["youtubePlayer"]>): Promise<void> {
    const playing = this.pendingPlay || (!this.video.paused && !this.video.ended);
    const at = this.video.currentTime > 0 ? this.video.currentTime : this.resumeSeconds();
    if (this.ytParked) {
      this.unparkYouTubePlayer(this.ytParked, at, playing);
      return;
    }
    await this.openYouTubePlayer(open, false, at, playing);
  }

  /** The parked frame back over the picture, at ours's second, in ours's state. */
  private unparkYouTubePlayer(embed: YouTubeEmbedHandle, at: number, playing: boolean): void {
    this.ytParked = null;
    this.setPendingPlay(false);
    this.twin?.pause();
    this.video.pause();
    this.togglePanel(false);
    if (Math.abs(embed.time() - at) > 1) embed.seek(at);
    if (playing) embed.play();
    embed.setParked(false);
    this.ytEmbed = embed;
    this.ytFallback = false;
    this.ytLast = null;
    this.container.addClass("is-youtube");
    this.paintQualityChoice();
    this.paintYouTubeToggle();
  }

  /**
   * The YouTube button, from YouTube's player: ours at YouTube's second,
   * playing if YouTube's was. The tap is in our page, so ours may start.
   */
  private leaveYouTubePlayer(): void {
    const playing = this.ytLast?.playing ?? false;
    const at = this.closeYouTubePlayer(true);
    if (!playing || this.destroyed) return;
    void this.withMedia(() => {
      if (at > 0 && Math.abs(this.video.currentTime - at) > 1) this.video.currentTime = at;
      this.play();
    });
  }

  /**
   * Offer the YouTube button or not: a desktop learns whether yt-dlp is there
   * after the player is built. Off, it still shows as the way back from the
   * fallback tier.
   */
  setYouTubeToggle(on: boolean): void {
    this.ytToggle?.toggleClass("is-fallback-only", !on);
    this.paintYouTubeToggle();
  }

  /** The YouTube button says which player tapping it goes to. */
  private paintYouTubeToggle(): void {
    const el = this.ytToggle;
    if (!el) return;
    const on = !!this.ytEmbed;
    const title = !on
      ? "Switch to YouTube's player (HD)"
      : this.ytFallback
        ? "Close YouTube's player and try our stream again"
        : "Back to our player";
    this.paint(el, "HD", HD_ICON, title);
    el.toggleClass("is-active", on);
    el.setAttr("aria-pressed", on ? "true" : "false");
    const sw = this.ytSwitch;
    if (sw) {
      sw.setAttribute("aria-checked", String(on));
      sw.toggleClass("is-on", on);
      // Offered only where the bar would have offered it: off, YouTube's
      // player is the fallback tier alone and its way back is on the bar.
      sw.parentElement?.toggleClass("is-hidden", el.hasClass("is-fallback-only"));
    }
  }

  /**
   * The last playback tier (#43): YouTube's player in place of ours, at the
   * second the reader is at. False when this player has no YouTube player to
   * offer, or YouTube has just refused that one here too; the caller shows its
   * error as before.
   */
  async handToYouTube(why = "stream tiers failed"): Promise<boolean> {
    streamLog(`handing to YouTube's player: ${why}`);
    const open = this.options.quick?.youtubePlayer;
    if (!open || this.destroyed) return false;
    if (botCheck.embedBlocked()) {
      streamLog("YouTube's player is bot-checked here too: not opened");
      return false;
    }
    const at = this.video.currentTime > 0 ? this.video.currentTime : this.resumeSeconds();
    const ok = await this.openYouTubePlayer(open, true, at);
    if (ok) {
      recordPlayer("YouTube's player", null);
      this.onStatus(null);
    }
    return ok;
  }

  /**
   * YouTube's player, standing in for ours during a bot-check pause, refused
   * the video as well: take it down and say so, instead of leaving YouTube's
   * sign-in screen over the picture. Outside a pause the same code can mean the
   * owner blocks embedding, and a player the reader picked stays up.
   */
  private onYouTubeError(code: string | number): void {
    if (this.destroyed || !this.ytEmbed || !this.ytFallback) return;
    if (!isRefusalCode(code) || !botCheck.isPaused()) return;
    botCheck.embedRefused();
    streamLog(`YouTube's player refused too (${code}) during a bot-check pause`);
    this.showBlocked(this.closeYouTubePlayer());
  }

  /** The bot-check card, when there is nothing here that can play the video. */
  private showBlocked(at: number): void {
    recordPlaybackError("Bot check: our stream and YouTube's player both refused");
    if (this.onBlocked) {
      this.onStatus(null);
      this.onBlocked(at);
    } else this.onStatus(botCheck.blockedMessage());
  }

  /** Progress and watch time while YouTube's player has the video. */
  private onYouTubeStatus(st: { time: number; duration: number; playing: boolean }): void {
    if (this.destroyed || !this.ytEmbed) return;
    const now = Date.now();
    if (st.playing) this.started = true;
    if (st.duration > 0) this.ytDuration = st.duration;
    // Watch time is real time between two reports that both said playing.
    if (this.ytLast?.playing && st.playing) this.playedMs += Math.min(now - this.ytLast.at, 5000);
    const wasPlaying = this.ytLast?.playing ?? false;
    this.ytLast = { at: now, playing: st.playing };
    const due = now - this.lastProgressAt >= PROGRESS_INTERVAL_MS || wasPlaying !== st.playing;
    if (!due || !this.started) return;
    this.lastProgressAt = now;
    if (this.playedMs >= 1000) {
      const whole = Math.floor(this.playedMs / 1000);
      this.playedMs -= whole * 1000;
      this.options.onWatchTime?.(whole);
    }
    if (st.time > 0) this.options.onProgress?.(st.time, st.duration);
  }

  /** "Try our stream again": close YouTube's player and resolve from the top. */
  private async retryOurStream(): Promise<void> {
    const at = this.ytEmbed?.time() ?? 0;
    // Playing or paused, as YouTube's player was (one tap, same state).
    const playing = this.ytLast?.playing ?? true;
    this.closeYouTubePlayer();
    this.options.quick?.forgetStreamFailures?.();
    this.recoveries = 0;
    this.onStatus("Trying our stream again…");
    // The reader's own press: a bot-check pause lets it through like a Play.
    botCheck.requestRetry();
    try {
      const stream = await this.provider("fast", true, false, true);
      if (this.destroyed) return;
      this.upgraded = false;
      this.attach(stream, at, playing);
      this.setHd(this.sdState(stream.height));
      this.onStatus(null);
    } catch (err) {
      if (needsYouTubePlayer(err) && (await this.handToYouTube(`retry: ${(err as Error).name}`))) return;
      if (needsYouTubePlayer(err) && botCheck.embedBlocked()) return this.showBlocked(at);
      recordPlaybackError(`Could not play this video: ${(err as Error).message}`);
      this.onStatus(`Could not play this video: ${(err as Error).message}`);
    }
  }

  /**
   * Back to our player, paused where YouTube's got to; answers that second.
   * `park` keeps YouTube's frame loaded and hidden (see `ytParked`); the
   * fallback tier's frame is always torn down, since ours is being retried.
   */
  private closeYouTubePlayer(park = false): number {
    const embed = this.ytEmbed;
    if (!embed) return 0;
    const parking = park && !this.ytFallback;
    this.ytEmbed = null;
    this.ytFallback = false;
    this.ytLast = null;
    this.container.removeClass("is-youtube");
    if (silencePlaying()) stopSilence();
    let at: number;
    if (parking) {
      at = embed.time();
      embed.pause();
      embed.setParked(true);
      this.ytParked = embed;
    } else {
      at = embed.close();
    }
    if (!this.destroyed && at > 0) this.video.currentTime = at;
    this.paintQualityChoice();
    this.paintYouTubeToggle();
    return at;
  }

  /** The Quality row follows the player, including a pick it was rebuilt with. */
  private paintQualityChoice(): void {
    const el = this.qualitySelect;
    if (!el) return;
    el.value = (this.wantHd ?? this.options.quick?.hdDefault ?? true) ? "hd" : "sd";
    el.disabled = this.local;
    el.title = this.local ? "Playing the downloaded copy" : "";
  }

  /**
   * "Start in HD": nothing plays until HD is here, and HD starts on its top
   * rung rather than climbing to it.
   *
   * Both resolves start at once, so falling back costs no extra wait: if HD
   * fails, or has not answered within `HD_WAIT_MS`, the 360p stream that was
   * resolving alongside it plays, and an HD that turns up late is swapped in
   * the ordinary way. A Play pressed meanwhile is held by `pendingPlay`.
   */
  private async loadHdFirst(): Promise<void> {
    const fast = this.provider("fast", false);
    // Possibly never awaited (HD won), and its rejection must not surface.
    fast.catch(() => undefined);
    const quality = this.provider("quality", false);
    quality.catch(() => undefined);

    this.setHd({ phase: "finding" });
    this.onStatus("Waiting for HD…");
    // 360p picked in the pop-out meanwhile: stop waiting.
    const picked = new Promise<null>((resolve) => (this.onPick = () => resolve(null)));
    const hd = await within<ResolvedStream | null>(Promise.race([quality, picked]), HD_WAIT_MS);
    this.onPick = null;
    if (this.destroyed) return;
    if (hd && hd.isHls && this.wantHd) {
      this.upgraded = true;
      this.attach(hd, this.resumeSeconds(), false, true);
      this.onStatus(null);
      return;
    }

    this.onStatus(null);
    // Throws when 360p fails too, which is the failure the caller reports.
    const stream = await fast;
    this.attach(stream, this.resumeSeconds(), false);
    if (!this.wantHd) {
      this.setHd(this.sdState(stream.height));
      return;
    }
    if (hd) {
      // HD answered, but with nothing better than what plays now.
      this.setHd({ phase: "none", height: stream.height, reason: "no HD stream" });
      return;
    }
    // Timed out or failed. A late HD still gets its normal swap; a failed one
    // settles into "no HD" inside `upgrade`.
    this.setHd({ phase: "finding", height: stream.height });
    void this.upgrade(quality);
  }

  /** The remembered position, guarded against a stored value that is not one. */
  private resumeSeconds(): number {
    const seconds = this.options.resumeAt?.() ?? 0;
    return Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  }

  /**
   * Play a file from disk. No yt-dlp, no resolve, no expiry — first frame is
   * immediate.
   *
   * `onFail` exists because a local file can be corrupt, truncated by a crashed
   * download, or on an unmounted volume. Rather than showing a dead player, the
   * caller is told to fall back to streaming.
   */
  loadLocal(url: string, onFail: () => void): void {
    this.local = true;
    this.teardownHls();
    this.paintQuality();
    this.paintQualityChoice();
    const fail = () => {
      if (!this.local) return;
      this.local = false;
      onFail();
    };
    this.video.addEventListener("error", fail, { once: true });
    // Same resume as a stream: the position is the video's, not the source's.
    const resumeAt = this.resumeSeconds();
    this.video.addEventListener(
      "loadedmetadata",
      () => {
        if (resumeAt > 0) this.video.currentTime = resumeAt;
        this.preservePitch();
        if (this.pendingPlay) this.play();
      },
      { once: true },
    );
    this.video.src = url;
    this.video.load();
  }

  /**
   * Swap a streaming player onto a freshly downloaded file without interrupting
   * it — same position, same play state. Reuses the quality-upgrade path, which
   * already exists to do exactly this for a different reason.
   */
  swapToLocal(url: string): void {
    if (this.destroyed) return;
    const resumeAt = this.video.currentTime;
    const wasPlaying = this.isPlaying;

    this.local = true;
    this.teardownHls();
    this.paintQuality();
    this.paintQualityChoice();
    this.video.src = url;
    this.video.addEventListener(
      "loadedmetadata",
      () => {
        if (resumeAt > 0) this.video.currentTime = resumeAt;
        this.preservePitch();
        this.video.playbackRate = this.playbackRate;
        if (wasPlaying || this.pendingPlay) this.play();
      },
      { once: true },
    );
    this.video.load();
  }

  get isLocal(): boolean {
    return this.local;
  }

  private async upgrade(pending?: Promise<ResolvedStream>, gen = this.qualityGen): Promise<void> {
    if (this.fastHls && !pending) {
      // Already HLS through hls.js (desktop, #166): lift the 360p cap; the
      // badge follows its rungs.
      if (this.hls) {
        this.capRungs(this.hls);
        if (this.hls.currentLevel >= 0) this.hdFromLevel(this.hls, this.hls.currentLevel);
        else this.setHd({ ...this.hdState, phase: "climbing" });
        return;
      }
      // Already HLS: iOS picks the height (see `fastHls`); the badge follows `resize`.
      const height = this.video.videoHeight || this.hdState.height;
      this.setHd({ phase: height ? rungPhase(height, Math.max(height, NATIVE_HLS_TOP)) : "climbing", height, top: NATIVE_HLS_TOP });
      return;
    }
    let stream: ResolvedStream;
    try {
      stream = await (pending ?? this.provider("quality", false));
    } catch (err) {
      // A pick since this started has its own answer coming.
      if (gen !== this.qualityGen) return;
      // 360p already plays; a failed upgrade is not worth interrupting for.
      this.setHd({ ...this.hdState, phase: "none", reason: hdReason(err) });
      return;
    }
    if (this.destroyed || this.recovering || this.local || gen !== this.qualityGen || !this.wantHd) return;
    if (!stream.isHls) {
      // No quality gain, so don't disturb playback.
      this.setHd({ ...this.hdState, phase: "none", reason: "no HD stream" });
      return;
    }
    // A stitched stream only exists for hls.js; with no MSE there is nothing
    // that could play it, and 360p is already playing.
    if (stream.virtual && !Hls.isSupported()) {
      this.setHd({ ...this.hdState, phase: "none", reason: "this device can't play it" });
      return;
    }

    // No metadata yet means 360p's own resume seek has not landed, and
    // `currentTime` still reads 0.
    const resumeAt = this.video.readyState > 0 ? this.video.currentTime : this.resumeSeconds();
    const wasPlaying = !this.video.paused && !this.video.ended;
    this.upgraded = true;
    // Paused (a note opened and not played yet): nobody is watching the climb,
    // and hls.js only climbs while it plays, so the low first rung it picked
    // would sit there as "HD loading" until Play. Start on the top rung
    // instead, so the buffer ahead fills in full HD and Play opens sharp.
    // Playing, or a Play waiting on this (`playWhenHd`), the climb stays: a
    // top-rung start would stall the picture.
    const starting = wasPlaying || this.pendingPlay;
    this.attach(stream, resumeAt, wasPlaying, !starting);
  }

  /**
   * `atTop` starts an HLS stream on its top rung instead of letting hls.js
   * test the bandwidth on the lowest one first — "Start in HD" waited for this
   * stream precisely so it would not open soft.
   */
  private attach(stream: ResolvedStream, resumeAt: number, autoplay: boolean, atTop = false): void {
    if (this.destroyed) return;
    this.sourced = true;
    recordPlayer("our stream", (stream.height ?? 0) >= 720);
    this.teardownHls();
    if (!stream.isHls) this.setHd({ ...this.hdState, height: stream.height });

    const volume = this.video.volume;
    const muted = this.video.muted;

    const resume = () => {
      if (resumeAt > 0) this.video.currentTime = resumeAt;
      // A quality upgrade or refresh must not quietly reset how the user set
      // the player up.
      this.preservePitch();
      this.video.playbackRate = this.playbackRate;
      this.video.volume = volume;
      this.video.muted = muted;
      // `pendingPlay` is a Play pressed before this source existed. It is
      // honoured here rather than at the tap, which is the whole point: the
      // button toggled then, the video starts now.
      if (autoplay || this.pendingPlay) this.play();
    };

    // A stitched stream exists only for hls.js. Any other HLS on a phone that
    // can play it natively goes to the <video> itself (see `nativeHls`).
    this.nativeHls =
      stream.isHls &&
      !stream.virtual &&
      Platform.isMobile &&
      this.video.canPlayType("application/vnd.apple.mpegurl") !== "";
    // A client's manifest through hls.js (desktop, #166) climbs on its own too.
    if (!this.upgraded) this.fastHls = this.nativeHls || isProxiedHls(stream);

    if (stream.isHls && Hls.isSupported() && !this.nativeHls) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        // Load from where the reader is (GitHub #150). The default (-1) fetches
        // the opening fragment first and only then the one at `resumeAt`, once
        // the element's own seek reaches hls.js: a whole extra fragment of
        // pause in the mid-play HD swap. It also makes hls.js seek there itself
        // if the browser dropped the pre-metadata seek `resume` makes.
        startPosition: resumeAt > 0 ? resumeAt : -1,
        // A stitched stream's playlists exist only in memory and its bytes
        // come through `requestUrl`; see `virtual-loader.ts`.
        // A minute ahead at most: this is a stream, and every byte past what
        // the reader will watch is a byte of download by another name.
        // A refused link is re-linked inside the loader, so an error that
        // still reaches hls.js is one more retries will not cure. The default
        // ladder (six tries, up to 8 s apart, two minutes per load) held a
        // jump for most of a minute before the fall back to 360p.
        ...(stream.virtual
          ? {
              loader: virtualLoader(stream.virtual),
              maxBufferLength: 30,
              maxMaxBufferLength: 60,
              fragLoadPolicy: { default: VIRTUAL_FRAG_POLICY },
            }
          : {}),
      });
      this.hls = hls;
      if (atTop) {
        // Before `loadSource`, so it runs ahead of the first fragment request:
        // hls.js starts loading on media attach, after the manifest is parsed.
        // Levels are sorted by bitrate, so the last one is the top rung.
        hls.once(Hls.Events.MANIFEST_PARSED, (_evt, data) => {
          if (data.levels.length > 1) hls.startLevel = data.levels.length - 1;
        });
      }
      if (resumeAt > 0) {
        // The start position is for this start only. hls.js reads it again on
        // every re-attach (`recoverMediaError`), and at 0:00 it would jump the
        // reader back to where this source began.
        hls.once(Hls.Events.FRAG_BUFFERED, () => {
          hls.config.startPosition = -1;
        });
      }
      hls.loadSource(stream.url);
      hls.attachMedia(this.video);
      if (stream.virtual) this.unhookJump = dropOnJump(hls, this.video);
      hls.on(Hls.Events.MANIFEST_PARSED, resume);
      // The badge follows the rung actually on screen, not the one being
      // fetched: a jump's low-res first chunk shows as the dip it is.
      // A client's manifest (desktop, #166) is held at 360p while HD is off.
      if (isProxiedHls(stream)) hls.on(Hls.Events.MANIFEST_PARSED, () => this.capRungs(hls));
      hls.on(Hls.Events.LEVEL_SWITCHED, (_evt, data) => {
        if (isProxiedHls(stream) && this.wantHd === false) return;
        this.hdFromLevel(hls, data.level);
      });
      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (!data.fatal) return;
        // A client's manifest (desktop 360p, #166) is the first stream, not
        // HD: its failure is the 360p link's, below.
        if (stream.virtual && !isProxiedHls(stream)) {
          console.warn("YouTube for You: HD stream failed", data.type, data.details, data.error?.message ?? "");
          // Hours in, an expired URL is the likely cause, and a fresh HD
          // resolve is the cure. Any other failure means HD does not work for
          // this video right now: go back to 360p where the reader is, rather
          // than retrying HD into "Playback failed repeatedly" and a player
          // that will not seek.
          if (Date.now() < stream.expiresAt) {
            this.upgraded = false;
            this.setHd({ phase: "none", height: 360, reason: "HD stream failed" });
            void this.recover("HD unavailable, back to 360p");
            return;
          }
        }
        // A fatal network error on a manifest is what an expired URL looks like.
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          void this.recover("stream expired");
        } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
        } else {
          void this.recover("fatal player error");
        }
      });
    } else {
      this.video.src = stream.url;
      this.video.addEventListener("loadedmetadata", resume, { once: true });
      this.video.load();
    }
  }

  /** Re-resolve the stream and resume from wherever playback was. */
  private async recover(reason: string): Promise<void> {
    if (this.destroyed || this.recovering) return;
    // A local file has nothing to re-resolve. Its failure path is loadLocal's
    // onFail, which falls back to streaming once, deliberately.
    if (this.local) return;

    if (Date.now() - this.lastRecoveryAt > 60_000) this.recoveries = 0;

    if (this.recoveries >= MAX_CONSECUTIVE_RECOVERIES) {
      // The last tier (#43) before giving up.
      void this.handToYouTube(`${MAX_CONSECUTIVE_RECOVERIES} recoveries in a minute (${reason})`).then((ok) => {
        if (!ok) {
          recordPlaybackError(`Playback failed repeatedly (${reason})`);
          this.onStatus("Playback failed repeatedly. Reopen this note to try again.");
        }
      });
      return;
    }

    this.recovering = true;
    this.recoveries += 1;
    this.lastRecoveryAt = Date.now();

    const resumeAt = this.video.currentTime;
    const wasPlaying = !this.video.paused && !this.video.ended;
    this.onStatus(`Refreshing stream (${reason})…`);
    streamLog(`refreshing: ${reason} (try ${this.recoveries})`);

    try {
      if (this.recoveries > 1) {
        await new Promise((r) => window.setTimeout(r, RECOVERY_COOLDOWN_MS));
      }
      // Recover in whatever quality is currently playing, so a refresh never
      // silently downgrades the picture.
      // HD dropping back to 360p is not the 360p link's failure.
      const deadLink = !this.upgraded && !reason.startsWith("HD unavailable") && reason !== "playback interrupted";
      const stream = await this.provider(this.upgraded ? "quality" : "fast", true, deadLink);
      this.attach(stream, resumeAt, wasPlaying);
      this.onStatus(null);
    } catch (err) {
      // There is no source to honour it against any more, and a button stuck at
      // "starting" over a dead stream says nothing true.
      this.setPendingPlay(false);
      streamLog(`refresh after "${reason}" failed: ${(err as Error).name}: ${(err as Error).message}`);
      // Every stream tier failed, or a bot-check pause: YouTube's player (#43).
      if (needsYouTubePlayer(err) && (await this.handToYouTube((err as Error).name))) return;
      if (needsYouTubePlayer(err) && botCheck.embedBlocked()) return this.showBlocked(resumeAt);
      recordPlaybackError(`Could not refresh stream: ${(err as Error).message}`);
      this.onStatus(`Could not refresh stream: ${(err as Error).message}`);
    } finally {
      this.recovering = false;
    }
  }

  seekTo(seconds: number): void {
    if (this.ytEmbed) {
      this.ytEmbed.seek(seconds);
      this.ytEmbed.play();
      return;
    }
    this.video.currentTime = seconds;
    void this.video.play().catch(() => { /* ignore */ });
  }

  /**
   * Seek even if nothing has loaded yet.
   *
   * On mobile the player is mounted but deliberately not resolved until it is
   * asked for, so a tapped timestamp routinely arrives before there is any
   * media to seek. Setting `currentTime` on an element with no duration is
   * silently dropped, which would look exactly like a broken link.
   */
  /** `seekWhenReady` without the play: the media waits at `seconds`, paused. */
  cueWhenReady(seconds: number): void {
    if (this.destroyed) return;
    if (this.ytEmbed) return this.ytEmbed.seek(seconds);
    if (this.video.readyState >= 1) {
      this.video.currentTime = seconds;
      return;
    }
    this.video.addEventListener("loadedmetadata", () => (this.video.currentTime = seconds), { once: true });
  }

  seekWhenReady(seconds: number): void {
    if (this.destroyed) return;
    if (this.ytEmbed) return this.seekTo(seconds);
    if (this.video.readyState >= 1) {
      this.seekTo(seconds);
      return;
    }
    this.video.addEventListener("loadedmetadata", () => this.seekTo(seconds), { once: true });
  }

  /**
   * Claim the user gesture before an `await` throws it away.
   *
   * iOS only lets a media element start playing if `load()` or `play()` was
   * called during a real user interaction, and resolving a stream takes a
   * network round trip — by the time a URL comes back, the tap is long over and
   * `play()` is refused. Touching the element synchronously inside the tap
   * handler marks it as user-activated, and that survives the later `src` swap.
   */
  primeForGesture(): void {
    if (this.destroyed) return;
    // Nothing to claim, and something to lose: `load()` on an element that
    // already has media restarts it from the beginning, which since 038's
    // warm-up is the ordinary state of a player nobody has played yet. The
    // gesture only has to be claimed when the media is still to come.
    if (this.video.readyState > 0) return;
    try {
      this.video.load();
    } catch {
      // Nothing to load yet; the flag is what we were after.
    }
  }

  /**
   * Start playback — or, if there is nothing to play yet, remember that this is
   * what was asked for and start the moment there is.
   *
   * Never `video.play()` on a sourceless element: see `hasSource`. Rejection
   * from a real source is normal and not worth reporting.
   */
  play(): void {
    if (this.destroyed) return;
    // Every Play is a tap or a media key: the one moment the silent element can
    // be unlocked for a background pause later on.
    primeSilence();
    this.startTwin();
    // Asked for, so the background guard has no claim on it — including the
    // lock-screen Play button, which arrives here while the document is hidden.
    this.pausedWhileHidden = false;
    this.resumeGuardUntil = 0;
    if (this.ytEmbed) return this.ytEmbed.play();
    if (!this.hasSource) {
      this.setPendingPlay(true);
      return;
    }
    // The first Play with HD wanted looks HD up before anything starts, so the
    // video starts once, in HD, instead of starting in 360p and stopping a few
    // seconds in for the swap (#150).
    if (this.hdOnPlay && !this.started) {
      void this.playWhenHd();
      return;
    }
    this.setPendingPlay(false);
    void this.video.play().catch(() => { /* a gesture may still be required */ });
    // The lock screen's Play: iOS may refuse the video in the background, and
    // the sound is the twin's anyway.
    if (activeDocument.hidden && this.twin) {
      this.twin.play();
      if (navigator.mediaSession) navigator.mediaSession.playbackState = "playing";
    }
  }

  /**
   * The first Play, held for at most `HD_PLAY_WAIT_MS` while HD is looked up
   * (#150). Before this, 360p started at once and HD replaced it mid-play,
   * which reads as play, stop, play. HD in time: it is attached where 360p
   * stands and starts there, once. HD late or failed: 360p plays now and a
   * late HD gets the ordinary swap. A Pause meanwhile clears `pendingPlay`,
   * and then nothing starts.
   */
  private async playWhenHd(): Promise<void> {
    const onPlay = this.hdOnPlay;
    if (!onPlay) return;
    this.video.removeEventListener("play", onPlay);
    this.hdOnPlay = null;
    const gen = this.qualityGen;
    this.setPendingPlay(true);
    this.setHd({ phase: "finding", height: this.hdState.height });
    this.onStatus("Waiting for HD…");
    const quality = this.provider("quality", false);
    quality.catch(() => undefined);
    const hd = await within<ResolvedStream | null>(quality, HD_PLAY_WAIT_MS);
    if (this.destroyed) return;
    this.onStatus(null);
    if (hd) {
      // Checks the pick, the HD-ness and the device itself; any "no" leaves
      // 360p in place, and the Play still pending is honoured below.
      await this.upgrade(Promise.resolve(hd), gen);
      if (this.upgraded && gen === this.qualityGen) return;
    }
    if (this.destroyed) return;
    if (this.pendingPlay) this.play();
    // Timed out: a late HD still gets its normal swap; a failed one settles
    // into "no HD" inside `upgrade`.
    if (!hd && gen === this.qualityGen && this.wantHd && !this.local) void this.upgrade(quality, gen);
  }

  /**
   * Stop playback where it is, on the user's say-so.
   *
   * Deliberately not `pauseForTyping`: this pause is the user's, so the idle
   * timer must never resume it.
   */
  pause(): void {
    if (this.destroyed) return;
    this.pausedByTyping = false;
    this.readerPauseAt = Date.now();
    // Including a Play that has not landed yet: "stop" means stop, whether the
    // video is playing or still on its way to playing.
    this.setPendingPlay(false);
    this.ytEmbed?.pause();
    this.video.pause();
  }

  /**
   * Pause because the user started typing. A no-op when playback is already
   * stopped, which is what keeps a user's own pause from being taken over:
   * `pausedByTyping` only ever becomes true for a pause we performed.
   */
  pauseForTyping(): void {
    if (this.destroyed) return;
    if (this.video.paused || this.video.ended) return;
    this.pausedByTyping = true;
    this.video.pause();
  }

  /** Resume only what we paused. A user-paused video stays paused. */
  resumeAfterTyping(): void {
    if (this.destroyed) return;
    if (!this.pausedByTyping) return;
    this.pausedByTyping = false;
    this.resumeGuardUntil = 0;
    // Before the play, not after: both engines put the panel up on the `play`
    // they are about to receive, and a class added a frame later is a class
    // added after it is already on screen.
    this.hushNativeControls();
    void this.video.play().catch(() => { /* user gesture may be required */ });
  }

  /**
   * Black out the platform's control panel for this one resume.
   *
   * Every `play` puts the native controls up over the picture for a few seconds
   * before they fade — which is right for a play someone pressed and wrong for
   * this one. Pause-while-typing resumes on its own two seconds after the last
   * keystroke, so a reader who is writing gets a bar across the video they were
   * watching, over and over, having asked for nothing.
   *
   * Done in CSS rather than by clearing `controls`, and the difference matters:
   * the engine's own show-and-hide timer keeps running behind the class, so the
   * panel it is hiding has faded of its own accord long before the blackout
   * lifts. Turning `controls` off and on again instead would replay the whole
   * appearance at the moment it came back.
   *
   * It ends early on the first touch of the picture — that *is* someone asking
   * for the controls, and the tap they used to ask must not be spent on
   * cancelling a state they never knew about.
   */
  private hushNativeControls(): void {
    this.video.addClass("is-hushed");
    if (this.hushTimer !== null) window.clearTimeout(this.hushTimer);
    this.hushTimer = window.setTimeout(() => this.unhushNativeControls(), CONTROLS_HUSH_MS);
  }

  private unhushNativeControls(): void {
    if (this.hushTimer !== null) {
      window.clearTimeout(this.hushTimer);
      this.hushTimer = null;
    }
    this.video.removeClass("is-hushed");
  }

  get isPausedByTyping(): boolean {
    return this.pausedByTyping;
  }

  get isPlaying(): boolean {
    return !this.video.paused && !this.video.ended;
  }

  /**
   * Is there a real position to stamp?
   *
   * `started` alone was too strict: a note reopened at its resume position sits
   * paused at, say, 14:20 having fired no `play` event this session, so the
   * first note you typed got no timestamp at all. A non-zero `currentTime` is
   * the same fact by another route — the video is somewhere — and 0 still means
   * "untouched", which is the one case the guard exists for.
   */
  get hasPlayed(): boolean {
    return this.started || this.currentTime > 0;
  }

  get currentTime(): number {
    return this.ytEmbed ? this.ytEmbed.time() : this.video.currentTime;
  }

  private teardownHls(): void {
    this.nativeHls = false;
    this.unhookJump?.();
    this.unhookJump = null;
    if (this.hls) {
      this.hls.destroy();
      this.hls = null;
    }
  }

  destroy(): void {
    this.transportCleanup?.();
    this.transportCleanup = null;
    // Before the flag, or the report refuses itself: closing the note is the
    // most common way a session ends, and it is the position that matters most.
    if (this.ytEmbed) {
      const t = this.ytEmbed.time();
      if (this.started && t > 0) this.options.onProgress?.(t, this.ytDuration);
    } else {
      this.reportProgress?.();
    }
    // Before the flag, or the class stays on `document.body` — which outlives
    // this player — and every note in the vault keeps its scrolling locked.
    this.setImmersive(false);
    this.ytEmbed?.close();
    this.ytEmbed = null;
    this.ytParked?.close();
    this.ytParked = null;
    this.destroyed = true;
    if (this.qualityTimer !== null) window.clearTimeout(this.qualityTimer);
    this.unhushNativeControls();
    this.stopSmartLoop();
    if (this.onVisibility) {
      document.removeEventListener("visibilitychange", this.onVisibility);
      this.onVisibility = null;
    }
    if (this.onBackgroundVisibility) {
      document.removeEventListener("visibilitychange", this.onBackgroundVisibility);
      this.onBackgroundVisibility = null;
    }
    if (this.onKeepPlayingVisibility) {
      document.removeEventListener("visibilitychange", this.onKeepPlayingVisibility);
      this.onKeepPlayingVisibility = null;
    }
    if (this.onKeepPlayingBlur) {
      activeWindow.removeEventListener("blur", this.onKeepPlayingBlur);
      this.onKeepPlayingBlur = null;
    }
    if (this.fullscreenEndListener) {
      document.removeEventListener("fullscreenchange", this.fullscreenEndListener);
      this.fullscreenEndListener = null;
    }
    if (this.onDocPointer) {
      document.removeEventListener("pointerdown", this.onDocPointer, true);
      this.onDocPointer = null;
    }
    if (this.onDocKey) {
      document.removeEventListener("keydown", this.onDocKey);
      this.onDocKey = null;
    }
    // A player torn down with its pop-out open — closing the Preview sheet is
    // exactly that — would otherwise leave a scroll listener on the window
    // measuring a button that no longer exists.
    // And on a phone the open panel is on `document.body`, which `container.empty()`
    // below does not reach.
    if (this.panelOpen) this.togglePanel(false);
    this.watchPanelAnchor(false);
    if (nowPlayingOwner === this.nowPlayingKey) stopSilence();
    if (this.audioTest) {
      this.audioTest.pause();
      this.audioTest = null;
    }
    this.twin?.destroy();
    this.twin = null;
    this.stopAudioTestLog();
    this.clearNowPlaying();
    this.teardownHls();
    this.video.removeAttribute("src");
    this.video.load();
    this.container.empty();
  }
}

/** Obsidian's `--safe-area-inset-top/bottom`, in px; 0 where it sets none. */
function safeAreaInsets(): { top: number; bottom: number } {
  const style = getComputedStyle(document.body);
  const read = (name: string) => {
    const value = parseFloat(style.getPropertyValue(name));
    return Number.isFinite(value) ? value : 0;
  };
  return { top: read("--safe-area-inset-top"), bottom: read("--safe-area-inset-bottom") };
}

/** The highest rung at or under 360p (levels run low to high), else the lowest. */
export function sdRung(heights: number[]): number {
  let pick = 0;
  heights.forEach((h, i) => {
    if (h > 0 && h <= 360) pick = i;
  });
  return pick;
}
