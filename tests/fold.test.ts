import assert from "node:assert/strict";
import { test } from "node:test";
import { FoldTracker, HIDE_AFTER, SHOW_AFTER } from "../src/fold.ts";

// A list 3000px tall in a 600px window, with a 100px block over its top.
const SH = 3000;
const CH = 600;
const END = SH - CH;
const at = (t: FoldTracker, top: number, scrollHeight = SH): boolean =>
  t.update({ top, scrollHeight, clientHeight: CH, foldHeight: 100 });

test("scrolling down past the block folds it; a twitch does not", () => {
  const t = new FoldTracker();
  assert.equal(at(t, 90), false, "still inside the block's own height");
  assert.equal(at(t, 101), false, "11px past it is a twitch");
  t.reset(200);
  assert.equal(at(t, 200 + HIDE_AFTER - 1), false);
  assert.equal(at(t, 200 + HIDE_AFTER), true);
});

test("coming back takes a deliberate run up, not a few pixels", () => {
  const t = new FoldTracker();
  at(t, 300);
  at(t, 400);
  assert.equal(t.folded, true);
  assert.equal(at(t, 390), true, "momentum settling");
  assert.equal(at(t, 420), true, "down again restarts the run");
  assert.equal(at(t, 420 - SHOW_AFTER + 1), true);
  assert.equal(at(t, 420 - SHOW_AFTER), false);
});

test("iOS bounce past the end is not a scroll up", () => {
  const t = new FoldTracker();
  at(t, END - 300);
  at(t, END);
  assert.equal(t.folded, true);
  // Overshoot to 80px past the end and spring back.
  for (const top of [END + 40, END + 80, END + 50, END + 10, END]) {
    assert.equal(at(t, top), true, `at ${top}`);
  }
});

test("the list's end moving (load more, a card hidden) never unfolds it", () => {
  const t = new FoldTracker();
  at(t, END - 300);
  at(t, END);
  assert.equal(t.folded, true);
  // The list got 120px shorter: the browser pulls scrollTop back by 120.
  assert.equal(at(t, END - 120, SH - 120), true);
  // Then grew back.
  assert.equal(at(t, END - 120, SH), true);
  // A real run up from there still works.
  assert.equal(at(t, END - 120 - SHOW_AFTER), false);
});

test("the old loop: fold, the end pulls back, fold stays — no flip-flop", () => {
  // Before the fix: folding grew the list, the end moved up, scrollTop was
  // clamped, and that read as scrolling up. Replay that sequence.
  const t = new FoldTracker();
  const flips: boolean[] = [];
  at(t, 1000);
  for (let i = 0; i < 20; i++) {
    const shown = !t.folded;
    // When shown the block costs 73px of window; folded, it does not.
    const client = shown ? CH - 73 : CH;
    const end = SH - client;
    const before = t.folded;
    t.update({ top: Math.min(1000 + i * 40, end), scrollHeight: SH, clientHeight: client, foldHeight: 100 });
    if (t.folded !== before) flips.push(t.folded);
  }
  assert.deepEqual(flips, [true]);
});

test("a short list never folds", () => {
  const t = new FoldTracker();
  // 680 tall in 600: 80px of scroll is less than the block plus a run.
  assert.equal(at(t, 0, 680), false);
  assert.equal(at(t, 80, 680), false);
});

test("back at the top always shows it", () => {
  const t = new FoldTracker();
  at(t, 500);
  at(t, 600);
  assert.equal(t.folded, true);
  assert.equal(at(t, 90), false);
  assert.equal(at(t, -30), false, "rubber band above the top");
});

test("reset unfolds and measures the next run from there", () => {
  const t = new FoldTracker();
  at(t, 500);
  at(t, 600);
  t.reset(600);
  assert.equal(t.folded, false);
  assert.equal(at(t, 600 + HIDE_AFTER - 1), false);
  assert.equal(at(t, 600 + HIDE_AFTER), true);
});
