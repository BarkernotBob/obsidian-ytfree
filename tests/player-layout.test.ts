/**
 * The player's layout with our controls (Isaiah, 2026-12-13): one row under
 * the picture — Collapse and the speed, Play in the middle, Share and Options
 * — and on the picture only Back/Forward, Picture-in-Picture and the seek row
 * with Fullscreen. YouTube's player (the old HD button) is a switch in
 * Options; the strip is the note's three sections and then Hub at its far
 * right (2026-12-14).
 *
 * The real `YtFreePlayer` in happy-dom, as main.ts builds it for a note.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { GlobalWindow } from "happy-dom";
import { transformSync } from "esbuild";

// ---- A DOM with Obsidian's element helpers (as in player-ceilings) ----------

const win = new GlobalWindow({ url: "app://obsidian.md/" });
const g = globalThis as Record<string, unknown>;
for (const key of [
  "window", "document", "navigator", "HTMLElement", "HTMLMediaElement", "HTMLVideoElement",
  "Element", "Node", "Event", "CustomEvent", "KeyboardEvent", "PointerEvent", "MouseEvent",
  "requestAnimationFrame", "cancelAnimationFrame", "getComputedStyle", "DocumentFragment", "Audio",
]) {
  if (!(key in g) || key === "navigator") {
    Object.defineProperty(g, key, { value: (win as unknown as Record<string, unknown>)[key], configurable: true, writable: true });
  }
}
g.activeWindow = win;
g.activeDocument = win.document;

interface DomInfo {
  cls?: string | string[];
  text?: string;
  attr?: Record<string, string | number | boolean | null>;
  title?: string;
  type?: string;
  value?: string;
}
type El = HTMLElement & Record<string, unknown>;
const proto = win.HTMLElement.prototype as unknown as Record<string, unknown>;
function applyInfo(el: El, info?: DomInfo | string): void {
  if (typeof info === "string") info = { cls: info };
  if (!info) return;
  const cls = info.cls;
  if (cls) el.classList.add(...(Array.isArray(cls) ? cls : cls.split(" ").filter(Boolean)));
  if (info.text !== undefined) el.textContent = info.text;
  if (info.title !== undefined) el.title = info.title;
  if (info.type !== undefined) el.setAttribute("type", info.type);
  if (info.value !== undefined) (el as unknown as { value: string }).value = info.value;
  for (const [k, v] of Object.entries(info.attr ?? {})) {
    if (v === null || v === false) continue;
    el.setAttribute(k, v === true ? "" : String(v));
  }
}
proto.createEl = function (this: El, tag: string, info?: DomInfo, cb?: (el: El) => void) {
  const el = win.document.createElement(tag) as unknown as El;
  applyInfo(el, info);
  this.appendChild(el);
  cb?.(el);
  return el;
};
proto.createDiv = function (this: El, info?: DomInfo, cb?: (el: El) => void) {
  return (this.createEl as (t: string, i?: DomInfo, c?: (el: El) => void) => El)("div", info, cb);
};
proto.createSpan = function (this: El, info?: DomInfo, cb?: (el: El) => void) {
  return (this.createEl as (t: string, i?: DomInfo, c?: (el: El) => void) => El)("span", info, cb);
};
proto.addClass = function (this: El, ...cls: string[]) { this.classList.add(...cls); };
proto.removeClass = function (this: El, ...cls: string[]) { this.classList.remove(...cls); };
proto.toggleClass = function (this: El, cls: string | string[], on: boolean) {
  for (const c of Array.isArray(cls) ? cls : [cls]) this.classList.toggle(c, on);
};
proto.hasClass = function (this: El, cls: string) { return this.classList.contains(cls); };
proto.empty = function (this: El) { this.replaceChildren(); };
proto.setText = function (this: El, text: string) { this.textContent = text; };
proto.setAttr = function (this: El, name: string, value: string | number | boolean | null) {
  if (value === null || value === false) this.removeAttribute(name);
  else this.setAttribute(name, value === true ? "" : String(value));
};
proto.find = function (this: El, selector: string) { return this.querySelector(selector); };

// ---- obsidian and hls.js ---------------------------------------------------

const OBSIDIAN = `data:text/javascript,${encodeURIComponent(`
  export const requestUrl = () => Promise.reject(new Error("no network in this test"));
  export const Platform = { isMobile: false, isDesktop: true, isIosApp: false, isAndroidApp: false, isMacOS: false };
  export const setIcon = (el, icon) => {
    const svg = el.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("data-icon", icon);
    el.appendChild(svg);
  };
  export const addIcon = () => {};
`)}`;
/** hls.js that records each instance's config and handlers. */
const HLS = `data:text/javascript,${encodeURIComponent(`
  export default class Hls {
    static isSupported() { return true; }
    static Events = { MANIFEST_PARSED: "m", LEVEL_SWITCHED: "l", ERROR: "e", FRAG_LOADED: "f", LEVEL_LOADED: "ll" };
    static ErrorTypes = { NETWORK_ERROR: "n", MEDIA_ERROR: "me" };
    constructor(config) {
      this.config = config; this.handlers = {}; this.levels = []; this.autoLevelEnabled = true;
      (globalThis.__ytfreeHlsMade ??= []).push(this);
    }
    on(evt, fn) { (this.handlers[evt] ??= []).push(fn); }
    once() {} off() {} loadSource() {} attachMedia() {} detachMedia() {} destroy() {}
    startLoad() {} stopLoad() {} recoverMediaError() {}
    fire(evt, data) { for (const fn of this.handlers[evt] ?? []) fn(evt, data ?? { levels: [] }); }
  }
