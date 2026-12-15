import { mock, test } from "node:test";
import assert from "node:assert/strict";
import {
  AudioTwin,
  TWIN_MAX_BEND,
  TWIN_PAUSE_GRACE_MS,
  TWIN_SEEK_DRIFT_S,
  twinStep,
} from "../src/audio-twin.ts";

test("twinStep: in sync keeps the video's rate", () => {
  assert.deepEqual(twinStep(10, 10.02, 1.5), { kind: "rate", rate: 1.5 });
});

test("twinStep: ahead slows the twin, behind speeds it, within the bend", () => {
  const ahead = twinStep(10, 10.2, 1);
  const behind = twinStep(10, 9.8, 1);
  assert.equal(ahead.kind, "rate");
  assert.equal(behind.kind, "rate");
  if (ahead.kind === "rate" && behind.kind === "rate") {
    assert.ok(ahead.rate < 1 && ahead.rate >= 1 - TWIN_MAX_BEND);
    assert.ok(behind.rate > 1 && behind.rate <= 1 + TWIN_MAX_BEND);
  }
});

test("twinStep: a big gap seeks the twin to the video", () => {
  assert.deepEqual(twinStep(10, 10 + TWIN_SEEK_DRIFT_S + 0.1, 1), { kind: "seek", to: 10 });
});

/** Just enough of a media element: state plus the events the twin listens for. */
class FakeMedia extends EventTarget {
  currentTime = 0;
  paused = true;
  ended = false;
  seeking = false;
  declare muted: boolean;
  playbackRate = 1;
  src = "";
  error: { code: number } | null = null;
  refuse = false;
  play(): Promise<void> {
    if (this.refuse) return Promise.reject(new Error("NotAllowedError"));
    if (this.paused) {
      this.paused = false;
      this.dispatchEvent(new Event("play"));
    }
    return Promise.resolve();
  }
  pause(): void {
    if (this.paused) return;
    this.paused = true;
    this.dispatchEvent(new Event("pause"));
  }
  removeAttribute(): void {
    this.src = "";
  }
  load(): void {}
}

class MutingVideo extends FakeMedia {
  private _muted = false;
  get muted(): boolean {
    return this._muted;
  }
  set muted(value: boolean) {
    if (value === this._muted) return;
    this._muted = value;
    this.dispatchEvent(new Event("volumechange"));
  }
}

function setup(asked = false) {
  const doc = { hidden: false };
  (globalThis as unknown as { activeDocument: typeof doc }).activeDocument = doc;
  const audios: FakeMedia[] = [];
  (globalThis as unknown as { Audio: unknown }).Audio = class extends FakeMedia {
    constructor() {
      super();
      this.muted = false;
      audios.push(this);
    }
  };
  const video = new MutingVideo();
  const state = { asked };
  const twin = new AudioTwin(video as unknown as HTMLVideoElement, {
    pauseWasAsked: () => state.asked,
    refreshUrl: () => Promise.resolve(null),
  });
  const audio = audios[0]!;
  return { doc, video, twin, audio, state };
}

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

test("the twin runs muted until in step, then takes the sound from the video", async () => {
  mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  try {
    const { video, twin, audio } = setup();
    twin.setUrl("https://example.invalid/360.mp4");
    await video.play();
    await flush();
    assert.equal(audio.paused, false);
    assert.equal(audio.muted, true, "muted while it lines up");
    assert.equal(video.muted, false, "the video keeps the sound meanwhile");
    video.currentTime = 5;
    audio.currentTime = 5.03;
    mock.timers.tick(250);
    assert.equal(twin.active, true);
    assert.equal(video.muted, true);
    assert.equal(audio.muted, false);
  } finally {
    mock.timers.reset();
  }
});

async function playing() {
  const ctx = setup();
  ctx.twin.setUrl("https://example.invalid/360.mp4");
  await ctx.video.play();
  await flush();
  ctx.video.currentTime = 5;
  ctx.audio.currentTime = 5;
  mock.timers.tick(250);
  assert.equal(ctx.twin.active, true);
  return ctx;
}

test("leaving the app: the phone's pause of the video does not stop the sound", async () => {
  mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  try {
    const { doc, video, audio } = await playing();
    video.pause(); // iOS, ~0.2 s before the page hears it is hidden
    mock.timers.tick(250);
    doc.hidden = true;
    mock.timers.tick(TWIN_PAUSE_GRACE_MS);
    assert.equal(audio.paused, false);
    // The phone's resume of the muted video in the background moves nothing.
    audio.currentTime = 9;
    await video.play();
    assert.equal(audio.currentTime, 9);
  } finally {
    mock.timers.reset();
  }
});

test("the reader's pause stops the sound at once", async () => {
  mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  try {
    const { video, audio, state } = await playing();
    state.asked = true;
    video.pause();
    assert.equal(audio.paused, true);
  } finally {
    mock.timers.reset();
  }
});

test("an unmarked pause in the app stops the sound after the grace", async () => {
  mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  try {
    const { video, audio } = await playing();
    video.pause();
    assert.equal(audio.paused, false);
    mock.timers.tick(TWIN_PAUSE_GRACE_MS);
    assert.equal(audio.paused, true);
  } finally {
    mock.timers.reset();
  }
});

test("back in the app the picture jumps to the sound and plays", async () => {
  mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  try {
    const { doc, video, audio, twin } = await playing();
    video.pause();
    doc.hidden = true;
    audio.currentTime = 42;
    doc.hidden = false;
    twin.catchUpVideo();
    assert.equal(video.currentTime, 42);
    assert.equal(video.paused, false);
    assert.equal(video.muted, true);
  } finally {
    mock.timers.reset();
  }
});

test("a refused twin hands the sound back to the video", async () => {
  mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  try {
    const { video, audio, twin } = await playing();
    twin.pause();
    audio.refuse = true;
    video.pause();
    await video.play();
    await flush();
    assert.equal(twin.active, false);
    assert.equal(video.muted, false);
  } finally {
    mock.timers.reset();
  }
});

test("unmuting the video while the twin has the sound unmutes the twin instead", async () => {
  mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  try {
    const { video, audio, twin } = await playing();
    // The reader had muted: the twin carries that.
    audio.muted = true;
    (twin as unknown as { wantMuted: boolean }).wantMuted = true;
    video.muted = false; // the phone's own controls
    assert.equal(audio.muted, false);
    assert.equal(video.muted, true);
    assert.equal(twin.muted, false);
  } finally {
    mock.timers.reset();
  }
});
