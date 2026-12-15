import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_ENCODED_TEXT,
  trimText,
  appInfoLines,
  issueTitle,
  issueUrl,
  recordPlaybackError,
  recordPlayer,
  redactIds,
  reportText,
  resetDiagnostics,
} from "../src/feedback.ts";

const ENV = { pluginVersion: "0.2.3", obsidianVersion: "1.13.1", os: "iOS", device: "phone" };

test("app info: versions and platform, nothing else before anything played", () => {
  resetDiagnostics();
  assert.deepEqual(appInfoLines(ENV), ["Plugin: 0.2.3", "Obsidian: 1.13.1", "Platform: iOS (phone)"]);
});

test("app info: last player and last error once recorded", () => {
  resetDiagnostics();
  recordPlayer("our stream", true);
  recordPlaybackError("Could not play this video: dQw4w9WgXcQ is unavailable");
  assert.deepEqual(appInfoLines(ENV).slice(3), [
    "Last player: our stream, HD",
    "Last playback error: Could not play this video: [video] is unavailable",
  ]);
  recordPlayer("YouTube's player", null);
  assert.equal(appInfoLines(ENV)[3], "Last player: YouTube's player");
  resetDiagnostics();
});

test("redaction: video IDs, channel IDs and links go, plain words stay", () => {
  assert.equal(redactIds("video abc_DEF-123 failed"), "video [video] failed");
  assert.equal(redactIds("unavailable Playability"), "unavailable Playability");
  assert.equal(redactIds("channel UCabcdefghijklmnopqrstuv"), "channel [channel]");
  assert.equal(redactIds("see https://youtu.be/dQw4w9WgXcQ?t=3 now"), "see [link] now");
  assert.equal(redactIds("(dQw4w9WgXcQ)"), "([video])");
});

test("title: kind prefix and first line, cut at 70", () => {
  assert.equal(issueTitle("bug", "  Video freezes\nmore detail"), "[Bug] Video freezes");
  const long = issueTitle("idea", "x".repeat(100));
  assert.ok(long.startsWith("[Idea] ") && long.endsWith("…"));
  assert.equal(long.length, "[Idea] ".length + 70);
});

test("issue URL: template, title, details and app info as form fields", () => {
  const url = new URL(issueUrl("bug", "It broke", ["Plugin: 0.2.3", "Obsidian: 1.13.1"]));
  assert.equal(url.origin + url.pathname, "https://github.com/BarkernotBob/obsidian-ytfree/issues/new");
  assert.equal(url.searchParams.get("template"), "bug-report.yml");
  assert.equal(url.searchParams.get("title"), "[Bug] It broke");
  assert.equal(url.searchParams.get("details"), "It broke");
  assert.equal(url.searchParams.get("app-info"), "Plugin: 0.2.3\nObsidian: 1.13.1");
});

test("issue URL: app info off leaves the field out; idea and other use their forms", () => {
  const idea = new URL(issueUrl("idea", "More", null));
  assert.equal(idea.searchParams.get("template"), "idea.yml");
  assert.equal(idea.searchParams.has("app-info"), false);
  assert.equal(new URL(issueUrl("other", "Hi", null)).searchParams.get("template"), "feedback.yml");
});

test("long text is cut by its encoded size, so the URL stays under GitHub's limit", () => {
  const url = issueUrl("bug", "é".repeat(5000), ["Plugin: 0.2.3", "Obsidian: 1.13.1", "Platform: iOS (phone)"]);
  assert.ok(url.length < 8000, String(url.length));
  assert.equal(trimText("é".repeat(5000)).cut, true);
  assert.equal(trimText("é".repeat(5000)).text.length, MAX_ENCODED_TEXT / 6);
  assert.deepEqual(trimText("  short  "), { text: "short", cut: false });
});

test("copy keeps the whole text", () => {
  assert.ok(reportText("bug", "a".repeat(20000), null).endsWith("a".repeat(20000)));
});

test("copy text: kind, text, then app info when on", () => {
  assert.equal(reportText("idea", "Dark mode", null), "YouTube for You — I have an idea\n\nDark mode");
  assert.equal(
    reportText("bug", "x", ["Plugin: 0.2.3"]),
    "YouTube for You — Something's broken\n\nx\n\nApp info:\nPlugin: 0.2.3",
  );
});

test("relay payload: kind, title, text and app info as one string", async () => {
  const { relayPayload, MAX_RELAY_TEXT } = await import("../src/feedback.ts");
  assert.deepEqual(relayPayload("bug", "  Frozen\nmore ", ["Plugin: 0.2.3", "Obsidian: 1.13.1"]), {
    kind: "bug",
    title: "[Bug] Frozen",
    details: "Frozen\nmore",
    appInfo: "Plugin: 0.2.3\nObsidian: 1.13.1",
  });
  assert.equal(relayPayload("idea", "x", null).appInfo, "");
  assert.equal(relayPayload("other", "a".repeat(MAX_RELAY_TEXT + 10), null).details.length, MAX_RELAY_TEXT);
});

test("relay answer: ok with an issue number, refusals, and non-JSON pages", async () => {
  const { readRelayAnswer } = await import("../src/feedback.ts");
  assert.deepEqual(readRelayAnswer(200, '{"ok":true,"issue":160}'), { ok: true, issue: 160 });
  assert.deepEqual(readRelayAnswer(200, '{"ok":true}'), { ok: true, issue: null });
  assert.deepEqual(readRelayAnswer(200, '{"ok":false,"error":"too many reports right now"}'), {
    ok: false,
    reason: "too many reports right now",
  });
  assert.equal(readRelayAnswer(200, "<html>Sign in</html>").ok, false);
  assert.deepEqual(readRelayAnswer(500, ""), { ok: false, reason: "the server answered 500" });
});
