import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { cssProblems } from "../scripts/check-css.mjs";

test("the shipped styles.css is sound", () => {
  assert.deepEqual(cssProblems(readFileSync("styles.css", "utf8")), []);
});

test("an unclosed block is caught, with the line it opened on", () => {
  const css = ".a {\n  color: red;\n}\n.b {\n  .c {\n  color: blue;\n}\n";
  assert.deepEqual(cssProblems(css), ['line 4: "{" never closed']);
});

test("the 2026-12-06 shape: two branches' rules interleaved by a merge", () => {
  const css = [".ytfree-feedback {", "  display: flex;", ".ytfree-unfold {", "  display: none;", "}", ""].join("\n");
  assert.equal(cssProblems(css).length, 1);
});

test("a stray closing brace is caught", () => {
  assert.deepEqual(cssProblems(".a { }\n}\n"), ['line 2: "}" with no "{" to close']);
});

test("braces inside comments and strings do not count", () => {
  const css = '/* { not a block */\n.a::before {\n  content: "{";\n}\n.b { content: \'}\'; }\n';
  assert.deepEqual(cssProblems(css), []);
});

test("an unterminated comment is caught", () => {
  assert.deepEqual(cssProblems(".a { }\n/* open"), ["line 2: comment never closed"]);
});

test("leftover merge markers are caught", () => {
  const css = ".a { }\n<<<<<<< HEAD\n.b { }\n=======\n.c { }\n>>>>>>> branch\n";
  assert.equal(cssProblems(css).length, 3);
});
