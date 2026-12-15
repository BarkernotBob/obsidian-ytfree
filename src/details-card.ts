/**
 * The video's details at the top of its open description (Isaiah, 2026-12-13).
 *
 * The title, the length, the upload date and the channel with Subscribe used
 * to sit under the player on every video note — a row of height the reader paid
 * for whether or not they wanted it. Now they are where the reader looks for
 * them: the first thing inside the Video Description section, so they show only
 * while that section is unfolded.
 *
 * A CodeMirror block widget on the line after the description heading, in Live
 * Preview only. It sits inside the range a heading fold replaces, so folding
 * the description folds the card away with it. Block widgets cannot come from
 * a view plugin, hence the state field.
 */

import { StateField } from "@codemirror/state";
import type { EditorState, Extension, Transaction } from "@codemirror/state";
import { Decoration, EditorView, WidgetType } from "@codemirror/view";
import type { DecorationSet } from "@codemirror/view";
import { SECTION_HEADINGS } from "./sections.ts";

/** What the host knows about this editor's note, or null to draw nothing. */
export interface DetailsCardSource {
  /** Changes whenever the card would draw differently (the video, the mode). */
  key: string;
  render: (host: HTMLElement) => void;
}

/** The 0-based line after the description heading, or -1. Stops at the heading. */
export function descriptionBodyLine(lines: Iterable<string>): number {
  const wanted = new Set(SECTION_HEADINGS.description);
  let i = 0;
  let found = -1;
  for (const line of lines) {
    if (found >= 0) return i;
    if (wanted.has(line.trim())) found = i;
    i++;
  }
  return -1;
}

class DetailsCardWidget extends WidgetType {
  private readonly key: string;
  private readonly render: (host: HTMLElement) => void;

  constructor(key: string, render: (host: HTMLElement) => void) {
    super();
    this.key = key;
    this.render = render;
  }

  eq(other: DetailsCardWidget): boolean {
    return other.key === this.key;
  }

  toDOM(): HTMLElement {
    const host = createDiv({ cls: "ytfree-details-card", attr: { contenteditable: "false" } });
    this.render(host);
    return host;
  }

  // Its buttons are ours, not the editor's: a tap must not move the caret.
  ignoreEvent(): boolean {
    return true;
  }
}

interface CardState {
  key: string;
  line: number;
  decorations: DecorationSet;
}

function build(state: EditorState, source: DetailsCardSource | null): CardState {
  if (!source) return { key: "", line: -1, decorations: Decoration.none };
  const doc = state.doc;
  const index = descriptionBodyLine(doc.iterLines());
  if (index < 0 || index >= doc.lines) return { key: source.key, line: -1, decorations: Decoration.none };
  const pos = doc.line(index + 1).from;
  const widget = Decoration.widget({
    widget: new DetailsCardWidget(source.key, source.render),
    block: true,
    side: -1,
  });
  return { key: source.key, line: index, decorations: Decoration.set([widget.range(pos)]) };
}

/**
 * The editor extension. `sourceFor` is asked on every transaction, so it must
 * be cheap (a cache lookup); the document is only scanned when it changed or
 * the answer did.
 */
export function detailsCard(sourceFor: (state: EditorState) => DetailsCardSource | null): Extension {
  const field = StateField.define<CardState>({
    create: (state) => build(state, sourceFor(state)),
    update: (value, tr: Transaction) => {
      const source = sourceFor(tr.state);
      const key = source?.key ?? "";
      if (!tr.docChanged && key === value.key) return value;
      return build(tr.state, source);
    },
    provide: (f) => EditorView.decorations.from(f, (value) => value.decorations),
  });
  return field;
}
