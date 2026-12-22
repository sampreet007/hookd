# HOOKD

A party DJ web app by Sampreet (Sam). It builds non-stop Indian party sets where every song starts at its hook and mixes into the next. Inspired by naux.party, but with its own name and design: don't copy NAUX branding or text.

- Live: https://sampreet007.github.io/hookd/ (GitHub Pages, deploys from `main`)
- Repo: https://github.com/sampreet007/hookd
- Owner is on Android (Chrome + installed app). Friends use it from a WhatsApp link.

## How it's built

- **One file app**: `index.html` holds all HTML, CSS and JS. The main script is wrapped as `<script>\n{ ... \n}\n</script>` (one block scope). No build step, no framework.
- `sw.js`: service worker, network-first for own files. **Bump `VERSION` (`hookd-vN`) on every deploy.**
- `manifest.webmanifest`, `icons/`: installable app (PWA). `og-image.jpg` + `og:` tags: WhatsApp link preview.
- `catalog.json`: YouTube songs for every language × genre, rebuilt nightly (see below). The app reads it from the same site first, then raw.githubusercontent.com as a backup (some Indian networks, e.g. Jio, block raw.githubusercontent.com).
- `scripts/build-catalog.mjs` + `.github/workflows/catalog.yml`: the nightly job (08:17 UTC = 1:47 pm IST, with back-up schedules every 3 hours because GitHub delays or skips scheduled runs; a scheduled run stops at once if any catalogue run already succeeded since YouTube's quota reset at midnight Pacific, so only one runs per quota day; manual runs always go ahead). ~50 `search.list` calls, so it fits YouTube's 100/day search quota. It also reads music label channels' uploads (`LABELS` in the script, 2 quota units per 50 videos) with what's left of the quota (`UNIT_BUDGET` 9800), newest page plus one page further back each round, cursor saved in catalog.json `labels`; label songs need 500k+ views and a genre detected from title/tags, otherwise they're left out. The catalogue grows: earlier songs are always kept (deduped by video id), new ones are added, each list is sorted by views (`n`) with no cap. The only songs removed are ones whose video was deleted, made private or blocked from embedding (`videos.list` status check, 1 unit per 50) or whose genre is no longer offered (e.g. Devotional). A song whose genre can no longer be told stays in its old genre; only a manual `genres_only` run leaves those out. A safety net at the end puts back any other earlier song that went missing.
- **Shared song rules**: the block between `SHARED-DETECT-START` and `SHARED-DETECT-END` in `index.html` (language/genre guessing, title cleaning, filters, `pickSong`, `tidySong`, `songName`). The nightly script extracts and runs this block with `new Function`, so the app and the job always agree. Keep it free of DOM/page code.

## Flow (step screens, hash routes)

`#start` → `#lang` → `#genre` → `#set` → `#play`. `go(r)` switches screens synchronously (pushState) so the YouTube player is visible before it's asked to play.

1. **Start**: Find songs on YouTube (catalogue) · Use songs from my phone · HOOKD's picks (hand-picked `LISTS` in the code).
2. **Language**: Kannada, Hindi, Punjabi, Tamil, Telugu, Malayalam, English (multi-select).
3. **Genre per language**: Party, Mass, Kuthu, Bhangra, Hip-hop, Romantic, Remix, Folk, Chill, Devotional. Nothing picked = Party (YouTube source).
4. **Your set**: approve list (move, remove, fix language/genre, remembered per video in localStorage), song count or **Party length**, how long each song plays (45 s to 4 min), **Order: Hits first / Fully random**, energy curve (phone songs only), Shuffle again.
5. **Player**: record-sleeve player, seek bar, Set as start (saves hook), Mixer (beat & drop match), Keep screen on, **Next drop in N** countdown, Share, New set. Mini player on other screens for phone songs. When a set ends the last song fades out and `#end` shows two full-screen buttons: **Set recap** (`#recap`: stats, song list, Play it again) and **Keep it going** (exactly 5 more matching songs, then `#end` again). "Stay in this genre" was removed at the owner's request; don't bring it back.

**Legal pages**: `#terms` and `#privacy`, linked from the start screen. Keep them true: update them and their date when HOOKD stores something new or contacts another service.

## Playback

- **YouTube**: two IFrame players (A/B) crossfading; the next song is preloaded muted at its hook. YouTube rules: the player must stay visible, so a YouTube set **pauses when you leave the player screen** and resumes on return. No background play for YouTube (not possible, don't promise it).
- Songs that won't play (error 100/101/150, owner blocks embedding) are **swapped** for another song of the same language and genre (`swapIn` / `replacement`), so the set keeps its length, and remembered in localStorage `hookd_bad`. The set only stops after 8 failures in a row with nothing playing.
- If a song starts late, playback state self-corrects on YouTube state 1 (an earlier bug left sets stuck on one song). "Tap ▶ to start" only after 10 s unstarted.
- If YouTube can't load at all (blocked DNS/network), the player says so (`YT_BLOCKED`).
- **Phone songs** ("My songs"): plain `<audio>` A/B, play in the background, Media Session lock-screen controls, wake lock. Analysed in an OfflineAudioContext at 11025 Hz: BPM/beat grid, drops (bass energy), musical key (Camelot), energy. Used for smart order, beat & drop mixing, key matching, energy curves, beat visualiser. **Kept in memory only, cleared on refresh** (owner's choice). Files over 30 MB are added without analysis.

## Decisions and things NOT to bring back

- **No Google sign-in** and **no API key in the site** (removed; the old website key was deleted). Songs come only from `catalog.json`. `YT_KEY` stays `''`.
- **YouTube Music** (audio versions, trending charts, Open in YouTube Music) was built and **rolled back at the owner's request**. Don't re-add it.
- Spotify (owner has no Premium), Audius and iTunes "Film hooks" were tried and removed.
- Never use unlicensed sources (unofficial JioSaavn APIs, download sites).
- Design: dark green-black background (#0A0F0D) with green buttons (#34E38B), gold accent (#FFB93A), fonts Anybody (condensed) + Manrope. Footer: "HOOKD by Sampreet".

## Secrets

- `YT_SERVER_KEY` is a GitHub Actions secret (YouTube Data API key, restricted to that API). Never put a key in the repo or the site.
- Start the nightly job by hand: Actions tab → "Nightly song catalogue" → Run workflow, or `gh api -X POST repos/sampreet007/hookd/actions/workflows/catalog.yml/dispatches -f ref=main`.

## Security

- `index.html` has a Content-Security-Policy `<meta>` listing every site HOOKD may load from or talk to. Using a new site (script, image, font, fetch, frame) means adding it there, or the browser silently blocks it.
- Song titles, channel names and file tags are written by strangers: always put them through `esc()` before `innerHTML`.
- Regexes that run on titles must not be able to match the same text two ways inside a repeat (`(4k|\d+k)+`, `(\s*#\S+)+`): a crafted title then freezes the app and the nightly job.
- GitHub Actions are pinned to a commit, not a tag. Keep it that way when updating them.

## Working on it

- Commit as `sampreet007 <sampreet007@users.noreply.github.com>`, push to `main` to deploy (live in ~1 min; GitHub Pages can serve the old copy for up to 10 min, installed app needs a full close and reopen).
- The owner sometimes wants to test before anything is pushed: ask if unsure. To test locally: `python -m http.server 8000` in the repo, open http://localhost:8000 (YouTube won't play from a `file://` page).
- Check syntax: extract the main script with the regex `<script>\n\{(.*?)\n\}\n</script>` and run `node --check`.
- Testing approach used so far: Playwright + Chrome with a **fake `YT.Player`** (served in place of `youtube.com/iframe_api`) to simulate slow starts, blocked autoplay, embed errors (150) and running time faster; a local mock of the YouTube Data API for `build-catalog.mjs` (`YT_API_BASE` env var); synthetic MP3s (numpy + ffmpeg, with ID3 tags) for phone-song analysis, drop mixing and key detection.
- Keep user-facing text plain and short, sentence case. The owner writes in short messages and prefers fixes over long explanations.
