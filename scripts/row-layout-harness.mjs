/**
 * The row-under-the-picture layout (2026-12-13), drawn: the real docked player
 * over a stand-in note at iPhone size, in five states (at rest, after a tap,
 * Options open, collapsed, scrolled to Properties). Writes a screenshot of
 * each. Uses Obsidian's app.css when it is at YTFREE_APP_CSS, or a small
 * stand-in with its colours and the view's flex column when it is not.
 *
 * Not part of `npm test` (needs Playwright):
 *
 *   node scripts/row-layout-harness.mjs [outdir]
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require(
  process.env.YTFREE_PLAYWRIGHT ??
    path.join(execFileSync("npm", ["root", "-g"], { encoding: "utf8" }).trim(), "playwright"),
);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.join(HERE, "..");
const OUT = process.argv[2] ?? "/tmp/ytfree-harness/row";
mkdirSync(OUT, { recursive: true });
const bundle = path.join(OUT, "note.js");
execFileSync(
  path.join(REPO, "node_modules/.bin/esbuild"),
  ["scripts/harness/note-entry.ts", "--bundle", "--format=iife", "--alias:obsidian=./scripts/harness/obsidian-shim.ts", `--outfile=${bundle}`, "--log-level=error"],
  { cwd: REPO },
);
const APP_CSS = process.env.YTFREE_APP_CSS ?? "/tmp/ytfree-harness/app.css";
const standIn = `
body { margin: 0; font-family: -apple-system, system-ui, sans-serif; background: var(--background-primary); color: var(--text-normal);
  --background-primary: #1e1e1e; --background-secondary: #262626; --background-modifier-hover: rgba(255,255,255,.08);
  --background-modifier-border: #363636; --text-normal: #dadada; --text-muted: #999; --text-accent: #a882ff;
  --text-on-accent: #fff; --interactive-accent: #7f6df2; --interactive-accent-hover: #8875ff; --radius-m: 8px;
  --font-ui-smaller: 12px; --font-ui-small: 13px; --font-ui-medium: 15px; --font-semibold: 600; --font-normal: 400;
  --font-interface: inherit; }
.is-phone { }
.workspace-leaf-content { height: 100vh; display: flex; flex-direction: column; }
.view-content { flex: 1; min-height: 0; }
.cm-scroller { overflow: auto; flex: 1; min-height: 0; padding: 0 16px; }
.markdown-source-view { display: flex; flex-direction: column; flex: 1; min-height: 0; }
.inline-title { font-size: 26px; font-weight: 700; margin: 16px 0; }
.metadata-container { padding: 8px 0 16px; color: var(--text-muted); font-size: 13px; border-bottom: 1px solid var(--background-modifier-border); }
.cm-line { padding: 3px 0; line-height: 1.5; }
.HyperMD-header-1 { font-size: 22px; font-weight: 700; margin-top: 12px; }
button { font: inherit; color: var(--text-normal); background: var(--background-modifier-hover); border: 0; border-radius: 6px; padding: 4px 10px; }
button.mod-cta { background: var(--interactive-accent); color: #fff; }
select { font: inherit; color: var(--text-normal); }
.svg-icon { width: var(--icon-size, 18px); height: var(--icon-size, 18px); }
`;
const appCss = existsSync(APP_CSS) ? readFileSync(APP_CSS, "utf8") : "";
const pluginCss = readFileSync(path.join(REPO, "styles.css"), "utf8");
const js = readFileSync(bundle, "utf8");

const browser = await chromium.launch(process.env.YTFREE_CHROME ? { executablePath: process.env.YTFREE_CHROME } : {});
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
for (const state of ["rest", "overlay", "options", "collapsed", "scrolled"]) {
  await page.setContent(`<!doctype html><html><head><style>${appCss}</style><style>${standIn}</style><style>${pluginCss}</style></head>
    <body class="is-mobile is-phone theme-dark"></body></html>`);
  await page.evaluate((s) => history.replaceState(null, "", `?state=${s}`), state).catch(() => {});
  await page.addScriptTag({ content: `history.replaceState(null,"","?state=${state}");` }).catch(() => {});
  await page.addScriptTag({ content: js });
  await page.waitForFunction(() => window.__ready === true);
  await page.waitForTimeout(250);
  const report = await page.evaluate(() => {
    const bar = document.querySelector(".ytfree-controls");
    const box = (el) => (el ? el.getBoundingClientRect() : null);
    const play = box(bar?.querySelector(":scope > .ytfree-btn-play"));
    const wrap = box(document.querySelector(".ytfree-wrapper"));
    const visible = [...(bar?.querySelectorAll(":scope > button, :scope > select") ?? [])]
      .filter((el) => getComputedStyle(el).display !== "none" && el.getBoundingClientRect().width > 0)
      .map((el) => [...el.classList].find((c) => /^ytfree-(btn-|speed)/.test(c) && c !== "ytfree-btn") + "@" + Math.round(el.getBoundingClientRect().left));
    return {
      barHeight: Math.round(box(bar)?.height ?? 0),
      playCentreOffset: play && wrap ? Math.round(play.left + play.width / 2 - (wrap.left + wrap.width / 2)) : null,
      visible,
      overflow: document.documentElement.scrollWidth > window.innerWidth,
    };
  });
  console.log(state, JSON.stringify(report));
  await page.screenshot({ path: path.join(OUT, `${state}.png`) });
}
await browser.close();
