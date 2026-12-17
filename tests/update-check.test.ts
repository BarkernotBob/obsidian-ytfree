import test from "node:test";
import assert from "node:assert/strict";
import {
  CHECK_EVERY_MS,
  CHECK_FLOOR_MS,
  DISMISSED_KEY,
  RECORD_KEY,
  UpdateChecker,
  checkDue,
  compareVersions,
  parseManifest,
  versionToAnnounce,
} from "../src/update-check.ts";
import { DEFAULT_SETTINGS, sanitizeSettings } from "../src/settings.ts";

function memory(): { data: Map<string, unknown>; read(k: string): unknown; write(k: string, v: unknown): void } {
  const data = new Map<string, unknown>();
  return { data, read: (k) => data.get(k) ?? null, write: (k, v) => void data.set(k, v) };
}

const manifest = (version: string, minAppVersion = "1.8.7"): unknown => ({ id: "ytfree", version, minAppVersion });

test("versions compare by number, not as text", () => {
  assert.ok(compareVersions("0.2.10", "0.2.9") > 0);
  assert.ok(compareVersions("0.3.0", "0.2.99") > 0);
  assert.equal(compareVersions("0.2.2", "0.2.2"), 0);
  assert.equal(compareVersions("1.0", "1.0.0"), 0);
  assert.ok(compareVersions("0.2.2", "0.2.3") < 0);
});

test("a day between checks, and a clock that went back checks again", () => {
  assert.equal(checkDue(null, 1000, "0.2.2"), true);
  const rec = { checkedAt: 10_000, latest: "0.2.2", minAppVersion: null, checkedBy: "0.2.2" };
  assert.equal(checkDue(rec, 10_000 + CHECK_EVERY_MS - 1, "0.2.2"), false);
  assert.equal(checkDue(rec, 10_000 + CHECK_EVERY_MS, "0.2.2"), true);
  assert.equal(checkDue(rec, 5, "0.2.2"), true);
  assert.equal(checkDue(rec, 10_001, "0.2.3"), true, "another installed version made it");
  assert.equal(checkDue(rec, 10_000 + CHECK_FLOOR_MS - 1, "0.2.2", CHECK_FLOOR_MS), false);
  assert.equal(checkDue(rec, 10_000 + CHECK_FLOOR_MS, "0.2.2", CHECK_FLOOR_MS), true);
});

test("only a newer, undismissed, installable version is announced", () => {
  const rec = (latest: string, min: string | null = null) => ({ checkedAt: 0, latest, minAppVersion: min, checkedBy: null });
  assert.equal(versionToAnnounce("0.2.2", rec("0.2.3"), null, "1.13.1"), "0.2.3");
  assert.equal(versionToAnnounce("0.2.2", rec("0.2.2"), null, "1.13.1"), null);
  assert.equal(versionToAnnounce("0.2.3", rec("0.2.2"), null, "1.13.1"), null);
  assert.equal(versionToAnnounce("0.2.2", rec("0.2.3"), "0.2.3", "1.13.1"), null);
  assert.equal(versionToAnnounce("0.2.2", rec("0.2.4"), "0.2.3", "1.13.1"), "0.2.4");
  assert.equal(versionToAnnounce("0.2.2", rec("0.2.3", "1.14.0"), null, "1.13.1"), null);
  assert.equal(versionToAnnounce("0.2.2", null, null, "1.13.1"), null);
});

test("a manifest that is not ours, or has no real version, is ignored", () => {
  assert.deepEqual(parseManifest(manifest("0.2.3")), { version: "0.2.3", minAppVersion: "1.8.7" });
  assert.equal(parseManifest({ id: "other", version: "9.9.9" }), null);
  assert.equal(parseManifest({ id: "ytfree", version: "<b>" }), null);
  assert.equal(parseManifest("nope"), null);
});

test("checker: checks once a day, announces, and dismissing hides until the next version", async () => {
  const storage = memory();
  let now = 1_000_000;
  let latest = "0.2.3";
  let fetches = 0;
  const checker = new UpdateChecker({
    installed: "0.2.2",
    appVersion: "1.13.1",
    storage,
    fetchManifest: async () => {
      fetches++;
      return manifest(latest);
    },
    enabled: () => true,
    now: () => now,
  });
  let changes = 0;
  checker.onChange(() => changes++);

  assert.equal(checker.available(), null);
  await checker.checkIfDue();
  assert.equal(fetches, 1);
  assert.equal(checker.available(), "0.2.3");
  assert.equal(changes, 1);

  await checker.checkIfDue();
  assert.equal(fetches, 1, "not again within a day");

  checker.dismiss();
  assert.equal(storage.data.get(DISMISSED_KEY), "0.2.3");
  assert.equal(checker.available(), null);

  latest = "0.2.4";
  now += CHECK_EVERY_MS;
  await checker.checkIfDue();
  assert.equal(fetches, 2);
  assert.equal(checker.available(), "0.2.4");
});

