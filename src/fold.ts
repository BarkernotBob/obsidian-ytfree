/**
 * When the phone hub's top block (filter box, pills, count) folds away.
 *
 * Isaiah, 2026-12-01: the fold "gets real jumpy at the bottom and will pop up
 * really jerky and before you've even scrolled up". Three causes, each handled
 * here or by the layout:
 *
 * 1. **A feedback loop.** The block used to be `display: none`, so folding it
 *    made the list taller. Near the end of the list a taller list has less to
 *    scroll, the browser pulls `scrollTop` back, that reads as scrolling up,
 *    the block comes back, the list gets shorter — and round again, dozens of
 *    times from one swipe. The block now floats over the list and slides away
 *    (`transform`), so folding it changes no size at all. As a second guard,
 *    any change in how far the list can scroll (more cards loaded, a card
 *    hidden, the block itself changing height) re-anchors without folding or
 *    unfolding: only a hand moves the block.
 * 2. **iOS bounce.** Past either end the scroller overshoots and springs back,
 *    and the spring back is "upwards". Positions are clamped to the real range
 *    first, so a bounce is no movement at all.
 * 3. **A hair trigger.** 8px each way, measured from the last event, so a
 *    finger lifting or momentum settling flipped it. Now it takes a run of
 *    `HIDE_AFTER` down to fold and `SHOW_AFTER` up to unfold, measured from
 *    where the run started; a reversal starts a new run.
 */

/** Scroll down this far in one run to fold the block away. */
export const HIDE_AFTER = 24;
/** Scroll up this far in one run to bring it back: a deliberate move, not a twitch. */
export const SHOW_AFTER = 56;

export interface ScrollMetrics {
  /** `scrollTop` as the browser reports it — may be out of range during a bounce. */
  top: number;
  scrollHeight: number;
  clientHeight: number;
  /** Height of the floating block: within this of the top it always shows. */
  foldHeight: number;
}

export class FoldTracker {
  /** True while the block is folded away. */
  folded = false;
  /** Where the current run started (lowest point while showing, highest while folded). */
  private anchor = 0;
  /** The scroll range at the last event; a change means the content moved, not the hand. */
  private range = -1;

  /** Feed one scroll event. Returns whether the block should be folded now. */
  update(m: ScrollMetrics): boolean {
    const range = Math.max(0, m.scrollHeight - m.clientHeight);
    const top = Math.min(Math.max(m.top, 0), range);

    if (top <= m.foldHeight || range <= m.foldHeight + HIDE_AFTER) {
      // At the top, or a list too short to be worth folding for.
      this.folded = false;
      this.anchor = top;
      this.range = range;
      return this.folded;
    }

    if (range !== this.range) {
      // The content changed size under us: start over from here, change nothing.
      this.range = range;
      this.anchor = top;
      return this.folded;
    }

    if (this.folded) {
      this.anchor = Math.max(this.anchor, top);
      if (this.anchor - top >= SHOW_AFTER) {
        this.folded = false;
        this.anchor = top;
      }
    } else {
      this.anchor = Math.min(this.anchor, top);
      if (top - this.anchor >= HIDE_AFTER) {
        this.folded = true;
        this.anchor = top;
      }
    }
    return this.folded;
  }

  /** Unfold now (the filter button), and measure the next run from `top`. */
  reset(top: number): void {
    this.folded = false;
    this.anchor = Math.max(0, top);
  }
}
