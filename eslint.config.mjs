// Obsidian's own lint rules: the community-plugin scan runs the same set on every
// release, so an error here is a release that will not be listed. Plugin code only.
import { defineConfig, globalIgnores } from "eslint/config";
import obsidianmd from "eslint-plugin-obsidianmd";

export default defineConfig([
  globalIgnores(["node_modules", "main.js", "esbuild.config.mjs", "version-bump.mjs", "scripts", "tests", "docs", "templates"]),
  ...obsidianmd.configs.recommended,
  {
    languageOptions: {
      parserOptions: {
        projectService: { allowDefaultProject: ["eslint.config.*"] },
      },
    },
  },
  {
    // The store's scan listed this one as a Warning on 0.2.3, and the plugin's
    // Review rating dropped for it (2026-12-15). An error here, so it can't ship
    // again. The other warnings this config reports are not ones the store's
    // scan raised.
    files: ["src/**/*.ts"],
    rules: { "obsidianmd/prefer-create-el": "error" },
  },
  {
    // The store's scan of 0.2.4 listed the manifest check as an Error ("Obsidian"
    // in the description), where this plugin's recommended config only warns.
    files: ["manifest.json"],
    rules: { "obsidianmd/validate-manifest": "error" },
  },
]);
