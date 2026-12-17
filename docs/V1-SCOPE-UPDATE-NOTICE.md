# V1 scope: update-available notice in the hub

Isaiah, 2026-12-06: "some kind of notification on the hub when an update is available. I know
some people leave off auto update."

## What the user sees

- When a newer YouTube for You release exists, the hub screen shows one line above the video
  list: **"YouTube for You 0.2.3 is available."** with an **Update** button and a **×**.
- **Update** opens Obsidian's own page for the plugin (`obsidian://show-plugin?id=ytfree`), which
  has Obsidian's Update button. The plugin never downloads or installs anything itself.
- **×** hides the notice for that version on this device. The next newer version shows it again.
- After updating, the plugin reloads with the new version and the notice is gone.
- Hub screen only (not Search, a channel, or Manage subscriptions), phone and desktop.

## How it checks

- Reads `manifest.json` from the latest GitHub release of `BarkernotBob/obsidian-ytfree`
  (`github.com/…/releases/latest/download/manifest.json`), the same file Obsidian installs.
- With every check for new videos: each scheduled poll and each press of the hub's sync button
  (GitHub #177, 2026-12-16), but never more than once every 5 minutes.
- On load when the plugin was updated since the last check; otherwise at most once every 24 hours
  a few seconds after Obsidian starts, and on the daily mark while Obsidian stays open. The last
  answer is kept in Obsidian's per-vault local storage (never synced).
- Shown only if the release's version is higher than the installed one **and** its
  `minAppVersion` is one this Obsidian meets (otherwise Obsidian would not offer the update).
- Any failure (offline, GitHub down, bad JSON) is silent: no notice, a `console.debug` line, the last good
  answer kept, try again at the next poll.
- Sends nothing but a plain GET. No IDs, no vault data, no YouTube request.

## Setting

- Settings → Advanced → **Check for plugin updates**, on by default. Off: no request, no notice.

## Store rules (checked 2026-12-06)

- Obsidian's developer policies forbid a plugin that installs or updates itself, and client-side
  telemetry. This does neither: it reads one public file and links to Obsidian's own updater.
- Network use must be disclosed in the README: added under "Network use and privacy".

## Not in v1

- A badge on the ribbon icon or a Notice toast outside the hub.
- Release notes in the banner.
