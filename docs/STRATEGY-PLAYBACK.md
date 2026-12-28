# Strategy: keeping playback working

**Written:** 2026-12-27, from Isaiah's ask that day: "Start working on strategy for future fixing this
forever. We can't keep on having this pop up routinely."

**Status:** Proposal. Step 0 is built (the PR that adds this file). Steps 1 to 4 need Isaiah's yes.

## The answer

**Nothing that plays YouTube inside Obsidian can be made permanent.** Our own stream uses an
interface YouTube doesn't document or permit, and YouTube's own embedded player can be refused too,
as it was on 2026-12-27. The only playback YouTube won't bot-check is its own site or app, signed in.

So the goal is a different one: **breaks are rare, short, known before you press Play, and never
leave you stuck.** Recommendation, in order:

1. **Fail well** (built): one refusal pauses everything, and the player says what is wrong and offers
   a way on.
2. **Know first:** a small daily check on the Mac that sends an ntfy alert.
3. **Ask less:** move the background lookups to YouTube's official Data API. Only Play stays unofficial.
4. **Fix faster:** publish which YouTube app we ask as, and its version, so a change on YouTube's side
   doesn't need a store release.

## What keeps going wrong

| When | What happened | Kind |
|---|---|---|
| Nov 4 | Home network flagged, Mac and iPhone together | Network flag |
| by Dec 11 | ANDROID stopped handing out the 360p file | YouTube changed a client |
| Dec 14 | VISIONOS bot-checked when asked without a visitor id | Request looked wrong |
| Dec 27 | Mac and iPhone refused, and YouTube's own player too | Network flag (inferred) |

These are two problems with two different cures:

- **A flagged network.** YouTube distrusts the home connection. No release fixes it. Asking less
  makes it rarer; waiting, or another network, ends it.
- **A changed client.** YouTube stops serving one of the app identities we ask as. Waiting doesn't
  help. A new build does.

### Dec 27: what is fact and what is inferred

Facts, from the code and the screenshot:

- YouTube's own embedded player showed "Sign in to confirm you're not a bot" on the Mac, with error
  code 101 or 150 (the only codes that print the caption in the screenshot). We labelled it as the
  owner's choice, which was wrong.
- 0.2.5 can't play VISIONOS's stream on a desktop. #176 fixed that on main a day after 0.2.5
  shipped. So **on the Mac, 0.2.5 goes to YouTube's player for nearly every video, flag or no flag.**
- In 0.2.5 a refusal from VISIONOS or ANDROID_VR didn't start the pause, so each Play asked up to
  four clients again, and then loaded YouTube's player as well.

Inferred:

