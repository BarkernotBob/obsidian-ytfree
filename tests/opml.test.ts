import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  OPML_EXPORT_PATH,
  buildSubscriptionsOpml,
  exportSubscriptionsOpml,
  opmlExportNotice,
} from "../src/opml.ts";
import { emptyState } from "../src/subscriptions.ts";
import type { Channel, SubscriptionsState } from "../src/subscriptions.ts";

const NOW = new Date("2026-11-29T08:00:00Z");

function channel(id: string, title: string, addedAt = "2026-01-01T00:00:00Z"): Channel {
  return { id, title, addedAt };
}

function state(channels: Channel[], extra: Partial<SubscriptionsState> = {}): SubscriptionsState {
  return { ...emptyState(), channels, ...extra };
}

function outlines(opml: string): string[] {
  return opml.split("\n").filter((line) => line.includes('type="rss"'));
}

test("one rss outline per channel, under one YouTube for You folder", () => {
  const opml = buildSubscriptionsOpml(state([channel("UCabc", "Alpha")]), NOW);
  assert.ok(opml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0">'));
  assert.ok(opml.includes('<outline text="YouTube for You" title="YouTube for You">'));
  assert.deepEqual(outlines(opml).map((l) => l.trim()), [
    '<outline type="rss" text="Alpha" title="Alpha" xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=UCabc" htmlUrl="https://www.youtube.com/channel/UCabc"/>',
  ]);
});

test("channel names are XML-escaped", () => {
  const opml = buildSubscriptionsOpml(state([channel("UCx", `Tom & Jerry's <"Best">`)]), NOW);
  const line = outlines(opml)[0];
  assert.ok(line.includes('text="Tom &amp; Jerry&apos;s &lt;&quot;Best&quot;&gt;"'), line);
  assert.ok(!line.includes("& "), "no bare ampersand");
});

test("characters XML forbids are dropped, so one odd title cannot break the file", () => {
  const line = outlines(buildSubscriptionsOpml(state([channel("UCx", "Bad\u0008Name\nTwo")]), NOW))[0];
  assert.ok(line.includes('text="BadName&#10;Two"'), line);
});

test("a re-added channel listed twice is judged by its newest addedAt", () => {
  const s = state(
    [channel("UCx", "Twice", "2026-01-01T00:00:00Z"), channel("UCx", "Twice", "2026-06-01T00:00:00Z")],
    { removedChannels: [{ id: "UCx", at: "2026-02-01T00:00:00Z" }] },
  );
  assert.equal(outlines(buildSubscriptionsOpml(s, NOW)).length, 1);
});

test("channels are sorted by name, ignoring case", () => {
  const opml = buildSubscriptionsOpml(
    state([channel("UC3", "zebra"), channel("UC1", "Apple"), channel("UC2", "banana")]),
    NOW,
  );
  assert.deepEqual(
    outlines(opml).map((l) => /text="([^"]*)"/.exec(l)?.[1]),
    ["Apple", "banana", "zebra"],
  );
});

test("an empty list still makes a valid file with an empty folder", () => {
  const opml = buildSubscriptionsOpml(emptyState(), NOW);
  assert.equal(outlines(opml).length, 0);
  assert.ok(opml.includes('<outline text="YouTube for You" title="YouTube for You">\n    </outline>'));
  assert.ok(opml.trimEnd().endsWith("</opml>"));
});

test("unsubscribed channels are left out, a re-subscribed one is kept", () => {
  const s = state(
    [
      channel("UCgone", "Gone", "2026-01-01T00:00:00Z"),
      channel("UCleft", "Left on YouTube", "2026-01-01T00:00:00Z"),
      channel("UCback", "Back again", "2026-06-01T00:00:00Z"),
      channel("UCkept", "Kept"),
    ],
    {
      removedChannels: [
        { id: "UCgone", at: "2026-02-01T00:00:00Z" },
        { id: "UCback", at: "2026-02-01T00:00:00Z" },
      ],
      unsubscribedChannels: [{ id: "UCleft", at: "2026-03-01T00:00:00Z" }],
    },
  );
  const names = outlines(buildSubscriptionsOpml(s, NOW)).map((l) => /text="([^"]*)"/.exec(l)?.[1]);
  assert.deepEqual(names, ["Back again", "Kept"]);
});

test("export writes the vault-root file, overwriting an earlier one", async () => {
  const files = new Map<string, string>();
  const vault = {
    getFileByPath: (path: string) => (files.has(path) ? ({ path } as never) : null),
    create: async (path: string, data: string) => {
      files.set(path, data);
      return { path } as never;
    },
    modify: async (file: { path: string }, data: string) => {
      files.set(file.path, data);
    },
  };
  const first = await exportSubscriptionsOpml(vault, state([channel("UC1", "One")]), NOW);
  assert.deepEqual(first, { count: 1, path: "YouTube for You subscriptions.opml" });
  const second = await exportSubscriptionsOpml(vault, state([channel("UC1", "One"), channel("UC2", "Two")]), NOW);
  assert.equal(second.count, 2);
  assert.deepEqual([...files.keys()], [OPML_EXPORT_PATH]);
  assert.equal(outlines(files.get(OPML_EXPORT_PATH) ?? "").length, 2);
  assert.match(opmlExportNotice(second), /2 channels.*YouTube for You subscriptions\.opml/);
});

test("two quick taps on a first export do not fail on 'file already exists'", async () => {
  const files = new Map<string, string>();
  const vault = {
    getFileByPath: (path: string) => (files.has(path) ? ({ path } as never) : null),
    create: async (path: string, data: string) => {
      await Promise.resolve();
      if (files.has(path)) throw new Error("File already exists.");
      files.set(path, data);
      return { path } as never;
    },
    modify: async (file: { path: string }, data: string) => {
      files.set(file.path, data);
    },
  };
  const s = state([channel("UC1", "One")]);
  await Promise.all([exportSubscriptionsOpml(vault, s, NOW), exportSubscriptionsOpml(vault, s, NOW)]);
  assert.equal(outlines(files.get(OPML_EXPORT_PATH) ?? "").length, 1);
});

test("both Manage subscriptions and Settings offer the export, through the vault API only", () => {
  const hub = readFileSync("src/hub.ts", "utf8");
  const manage = hub.slice(hub.indexOf("private buildManage("), hub.indexOf("private renderManageList("));
  assert.ok(manage.includes("exportOpmlWithNotice("), "Manage subscriptions has the button");
  assert.ok(readFileSync("src/settings-tab.ts", "utf8").includes("exportOpmlWithNotice("), "Settings has it");
  const opml = readFileSync("src/opml.ts", "utf8");
  assert.ok(!/from "(node:)?fs"|new Blob\(/.test(opml), "no Node fs, no Blob download");
});
