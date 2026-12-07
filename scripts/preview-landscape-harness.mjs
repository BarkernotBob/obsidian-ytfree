/**
 * Preview on a phone, measured: the real `PreviewModal` and the real player,
 * under Obsidian's own app.css plus this plugin's stylesheet, at iPhone sizes
 * upright and sideways. Reports the picture's size, every control's size, and
 * anything that spills off the screen; writes a screenshot of each.
 *
 * Not part of `npm test` (needs Playwright and app.css):
 *
 *   npx asar extract-file /Applications/Obsidian.app/Contents/Resources/obsidian.asar app.css > /tmp/ytfree-harness/app.css
 *   node scripts/preview-landscape-harness.mjs [outdir]
 */
import { execFileSync } from "node:child_process";
import { readFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.YTFREE_PLAYWRIGHT ?? "playwright");
const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.join(HERE, "..");
const OUT = process.argv[2] ?? "/tmp/ytfree-harness/shots";
mkdirSync(OUT, { recursive: true });
const bundle = path.join(OUT, "preview.js");
execFileSync(
  path.join(REPO, "node_modules/.bin/esbuild"),
  ["scripts/harness/preview-entry.ts", "--bundle", "--format=iife", "--alias:obsidian=./scripts/harness/obsidian-shim.ts", `--outfile=${bundle}`, "--log-level=error"],
  { cwd: REPO },
);
const appCss = readFileSync(process.env.YTFREE_APP_CSS ?? "/tmp/ytfree-harness/app.css", "utf8");
const pluginCss = readFileSync(path.join(REPO, "styles.css"), "utf8");
const js = readFileSync(bundle, "utf8");

// Safe areas as iOS reports them: a notch phone sideways has the notch on one
// side and the same inset mirrored on the other, and the home bar below.
const sizes = [
  { name: "iphone14-landscape", width: 844, height: 390, inset: { top: 0, right: 47, bottom: 21, left: 47 } },
  { name: "iphone15promax-landscape", width: 932, height: 430, inset: { top: 0, right: 59, bottom: 21, left: 59 } },
  { name: "iphoneSE-landscape", width: 667, height: 375, inset: { top: 0, right: 0, bottom: 0, left: 0 } },
  { name: "iphone14-portrait", width: 390, height: 844, inset: { top: 47, right: 0, bottom: 34, left: 0 } },
];

const browser = await chromium.launch();
const results = {};
for (const s of sizes) {
  for (const state of ["paused", "transport", "reading"]) {
    const page = await browser.newPage({ viewport: { width: s.width, height: s.height }, deviceScaleFactor: 2 });
    const vars = Object.entries(s.inset).map(([k, v]) => `--safe-area-inset-${k}:${v}px`).join(";");
    await page.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>${appCss}</style><style>${pluginCss}</style>
<style>html,body{margin:0;height:100%} body{${vars}}</style></head>
<body class="theme-dark is-mobile is-phone is-ios"><div class="app-container"></div><script>${js}</script></body></html>`);
    await page.waitForFunction(() => window.__ready && document.querySelector(".ytfree-controls"));
    await page.waitForTimeout(150);
    if (state === "transport") {
      await page.evaluate(() => {
        document.querySelector(".ytfree-transport")?.classList.add("is-shown");
        document.querySelector(".ytfree-wrapper")?.classList.add("is-transport-shown");
      });
      await page.waitForTimeout(300);
    }
    if (state === "reading") {
      await page.click(".ytfree-preview-transcript-head");
      await page.waitForTimeout(200);
    }
    const m = await page.evaluate(() => {
      const r = (el) => { const b = el.getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height) }; };
      const q = (s) => document.querySelector(s);
      const vis = (el) => { const cs = getComputedStyle(el); const b = el.getBoundingClientRect(); return cs.display !== "none" && cs.visibility !== "hidden" && b.width > 0 && b.height > 0; };
      const buttons = (sel) => Array.from(document.querySelectorAll(sel)).filter(vis).map((el) => ({ label: (el.getAttribute("aria-label") || el.textContent || el.className).trim().slice(0, 18), ...r(el) }));
      const offscreen = Array.from(document.querySelectorAll(".modal button, .modal select")).filter(vis).filter((el) => {
        const b = el.getBoundingClientRect();
        return b.right > innerWidth + 0.5 || b.bottom > innerHeight + 0.5 || b.left < -0.5 || b.top < -0.5;
      }).map((el) => (el.getAttribute("aria-label") || el.className).slice(0, 30));
      const content = q(".ytfree-preview-modal .modal-content");
      return {
        viewport: `${innerWidth}x${innerHeight}`,
        picture: r(q(".ytfree-media")),
        bar: r(q(".ytfree-controls")),
        barButtons: buttons(".ytfree-controls > .ytfree-btn, .ytfree-controls > select"),
        strip: q(".ytfree-strip") ? buttons(".ytfree-strip-btn") : null,
        transport: buttons(".ytfree-transport-btn"),
        actions: buttons(".ytfree-preview-actions .ytfree-card-act"),
        tabs: buttons(".ytfree-preview-tabs button"),
        title: r(q(".ytfree-preview-title")),
        read: r(q(".ytfree-preview-read")),
        transcriptBody: q(".ytfree-preview-transcript.is-open .ytfree-preview-transcript-body") ? r(q(".ytfree-preview-transcript.is-open .ytfree-preview-transcript-body")) : null,
        sheetScrolls: content.scrollHeight > content.clientHeight + 1,
        offscreen,
      };
    });
    await page.screenshot({ path: path.join(OUT, `${s.name}-${state}.png`) });
    results[`${s.name}-${state}`] = m;
    await page.close();
  }
}
await browser.close();
console.log(JSON.stringify(results, null, 1));
