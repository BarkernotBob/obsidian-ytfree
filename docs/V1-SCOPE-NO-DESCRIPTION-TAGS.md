# V1 scope: description hashtags never become vault tags

**Written:** 2026-12-07, from Isaiah's request (2026-12-06): "Any video we make a note for,
anything #'ed in the description should not become a tag within the vault."

## Today (main df22f64)

- A video note's `# Video Description` is the YouTube description, escaped for fences, headings,
  quotes and `[[` (`escapeDescription`). Hashtags were deliberately left alone, so `#shorts`,
  `#sponsored`, `#SmarterEveryDay` all land in the vault's tag pane, tag search and graph.

## v1

1. **New notes:** every `#word` in the description is written as `\#word`. Obsidian shows a plain
   `#word` (Reading view and Live Preview, phone and desktop) and does not index it as a tag.
   A `#` inside a URL (`site.com/#top`, `page.html#x`), `C#`, `issue#12` and `# heading` lines
   are left as they are.
2. **Existing notes:** a command, *Stop description hashtags being tags in all video notes*,
   escapes hashtags in the description section of every video note. Only the description:
   tags you wrote in Notes and the frontmatter `tags:` stay. Notes with nothing to escape are not
   written. Safe to run twice. Isaiah runs it himself; nothing rewrites notes on load.
3. Preview's Description is plain text already; unchanged.

## Not in v1

- The Web Clipper template (`templates/webclipper-ytfree.json`): backlog issue.
- Transcript text (spoken words rarely carry `#`).

## Manual test (iPhone)

1. Install the build, open the hub, Watch a video whose description has hashtags (most Shorts
   creators do). Expected: the note's Video Description shows `#shorts` etc. as plain grey text,
   not tag pills. Tap one: nothing opens a tag search.
2. Open the tag pane (or search `tag:#shorts`). Expected: the new note is not listed.
3. Run the command palette > *Stop description hashtags being tags in all video notes*.
   Expected notice: "escaped the description hashtags in N notes". Run it again: "no video note
   has a hashtag left to escape".
4. Open an older video note: its description hashtags are plain text; any tag you typed in Notes
   is still a tag.