`)}`;
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "obsidian") return { url: OBSIDIAN, shortCircuit: true };
    if (specifier === "hls.js") return { url: HLS, shortCircuit: true };
    return next(specifier, context);
  },
  load(url, context, next) {
    if (!url.startsWith("file:") || !url.includes("/src/") || !url.endsWith(".ts")) return next(url, context);
    const source = readFileSync(new URL(url), "utf8");
    const { code } = transformSync(source, { loader: "ts", format: "esm", target: "es2022" });
    return { format: "module", source: code, shortCircuit: true };
  },
});

const { YtFreePlayer } = await import("../src/player.ts");

const media = win.HTMLMediaElement.prototype as unknown as Record<string, unknown>;
media.load = function () { /* nothing to load */ };
media.canPlayType = () => "";

const players: { destroy(): void }[] = [];
test.afterEach(() => {
  for (const p of players.splice(0)) p.destroy();
});
test.after(() => win.happyDOM.abort().then(() => win.close()));

function build(opts: { collapse?: boolean; hub?: boolean; youtubeToggle?: boolean } = {}) {
  const host = win.document.createElement("div");
  win.document.body.appendChild(host);
  const wrapper = host as unknown as HTMLElement;
  const mediaHost = wrapper.createDiv({ cls: "ytfree-media" });
  let hubOpened = 0;
  let ytOpened = 0;
  const provider = () => new Promise<never>(() => {});
  const player = new YtFreePlayer(wrapper, provider as never, () => {}, undefined, {
    mediaHost,
    ownTransport: true,
    onToggleCollapse: opts.collapse === false ? undefined : () => {},
    onJump: () => {},
    onJumpToMoment: () => {},
    onOpenHub: opts.hub === false ? undefined : () => { hubOpened++; },
    share: () => {},
    quick: {
      youtubePlayer: async () => {
        ytOpened++;
        throw new Error("no embed in this test");
      },
      youtubeToggle: opts.youtubeToggle ?? true,
    } as never,
  } as never);
  players.push(player);
  const q = (sel: string) => wrapper.querySelector<HTMLElement>(sel);
  return { wrapper, player, q, hubOpened: () => hubOpened, ytOpened: () => ytOpened };
}

const classes = (el: Element | null): string => el?.getAttribute("class") ?? "";

