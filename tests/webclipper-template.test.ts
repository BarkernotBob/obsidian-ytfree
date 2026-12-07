import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// The Web Clipper template can't call the plugin's escaping, so it carries its
// own regex `replace` filter that turns a would-be tag `#word` into `\#word`
// (#160). These tests read the shipped template and apply that filter the way
// the clipper's template engine (Knap) decodes it:
//
// - a quoted regex search has only `\\`, `\"` and `\'` unescaped once
//   (Knap: `"/a\\|b/g"` is the regex `a\|b`);
// - a replacement is unescaped twice, once by the tokenizer and once by the
//   `replace` filter (Knap: `"\\\\n"` gives a literal `\n`).
//
// So a single backslash in the regex or in the output is written `\\\\` in the
// template text. Writing `\\` instead was checked against Knap 0.6.0 (Web
// Clipper 1.8.x): the filter then escaped nothing at all.

const template = JSON.parse(
  readFileSync(new URL("../templates/webclipper-ytfree.json", import.meta.url), "utf8"),
) as { noteContentFormat: string };

const STEP = /replace:"(\/(?:\\.|[^"\\])+\/[gimsuy]*)":"((?:\\.|[^"\\])*)"/;

function hashtagStep(): { regex: RegExp; replacement: string } {
  const filters = template.noteContentFormat.match(/\{\{schema:@VideoObject:description\|([^\n]*)\}\}/);
  assert.ok(filters, "the description expression is in the template");
  const chain = filters[1];
  const step = chain.match(STEP);
  assert.ok(step, "a regex replace step is in the description's filter chain");
  assert.ok(
    chain.indexOf(step[0]) < chain.indexOf("|blockquote"),
    "the hashtag escape runs before blockquote",
  );
  const unescapeOnce = (s: string) => s.replace(/\\([\\"'])/g, "$1");
  const search = unescapeOnce(step[1]);
  const parsed = search.match(/^\/(.+)\/([gimsuy]*)$/);
  assert.ok(parsed);
  const replacement = unescapeOnce(step[2]).replace(/\\(.)/g, "$1");
  return { regex: new RegExp(parsed[1], parsed[2]), replacement };
}

function clip(description: string): string {
  const { regex, replacement } = hashtagStep();
  return description.replace(regex, replacement);
}

test("the Web Clipper template escapes description hashtags", () => {
  assert.equal(clip("#shorts #sponsored"), "\\#shorts \\#sponsored");
  assert.equal(clip("intro\n#tag at line start"), "intro\n\\#tag at line start");
  assert.equal(clip('(#music) [#live] "#quoted" a,#comma'), '(\\#music) [\\#live] "\\#quoted" a,\\#comma');
  assert.equal(clip("#café #日本"), "\\#café \\#日本");
});

test("the Web Clipper template leaves URL fragments and non-tags alone", () => {
  const untouched = [
    "https://x.com/a#frag",
    "example.com/#about and page.html#top and ?a=1#b",
    "me@site.com#x and issue#42 and C# and ## heading",
    "already \\#escaped",
    "&#91;&#91;wiki]]",
  ];
  for (const line of untouched) assert.equal(clip(line), line);
});
