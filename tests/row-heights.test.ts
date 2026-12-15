import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

/**
 * The controls row and the sections line under it are the same height, 54
 * each, sharing their old 108 evenly (Isaiah, 2026-12-14). CSS only, so the
 * rule bodies are read from styles.css.
 */
const css = readFileSync("styles.css", "utf8");
/** The top-level rule (a line of its own), not one inside a media query. */
const body = (selector: string): string => {
  const at = css.indexOf(`\n${selector} {`);
  assert.ok(at >= 0, `${selector} is in styles.css`);
  return css.slice(at, css.indexOf("}", at));
};

test("controls row: 44 Play plus 5 above and below is 54", () => {
  const rule = body(".ytfree-own-transport .ytfree-controls");
  assert.match(rule, /min-height: 54px;/);
  assert.match(rule, /padding: 5px 0;/);
});

test("sections line: each button is 54 tall", () => {
  assert.match(body(".ytfree-strip button.ytfree-strip-btn"), /height: 54px;/);
});
