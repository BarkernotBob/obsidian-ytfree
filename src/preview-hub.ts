/**
 * Hub in the Preview sheet (Isaiah, 2026-12-14): "In preview it should sit
 * between description and transcript." The sheet has no row of player
 * controls of its own to carry it, and its tab row is the line under the
 * picture, so Hub goes there, between the two tabs. It is a plain button, not a
 * tab: it opens nothing in the sheet, it leaves for the hub.
 *
 * Built with Obsidian's `createEl` (the store scan warns on `createElement`);
 * the test stubs it.
 */
export function addPreviewHubTab(tabs: HTMLElement, onHub: () => void): HTMLButtonElement {
  const button = tabs.createEl("button", {
    cls: "ytfree-preview-hub",
    text: "Hub",
    title: "Back to the hub",
    attr: { type: "button", "aria-label": "Back to the hub" },
  });
  button.addEventListener("click", (e) => {
    e.preventDefault();
    onHub();
  });
  // Before Transcript; at the end when there is no transcript tab.
  const transcript = tabs.querySelector(":scope > .ytfree-preview-transcript-head");
  tabs.insertBefore(button, transcript);
  return button;
}
