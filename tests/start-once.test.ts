/**
 * A video starts once (GitHub #150).
 *
 * With HD on, the first Play used to start 360p and swap HD in a few seconds
 * later, mid-play: play, stop, play, sometimes from a few seconds back. Now the
 * first Play waits briefly for HD and starts once, and an HD stream attached
 * at a position tells hls.js to load and start there.
 *
 * The real `YtFreePlayer` in happy-dom, with a provider the test answers by
 * hand and an hls.js stub that records its config and lets the test fire
 * MANIFEST_PARSED.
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

// The media element neither loads nor plays: `play()` fires `play` and counts.
let plays = 0;
const media = win.HTMLMediaElement.prototype as unknown as Record<string, unknown>;
media.play = function (this: HTMLMediaElement) {
  plays++;
  this.dispatchEvent(new win.Event("play") as unknown as Event);
  return Promise.resolve();
};
media.load = function () { /* nothing to load */ };
media.canPlayType = () => "";

// The first-Play wait, shortened: any timer of 5 s or more fires in 30 ms.
// `window` is whichever the setup installed, so patch that one.
const timers = g.window as { setTimeout: (fn: () => void, ms?: number) => number };
const realSetTimeout = timers.setTimeout.bind(timers);
timers.setTimeout = (fn, ms) => realSetTimeout(fn, ms !== undefined && ms >= 5000 ? 30 : ms);

// ---- obsidian and hls.js ---------------------------------------------------

const OBSIDIAN = `data:text/javascript,${encodeURIComponent(`
  export const requestUrl = () => Promise.reject(new Error("no network in this test"));
  export const Platform = { isMobile: false, isDesktop: true, isIosApp: false, isAndroidApp: false, isMacOS: false };
  export const setIcon = () => {};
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
type ResolvedStream = import("../src/stream.ts").ResolvedStream;
type ResolveMode = import("../src/stream.ts").ResolveMode;

interface FakeHls {
  config: { startPosition?: number };
  fire(evt: string): void;
}
const made = (): FakeHls[] => ((g.__ytfreeHlsMade as FakeHls[] | undefined) ?? []);

const FAST: ResolvedStream = { url: "https://example.invalid/360.mp4", isHls: false, mode: "fast", expiresAt: Date.now() + 3_600_000, height: 360 };
const HD: ResolvedStream = { url: "https://example.invalid/hd.m3u8", isHls: true, mode: "quality", expiresAt: Date.now() + 3_600_000 };

/** A provider whose HD answer the test gives when it likes. */
function rig(resumeAt = 0) {
  let answerHd: (s: ResolvedStream) => void = () => {};
  let failHd: (e: Error) => void = () => {};
  const asked: ResolveMode[] = [];
  const provider = (mode: ResolveMode): Promise<ResolvedStream> => {
    asked.push(mode);
    if (mode === "fast") return Promise.resolve(FAST);
    return new Promise((resolve, reject) => {
      answerHd = resolve;
      failHd = reject;
    });
  };
  const host = win.document.createElement("div");
  win.document.body.appendChild(host);
  const player = new YtFreePlayer(host as unknown as HTMLElement, provider, () => {}, undefined, { resumeAt: () => resumeAt });
  players.push(player);
  return { player, asked, hd: (s = HD) => answerHd(s), fail: () => failHd(new Error("no HD")) };
}

const tick = (ms = 0): Promise<void> => new Promise((resolve) => realSetTimeout(resolve, ms));

/** The warm-up's load, then the 360p file reporting its metadata. */
async function loaded(player: InstanceType<typeof YtFreePlayer>): Promise<void> {
  await player.load(true, false);
  player.video.dispatchEvent(new win.Event("loadedmetadata") as unknown as Event);
}

const players: { destroy(): void }[] = [];
test.afterEach(() => {
  for (const p of players.splice(0)) p.destroy();
  g.__ytfreeHlsMade = [];
  plays = 0;
});
test.after(() => win.happyDOM.abort().then(() => win.close()));

test("first Play with HD on waits for HD and starts once, in HD", async () => {
  const { player, asked, hd } = rig();
  await loaded(player);
  player.play();
  await tick();
  assert.deepEqual(asked, ["fast", "quality"], "HD looked up on Play");
  assert.equal(plays, 0, "360p did not start while HD was on its way");
  hd();
  await tick();
  assert.equal(made().length, 1, "HD attached");
  assert.equal(plays, 0, "nothing plays before HD has its manifest");
  made()[0].fire("m");
  assert.equal(plays, 1, "one start");
  // The play event no longer triggers a second HD lookup.
  await tick();
  assert.deepEqual(asked, ["fast", "quality"]);
});

test("HD resumes where the video was left: hls.js loads and starts there", async () => {
  const { player, hd } = rig(42);
  await loaded(player);
  player.play();
  hd();
  await tick();
  assert.equal(made()[0].config.startPosition, 42);
});

test("HD from the start leaves hls.js its default start", async () => {
  const { player, hd } = rig(0);
  await loaded(player);
  player.play();
  hd();
  await tick();
  assert.equal(made()[0].config.startPosition, undefined);
});

test("HD failing: 360p starts at once, with no swap", async () => {
  const { player, fail } = rig();
  await loaded(player);
  player.play();
  fail();
  await tick();
  assert.equal(plays, 1, "360p started");
  assert.equal(made().length, 0, "no HD attached");
});

test("HD slower than the wait: 360p starts, the late HD still swaps in", async () => {
  const { player, hd } = rig();
  await loaded(player);
  player.play();
  await tick(60);
  assert.equal(plays, 1, "360p started after the wait");
  assert.equal(made().length, 0);
  hd();
  await tick();
  assert.equal(made().length, 1, "late HD swapped in");
});

test("Pause while waiting for HD: nothing starts when HD arrives", async () => {
  const { player, hd } = rig();
  await loaded(player);
  player.play();
  await tick();
  player.pause();
  hd();
  await tick();
  made()[0]?.fire("m");
  assert.equal(plays, 0);
});

test("HD off: Play starts 360p at once, no lookup", async () => {
  const { player, asked } = rig();
  await player.load(false, false);
  player.video.dispatchEvent(new win.Event("loadedmetadata") as unknown as Event);
  player.play();
  await tick();
  assert.equal(plays, 1);
  assert.deepEqual(asked, ["fast"]);
});
