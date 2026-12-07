/**
 * Just enough of the `obsidian` module to build the real Preview sheet and the
 * real player in a plain browser page, for `scripts/preview-landscape-harness.mjs`.
 * Layout only: nothing here loads media or talks to a vault.
 */
type Attrs = { cls?: string | string[]; text?: string; attr?: Record<string, string | number | boolean | null>; type?: string; value?: string };

const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
function make(this: HTMLElement, tag: string, o: Attrs | string = {}, cb?: (el: HTMLElement) => void): HTMLElement {
  const opts = typeof o === "string" ? { cls: o } : o;
  const el = document.createElement(tag);
  if (opts.cls) el.className = Array.isArray(opts.cls) ? opts.cls.join(" ") : opts.cls;
  if (opts.text !== undefined) el.textContent = opts.text;
  if (opts.type) el.setAttribute("type", opts.type);
  if (opts.value !== undefined) (el as HTMLInputElement).value = opts.value;
  for (const [k, v] of Object.entries(opts.attr ?? {})) if (v !== null && v !== false) el.setAttribute(k, String(v));
  this.appendChild(el);
  cb?.(el);
  return el;
}
Object.assign(proto, {
  createEl: make,
  createDiv(this: HTMLElement, o?: Attrs | string) { return make.call(this, "div", o); },
  createSpan(this: HTMLElement, o?: Attrs | string) { return make.call(this, "span", o); },
  addClass(this: HTMLElement, ...c: string[]) { this.classList.add(...c); },
  removeClass(this: HTMLElement, ...c: string[]) { this.classList.remove(...c); },
  toggleClass(this: HTMLElement, c: string, on: boolean) { this.classList.toggle(c, on); },
  hasClass(this: HTMLElement, c: string) { return this.classList.contains(c); },
  empty(this: HTMLElement) { this.replaceChildren(); },
  setText(this: HTMLElement, t: string) { this.textContent = t; },
  appendText(this: HTMLElement, t: string) { this.append(t); },
  setAttr(this: HTMLElement, k: string, v: string) { this.setAttribute(k, v); },
  show(this: HTMLElement) { this.style.display = ""; },
  hide(this: HTMLElement) { this.style.display = "none"; },
  isShown(this: HTMLElement) { return this.style.display !== "none"; },
  setCssProps(this: HTMLElement, p: Record<string, string>) { for (const [k, v] of Object.entries(p)) this.style.setProperty(k, v); },
  instanceOf(this: HTMLElement, t: unknown) { return this instanceof (t as typeof HTMLElement); },
});
(globalThis as Record<string, unknown>).activeDocument = document;
(globalThis as Record<string, unknown>).activeWindow = window;
(globalThis as Record<string, unknown>).createDiv = (o?: Attrs | string) => make.call(document.body, "div", o);

export const Platform = {
  isMobile: true, isPhone: true, isTablet: false, isMobileApp: true, isDesktopApp: false, isDesktop: false,
  isIosApp: true, isAndroidApp: false, isMacOS: false, isWin: false, isLinux: false, isSafari: true,
};

export function setIcon(el: HTMLElement, _name: string): void {
  el.querySelector("svg")?.remove();
  el.insertAdjacentHTML("beforeend", `<svg class="svg-icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/></svg>`);
}
export function addIcon(): void {}
export function normalizePath(p: string): string { return p; }
export async function requestUrl(): Promise<never> { throw new Error("offline harness"); }

export class Modal {
  containerEl: HTMLElement;
  modalEl: HTMLElement;
  contentEl: HTMLElement;
  titleEl: HTMLElement;
  constructor(public app: unknown) {
    this.containerEl = document.createElement("div");
    this.containerEl.className = "modal-container mod-dim";
    this.containerEl.createDiv({ cls: "modal-bg" });
    this.modalEl = this.containerEl.createDiv({ cls: "modal" });
    const header = this.modalEl.createDiv({ cls: "modal-header" });
    this.titleEl = header.createDiv({ cls: "modal-title" });
    this.modalEl.createDiv({ cls: "modal-close-button" });
    this.contentEl = this.modalEl.createDiv({ cls: "modal-content" });
  }
  open(): void { document.body.appendChild(this.containerEl); this.onOpen(); }
  close(): void { this.onClose(); this.containerEl.remove(); }
  onOpen(): void {}
  onClose(): void {}
}
export class Notice { constructor(_m: string) {} hide(): void {} }
export class Menu { addItem(): this { return this; } addSeparator(): this { return this; } showAtMouseEvent(): void {} showAtPosition(): void {} }
export class ItemView { constructor(public leaf: unknown) {} }
export class PluginSettingTab { constructor(public app: unknown, public plugin: unknown) {} }
export class Setting { constructor(_el: HTMLElement) {} setName(): this { return this; } setDesc(): this { return this; } addButton(): this { return this; } addToggle(): this { return this; } addText(): this { return this; } }
export class TFile {}
export class TFolder {}
export class WorkspaceLeaf {}
export class Component {}
export class MarkdownRenderChild {}
export class Plugin {}
export class ButtonComponent {}
export class FileSystemAdapter {}
export class MarkdownView {}
export class App {}
export type MarkdownPostProcessorContext = unknown;
export const editorInfoField = {};
export const editorLivePreviewField = {};
