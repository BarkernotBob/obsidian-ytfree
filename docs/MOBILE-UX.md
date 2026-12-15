# Mobile UX — menu structure and layout rules

Scope: Obsidian on a **phone** (`Platform.isPhone`). Tablets and desktop keep the
existing two-column hub and the floating pinned player.

Two surfaces: the **hub view** (`ytfree-hub`) and the **docked player** inside a
Watch Later note.

---

## 1. The hub — menu structure

> **Current layout (0.2.4, Isaiah 2026-12-15).** The drawings below are the
> first version. Now the top of the phone hub is one block: three equal 48pt
> buttons spread across the width (Filter, Search YouTube, Sync), then the
> pills Inbox · Saved · Everything · More, then the count. More opens a menu of
> In progress, History and Hidden, and reads as the chosen one's name while it
> is showing. Filter opens the panel: the "Filter these videos" box, then the
> channels; it is lit while a query or a channel narrows the list. Scrolling
> down slides the whole block away; scrolling up brings it back. The rules
> below (selection closes the panel, overlay not a row) still hold.

One screen, three zones, and only one of them is a menu.

```
┌────────────────────────────────────────────────┐
│  [ New · All channels              ⌄ ] [ ⟳ ]   │  chrome — 40pt, fixed
├────────────────────────────────────────────────┤
│  12 of 340 videos · 41 channels · checked 2h   │  status — 1.8em, reserved
├────────────────────────────────────────────────┤
│                                                │
│   ┌──────┐  How Convection Currents Work…    │ │
│   │thumb │  Veritasium · 3 days ago          │×│  list — everything else
│   └──────┘ ─────────────────────────────────┴─┤
│   ┌──────┐  The Problem With Capitalism      │ │
│   │  ✓   │  SmarterEveryDay · 1 week ago     │×│
│   └──────┘ ─────────────────────────────────┴─┤
│                                                │
└────────────────────────────────────────────────┘
```

### The disclosure button is the whole menu

There is exactly **one** menu control. Its label is the current selection, so the
menu is closed by default and the screen is a video list.

Tapping it opens one panel containing **both** sections:

```
┌────────────────────────────────────────────────┐
│  [ New · All channels              ⌃ ] [ ⟳ ]   │
├────────────────────────────────────────────────┤
│  SHOW                                          │
│  [   New   ] [   All   ] [   Kept   ]          │  three equal chips, one row
│  CHANNELS                                      │
│  All channels                             340  │
│  3Blue1Brown                                4  │  vertical scroll, 44pt rows
│  Veritasium                                 2  │
│  …                                             │
├─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─┤
│  (dimmed video list — tap to dismiss)          │
└────────────────────────────────────────────────┘
```

### Rules

1. **Any selection closes the panel.** Picking a filter chip or a channel applies
   it and collapses the menu. That is the whole point: the menu is a detour, not
   a permanent column stealing half the screen.
2. **The panel is an overlay, not a row.** It is absolutely positioned over the
   list. Opening and closing it therefore resizes nothing and moves nothing in
   the list underneath.
3. **The panel has a fixed height** (62% of the body) whatever is in it, and
   scrolls internally. Switching sections can never resize it under your thumb.
4. **Nothing scrolls horizontally, anywhere.** The channel list is vertical. The
   filter chips are three `flex: 1` buttons on one row. The card is
   `thumb | title (flex, min-width:0) | dismiss`, so the title takes the slack
   instead of overflowing.
5. **The label never reflows the bar.** The disclosure button is `flex: 1` with
   `min-width: 0` and ellipsis, so a long channel name truncates rather than
   pushing the sync button off-screen.
6. **The state marker costs no width.** Kept/dismissed is a badge over the
   thumbnail's top-left corner, not a column. Marking an item Kept still moves
   nothing (existing rule, cheaper implementation).
7. Touch targets: 44pt for the dismiss button and the channel rows, 40pt for the
   chrome.
8. **The second line is two segments, and no more.** Everything else the item
   knows is shown, not written — see below.

### Card anatomy (phone)

```
 104×58 thumb      title, 2-line clamp, always visible          ┌ 56pt, stretched
 ┌────────┐        ────────────────────────────────────────    │┌────┐
 │  ✓     │        channel · age                               ││ ×  │
 └────────┘        ────────────────────────────────────────    │└────┘
      ↑ state badge, absolute                                  ↑ divider meets
 ───────────────────────────────────────────────────────────────  the separators
      ↑ 1px separator, full bleed
```

