/**
 * The real Preview sheet with the real player in it, as `PreviewModal` and
 * `mountPreviewPlayer` build them on a phone. Built by
 * `scripts/preview-landscape-harness.mjs`; layout only, nothing plays.
 */
import { PreviewModal } from "../../src/hub.ts";
import { YtFreePlayer } from "../../src/player.ts";
import type { StreamProvider } from "../../src/stream.ts";

const TITLE =
  "How Convection Currents Actually Work, and Why the Textbook Picture Is Wrong in Three Separate Ways";

const provider = { resolve: () => new Promise(() => {}) } as unknown as StreamProvider;

const mount = async (host: HTMLElement, _id: string, _meta?: unknown, close?: () => void) => {
  const wrapper = host.createDiv({ cls: "ytfree-wrapper ytfree-preview-wrapper" });
  const media = wrapper.createDiv({ cls: "ytfree-media" });
  wrapper.dataset.ignoreSwipe = "true";
  media.createDiv({ cls: "ytfree-status" });
  const player = new YtFreePlayer(wrapper, provider, () => {}, undefined, {
    mediaHost: media,
    topRow: false,
    ownTransport: true,
    dragSeek: true,
    panelAnchored: true,
    onToggleCollapse: () => {},
    ensureLoaded: () => Promise.resolve(),
    onOpenSettings: () => {},
    onOpenHub: () => close?.(),
    share: () => {},
    quick: {
      skipNonSpeech: false, onSkipNonSpeech: () => {}, pauseWhileTyping: false, onPauseWhileTyping: () => {},
      hd: undefined, hdDefault: true, onQuality: () => {}, youtubePlayer: async () => ({}) as never,
      youtubeToggle: true, forgetStreamFailures: () => {},
    } as never,
    session: { rate: 1, onRate: () => {}, onVolume: () => {} },
    smartSpeed: { enabled: false, silenceRate: 2, minGap: 0.5, onToggle: () => {} } as never,
  });
  media.addClass("has-poster");
  const poster = media.createEl("button", { cls: "ytfree-poster", attr: { type: "button" } });
  poster.createEl("img", { cls: "ytfree-poster-image", attr: { alt: "" } });
  poster.createDiv({ cls: "ytfree-poster-play", text: "▶" });
  void player;
  return { destroy() {}, release: () => false, seek() {}, cue() {}, currentTime: () => 0 };
};

const paragraphs = Array.from({ length: 40 }, (_, i) => ({
  seconds: i * 20,
  text: `and this is the ${i}th thing that gets said, at some length, because a paragraph of transcript is two or three lines of it`,
}));

const slot = (key: string, label: string, icon: string, danger = false) => ({ key, label, icon, done: false, danger });

new PreviewModal({} as never, {
  videoId: "dQw4w9WgXcQ",
  mount: mount as never,
  title: TITLE,
  channel: "Veritasium",
  channelId: "UCx",
  facts: ["21:04", "1.2M views", "3 days ago"],
  description: "In this video we look at how convection currents actually work.\n\nhttps://www.youtube.com/playlist?list=PLZHQObOWTQDPD3MizzM2xVFitgF8hE_ab",
  fetchDescription: null,
  fetchTranscript: async () => paragraphs,
  share: () => {},
  openChannel: () => {},
  slots: () => [slot("preview", "Preview", "eye"), slot("watch", "Watch", "play"), slot("keep", "Save", "bookmark"), slot("remove", "Remove", "trash", true)],
  run: async () => {},
} as never).open();
(window as unknown as Record<string, unknown>).__ready = true;
