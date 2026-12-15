/**
 * A video note on a phone, as main.ts builds it: the docked player with our
 * controls over a note whose title is hidden, its Properties, and the details
 * card at the top of the open description. Built by
 * `scripts/row-layout-harness.mjs`; layout only, nothing plays.
 */
import { YtFreePlayer } from "../../src/player.ts";
import type { StreamProvider } from "../../src/stream.ts";

const provider = { resolve: () => new Promise(() => {}) } as unknown as StreamProvider;
const state = new URLSearchParams(location.search).get("state") ?? "rest";

const content = document.body.createDiv({ cls: "workspace-leaf-content" }).createDiv({ cls: "view-content ytfree-has-docked" });
const wrapper = createDiv({ cls: "ytfree-wrapper ytfree-pinned ytfree-docked" });
content.prepend(wrapper);
wrapper.style.setProperty("--ytfree-pinned-height", "40vh");
const media = wrapper.createDiv({ cls: "ytfree-media" });
media.createDiv({ cls: "ytfree-status" });
const player = new YtFreePlayer(wrapper, provider as never, () => {}, undefined, {
  mediaHost: media,
  ownTransport: true,
  dragSeek: true,
  panelAnchored: true,
  onToggleCollapse: () => {
    const on = !wrapper.hasClass("is-collapsed");
    wrapper.toggleClass("is-collapsed", on);
    player.setCollapsed?.(on);
  },
  onJump: () => {},
  onJumpToMoment: () => {},
  onOpenHub: () => {},
  share: () => {},
  ensureLoaded: () => Promise.resolve(),
  onOpenSettings: () => {},
  quick: {
    skipNonSpeech: false, onSkipNonSpeech: () => {}, pauseWhileTyping: true, onPauseWhileTyping: () => {},
    hd: undefined, hdDefault: true, onQuality: () => {}, youtubePlayer: async () => ({}) as never,
    youtubeToggle: true, forgetStreamFailures: () => {}, heightVh: 40, onHeight: () => {},
  } as never,
  session: { rate: 1.25, onRate: () => {}, onVolume: () => {} },
  smartSpeed: { enabled: false, silenceRate: 2, minGap: 0.5, onToggle: () => {} } as never,
} as never);
media.style.background = "linear-gradient(135deg,#2b4a6f,#6b3a6f)";

const source = content.createDiv({ cls: "markdown-source-view mod-cm6 is-live-preview" });
const scroller = source.createDiv({ cls: "cm-scroller" });
const sizer = scroller.createDiv({ cls: "cm-sizer" });
sizer.createDiv({ cls: "inline-title", text: "How Convection Currents Actually Work" });
const props = sizer.createDiv({ cls: "metadata-container" });
props.createDiv({ text: "Properties", cls: "metadata-properties-heading" });
for (const [k, v] of [["title", "How Convection…"], ["author", "Veritasium"], ["published", "2026-12-04"], ["tags", "physics"]]) {
  props.createDiv({ text: `${k}    ${v}` });
}
const doc = sizer.createDiv({ cls: "cm-contentContainer" });
const line = (t: string, cls = "") => doc.createDiv({ cls: `cm-line ${cls}`, text: t });
line("Notes", "HyperMD-header HyperMD-header-1");
line("Remember the bit at 3:55 about plumes.");
line("");
line("Video Description", "HyperMD-header HyperMD-header-1");
const card = doc.createDiv({ cls: "ytfree-details-card" });
card.createDiv({ cls: "ytfree-details-title", text: "How Convection Currents Actually Work, and Why the Textbook Picture Is Wrong" });
card.createDiv({ cls: "ytfree-details-facts", text: "21:04 · Dec 4, 2026" });
const row = card.createDiv({ cls: "ytfree-channel-row" });
const open = row.createEl("button", { cls: "ytfree-channel-row-open" });
open.createSpan({ cls: "ytfree-channel-row-avatar", text: "V" });
const text = open.createSpan({ cls: "ytfree-channel-row-text" });
text.createSpan({ cls: "ytfree-channel-row-name", text: "Veritasium" });
text.createSpan({ cls: "ytfree-channel-row-hint", text: "See all their videos ›" });
row.createEl("button", { cls: "ytfree-channel-row-subscribe mod-cta", text: "Subscribe" });
for (let i = 0; i < 12; i++) line(`In this video we look at how convection currents actually work, part ${i}.`);
line("Video Transcript", "HyperMD-header HyperMD-header-1");

const progress = wrapper.querySelector<HTMLElement>(".ytfree-progress");
progress?.addClass("is-live");
progress?.style.setProperty("--ytfree-progress", "0.35");
const fill = wrapper.querySelector<HTMLElement>(".ytfree-progress-fill, .ytfree-progress-played");
if (fill) fill.style.transform = "scaleX(0.35)";

if (state === "overlay") (player as unknown as { showTransport?: () => void }).showTransport?.();
if (state === "options") wrapper.querySelector<HTMLElement>(".ytfree-btn-panel")?.click();
if (state === "collapsed") wrapper.querySelector<HTMLElement>(".ytfree-btn-collapse")?.click();
if (state === "scrolled") {
  scroller.scrollTop = props.getBoundingClientRect().bottom - scroller.getBoundingClientRect().top;
}
(window as unknown as Record<string, unknown>).__ready = true;
