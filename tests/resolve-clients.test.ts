/**
 * The phone's client walk (2026-12-11): VISIONOS first, then ANDROID, then
 * IOS HLS. ANDROID stopped offering a usable itag 18 on most videos.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { hlsPlayback, resolveFromClients } from "../src/mobile/player-response.ts";
import type { PlayerResponse, ResolveClient } from "../src/mobile/player-response.ts";

const fixture = (name: string): PlayerResponse =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), "utf8")) as PlayerResponse;

const OK = fixture("player-android-ok");
const BOT = fixture("player-bot-check");
const HLS = fixture("player-ios-hls");
const NO_MUXED: PlayerResponse = { playabilityStatus: { status: "OK" }, streamingData: { formats: [], adaptiveFormats: [] } };
const CIPHER_ONLY: PlayerResponse = {
  playabilityStatus: { status: "OK" },
  streamingData: { formats: [{ itag: 18, signatureCipher: "s=abc&url=x" }] },
};

function asker(answers: Partial<Record<ResolveClient, PlayerResponse>>) {
  const asked: ResolveClient[] = [];
  return {
    asked,
    ask: async (client: ResolveClient): Promise<PlayerResponse> => {
      asked.push(client);
      return answers[client] ?? NO_MUXED;
    },
  };
}

test("ANDROID's itag 18 is used, and nothing else is asked", async () => {
  const a = asker({ android: OK });
  const s = await resolveFromClients(a.ask);
  assert.equal(s.isHls, false);
  assert.match(s.url, /videoplayback/);
  assert.deepEqual(a.asked, ["android"]);
});

test("no muxed format from ANDROID falls through to VISIONOS (Isaiah's iPhone, 2026-12-14)", async () => {
  const a = asker({ android: NO_MUXED, visionos: OK });
  const s = await resolveFromClients(a.ask);
  assert.equal(s.isHls, false);
  assert.deepEqual(a.asked, ["android", "visionos"]);
});

test("a ciphered itag 18 is not a link: on to the next client", async () => {
  const a = asker({ android: CIPHER_ONLY, visionos: OK });
  await resolveFromClients(a.ask);
  assert.deepEqual(a.asked, ["android", "visionos"]);
});

test("neither has itag 18: IOS HLS", async () => {
  const a = asker({ ios: HLS });
  const s = await resolveFromClients(a.ask);
  assert.equal(s.isHls, true);
  assert.deepEqual(a.asked, ["android", "visionos", "android_vr", "ios"]);
});

test("nothing anywhere: the no-format error the phone already explains", async () => {
  const a = asker({});
  await assert.rejects(resolveFromClients(a.ask), (e: Error & { kind?: string }) => e.kind === "no-format");
});

test("VISIONOS's bot check moves on to ANDROID_VR (Isaiah's iPhone, 2026-12-14)", async () => {
  const a = asker({ android: NO_MUXED, visionos: BOT, android_vr: OK });
  const s = await resolveFromClients(a.ask);
  assert.equal(s.isHls, false);
  assert.deepEqual(a.asked, ["android", "visionos", "android_vr"]);
});

test("VISIONOS's bot check and nothing from ANDROID_VR: the bot check is the error, and IOS is not asked", async () => {
  const a = asker({ android: NO_MUXED, visionos: BOT, android_vr: NO_MUXED, ios: HLS });
  await assert.rejects(resolveFromClients(a.ask), /not a bot/);
  assert.deepEqual(a.asked, ["android", "visionos", "android_vr"]);
});

test("a bot check is the error even when another refusal came first", async () => {
  const refused: PlayerResponse = { playabilityStatus: { status: "UNPLAYABLE", reason: "Not on this device" } };
  const a = asker({ android: refused, visionos: BOT, android_vr: refused });
  await assert.rejects(resolveFromClients(a.ask), /not a bot/);
});

test("ANDROID's bot check ends the walk at once", async () => {
  const a = asker({ android: BOT, visionos: OK, ios: HLS });
  await assert.rejects(resolveFromClients(a.ask), /not a bot/);
  assert.deepEqual(a.asked, ["android"]);
});

test("a refusal that is not about the video moves on", async () => {
  const refused: PlayerResponse = { playabilityStatus: { status: "UNPLAYABLE", reason: "Not on this device" } };
  const a = asker({ android: refused, visionos: OK });
  const s = await resolveFromClients(a.ask);
  assert.equal(s.isHls, false);
  assert.deepEqual(a.asked, ["android", "visionos"]);
});

test("ANDROID_VR's itag 18 when the first two have none", async () => {
  const a = asker({ android: NO_MUXED, visionos: NO_MUXED, android_vr: OK });
  const s = await resolveFromClients(a.ask);
  assert.equal(s.isHls, false);
  assert.deepEqual(a.asked, ["android", "visionos", "android_vr"]);
});

test("VISIONOS's HLS manifest is used before ANDROID_VR (Isaiah's iPhone, 2026-12-14)", async () => {
  const a = asker({ android: NO_MUXED, visionos: HLS, android_vr: OK });
  const s = await resolveFromClients(a.ask);
  assert.equal(s.isHls, true);
  assert.deepEqual(a.asked, ["android", "visionos"]);
});

test("no way to play HLS (Android): VISIONOS's manifest is passed over", async () => {
  const a = asker({ android: NO_MUXED, visionos: HLS, android_vr: OK });
  const s = await resolveFromClients(a.ask, false);
  assert.equal(s.isHls, false);
  assert.deepEqual(a.asked, ["android", "visionos", "android_vr"]);
});

test("refused everywhere: the first refusal is the error", async () => {
  const refused: PlayerResponse = { playabilityStatus: { status: "UNPLAYABLE", reason: "Video unavailable" } };
  const a = asker({ visionos: refused, android: refused, android_vr: refused, ios: refused });
  await assert.rejects(resolveFromClients(a.ask), /Video unavailable/);
});

test("the desktop plays a client's manifest through requestUrl; Android still passes it over (GitHub #166)", () => {
  // Before #166 the desktop passed VISIONOS's manifest over and, with no
  // itag 18 from ANDROID, ended in YouTube's player.
  assert.equal(hlsPlayback(false, false), "proxied");
  assert.equal(hlsPlayback(false, true), "proxied");
  assert.equal(hlsPlayback(true, true), "native");
  assert.equal(hlsPlayback(true, false), "none");
});

test("desktop: VISIONOS's manifest wins over ANDROID_VR, as on the iPhone (GitHub #166)", async () => {
  const a = asker({ android: NO_MUXED, visionos: HLS, android_vr: OK });
  const s = await resolveFromClients(a.ask, hlsPlayback(false, false) !== "none");
  assert.equal(s.isHls, true);
  assert.deepEqual(a.asked, ["android", "visionos"]);
});
