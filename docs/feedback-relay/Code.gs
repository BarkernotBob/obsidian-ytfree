/**
 * YouTube for You — feedback relay (docs/V1-SCOPE-FEEDBACK.md).
 *
 * A Google Apps Script web app. The plugin's Send button POSTs a report here;
 * this files it as a GitHub issue with the repo owner's token, so people
 * without a GitHub account can still report bugs. Setup: SETUP.md beside this.
 *
 * Script properties (Project Settings → Script properties):
 *   GITHUB_TOKEN  fine-grained token, this repo only, Issues: read and write
 */

var REPO = "BarkernotBob/obsidian-ytfree";
var LABELS = { bug: ["bug", "user-report"], idea: ["enhancement", "user-report"], other: ["question", "user-report"] };
var MAX_TITLE = 120;
var MAX_DETAILS = 20000;
var MAX_INFO = 2000;
/** Issues per hour, from everyone together. A ceiling on spam, not a quota. */
var HOURLY_CAP = 20;

function doPost(e) {
  try {
    var report = JSON.parse((e && e.postData && e.postData.contents) || "{}");
    var kind = LABELS[report.kind] ? report.kind : null;
    var details = clean(report.details, MAX_DETAILS);
    if (!kind || !details) return answer({ ok: false, error: "empty or unknown report" });
    if (!underCap()) return answer({ ok: false, error: "too many reports right now, try again in an hour" });

    var title = clean(report.title, MAX_TITLE) || "[Feedback] (no title)";
    var info = clean(report.appInfo, MAX_INFO);
    var body =
      details +
      (info ? "\n\n### App info\n\n```text\n" + info.replace(/```/g, "'''") + "\n```" : "") +
      "\n\n---\n_Sent from the plugin's Send feedback screen._";

    var token = PropertiesService.getScriptProperties().getProperty("GITHUB_TOKEN");
    var res = UrlFetchApp.fetch("https://api.github.com/repos/" + REPO + "/issues", {
      method: "post",
      contentType: "application/json",
      headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json" },
      payload: JSON.stringify({ title: title, body: body, labels: LABELS[kind] }),
      muteHttpExceptions: true,
    });
    if (res.getResponseCode() !== 201) return answer({ ok: false, error: "GitHub answered " + res.getResponseCode() });
    return answer({ ok: true, issue: JSON.parse(res.getContentText()).number });
  } catch (err) {
    return answer({ ok: false, error: "the relay failed" });
  }
}

/** A quick check that the web app is live: open its URL in a browser. */
function doGet() {
  return answer({ ok: true, relay: "YouTube for You feedback" });
}

function clean(value, max) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function underCap() {
  var cache = CacheService.getScriptCache();
  var key = "sent-" + Math.floor(Date.now() / 3600000);
  var lock = LockService.getScriptLock();
  lock.waitLock(5000);
  try {
    var count = Number(cache.get(key) || "0");
    if (count >= HOURLY_CAP) return false;
    cache.put(key, String(count + 1), 3600);
    return true;
  } finally {
    lock.releaseLock();
  }
}

function answer(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}