76pt rows, square corners, full-bleed hairlines. Rows are a *list*, not floating
cards: with nothing between them the dismiss column's divider had nothing to
meet, which is what made it read as a stray stub of line. The column is
`align-self: stretch`, so it runs from the row's top edge to the hairline below
it — not `height: 100%`, which measures against a box that is only definite by
accident when the row centres its children.

The title is the widest element and gets whatever the two fixed columns do not
use — on a 390pt phone that is ~198pt, two real lines of title.

### What the second line says, and what it shows instead

On a phone the line is **`channel · age`**. It used to run to seven segments
(channel, age, views, Short, Watch Later, Search, Watched) in a ~180pt column,
so it truncated mid-word and every row broke in a different place.

Nothing was dropped except the view count; the rest moved to where it costs no
width and reads faster:

| fact | where it lives now |
|---|---|
| Short | duration badge, thumbnail corner |
| Watched | the dimmed thumbnail |
| Kept / Dismissed | the state badge |
| Watch Later / Search | in the age's place, only when there is no publish date |
| views | gone — it is not what you choose by |

`deskSub` and `phoneSub` (`src/subscriptions.ts`) are the two pure functions
that build the line; the desktop's is unchanged. Search results follow the same
rule: no view count on a phone, duration badge kept, because that *is* what you
choose by.

### Tap states

iOS applies `:hover` on tap and leaves it applied, so a desktop hover grey stuck
to whatever you last touched. Every hover rule in `styles.css` is behind
`@media (hover: hover) and (pointer: fine)`, and the phone hub additionally sets
`-webkit-tap-highlight-color: transparent` and neutralises `:focus`/`:active` on
the icon buttons — the two states iOS adds on its own.

---

## 2. The docked player — clearing Obsidian's own chrome

On a phone Obsidian's view header (back, note title, `⋯`) is **`position: fixed`**
and floats over the top of `.view-content`:

```css
.is-phone.is-floating-nav      { --view-header-position: fixed; }
.is-phone … [data-type="markdown"] { --view-top-spacing: 0; }
.is-phone … .markdown-source-view > .cm-editor > .cm-scroller {
  padding-top: var(--view-top-spacing-markdown);
}
```

Markdown views zero the spacing on the container and re-apply it **inside** the
CodeMirror scroller. The docked player is prepended *before* that scroller, so it
inherited no spacing at all and sat underneath the floating header — and inside
the `--view-top-fade-mask` that dims the first few pixels of `.view-content`.

**Fix.** Two lines, no `!important`, no measuring:

- `.ytfree-docked` reserves the top spacing as padding, so the video starts
  below the header and past the fade.
- The docked wrapper redefines `--view-top-spacing-markdown` on the following
  `.markdown-source-view`, so the scroller does **not** reserve the same ~100pt a
  second time and the note text starts directly under the video.

**How much spacing.** `--view-top-spacing-markdown` is
`safe-area-inset-top + view-header-height + 16px`. Only the first two terms are
the header; the 16px is the gap Obsidian leaves before a note's *text*. A video
is not text, and against the bottom of the header is where a player belongs, so
the padding is `max(0px, calc(var(--view-top-spacing-markdown, 0px) - var(--size-4-4, 16px)))`
— measured 107px → 91px on a 390pt phone.

Both are reserved from mount, before anything is fetched, so nothing moves later.
When the player is closed the wrapper is removed and the scroller's own spacing
comes back on its own.

Where the variable is undefined (floating nav off, tablet, desktop) the fallback
is `0px` and the header is in normal flow — nothing to clear, nothing changes.

---

### The hub root must not scroll

Obsidian styles the view container at `.workspace-leaf-content .view-content`
(specificity 0,2,0). A bare `.ytfree-hub` is 0,1,0, so the hub root was quietly
keeping Obsidian's `padding` **and its `overflow: auto`** — our own declarations
never applied. On a phone the view header is `position: fixed`, so a scrollable
root meant the hub's own toolbar scrolled up underneath the header and stayed
there until the view was rebuilt.

The same rule set fixes the height. `.view-content` is
`height: calc(100% - var(--header-height))`, and on a phone Obsidian adds
`margin-top: var(--view-top-spacing)` to clear the floating header. A fixed
height plus a margin pushes the bottom of the list off the screen; a flex item
absorbs the margin instead. So the hub root is now
`flex: 1 1 auto; min-height: 0; height: auto; padding: 0; overflow: hidden`
under `.workspace-leaf-content[data-type="ytfree-hub"] .view-content` — the same
shape Obsidian uses for its own container views (backlinks, outline, bases).
Only `.ytfree-hub-list` scrolls.

---

## 3. The docked player — controls, closing, and the fade mask

