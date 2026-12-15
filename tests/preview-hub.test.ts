/**
 * Hub in the Preview sheet sits between the Description and Transcript tabs
 * (Isaiah, 2026-12-14).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { addPreviewHubTab } from "../src/preview-hub.ts";

function tabs(withTranscript: boolean): HTMLElement {
  const doc = new Window().document as unknown as Document;
  const row = doc.createElement("div");
  row.className = "ytfree-preview-tabs";
  const describe = doc.createElement("button");
  describe.className = "ytfree-preview-disclose";
  row.appendChild(describe);
  if (withTranscript) {
    const transcript = doc.createElement("button");
    transcript.className = "ytfree-preview-transcript-head";
    row.appendChild(transcript);
  }
  return row;
}

test("Hub goes between Description and Transcript", () => {
  const row = tabs(true);
  addPreviewHubTab(row, () => {});
  const order = [...row.children].map((el) => el.className);
  assert.deepEqual(order, ["ytfree-preview-disclose", "ytfree-preview-hub", "ytfree-preview-transcript-head"]);
  assert.equal(row.children[1].textContent, "Hub");
});

test("with no transcript tab, Hub follows Description", () => {
  const row = tabs(false);
  addPreviewHubTab(row, () => {});
  const order = [...row.children].map((el) => el.className);
  assert.deepEqual(order, ["ytfree-preview-disclose", "ytfree-preview-hub"]);
});

test("pressing Hub calls back once", () => {
  const row = tabs(true);
  let opened = 0;
  const button = addPreviewHubTab(row, () => opened++);
  button.click();
  assert.equal(opened, 1);
});
