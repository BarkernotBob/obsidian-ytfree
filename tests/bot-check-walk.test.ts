/**
 * What a flagged network costs, with the real client walk, provider and
 * breaker (2026-12-28). Isaiah's Mac and iPhone went straight to YouTube's
 * player: ANDROID answered "OK" with nothing to play, the clients that do have
 * a stream met the bot check, and none of that started the pause, so every
 * Play asked up to four clients again.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";

const STUB = `data:text/javascript,${encodeURIComponent(`
  export const requestUrl = (req) => globalThis.__ytfreeRequestUrl(req);
  export const Platform = { isMobile: true };
`)}`;
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "obsidian") return { url: STUB, shortCircuit: true };
    return next(specifier, context);
  },
});
const g = globalThis as Record<string, unknown>;
// An iPhone's <video>: it plays a manifest itself.
g.createEl = () => ({ canPlayType: () => "maybe" });

const fixture = (name: string): Record<string, unknown> =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), "utf8")) as Record<string, unknown>;
const EMPTY = {
  responseContext: { visitorData: "visitor" },
  playabilityStatus: { status: "OK" },
  streamingData: { formats: [], adaptiveFormats: [] },
};
const BOT = fixture("player-bot-check");
const HLS = fixture("player-ios-hls");

let answers: Record<string, unknown> = {};
let asked: string[] = [];
g.__ytfreeRequestUrl = (req: { body: string }) => {
  const { context } = JSON.parse(req.body) as { context: { client: { clientName: string } } };
  const client = context.client.clientName;
  asked.push(client);
  return Promise.resolve({ status: 200, text: JSON.stringify(answers[client] ?? EMPTY) });
};

const { botCheck, BotCheckPausedError, isBotCheck } = await import("../src/bot-check.ts");
const { cachedProvider, mobileResolve } = await import("../src/play-provider.ts");
const { resolveMobileStream } = await import("../src/mobile/innertube.ts");
const { forgetPlayer } = await import("../src/innertube.ts");
const { StreamCache } = await import("../src/stream.ts");
const { TierFailures } = await import("../src/tier-failures.ts");

// Forward only: the request pacer waits out a clock that has gone back.
const realNow = Date.now;
let ahead = 0;
Date.now = () => realNow() + ahead;
const aMinuteLater = () => { ahead += 61_000; };
test.after(() => { Date.now = realNow; });

let n = 0;
/** A video nobody has asked about, and the phone's provider for it. */
function rig() {
  const id = `walk${String(n++).padStart(7, "0")}`;
  const cache = new StreamCache();
  const failures = new TierFailures();
  const provider = cachedProvider(
    id,
    cache,
    mobileResolve(id, failures, resolveMobileStream),
    () => forgetPlayer(id),
    failures,
  );
  return { id, cache, provider };
}
const FLAGGED = { ANDROID: EMPTY, VISIONOS: BOT, ANDROID_VR: BOT, IOS: BOT };

test.beforeEach(() => {
  botCheck.clear();
  asked = [];
});

test("a flagged network: one Play asks three clients, and the next ones ask nobody", async () => {
  answers = FLAGGED;
  await assert.rejects(rig().provider("fast", false), isBotCheck);
  assert.deepEqual(asked, ["ANDROID", "VISIONOS", "ANDROID_VR"]);
  assert.equal(botCheck.isPaused(), true, "a bot check with no stream pauses, whichever client met it");

  asked = [];
  for (let i = 0; i < 5; i++) await assert.rejects(rig().provider("fast", false), BotCheckPausedError);
  assert.deepEqual(asked, []);
});

test("ANDROID's empty answer does not end the pause, so failed retries wait longer each time", async () => {
  answers = FLAGGED;
  await assert.rejects(rig().provider("fast", false));
  assert.equal(botCheck.strikeCount(), 1);
  aMinuteLater(); // the first retry is due
  await assert.rejects(rig().provider("fast", false), isBotCheck);
  assert.equal(botCheck.strikeCount(), 2, "it used to start again from 1 every time");
});

test("a stream ends the pause; one refused client with a stream elsewhere starts none", async () => {
  answers = { ANDROID: EMPTY, VISIONOS: BOT, ANDROID_VR: HLS };
  const s = await rig().provider("fast", false);
  assert.equal(s.isHls, true);
  assert.equal(botCheck.isPaused(), false);

  answers = FLAGGED;
  await assert.rejects(rig().provider("fast", false));
  assert.equal(botCheck.isPaused(), true);
  answers = { ANDROID: EMPTY, VISIONOS: HLS };
  aMinuteLater();
  await rig().provider("fast", false);
  assert.equal(botCheck.isPaused(), false);
});

test("during a pause: a link still good plays, an automatic refresh waits, the reader's own goes out", async () => {
  const { id, cache, provider } = rig();
  cache.set(id, { url: "https://example.invalid/kept", isHls: true, mode: "fast", expiresAt: Date.now() + 3600_000 });
  botCheck.trip();
  assert.equal((await provider("fast", false)).url, "https://example.invalid/kept");
  await assert.rejects(provider("fast", true), BotCheckPausedError, "recovery is automatic");
  assert.deepEqual(asked, []);

  aMinuteLater();
  answers = { ANDROID: EMPTY, VISIONOS: HLS };
  assert.equal(botCheck.requestRetry(), true);
  const fresh = await provider("fast", true, false, true);
  assert.notEqual(fresh.url, "https://example.invalid/kept");
  assert.deepEqual(asked, ["ANDROID", "VISIONOS"]);
  assert.equal(botCheck.isPaused(), false);
});
