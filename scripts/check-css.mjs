/**
 * The style sheet guard, run by `npm run build` (so by `npm run check` and
 * `./install.sh`) before anything reaches the vault.
 *
 * On 2026-12-06 the vault build merged three branches that each added rules
 * at the end of styles.css. The merge interleaved them with no conflict
 * reported, and three `{` were left open. A browser drops every rule after an
 * unclosed block, so the whole Cinema player rendered unstyled on the phone
 * while every test passed. A stylesheet has no compiler here, so this is the
 * check: braces balance, no block closes that was never opened, and no merge
 * markers are left behind.
 */
import { readFileSync } from "node:fs";

/**
 * Problems in a stylesheet's text, empty when it is sound. Comments and quoted
 * strings are skipped, so a brace inside `content: "{"` or a comment counts
 * for nothing.
 * @param {string} css
 * @returns {string[]}
 */
export function cssProblems(css) {
  const problems = [];
  const open = []; // line numbers of the `{` still open
  let line = 1;
  let i = 0;
  while (i < css.length) {
    const ch = css[i];
    if (ch === "\n") {
      line++;
      i++;
      continue;
    }
    if (ch === "/" && css[i + 1] === "*") {
      const end = css.indexOf("*/", i + 2);
      if (end === -1) {
        problems.push(`line ${line}: comment never closed`);
        break;
      }
      for (let j = i; j < end; j++) if (css[j] === "\n") line++;
      i = end + 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      while (j < css.length && css[j] !== ch && css[j] !== "\n") j += css[j] === "\\" ? 2 : 1;
      i = j + 1;
      continue;
    }
    if (ch === "{") open.push(line);
    if (ch === "}") {
      if (open.length) open.pop();
      else problems.push(`line ${line}: "}" with no "{" to close`);
    }
    i++;
  }
  for (const at of open) problems.push(`line ${at}: "{" never closed`);

  css.split("\n").forEach((text, n) => {
    if (/^(<{7}|={7}|>{7})( |$)/.test(text)) problems.push(`line ${n + 1}: merge marker "${text.slice(0, 7)}"`);
  });
  return problems;
}

/** Exits the build when the file has a problem. */
export function assertSoundCss(file) {
  const problems = cssProblems(readFileSync(file, "utf8"));
  if (!problems.length) return;
  console.error(
    `\nBuild failed: ${file} is broken, and a browser ignores every rule after the first broken block.\n` +
      problems.map((p) => `  ${p}`).join("\n") +
      "\nUsually a merge interleaved two branches' rules. Rebuild the file from each branch's own copy.\n",
  );
  process.exit(1);
}
