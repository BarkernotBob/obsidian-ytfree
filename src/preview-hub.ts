/**
 * Hub in the Preview sheet (Isaiah, 2026-12-14): "In preview it should sit
 * between description and transcript." The sheet has no row of player
 * controls of its own to carry it, and its tab row is the line under the
 * picture, so Hub goes there, between the two tabs. It is a plain button, not a
 * tab: it opens nothing in the sheet, it leaves for the hub.
 *
 * Plain DOM so it can be tested without Obsidian.
 */
export function addPreviewHubTab(tabs: HTMLElement, onHub: () => void): HTMLButtonElement {
  const button = tabs.ownerDocument.createElement("button");
  button.type = "button";
  button.className = "ytfree-preview-hub";
  button.title = "Back to the hub";
  button.setAttribute("aria-label", "Back to the hub");
  button.textContent = "Hub";
  button.addEventListener("click", (e) => {
    e.preventDefault();
    onHub();
  });
  // Before Transcript; at the end when there is no transcript tab.
  const transcript = tabs.querySelector(":scope > .ytfree-preview-transcript-head");
  tabs.insertBefore(button, transcript);
  return button;
}
