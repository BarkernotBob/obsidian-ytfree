/**
 * The "Send feedback" screen (docs/V1-SCOPE-FEEDBACK.md). Reached from the
 * command palette, Settings, the hub's menu and the player's ⋯ pop-out.
 *
 * Nothing is sent from here: Open on GitHub hands a pre-filled issue form to
 * the browser, where the person presses Submit; Copy puts the same text on the
 * clipboard. The app info block is shown in full before either.
 */

import { Modal, Notice } from "obsidian";
import type { App } from "obsidian";
import {
  FEEDBACK_KINDS,
  appInfoLines,
  issueUrl,
  kindInfo,
  reportText,
  trimText,
} from "./feedback.ts";
import type { FeedbackEnv, FeedbackKind } from "./feedback.ts";

export class FeedbackModal extends Modal {
  private kind: FeedbackKind;
  private attachInfo = true;

  constructor(
    app: App,
    private env: FeedbackEnv,
    kind: FeedbackKind = "bug",
  ) {
    super(app);
    this.kind = kind;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("ytfree-feedback");
    this.setTitle("Send feedback");

    contentEl.createEl("p", {
      cls: "ytfree-feedback-intro",
      text: "Report a bug, suggest an idea, or tell us anything. It opens as a GitHub issue you can review before sending.",
    });

    // Three buttons, one pressed: a choice you can see all of at once.
    const kinds = contentEl.createDiv({ cls: "ytfree-feedback-kinds", attr: { role: "radiogroup", "aria-label": "What kind?" } });
    const kindButtons = new Map<FeedbackKind, HTMLButtonElement>();

    const text = contentEl.createEl("textarea", {
      cls: "ytfree-feedback-text",
      attr: { rows: "6", "aria-label": "Tell us" },
    });

    const paintKind = (): void => {
      for (const [k, b] of kindButtons) {
        b.toggleClass("is-active", k === this.kind);
        b.setAttribute("aria-checked", String(k === this.kind));
      }
      text.placeholder = kindInfo(this.kind).placeholder;
    };
    for (const info of FEEDBACK_KINDS) {
      const button = kinds.createEl("button", {
        cls: "ytfree-feedback-kind",
        text: info.label,
        attr: { type: "button", role: "radio" },
      });
      button.addEventListener("click", () => {
        this.kind = info.kind;
        paintKind();
      });
      kindButtons.set(info.kind, button);
    }
    paintKind();

    // The app info: a switch, and underneath it every line that would go.
    const infoRow = contentEl.createEl("label", { cls: "ytfree-feedback-info-row" });
    const box = infoRow.createEl("input", { attr: { type: "checkbox" } });
    box.checked = this.attachInfo;
    infoRow.createSpan({ text: "Attach app info" });
    const lines = appInfoLines(this.env);
    const preview = contentEl.createEl("pre", { cls: "ytfree-feedback-info", text: lines.join("\n") });
    box.addEventListener("change", () => {
      this.attachInfo = box.checked;
      preview.toggleClass("is-off", !box.checked);
    });
    contentEl.createEl("p", {
      cls: "ytfree-feedback-note",
      text: "No video titles, channels, notes or vault names are ever included.",
    });

    const buttons = contentEl.createDiv({ cls: "ytfree-feedback-buttons" });
    const copy = buttons.createEl("button", { text: "Copy instead", attr: { type: "button" } });
    const open = buttons.createEl("button", { cls: "mod-cta", text: "Open on GitHub", attr: { type: "button" } });

    const ready = (): boolean => {
      if (text.value.trim()) return true;
      new Notice("YouTube for You: write a few words first.");
      text.focus();
      return false;
    };
    const warnIfCut = (): void => {
      if (trimText(text.value).cut) {
        new Notice("YouTube for You: that was too long for one GitHub link, so the end was cut. Copy instead keeps all of it.", 10000);
      }
    };
    const info = (): string[] | null => (this.attachInfo ? lines : null);

    open.addEventListener("click", () => {
      if (!ready()) return;
      warnIfCut();
      window.open(issueUrl(this.kind, text.value, info()));
      this.close();
    });
    copy.addEventListener("click", () => {
      if (!ready()) return;
      void navigator.clipboard.writeText(reportText(this.kind, text.value, info())).then(
        () => new Notice("YouTube for You: feedback copied. Paste it wherever you like."),
        () => new Notice("YouTube for You: could not copy. Select the text and copy it yourself."),
      );
    });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
