import { test } from "node:test";
import assert from "node:assert/strict";
import { escapeDescription, escapeHashtags, findTimestamps, linkifyTimestamps, noteTimestamps, seekLinkAt } from "../src/description.ts";

const ID = "dQw4w9WgXcQ";

test("findTimestamps reads both clock shapes", () => {
  assert.deepEqual(
    findTimestamps("0:00 Intro").map((m) => [m.text, m.seconds]),
    [["0:00", 0]],
  );
  assert.deepEqual(
    findTimestamps("12:34 middle").map((m) => m.seconds),
    [754],
  );
  assert.deepEqual(
    findTimestamps("1:02:03 late").map((m) => m.seconds),
    [3723],
  );
  // Long livestream VODs run past 99 hours.
  assert.deepEqual(
    findTimestamps("100:00:00").map((m) => m.seconds),
    [360000],
  );
});

test("findTimestamps walks a whole chapter list in order", () => {
  const chapters = ["0:00 Cold open", "2:15 The setup", "1:04:30 The payoff"].join("\n");
  assert.deepEqual(
    findTimestamps(chapters).map((m) => m.seconds),
    [0, 135, 3870],
  );
});

test("findTimestamps does not split an hh:mm:ss into a second match", () => {
  // The bug this guards: `1:02:03` also containing the substring `02:03`.
  assert.equal(findTimestamps("1:02:03").length, 1);
});

test("findTimestamps ignores things that merely look like clocks", () => {
  assert.deepEqual(findTimestamps("Subscribe at 5pm, ratio 3:70"), []);
  assert.deepEqual(findTimestamps("version 1.5:30"), []);
  assert.deepEqual(findTimestamps("no digits here"), []);
  // Minutes and seconds are both bounded, so a stray 4-digit run is not a time.
  assert.deepEqual(findTimestamps("12:345"), []);
});

test("linkifyTimestamps rewrites every match and keeps the surrounding text", () => {
  assert.equal(
    linkifyTimestamps("0:00 Intro\n2:15 Setup", ID),
    `[0:00](ytfree:${ID}:0) Intro\n[2:15](ytfree:${ID}:135) Setup`,
  );
});

test("linkifyTimestamps returns the input untouched when there is nothing to do", () => {
  const text = "A description with no chapters in it.";
  assert.equal(linkifyTimestamps(text, ID), text);
});

test("linkifyTimestamps leaves an existing markdown link alone", () => {
  // Flow-capture stamps are already links; re-linking would nest brackets.
  const text = `[1:00](ytfree:${ID}:55) my own note`;
  assert.equal(linkifyTimestamps(text, ID), text);
});

test("seekLinkAt finds the link whose span covers the offset", () => {
  const line = `note **[0:19](ytfree:${ID}:14)** and [2:15](ytfree:${ID}:135) later`;
  const first = line.indexOf("[0:19]");
  assert.deepEqual(seekLinkAt(line, first + 2), {
    videoId: ID,
    seconds: 14,
    mode: "seek",
    from: first,
    to: first + `[0:19](ytfree:${ID}:14)`.length,
  });
  // Clicking the second link resolves the second target, not the first.
  assert.equal(seekLinkAt(line, line.indexOf("[2:15]") + 1)?.seconds, 135);
});

test("seekLinkAt covers the whole [text](url) span, ends inclusive", () => {
  const line = `[0:00](ytfree:${ID}:0)`;
  assert.equal(seekLinkAt(line, 0)?.seconds, 0);
  assert.equal(seekLinkAt(line, line.length)?.seconds, 0);
});

test("seekLinkAt returns null off the link and on non-ytfree links", () => {
  const line = `pre [0:00](ytfree:${ID}:0) post [x](https://a.b)`;
  assert.equal(seekLinkAt(line, 1), null);
  assert.equal(seekLinkAt(line, line.length - 2), null);
  assert.equal(seekLinkAt("no links here", 3), null);
});