test("the row under the picture: Collapse, speed, Back 10, Play, Forward 10, Share, Options, and no Hub", () => {
  const { wrapper, q } = build();
  assert.ok(wrapper.classList.contains("ytfree-layout-row"));
  const bar = q(".ytfree-controls");
  assert.ok(bar);
  for (const cls of [
    "ytfree-btn-collapse",
    "ytfree-speed",
    "ytfree-btn-back",
    "ytfree-btn-play",
    "ytfree-btn-forward",
    "ytfree-btn-share",
    "ytfree-btn-panel",
  ]) {
    assert.ok(bar.querySelector(`:scope > .${cls}`), `${cls} is on the row`);
  }
  // Hub left the row for the sections line (Isaiah, 2026-12-14).
  assert.equal(bar.querySelector(".ytfree-btn-hub"), null);
  // Nothing the picture owns is left on the row.
  assert.equal(bar.querySelector(":scope > .ytfree-btn-pip"), null);
  assert.equal(bar.querySelector(":scope > .ytfree-btn-fullscreen"), null);
});

test("Back 10 and Forward 10 on the row are the loop icons with 10 inside, no text beside them", () => {
  const { q } = build();
  for (const [cls, icon] of [
    ["ytfree-btn-back", "ytfree-back-10"],
    ["ytfree-btn-forward", "ytfree-forward-10"],
  ]) {
    const el = q(`.ytfree-controls > .${cls}`);
    assert.ok(el, `${cls} is on the row`);
    assert.equal(el.querySelector("svg")?.getAttribute("data-icon"), icon);
    assert.equal(el.textContent?.trim(), "", `${cls} has no text beside its icon`);
    assert.equal(el.querySelector(".ytfree-btn-badge"), null);
  }
});

test("on the picture: Back and Forward for fullscreen, PiP top-right, Fullscreen ending the seek row", () => {
  const { q } = build();
  assert.ok(q(".ytfree-transport-top > .ytfree-btn-pip"));
  assert.ok(q(".ytfree-seekrow > .ytfree-btn-fullscreen"));
  assert.ok(q(".ytfree-transport-back"));
  assert.ok(q(".ytfree-transport-forward"));
  assert.ok(q(".ytfree-progress"), "the progress line is still built");
});

test("the strip is the note's three sections, then Hub at the far right", () => {
  const { q } = build();
  const strip = q(".ytfree-strip");
  assert.ok(strip);
  const labels = [...strip.querySelectorAll(".ytfree-strip-label")].map((el) => el.textContent);
  assert.deepEqual(labels, ["Notes", "Description", "Transcript", "Hub"]);
  const buttons = [...strip.querySelectorAll(":scope > button")];
  assert.match(classes(buttons[buttons.length - 1]), /ytfree-btn-hub/);
  assert.equal(strip.style.getPropertyValue("--ytfree-strip-count"), "4");
});

test("no hub to go to: the strip is the three sections alone", () => {
  const { q } = build({ hub: false });
  const strip = q(".ytfree-strip");
  assert.ok(strip);
  assert.equal(strip.querySelector(".ytfree-btn-hub"), null);
  assert.equal(strip.style.getPropertyValue("--ytfree-strip-count"), "3");
});

test("Hub on the strip goes to the hub", () => {
  const { q, hubOpened } = build();
  q(".ytfree-strip > .ytfree-btn-hub")?.click();
  assert.equal(hubOpened(), 1);
});

test("YouTube's player is a switch in Options, and it presses the real toggle", async () => {
  const { q, ytOpened } = build();
  const row = q(".ytfree-panel .ytfree-panel-youtube");
  assert.ok(row, "Options has the YouTube's player row");
  assert.ok(!row.classList.contains("is-hidden"));
  row.querySelector<HTMLElement>(".ytfree-switch")?.click();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(ytOpened(), 1, "the switch opened YouTube's player");
  // It failed to open here, so the switch reads off again.
  assert.equal(row.querySelector(".ytfree-switch")?.getAttribute("aria-checked"), "false");
});

test("with the YouTube toggle off, the Options row hides", () => {
  const { q, player } = build({ youtubeToggle: false });
  assert.ok(q(".ytfree-panel-youtube")?.classList.contains("is-hidden"));
  player.setYouTubeToggle(true);
  assert.ok(!q(".ytfree-panel-youtube")?.classList.contains("is-hidden"));
});

test("no progress slider under the row when collapsed (Isaiah, 2026-12-14)", () => {
  assert.equal(build().q(".ytfree-rowseek"), null);
  assert.equal(build({ collapse: false }).q(".ytfree-rowseek"), null);
  assert.equal(build({ collapse: false }).q(".ytfree-unfold"), null);
});
