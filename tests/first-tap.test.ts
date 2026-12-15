/**
 * The details card's buttons act on the first tap (Isaiah, 2026-12-15).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { onFirstTap } from "../src/first-tap.ts";

function setup() {
  const win = new Window();
  const button = win.document.createElement("button") as unknown as HTMLElement;
  win.document.body.appendChild(button as unknown as Node);
  let ran = 0;
  let clock = 1000;
  onFirstTap(button, () => ran++, () => clock);
  const pointer = (type: string, x = 5, y = 5, pointerType = "touch") =>
    button.dispatchEvent(new win.PointerEvent(type, { pointerId: 1, pointerType, clientX: x, clientY: y, bubbles: true }) as unknown as Event);
  const click = () => {
    const evt = new win.MouseEvent("click", { bubbles: true, cancelable: true }) as unknown as Event;
    button.dispatchEvent(evt);
    return evt;
  };
  return {
    win,
    button,
    pointer,
    click,
    ran: () => ran,
    tick: (ms: number) => {
      clock += ms;
    },
  };
}

test("a touch acts on pointerup, and the click after it does not act again", () => {
  const t = setup();
  t.pointer("pointerdown");
  t.pointer("pointerup");
  assert.equal(t.ran(), 1);
  t.tick(100);
  t.click();
  assert.equal(t.ran(), 1);
});

test("a touch that moved is a scroll, not a tap", () => {
  const t = setup();
  t.pointer("pointerdown", 5, 5);
  t.pointer("pointerup", 5, 40);
  assert.equal(t.ran(), 0);
});

test("a cancelled touch does nothing", () => {
  const t = setup();
  t.pointer("pointerdown");
  t.pointer("pointercancel");
  t.pointer("pointerup");
  assert.equal(t.ran(), 0);
});

test("a mouse click acts on click", () => {
  const t = setup();
  t.pointer("pointerdown", 5, 5, "mouse");
  t.pointer("pointerup", 5, 5, "mouse");
  assert.equal(t.ran(), 0);
  t.click();
  assert.equal(t.ran(), 1);
});

test("a later click is its own action", () => {
  const t = setup();
  t.pointer("pointerdown");
  t.pointer("pointerup");
  t.tick(2000);
  t.click();
  assert.equal(t.ran(), 2);
});

test("pressing the button does not move focus", () => {
  const t = setup();
  const evt = new t.win.MouseEvent("mousedown", { bubbles: true, cancelable: true }) as unknown as Event;
  t.button.dispatchEvent(evt);
  assert.equal(evt.defaultPrevented, true);
});