### The control row is the desktop's controls, as symbols

Issue 004 dropped the control row on mobile, reasoning that iOS's native video
controls already expose PiP, AirPlay and speed. They don't, in practice: there
is no 10-second skip, no speed picker short of a long-press, and the whole
overlay disappears once playback starts. So the phone gets the same *controls*
as the desktop — but not the same row. Seven text buttons of seven different
widths, left-packed and wrapping onto a second line, worked and looked like a
debug panel.

`PlayerOptions.layout` is `"labels"` (desktop) or `"icons"` (phone):

```
┌──────────────────────────────────────────────────┐
│  1×  ⧉          ⏪   ( ▶ )   ⏩          ⛶   ⌃    │  48pt min-height
└──────────────────────────────────────────────────┘
   ↑ 1fr            ↑ auto, centred on the screen    ↑ 1fr
```

- **40px squares**, `--icon-size: 20px`, no borders, one radius — **except
  Play**, which is 48px, round and in `--interactive-accent`, because it is the
  one control you reach for.
- **`1fr auto 1fr`**, so the transport is centred on the *screen* rather than on
  whatever is beside it. Measured dead centre at 390, 375 and 360pt.
- **PiP sits in the left group**, not the right. A `1fr` track has a min-content
  floor: three buttons on the right (132px) exceed the track (117px), the tracks
  grow, the row overflows and the transport is no longer in the middle. Two and
  two fits, on a 375pt screen too.
- **Skip buttons carry a static "10" badge**, absolutely positioned, so the
  symbol says the direction and the badge says the amount without a second glyph.
- Below 380pt everything steps down one size at once (36 / 44 / gap 4) rather
  than overflowing by degrees.
- `paint()` **falls back to the word** if `setIcon` left the button empty — an
  Obsidian build that doesn't know an icon name renders nothing, and a blank
  square is worse than a label.

Every size in the row is fixed and state-independent, so Play→Pause,
1×→1.75× and a ticking download percentage still move nothing.

The status line moved too: it used to be a reserved row *above* the picture
(~22px of permanent empty screen). It is now absolutely positioned across the
top of the media box — out of the flow entirely, so it costs nothing and moves
nothing when it appears. Top, not bottom, to stay clear of iOS's own control
bar; `z-index: 3` because the poster is created after it and would otherwise
hide "Resolving stream…". Known trade-off: while the video is collapsed the
media box is 0-height with `overflow: hidden`, so the overlay is not visible.

No timestamp button: on a phone the note is right there and the command palette
has "Insert timestamp at cursor". Fullscreen and PiP fall back to WebKit's
`webkitEnterFullscreen` / `webkitSetPresentationMode` where the standard APIs
are missing, and say so in the status line when neither exists.

### Closing is reversible

Closing the player used to be one-way — the video was gone until the note was
closed and reopened. A slim one-line "▶ Show video" bar now takes the docked
player's place in the flex column, clearing the floating header the same way it
did. Closing still buys back the whole video box.

### The fade mask has to go while a video is docked

Obsidian fades the first pixels of a markdown view on a phone with a floating
header:

```css
.is-phone.is-floating-nav … [data-type="markdown"] .view-content {
  mask-image: var(--view-top-fade-mask);
}
```