test("checker: a failed check keeps yesterday's answer and logs, never throws", async () => {
  const storage = memory();
  storage.write(RECORD_KEY, { checkedAt: 0, latest: "0.2.3", minAppVersion: null });
  const logs: string[] = [];
  const checker = new UpdateChecker({
    installed: "0.2.2",
    appVersion: "1.13.1",
    storage,
    fetchManifest: async () => {
      throw new Error("offline");
    },
    enabled: () => true,
    now: () => CHECK_EVERY_MS * 2,
    log: (m) => logs.push(m),
  });
  await checker.checkIfDue();
  assert.equal(checker.available(), "0.2.3");
  assert.equal(logs.length, 1);
  assert.equal((storage.data.get(RECORD_KEY) as { checkedAt: number }).checkedAt, CHECK_EVERY_MS * 2);
});

test("checker: switched off, nothing is fetched and nothing shown", async () => {
  const storage = memory();
  storage.write(RECORD_KEY, { checkedAt: 0, latest: "0.2.3", minAppVersion: null });
  let fetches = 0;
  const checker = new UpdateChecker({
    installed: "0.2.2",
    appVersion: "1.13.1",
    storage,
    fetchManifest: async () => {
      fetches++;
      return manifest("0.2.4");
    },
    enabled: () => false,
    now: () => CHECK_EVERY_MS * 5,
  });
  await checker.checkIfDue();
  assert.equal(fetches, 0);
  assert.equal(checker.available(), null);
});

test("the setting is on by default and survives a saved data.json", () => {
  assert.equal(DEFAULT_SETTINGS.checkForUpdates, true);
  assert.equal(sanitizeSettings({}).checkForUpdates, true);
  assert.equal(sanitizeSettings({ checkForUpdates: false }).checkForUpdates, false);
});

function counting(storage: ReturnType<typeof memory>, opts: { installed?: string; enabled?: () => boolean; now: () => number; latest: () => string }) {
  const counter = { fetches: 0 };
  const checker = new UpdateChecker({
    installed: opts.installed ?? "0.2.4",
    appVersion: "1.13.1",
    storage,
    fetchManifest: async () => {
      counter.fetches++;
      return manifest(opts.latest());
    },
    enabled: opts.enabled ?? (() => true),
    now: opts.now,
  });
  return { checker, counter };
}

test("poll check (#177): two polls inside the floor make one request, the next one after it finds the release", async () => {
  const storage = memory();
  let now = 50_000_000;
  let latest = "0.2.4";
  const { checker, counter } = counting(storage, { now: () => now, latest: () => latest });

  await checker.checkSoon();
  assert.equal(counter.fetches, 1);
  assert.equal(checker.available(), null);

  latest = "0.2.5"; // released a minute later
  now += 60_000;
  await checker.checkSoon();
  assert.equal(counter.fetches, 1, "second poll inside the floor: no request");

  now += CHECK_FLOOR_MS;
  await checker.checkSoon();
  assert.equal(counter.fetches, 2);
  assert.equal(checker.available(), "0.2.5", "shown without waiting a day");

  // Two at once (sync pressed while a poll is running): one request.
  now += CHECK_FLOOR_MS;
  await Promise.all([checker.checkSoon(), checker.checkSoon()]);
  assert.equal(counter.fetches, 3);
});

test("poll check (#177): a failed check keeps the answer, a dismissed version stays dismissed", async () => {
  const storage = memory();
  storage.write(RECORD_KEY, { checkedAt: 0, latest: "0.2.5", minAppVersion: null, checkedBy: "0.2.4" });
  storage.write(DISMISSED_KEY, "0.2.5");
  let now = CHECK_FLOOR_MS * 3;
  let fail = true;
  const checker = new UpdateChecker({
    installed: "0.2.4",
    appVersion: "1.13.1",
    storage,
    fetchManifest: async () => {
      if (fail) throw new Error("offline");
      return manifest("0.2.5");
    },
    enabled: () => true,
    now: () => now,
  });
  await checker.checkSoon();
  assert.equal((storage.data.get(RECORD_KEY) as { latest: string }).latest, "0.2.5");
  fail = false;
  now += CHECK_FLOOR_MS;
  await checker.checkSoon();
  assert.equal(checker.available(), null);
});

test("update (#177): a record left by an older version re-checks on load, then waits again", async () => {
  const storage = memory();
  const now = 90_000_000;
  // Checked by 0.2.4 an hour ago, before 0.2.6 existed; and a record from
  // before #177 has no checkedBy at all.
  for (const old of [
    { checkedAt: now - 3_600_000, latest: "0.2.4", minAppVersion: null, checkedBy: "0.2.4" },
    { checkedAt: now - 3_600_000, latest: "0.2.4", minAppVersion: null },
  ]) {
    storage.write(RECORD_KEY, old);
    const { checker, counter } = counting(storage, { installed: "0.2.5", now: () => now, latest: () => "0.2.6" });
    await checker.checkIfDue();
    assert.equal(counter.fetches, 1);
    assert.equal(checker.available(), "0.2.6");
    await checker.checkIfDue();
    assert.equal(counter.fetches, 1, "same version: back to once a day");
  }
});

test("poll check (#177): with Check for updates off, a poll makes no request", async () => {
  const storage = memory();
  const { checker, counter } = counting(storage, { enabled: () => false, now: () => 1e9, latest: () => "0.2.6" });
  await checker.checkSoon();
  await checker.checkIfDue();
  assert.equal(counter.fetches, 0);
  assert.equal(checker.available(), null);
});