test("escapeDescription neutralises tilde and backtick fences", () => {
  const out = escapeDescription("intro\n~~~~~~~~\nGET SMARTER SECTION\n```\ncode?");
  assert.equal(out, "intro\n\\~\\~\\~\\~\\~\\~\\~\\~\nGET SMARTER SECTION\n\\`\\`\\`\ncode?");
});

test("escapeDescription keeps description text out of the note's heading structure", () => {
  assert.equal(escapeDescription("# Chapters\n## Links"), "\\# Chapters\n\\## Links");
  assert.equal(escapeDescription("Title\n---"), "Title\n\\---");
  assert.equal(escapeDescription("Title\n==="), "Title\n\\===");
  assert.equal(escapeDescription("> quoted"), "\\> quoted");
  assert.equal(escapeDescription("see [[Note]]"), "see \\[\\[Note]]");
});

test("escapeDescription leaves ordinary text, links and lists alone", () => {
  const plain = "Get a free audio book! http://www.audible.com/Smarter\n- one\n1. two";
  assert.equal(escapeDescription(plain), plain);
});

// Isaiah, 2026-12-06: nothing in a description becomes a vault tag.
test("escapeDescription escapes hashtags so they are not vault tags", () => {
  assert.equal(escapeDescription("#SmarterEveryDay"), "\\#SmarterEveryDay");
  assert.equal(
    escapeDescription("Thanks! #shorts #science\n(#ad) \"#café\" #2024/recap, #a-b_c"),
    "Thanks! \\#shorts \\#science\n(\\#ad) \"\\#café\" \\#2024/recap, \\#a-b_c",
  );
});

test("escapeHashtags leaves URL fragments, headings and escaped tags alone", () => {
  const keep = [
    "https://example.com/#about",
    "https://example.com/page.html#top",
    "https://a.b/?x=1#frag",
    "mailto:a@b.c#x",
    "C# and F#",
    "issue#12",
    "# not a tag",
    "## also not",
    "\\#already",
    "price # 5",
  ];
  for (const line of keep) assert.equal(escapeHashtags(line), line, line);
});

test("escapeHashtags is idempotent", () => {
  const once = escapeHashtags("#a #b (#c)");
  assert.equal(escapeHashtags(once), once);
});

test("escapeDescription escapes a hashtag that a heading escape already touched once", () => {
  assert.equal(escapeDescription("# Chapters #tag"), "\\# Chapters \\#tag");
});

// GitHub #72: Live Preview draws these as links, so they must be exactly what
// Reading view links — no more (frontmatter, code) and no less.
test("noteTimestamps finds description times by document offset", () => {
  const doc = "## Description\n0:00 - Hot summer living\n1:02:44 - When Dusty went to jail";
  const found = noteTimestamps(doc);
  assert.deepEqual(
    found.map((t) => [doc.slice(t.from, t.to), t.seconds]),
    [
      ["0:00", 0],
      ["1:02:44", 3764],
    ],
  );
});

test("noteTimestamps skips the frontmatter", () => {
  const doc = '---\nlength: "01:58:43"\npublished: 2026-07-22\n---\n3:55 - special';
  const found = noteTimestamps(doc);
  assert.deepEqual(found.map((t) => doc.slice(t.from, t.to)), ["3:55"]);
});

test("noteTimestamps skips fenced blocks, inline code and markdown links", () => {
  const doc = [
    "```ytfree",
    "https://www.youtube.com/watch?v=x 1:00",
    "```",
    "~~~~",
    "2:00",
    "~~~~",
    "run `3:00` here, 4:00 there",
    "[5:00](ytfree:abc:300) 6:00",
  ].join("\n");
  const found = noteTimestamps(doc);
  assert.deepEqual(found.map((t) => doc.slice(t.from, t.to)), ["4:00", "6:00"]);
});

test("noteTimestamps: a lone --- later in the note is not frontmatter", () => {
  const doc = "1:00 intro\n---\n2:00 outro";
  assert.equal(noteTimestamps(doc).length, 2);
});
