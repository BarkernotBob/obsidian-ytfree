/**
 * The video's details card sits on the line after the description heading
 * (Isaiah, 2026-12-13), so a heading fold hides it with the description.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { descriptionBodyLine, detailsCard } from "../src/details-card.ts";

const NOTE = ["---", "title: x", "---", "# Notes", "", "", "# Video Description", "Hello", "", "# Video Transcript", "t"];

test("the card's line is the one after the description heading, any spelling", () => {
  assert.equal(descriptionBodyLine(NOTE), 7);
  assert.equal(descriptionBodyLine(["## Description", "a"]), 1);
  assert.equal(descriptionBodyLine(["# Notes", "a"]), -1);
  // A heading on the last line has no body to put the card in.
  assert.equal(descriptionBodyLine(["# Notes", "# Video Description"]), -1);
});

function decorations(doc: string, on: boolean): Array<{ from: number; block: boolean }> {
  const state = EditorState.create({
    doc,
    extensions: detailsCard(() => (on ? { key: "k", render: () => {} } : null)),
  });
  const out: Array<{ from: number; block: boolean }> = [];
  for (const source of state.facet(EditorView.decorations)) {
    const set = typeof source === "function" ? source(null as never) : source;
    set.between(0, state.doc.length, (from, _to, value) => {
      out.push({ from, block: Boolean((value.spec as { block?: boolean }).block) });
    });
  }
  return out;
}

test("one block widget at the start of the description's first line", () => {
  const doc = NOTE.join("\n");
  const found = decorations(doc, true);
  assert.equal(found.length, 1);
  assert.equal(found[0].from, doc.indexOf("Hello"));
  assert.ok(found[0].block);
});

test("nothing drawn when the host says no (Source mode, not a video note)", () => {
  assert.equal(decorations(NOTE.join("\n"), false).length, 0);
});
