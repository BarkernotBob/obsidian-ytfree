/**
 * The "Send feedback" screen (docs/V1-SCOPE-FEEDBACK.md). Reached from the
 * command palette, Settings, the hub's menu and the player's ⋯ pop-out.
 *
 * Nothing is sent from here: Open on GitHub hands a pre-filled issue form to
 * the browser, where the person presses Submit; Copy puts the same text on the
 * clipboard. The app info block is shown in full before either.
 */

import { Modal, Notice, requestUrl, setIcon } from "obsidian";
import type { App } from "obsidian";
import {
  FEEDBACK_KINDS,
  FEEDBACK_RELAY_URL,
  appInfoLines,
  issueUrl,
  kindInfo,
  readRelayAnswer,
  relayPayload,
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
    this.modalEl.addClass("ytfree-feedback-modal");
    contentEl.addClass("ytfree-feedback");
    this.setTitle("Send feedback");

    contentEl.createEl("p", {
      cls: "ytfree-feedback-intro",
      text: "Found a bug or have an idea? Tell us here.",
    });

    // One row of three, one pressed: a choice you can see all of at once.
    const kinds = contentEl.createDiv({
      cls: "ytfree-feedback-kinds",
      attr: { role: "radiogroup", "aria-label": "What kind of feedback?" },
    });
    const kindButtons = new Map<FeedbackKind, HTMLButtonElement>();

    const text = contentEl.createEl("textarea", {
      cls: "ytfree-feedback-text",
      attr: { rows: "5", "aria-label": "Your feedback" },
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
        attr: { type: "button", role: "radio", "aria-label": info.label },
      });
      setIcon(button.createSpan({ cls: "ytfree-feedback-kind-icon" }), info.icon);
      button.createSpan({ cls: "ytfree-feedback-kind-label", text: info.short });
      button.addEventListener("click", () => {
        this.kind = info.kind;
        paintKind();
      });
      kindButtons.set(info.kind, button);
    }
    paintKind();

    // The app info: one card, a switch in its header, every line that would go
    // underneath, and the promise of what never goes at its foot.
    const card = contentEl.createDiv({ cls: "ytfree-feedback-card" });
    const head = card.createDiv({ cls: "ytfree-feedback-card-head" });
    head.createSpan({ cls: "ytfree-feedback-card-title", text: "Include app info" });
    const toggle = head.createDiv({
      cls: "checkbox-container is-enabled",
      attr: { role: "switch", "aria-checked": "true", "aria-label": "Include app info", tabindex: "0" },
    });
    const lines = appInfoLines(this.env);
    const list = card.createDiv({ cls: "ytfree-feedback-info" });
    for (const line of lines) {
      const at = line.indexOf(": ");
      const row = list.createDiv({ cls: "ytfree-feedback-info-line" });
      row.createSpan({ cls: "ytfree-feedback-info-key", text: line.slice(0, at) });
      row.createSpan({ cls: "ytfree-feedback-info-value", text: line.slice(at + 2) });
    }
    card.createDiv({
      cls: "ytfree-feedback-note",
      text: "Never includes video titles, channels, notes or your vault name.",
    });
    const flip = (): void => {
      this.attachInfo = !this.attachInfo;
      toggle.toggleClass("is-enabled", this.attachInfo);
      toggle.setAttribute("aria-checked", String(this.attachInfo));
      card.toggleClass("is-off", !this.attachInfo);
    };
    toggle.addEventListener("click", flip);
    toggle.addEventListener("keydown", (event) => {
      if (event.key !== " " && event.key !== "Enter") return;
      event.preventDefault();
      flip();
    });

    const ready = (): boolean => {
      if (text.value.trim()) return true;
      new Notice("YouTube for You: write a few words first.");
      text.focus();
      return false;
    };
    const info = (): string[] | null => (this.attachInfo ? lines : null);

    const openOnGitHub = (): void => {
      if (!ready()) return;
      if (trimText(text.value).cut) {
        new Notice("YouTube for You: that was too long for one GitHub link, so the end was cut. Copy keeps all of it.", 10000);
      }
      window.open(issueUrl(this.kind, text.value, info()));
      this.close();
    };
    const copyReport = (): void => {
      if (!ready()) return;
      void navigator.clipboard.writeText(reportText(this.kind, text.value, info())).then(
        () => new Notice("YouTube for You: feedback copied. Paste it wherever you like."),
        () => new Notice("YouTube for You: could not copy. Select the text and copy it yourself."),
      );
    };

    const buttons = contentEl.createDiv({ cls: "ytfree-feedback-buttons" });

    if (!FEEDBACK_RELAY_URL) {
      const open = buttons.createEl("button", { cls: "mod-cta", text: "Open on GitHub", attr: { type: "button" } });
      open.addEventListener("click", openOnGitHub);
      const copy = buttons.createEl("button", {
        cls: "ytfree-feedback-secondary",
        text: "No GitHub account? Copy instead",
        attr: { type: "button" },
      });
      copy.addEventListener("click", copyReport);
      return;
    }

    // Send: no account, no browser. The report becomes a public GitHub issue,
    // and the line under the button says so before anything is pressed.
    const send = buttons.createEl("button", { cls: "mod-cta", text: "Send", attr: { type: "button" } });
    buttons.createDiv({
      cls: "ytfree-feedback-public",
      text: "Posted publicly as a GitHub issue. No account needed.",
    });
    const others = buttons.createDiv({ cls: "ytfree-feedback-others" });
    const open = others.createEl("button", { cls: "ytfree-feedback-secondary", text: "Open on GitHub", attr: { type: "button" } });
    open.addEventListener("click", openOnGitHub);
    const copy = others.createEl("button", { cls: "ytfree-feedback-secondary", text: "Copy", attr: { type: "button" } });
    copy.addEventListener("click", copyReport);

    send.addEventListener("click", () => {
      if (!ready() || send.disabled) return;
      send.disabled = true;
      send.setText("Sending…");
      void this.sendToRelay(text.value, info()).then((done) => {
        if (done) {
          this.close();
          return;
        }
        send.disabled = false;
        send.setText("Send");
      });
    });
  }

  /** True when the report was filed; otherwise a notice says why and offers Copy. */
  private async sendToRelay(text: string, info: string[] | null): Promise<boolean> {
    try {
      const response = await requestUrl({
        url: FEEDBACK_RELAY_URL,
        method: "POST",
        // Plain text, not JSON: Apps Script answers a JSON content type with a
        // preflight it cannot serve on some platforms; the body is JSON all the same.
        contentType: "text/plain;charset=utf-8",
        body: JSON.stringify(relayPayload(this.kind, text, info)),
        throw: false,
      });
      const outcome = readRelayAnswer(response.status, response.text);
      if (outcome.ok) {
        new Notice(`YouTube for You: thanks! Your feedback was sent${outcome.issue ? ` (#${outcome.issue})` : ""}.`, 8000);
        return true;
      }
      new Notice(`YouTube for You: could not send it (${outcome.reason}). Try again, or use Copy.`, 10000);
    } catch {
      new Notice("YouTube for You: could not send it. Check your connection, or use Copy.", 10000);
    }
    return false;
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