- **The home network is flagged.** Two devices on one Wi-Fi failed together, and so did YouTube's own
  player, which shares none of our code. Elsewhere, [one developer][sg] found 13 of 15 clients
  refused on a flagged address while the embedded client still answered; here it doesn't. In
  [ytm-rs #457][ytm] and [Obsidian's forum][forum], leaving the network (a VPN) fixed the same screen.
- **It may pass by itself.** The Nov 4 flag did, and so did another project's
  [refusal in November](https://github.com/LucasSantana-Dev/Lucky/issues/3002), within about a week.
- **What set it off is unknown.** YouTube publishes no rules. Our volume is a candidate (next section);
  so is anything else on the connection, or the address itself.

The Wi-Fi test decides it. On the phone with Wi-Fi off, press Play on one video:

| Result | Meaning |
|---|---|
| It plays, in either player | The home network is flagged |
| "Not a bot" on cellular too | A wider YouTube change, or a flagged carrier address too |

The plugin also keeps a record. `youtube-player-log.txt` in the plugin's folder has a `stream:` line
for each client asked and what it answered, so it shows the day the refusals began.

## What we send today

| What | Requests | Who asks |
|---|---|---|
| Play | 2 player calls when all is well (ANDROID, then VISIONOS), 3 when refused (4 with Start in HD on) | You |
| **Every new video in the hub** | **1 player call** (age, length, description), up to 60 an hour per device | Nobody, it runs by itself |
| Transcript, most-replayed | 1 to 2 per new note | Runs by itself |
| Channel feeds | 1 per channel per hour | Runs by itself; the endpoint YouTube offers for this |

The second row is most of our unofficial traffic, and it repeats on each device that polls. It is
also the row an official source can replace completely.

## Options

| Option | What it gives | What it depends on | Verdict |
|---|---|---|---|
| **A. Keep our stream, patch each break** (today) | Our player, no ads, background audio | Undocumented endpoints; YouTube's [developer policies][dev] say not to use them, and its [terms][tos] bar automated access | Keep, but not alone |
| **B. YouTube's embedded player first** | The permitted way to show video in another app | Same network trust as A when signed out (refused on Dec 27). Ads. No background audio, Smart Speed or our controls | Keep as the fallback, not the answer |
| **C. Send your YouTube sign-in** | Gets past most bot checks | Your Google account: yt-dlp [warns][wiki] of temporary or permanent bans. Reverses your Nov 9 decision (#64) | No |
| **D. Generate proof tokens, rotate identities or addresses** | Hides the pattern | Defeating YouTube's check. Ruled out in this repo since Nov 4 | No |
| **E. Download ahead on the home Mac** (yt-dlp) | A break shows up overnight, not at Play | Same flagged network and more traffic; downloading is what the terms name first | No |
| **F. Official Data API for background lookups** | Removes nearly all the automatic unofficial traffic | A free Google API key per user. [1 unit per call, up to 50 videos a call, 10,000 units a day][quota] | **Yes, step 2** |
| **G. Hand off to YouTube's app, notes stay here** | Works when nothing else does, signed in | You leave Obsidian; timestamps are typed, not tapped | Yes, as the last resort (on the card now) |

Two cautions on F. The same developer policies bar an app from using undocumented endpoints next to
the API, so Google could revoke the key; the plugin would then go back to today's lookups. And a key
can't ship inside a public plugin, so each user adds their own and the setting stays optional. The
API doesn't give transcripts for other people's videos, so those stay as they are.

## The plan

### Step 0. Fail well (built)

- A bot check with nothing to play starts the pause, whichever client met it. ANDROID's empty "OK"
  no longer ends it. One refused Play, then no requests until the next try is due.
- YouTube's player, once refused, is taken down and not reloaded for an hour.
- In its place: what is wrong, **Try our player now** (once a minute, for when you've changed
  networks) and **Open in YouTube**.
- A link that is still good plays during a pause.

### Step 1. Know before you press Play (#167)

Once a day, the device that already sends your alerts asks for one video exactly as Play would (2
requests, skipped on a day you've already played something). If it's refused or comes back empty, one
ntfy alert says which kind of break it is: the network, or a client.

- It has to run on your network. #167 proposed GitHub's computers, but YouTube often bot-checks data
  centers, so that check would cry wolf and could never see a flag on your address.
- A cloud job can watch yt-dlp's releases and issues, with no request to YouTube. yt-dlp made
  VISIONOS a client in August; we moved to it in December, after playback had broken.
- Retire `npm run smoke`. It tests yt-dlp, which the plugin stopped using in 0.2.2, so it passes or
  fails for reasons that no longer matter.

### Step 2. Ask less (Data API)

With a key in Settings, the hub gets age limits, lengths, descriptions and premiere times from
`videos.list`, 50 videos to a call. Without one, nothing changes. Target: no automatic unofficial
request except transcripts. Check first that `ytRating` flags the same videos as today's age check
(#111), on a recorded sample of 20 to 30.

### Step 3. Fix a changed client without a release

The client order, versions and User-Agents move to a small JSON file on GitHub Pages, read at most
once a day, with the built-in list as the fallback. A client change then reaches everyone within a
day, with no version bump, store scan or update. It holds settings, never code. **Check Obsidian's
developer policies first:** I haven't confirmed they allow this.

### Step 4. One app per device

Play asks ANDROID and then VISIONOS even though ANDROID has had nothing to play since early
December. Ask the client that worked last time first, which halves a Play and shows YouTube one app
instead of two. It needs a device check that VISIONOS's answer carries the captions too.

## How we'll know it worked

- Requests per day, from the plugin's own counter, before and after step 2.
- Breaks you met at Play against breaks an alert told you about first. Target: none of the first kind.
- Days between network flags. The last gap was 53 days. If a flag comes back within 60 days of step
  2, our volume wasn't the cause, and the honest next move is G as the everyday route while flagged.

## Sources

Read 2026-12-27 to 28. GitHub pages were read from copies a few days old.

- [sg-desktop PR 77][sg], Dec 19 and 20: which clients a flagged address still gets
- [ytm-rs #457][ytm], Nov 27, and [Obsidian forum][forum], Mar 18: same screen, fixed by leaving a VPN
- [Lucky #3002](https://github.com/LucasSantana-Dev/Lucky/issues/3002), Nov 12 to 20: VISIONOS bot-checked, then working
  again within about a week with no change on their side
- [yt-dlp #18294](https://github.com/yt-dlp/yt-dlp/issues/18294), Dec 19: same refusal, no maintainer fix
- [Xfinity forum](https://forums.xfinity.com/conversations/your-home-network/cannot-access-youtube-without-signing-in/69b4d3773d08e65b91eaacab), Mar 2026: a whole home connection flagged, fine when signed in, no cure found
- Not read: [rill PR 70](https://github.com/LordLux/rill/pull/70), whose title says YouTube "refuses VISIONOS to
  everybody". If that holds, a client change is part of this too, and the Wi-Fi test will show it.

[sg]: https://github.com/sebastienguillon/sg-desktop/pull/77
[ytm]: https://github.com/grapedjuice/ytm-rs/issues/457
[forum]: https://forum.obsidian.md/t/youtube-embeds-and-related-apps-sign-in-to-confirm-youre-not-a-bot/112398
[dev]: https://developers.google.com/youtube/terms/developer-policies
[tos]: https://youtube.com/static?gl=GB&template=terms
[wiki]: https://github.com/yt-dlp/yt-dlp/wiki/Extractors
[quota]: https://developers.google.com/youtube/v3/determine_quota_cost