A mask forces the view into its own composited layer. **Hypothesis, not
reproduced on device:** a `<video>` inside such a layer is a known source, on
iOS WebKit, of the layer drifting out of position and of black repaints over
content being edited underneath — which matches both "the video slightly scrolls
out of focus" and "the note background turns black while typing". We already
reserve space so the video never sits in the faded strip, so the mask buys
nothing here. `mountPinned` adds a `ytfree-has-docked` class to `.view-content`,
and a 0,7,0 selector (against Obsidian's 0,6,0) sets `mask-image: none` while a
player is docked. The video also gets `transform: translateZ(0)` so it is
promoted to its own layer deliberately.

If the black-background or drift symptoms survive this, the mask was not the
cause and the next step is instrumentation on device, not another CSS guess.

### Timestamp links on a phone

This was a bug, not an iOS limitation. Both handlers were mouse-only: a
`mousedown`-arms / `click`-fires pair inside CodeMirror for Live Preview, and a
capture-phase `click` on `document` for Reading view. iOS does synthesize mouse
events, but Obsidian's mobile link handling runs on the *touch* sequence and
claims the link first, so neither handler ever fired.

Both paths now have a `touchstart`/`touchend` twin with the same arm-then-fire
shape:

- arm on `touchstart` (the link under the finger, plus where the finger landed);
- on `touchend`, bail if the finger moved more than 10px (that's a scroll or a
  selection, not a tap) or if it lifted over a different link;
- otherwise `preventDefault()`, which suppresses the synthetic click, so the
  seek cannot fire twice.

---

## 4. Watch Later note — the title

The note is opened from the hub with the video title as its filename and `title`
frontmatter, so the title shows in Obsidian's own header and inline title. No
plugin chrome duplicates it above the player: on a 390pt screen the video box is
already 220pt, and a second title line would push the note text below the fold.

---

## 5. The Preview sheet — one scroller, and a pop-out that fits

### A popover inside a modal has to become a sheet

The quick panel is capped at the distance from the top of the screen down to the
control bar. In a note that is the right number, because the panel's clipping
ancestor really is the screen. In Preview it is not: the panel sits inside
`.modal-content`, which scrolls, and a scrolling ancestor clips an absolutely
positioned descendant. That box starts at the top of the video — 76pt down a
390×844 screen — so the panel rendered at 30–280 lost its first two rows, and no
`max-height` could have saved it. A box does not fit inside a shorter box.

So on a phone, inside Preview, the panel stops being a popover:

- `position: fixed` at the foot of the viewport, full width, `max-height: 62vh`
  — the same height as the hub's disclosure panel (§1), scrolling internally,
  44pt rows.
- Fixed is the fix, not a workaround. A fixed element's containing block is the
  viewport, so no scroller clips it. This only holds while nothing on the
  ancestor chain has a `transform`, `filter`, `perspective` or `contain` —
  any of those would pull the containing block back into the modal. Obsidian's
  `.modal-container` and `.modal` set none today; if that changes, this breaks
  silently, and `scripts/preview-sheet-harness.mjs` is what catches it.
- The docked player keeps its popover. A fixed bottom sheet is right inside
  `.modal-container`, which sits above Obsidian's mobile toolbar; in a note it
  would risk being covered by that toolbar, and the docked bar has room above it
  anyway. Hence `panelSheet: preview && Platform.isPhone`.

### A sheet over a modal needs a scrim

A tap outside the panel has two possible meanings once there are two layers, and
without a scrim it means both: the tap falls through to `.modal-bg` and closes
Preview as well as the menu. The scrim closes the menu only.

It closes on `click`, not `pointerdown`. A scrim that hides itself on
`pointerdown` is gone by the time the browser picks a click target, so the click
lands on whatever is underneath — which is exactly the bug the scrim exists to
prevent. It is toggled with `visibility`/`opacity` and lives in the DOM from
mount, so opening the menu inserts nothing and moves nothing.

### Stacking: sticky siblings outrank a fixed descendant

The pop-out is `position: fixed` but it lives inside the player, and the player
is `position: sticky` with a `z-index` — which makes a stacking context. A fixed
descendant is painted *inside* that context, so any sibling with a higher
`z-index` paints over it, viewport-positioned or not. The phone's action row is
also sticky and also makes a context; at `z-index: 3` it covered the pop-out. It
sits at 1 now, under the player's 2.

### The sheet is one scroller

Two nested scrollers is what made the description unreadable: the title and
facts sat in the outer one and never moved while eight lines crawled past a 22vh
window. On a phone the description gives up its `max-height` and its `overflow`,
so the sheet scrolls as one — the title scrolls away under the sticky picture
(237pt of travel) and the description gets the screen.

The 22vh cap existed to keep the four action buttons reachable. They are the
sheet's sticky floor instead, which does that job without costing the
description anything.

Both overflow axes are stated explicitly wherever the sheet scrolls:
`overflow-y: auto` with `overflow-x` left unstated computes x to `auto` too, and
that is the whole of the "description scrolls sideways" bug. `overflow-wrap:
anywhere` handles the rest — a bare playlist URL is one token to the line
breaker.

### Collapsing hides the picture without stopping it

`display: none` on a playing `<video>` stops playback on iOS WebKit, and
`visibility: hidden` does too. So a collapsed picture is a clipped one: the media
box goes to `height: 0` with `overflow: hidden` while the video inside stays
202pt tall, positioned absolutely, and keeps playing. Same technique as the
docked player's collapse and the keep-alive host.

---

## Manual test (for BarkernotBob)

Nothing here has been run on a real iPhone — it is reasoned from Obsidian's own
stylesheet, not observed. Steps 3 and 6 are the ones that prove it.

**On the Mac first (two minutes, proves nothing regressed):**

1. Quit Obsidian completely (⌘Q) and reopen it.
2. Open the YT Free hub. It should look exactly as it did: filter buttons top
   left, sync button top right, channel column down the left, video cards on the
   right. Click a channel, click New/All/Kept — all unchanged.
3. Open a Watch Later note. The player should sit at the top of the note as
   before, with no new gap above or below it.

**On the iPhone:**

4. Let the vault sync, then force-close Obsidian (swipe it out of the app
   switcher) and reopen it, so the new plugin files are picked up.
5. Open the YT Free hub. You should see **one** bar at the top reading
   something like `New · All channels` with a `⌄` on its right and the sync
   button beside it — no channel column, and nothing you can scroll sideways.
6. Look at a video card. **The title should be readable across two lines.**
   Thumbnail on the left, title and channel/age/views under it, an `×` on the
   right.
7. Tap the `New · All channels` bar. A panel should slide over the top of the
   list with "SHOW" (three equal buttons: New, All, Kept) and "CHANNELS" (your
   channel list, one per row).
8. Tap a channel. **The panel should close immediately** and the list should
   show only that channel. The bar should now read `New · <that channel>`.
9. Tap the bar again, tap "Kept". The panel should close again, and the bar
   should read `Kept · <that channel>`.
10. Open the panel and tap the dimmed list area below it (or the bar again).
    It should close without changing anything.
11. Watch the video list while you open and close the panel — **no card should
    move, and the list must not scroll or resize.**
12. Tap a video. It should create/open the note as before.
13. **The player.** In that note, look at the top: the video box should start
    *below* Obsidian's floating header (back arrow, note title, `⋯`) — the
    header must not sit on top of the video, and the top of the picture must
    not look faded out.
14. Scroll the note. The note text should begin right under the video, not a
    header's height below it. The video should stay put while the text scrolls.
15. Rotate to landscape and back. Nothing should overlap in either orientation.
16. Tap "Close" on the player. The note text should move up to fill the space in
    one step, and the top of the note should still clear the floating header.

**The second round (buttons, timestamps, reopening):**

17. Back in the hub, scroll the video list up and down hard, then let go. **The
    bar at the top (`New · All channels` and the sync button) must stay put** —
    it should never slide up under Obsidian's back arrow / note title.
18. Open a Watch Later note again. Under the video you should now see the same
    button row the Mac has: Play, −10, +10, a speed dropdown, PiP, Fullscreen,
    Download, Open in YouTube, Close. **No timestamp button** — that's on
    purpose.
19. Tap each of −10 and +10 while the video plays. The position should move; no
    button should change size and nothing should shift sideways.
20. Tap PiP, then Fullscreen. If iOS refuses one of them you should get a short
    message in the status line above the buttons — not silence, and not a
    layout change.
21. **Timestamps.** Play a few seconds in, then type a note line so a `[0:14]`
    timestamp is inserted. Tap that timestamp. **The video should jump to that
    point.** Try it both while editing the note and in reading view (⋯ → Reading
    view).
22. Now scroll the note by starting the drag *on top of* a timestamp link. It
    should scroll normally and **must not** seek.
23. **Typing.** Write two or three lines of notes under the video and keep
    typing for ten seconds or so. **The background behind your text must stay
    the normal note background** — if it goes black, stop and report it with the
    step number.
24. While typing, keep an eye on the video at the top. **It must not drift,
    shift, or half-scroll out of view.** If it does, note whether it happened
    while the keyboard was opening.
25. **Collapse.** Tap **Collapse** in the control row. The picture folds away,
    playback pauses, and the control row stays. Tap **Show video** (the same
    button) — the video comes back **at the same timestamp**, not at 0:00.
26. **Play and PiP from cold.** Open a video note and, without touching the ▶ on
    the poster, tap **Play**. The video should resolve and start. Repeat on a
    fresh note with **PiP** instead — one tap should be enough.
27. **Editing.** With the video playing, tap into the note body. The video
    should fold away *immediately* and the control row with it, so you get the
    screen for your text. Type a line, then stop and wait two seconds: **the
    audio should come back on its own while the video stays folded.**
28. Dismiss the keyboard. The video should reappear, playing, **at the position
    it reached while you were typing** — not where it was when you started.
29. Leave the note and come back. The player should be there, expanded.

**What to report:** the step number, and what you saw instead. For 13, 16, 17,
23 and 24 a screenshot is worth more than a description.

Step 27 is the one to watch: the audio has to survive the fold. The collapsed
media box is zero-height with the `<video>` clipped inside it rather than
`display: none`, because iOS WebKit stops playback on the latter — if the sound
dies when the keyboard opens, that is the reason and the fix is a clipped
sliver instead of a zero box.
