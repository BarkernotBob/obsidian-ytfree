/**
 * A button that acts on the first tap, inside a note's editor on a phone
 * (Isaiah, 2026-12-15: "Clicking the channel or subscribe button in a video
 * description should open it. Right now it's opening the keyboard and I have
 * to click it again").
 *
 * The details card sits in the editor. On iOS a tap there first focuses the
 * editor, which raises the keyboard and folds the video away, and WebKit drops
 * the click of a tap whose first effect changed the page. So:
 *
 * - `mousedown`'s default (moving focus into the editor) is cancelled, on every
 *   platform: pressing a button on the card is never a request to type.
 * - A touch acts on `pointerup`, before WebKit decides about the click, as long
 *   as the finger did not travel (a scroll that starts on the card stays a
 *   scroll; the browser sends `pointercancel` for those anyway).
 * - The click that may follow is then swallowed, so one tap is one action. A
 *   click with no touch before it (a mouse, a keyboard's Enter) acts as usual.
 */

/** How far a finger may move and still count as a tap, in CSS pixels. */
const TAP_SLOP_PX = 10;
/** A click this soon after a touch already acted on is that same tap. */
const SAME_TAP_MS = 800;

export function onFirstTap(el: HTMLElement, run: () => void, now: () => number = () => Date.now()): void {
  let start: { id: number; x: number; y: number } | null = null;
  let actedAt = -Infinity;

  el.addEventListener("mousedown", (evt) => evt.preventDefault());
  el.addEventListener("pointerdown", (evt) => {
    start = evt.pointerType === "touch" ? { id: evt.pointerId, x: evt.clientX, y: evt.clientY } : null;
  });
  el.addEventListener("pointercancel", () => {
    start = null;
  });
  el.addEventListener("pointerup", (evt) => {
    const from = start;
    start = null;
    if (!from || evt.pointerId !== from.id) return;
    if (Math.hypot(evt.clientX - from.x, evt.clientY - from.y) > TAP_SLOP_PX) return;
    actedAt = now();
    run();
  });
  el.addEventListener("click", (evt) => {
    evt.preventDefault();
    if (now() - actedAt < SAME_TAP_MS) return;
    run();
  });
}
