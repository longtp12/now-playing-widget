# Now Playing Widget

A polished, animated "Now Playing" widget for OBS — with glassmorphism styling, vinyl record artwork rotation, and adaptive glow colors extracted from album art. It can show your current Last.fm scrobble (default), the next song of a live set list (`?mode=setlist`), or whatever is playing in your browser on YouTube / YouTube Music, with a progress bar (`?mode=extension`). The repo also ships OBS overlays and private control panels for an Up Next queue, a guest spotlight, a countdown and a stream banner.

## Features

- **Four data sources** — Last.fm (default), a Supabase set list, a browser extension that reads YouTube / YouTube Music directly, or an OBS show video plus a cue sheet
- **Live polling** — checks Last.fm every 15 seconds; pauses when the tab is hidden
- **Progress bar** — elapsed / total time with a glowing fill (extension mode only; Last.fm has no playback position)
- **Dominant color extraction** — card glow shifts to match the album artwork
- **Vinyl spin** — artwork rotates continuously while playing, eases to a stop when paused
- **Ripple animation** — a ring pulses outward whenever a new track is detected
- **Marquee scroll** — artist/title scrolls only when text overflows its container
- **Crossfade transitions** — track info fades in/out on track changes
- **Ambient pulse** — soft blobs behind the artwork breathe while playing
- **Graceful fallbacks** — placeholder gradient when no artwork is available; quiet error state when the source is unreachable

## Quick Start

### 1. Clone & install

```bash
git clone <repo>
cd now-playing-widget
nvm use 26      # or any Node >=22.12.0
npm install
```

### 2. Configure environment

```bash
cp .env.example .env
```

Edit `.env`:

```
VITE_LASTFM_API_KEY=your_key_here
VITE_LASTFM_USERNAME=your_username_here
```

Get a free API key at <https://www.last.fm/api/account/create>.

These two are all the default (Last.fm) widget needs. [Cue mode](#cue-mode-live-show-from-an-obs-video) needs no `.env` at all. Set list mode, extension mode and every overlay below also need Supabase — see [Up Next / Set List Feature](#up-next--set-list-feature), steps 1–2.

### 3. Run

```bash
npm run dev
```

Open <http://localhost:5174>.

---

## Set List Mode

A set-list-driven mode lets both overlays source track data from a shared, live-reorderable queue instead of (or in addition to) Last.fm.

### How it works

| Overlay | `?mode` absent (default) | `?mode=setlist` |
|---|---|---|
| **Now Playing** (`/`) | Polls Last.fm as usual | Displays `songs[0]` from the set list |
| **Up Next** (`/up-next`) | Displays `songs[0]` from the set list | Displays `songs[1]` from the set list |
| **Queue Strip** (`/queue-strip`) | Lists the songs after the Up Next one, starting at `songs[1]` | Starts at `songs[2]` |

Songs marked secret are skipped everywhere before indexing, so hidden songs never shift what the overlays show.

The control panel (`/up-next/control`) always manages the same set list regardless of which mode any overlay is using.

### URL params

| Param | Values | Effect |
|---|---|---|
| `?style=` | `default` (default), `compact`, `overlay`, `neon` (Now Playing only) | Visual variant — replaces the old `?mode=` visual param |
| `?mode=` | *(absent)*, `setlist`, `extension` or `cue` | Data source — absent = Last.fm / set list index 0; `setlist` = set list index 0 or 1; `extension` = the browser extension (Now Playing only, see below); `cue` = an OBS show video plus a cue sheet (see [Cue Mode](#cue-mode-live-show-from-an-obs-video)) |

Params are independent and combinable:

```
/                           → Now Playing, default style, Last.fm source
/?style=compact             → Now Playing, compact card, Last.fm source
/?mode=setlist              → Now Playing, default style, set list songs[0]
/?style=compact&mode=setlist → Now Playing, compact card, set list songs[0]
/?style=neon&mode=setlist   → Now Playing, neon tube card, set list songs[0] (browser source 476×248 or larger, so the glow isn't cut off)

/up-next                    → Up Next overlay, set list songs[0]
/up-next?mode=setlist       → Up Next overlay, set list songs[1]

/?mode=extension            → Now Playing from the browser extension (see below)
```

### Example OBS Browser Source URLs

**Default mode** (Now Playing = Last.fm, Up Next = 1st in list):
```
https://your-site.vercel.app/
https://your-site.vercel.app/up-next
```

**Set-list mode** (Now Playing = 1st in list, Up Next = 2nd in list):
```
https://your-site.vercel.app/?mode=setlist
https://your-site.vercel.app/up-next?mode=setlist
```

Both modes use the same control panel at `/up-next/control`.

### Generate a set list

The **Generate** button in the control panel builds a draft set list from up to 3 seeds (songs and/or artists) and a song count you choose (1–50). It blends Last.fm similar tracks, Last.fm top tracks for the seed artists, and songs from your play history (Rediscover), ordered so the same artist doesn't repeat back to back. Review the draft, remove any songs you don't want, then choose **Replace list** or **Add to existing** — nothing touches the live list until you do. Requires `VITE_LASTFM_API_KEY`.

---

## Cue Mode (live show from an OBS video)

For a show played from one backing video in OBS. Load a cue sheet listing when each song starts, and the Now Playing, Up Next and Queue Strip overlays switch songs on their own as the video plays. They follow pause, seek and restart, and Now Playing shows a per-song progress bar.

Cue mode needs **no `.env`, no Supabase and no internet connection**. It works the same from `npm run dev` and from the deployed site. The only thing it talks to is OBS on the same computer.

### How it works

Every cue-mode page connects from the browser to OBS's built-in WebSocket server (`ws://127.0.0.1:4455`):

- **Video time:** each overlay asks OBS for the show video's position (`GetMediaInputStatus`) twice a second and picks the cue whose start time it has passed.
- **Show data:** the control panel stores the cue sheet, the artwork URLs, the per-cue scenes and the video source name in OBS itself (obs-websocket persistent data). Every overlay reads it from there, and a save tells every open overlay to reload at once.

There's no server of ours in the loop, so the deployed site only serves the page itself. The polling runs between the browser and OBS on your machine, so it uses no Vercel functions or bandwidth. Each person's show lives in their own OBS, which is why `/cue/control` has no login. (Optional [remote helpers](#remote-helpers) are the one part that goes through Supabase.)

### Setup

1. **OBS 28 or newer.** Open **Tools → WebSocket Server Settings**, tick **Enable WebSocket server**, and note the port (default 4455) and password.
2. **Add the show video as a Media Source** (or a VLC Video Source). Use one video file per cue sheet: a VLC playlist restarts the time at every file. Window or display capture of a separate player won't work, because OBS has no playback time for it.
3. **Open `/cue/control`**, either `http://localhost:5174/cue/control` with `npm run dev` or `https://your-site.vercel.app/cue/control`.
   - Enter the port and password, then click **Connect**. Desktop Chrome may ask once to allow access to devices on your local network; allow it.
   - Pick the show video in the source dropdown.
   - Load the cues: drop a cue sheet, or the show video itself to use its chapter markers (see below).
   - Check and fix them in the editor (Time | Artist | Title | Scene), then click **Use this cue sheet**. Drag a row's handle to move a song to another slot: the start times stay where they are, so this changes which song plays at each time. A new row that has no time yet moves on its own, so you can drag it into place and then type its time without changing the others. The timer button in a time box fills in where the show video is now (playing or paused), to the millisecond, so you can scrub to a song's start in OBS and grab it. Lines a cue sheet couldn't read are listed with their line numbers.
   - To change the live sheet later, click **Edit** on the song list, then **Save changes**. Nothing reaches the overlays until you save.
   - **Export** on the song list (or **Export .cue** in the editor, without saving to OBS) downloads the sheet as a `.cue` file with the artwork URLs and scenes, ready to load again on another computer.
   - Paste an artwork URL for each song. Each one saves when you leave the field.
   - Optionally pick an OBS scene for each song (see [Scene switching](#scene-switching)).
4. **Add the three overlay URLs** shown at the bottom of the panel as OBS Browser Sources.

### Playback control

Once the video source is picked, the panel's **Playback** section controls the video in OBS: play / pause, back or forward 10 s, stop, and **Previous / Song start / Next** to move between songs. Each row in the song list also has a ▶ button that jumps to that song. The overlays follow on their own, as they do when you scrub in OBS.

- **Two-click confirm:** jumps and Stop go out live, so the first click only arms the button (it turns amber and reads **Confirm** / **Jump?**). A second click within 3 s runs it. Play / pause and the 10 s nudges act on one click.
- **Lead-in:** with **Jump 2 s before the song** on (the default), a jump lands 2 s before the song starts so it doesn't come in mid-beat. Untick it to land exactly on the cue. The setting is remembered in this browser.
- **Jumps can start a little early:** OBS's Media Source can only start playing at a video keyframe, so a jump starts at the keyframe at or before the target, even with the lead-in off. In an encode with sparse keyframes (x264 releases often have one every 4–10 s), that can be a few seconds early. After a jump, the panel shows how early OBS started when it's more than 0.3 s off. The overlays follow the real position, so they switch songs when the video actually gets there.
- **Stopped video:** OBS can't seek a stopped video, so a jump restarts the video first, then seeks.

### Scene switching

Each song can have an OBS scene, picked from a dropdown of the scenes in your current scene collection, in the editor's **Scene** column or on the song list. The dropdown follows scenes being added, removed or renamed in OBS, and a rename updates the cues that use that scene. A scene that has since been deleted stays selected, marked **(not found)**.

- Tick **Switch OBS scenes at cues** in the Playback section to turn it on. It's off by default and remembered in this browser. Turning it on, or picking a different scene for the song that's playing, switches right away.
- When playback enters a song that has a scene, OBS switches to it. A jump into a song counts too. Songs set to **No scene change** leave the scene alone, as does resuming after a pause.
- **Studio Mode:** the scene goes to Preview, then OBS runs your current transition, the same as clicking **Transition**. Without Studio Mode it goes straight to Program.
- The switch is sent by `/cue/control`, not the overlays, so **the control page has to be open** for it to happen. Keep it visible, or add it to OBS as a **Custom Browser Dock** (View → Docks → Custom Browser Docks): browsers slow down timers in background tabs, which can make a switch late.

### Remote helpers

A helper on another computer can run the show for you, using the same panel with the same playback controls, jumps, cue editing, artwork, scenes and auto-switch toggle. Everything still happens in your OBS.

1. In **Remote helpers** on your `/cue/control`, pick how long the invite lasts (6, 12 or 24 h) and click **Create invite link**.
2. Send the link privately. Anyone who has it can control the show until it expires. The helper enters a name the first time; it's shown next to everything they do.
3. Both panels show the last action and who did it ("Last: Minh · Jump to song 4 · …"), so two people don't do the same thing twice.
4. **Revoke** cuts helpers off right away. **New link** replaces the link, which also cuts off anyone holding the old one.

How it works: your panel relays. Your `/cue/control` (a tab or the OBS dock) joins a Supabase Realtime broadcast channel named after a random 128-bit room id. It sends its state to helpers and runs the commands they send against OBS. So:

- **Your panel has to stay open.** If it closes, helpers see "went offline" until you open it again.
- **It needs Supabase and internet**, unlike the rest of cue mode: the `VITE_SUPABASE_*` settings (the deployed site has them), with public Realtime channels allowed (the default in the Supabase project's Realtime settings).
- **Your OBS stays private.** Its WebSocket is never exposed, and its password never leaves your computer. Helpers can only send cue actions, and your panel checks each one: seek times must be inside the video, scenes must exist in OBS, and the video source stays your choice. The room id goes after the `#` in the link, so it never reaches the web server.
- With the OBS dock and a browser tab both open, only one of them answers helpers, so a "+10 s" moves the video once. The invite itself is stored in OBS, so both see the same link.

### Cue sheet formats

A standard CUE file:

```
TITLE "My Show"
PERFORMER "Default Artist"
  TRACK 01 AUDIO
    TITLE "First Song"
    PERFORMER "Some Artist"
    INDEX 01 00:00:00
  TRACK 02 AUDIO
    TITLE "Second Song"
    INDEX 01 03:12:40
```

`INDEX 01` is `minutes:seconds:frames` into the video, at 75 frames per second. A `REM ARTWORK "https://…"` line inside a track sets its artwork, and `REM SCENE "Scene name"` sets its OBS scene (exported files include both; other cue sheet tools ignore them). Or use a plain text file with one song per line, `[h:]mm:ss Artist - Title`:

```
# lines starting with # are ignored
0:00 Some Artist - First Song
3:12 Other Artist - Second Song
6:40 - MC talk
1:02:45 Third Artist - Encore
```

`docs/example-show.cue` is a small sample to try.

#### Blanks

A blank is a stretch of the video that isn't a song, such as MC talk, an intermission or a costume change. From a blank's start time until the next song, Now Playing fades out. Up Next keeps showing the next song, and blanks never appear in Up Next or the Queue Strip, whose song numbers skip them. A blank can still switch the OBS scene.

- **Editor:** **Add blank**, or the eye-off button on any row to turn a song into a blank and back. Its label (optional, e.g. "MC") only shows in the panel.
- **Plain text:** a time on its own, or a time followed by `-` and an optional label (`6:40 -`, `6:40 - MC talk`).
- **Standard CUE:** `REM BLANK` inside the track. Its `TITLE` is the label. Exports write it this way.
- **Video chapters:** a chapter named `-` or `- MC talk`, or with no name.

### Song files (playlist)

Instead of one long show video, you can load **one file per song** and arrange the order. The control panel plays the files itself, in the browser, and OBS captures the sound. The overlays treat the files as one long show: Now Playing, Up Next, the Queue Strip, jumps, scene switching and the lineup all work the same. Playlists are audio only: a video file plays its sound.

1. **Use Chrome or Edge** for `/cue/control`: only they can open a music folder. Use a browser that does nothing else during the show, because OBS captures the whole browser app, so another tab's sound would go on stream too.
2. **In OBS**, add an **Application Audio Capture** source for that browser (on a Mac, **macOS Audio Capture** set to the browser app). That's the playlist's one audio track: set its level, filters and monitoring there.
3. In **Cue sheet** on `/cue/control`, click **Song files** and pick the files, or drop several files at once (any audio file also starts a playlist). MP3 / M4A / AAC / WAV / FLAC / OGG / Opus all work, and the sound of MP4 / MOV / WebM.
4. **Choose music folder** (in the editor or in the **Player** box): pick the folder the song files are in. A picked or dropped file only comes with its name, so each song is looked up in that folder by name; subfolders work too (write the path as `Set 1/01 Intro.mp3`). The browser remembers the folder. On later visits it may ask once to **Allow access**. Rows whose file isn't in the folder are marked.
5. Each file's length, title, artist and album are read from the file itself, in the browser (nothing is uploaded). Without tags, an `Artist - Title.mp3` file name is used. Fix anything in the editor, drag rows to change the play order, set scenes, then click **Use this playlist**.
6. Click **Play audio here** in the **Player** box once each time you open the panel (a browser only plays sound after a click), then use Play as usual.
7. To change the order later, click **Edit** on the song list, or drop more files on the cue sheet box to add them. Nothing reaches OBS or the overlays until you save.

- **Into next** (per song, in the editor and on the song list): how the song leads into the one after it.
  - **Crossfade *n* s:** the next song starts *n* s before this one ends and they blend on an equal-power curve.
  - **Cold start:** the next song starts the moment this one ends, with no gap.
  - **Gap *n* s:** *n* s of silence, then the next song. The Playback section counts down, with **Start now** and **Hold**.
  - **Hold:** a mid-set break. The song stops at its end and the overlays keep showing it, paused; **Play** (or **Start now**) starts the next song.
  - **Every song into the next** in the editor sets all songs at once; then set the exceptions. New songs copy the last song's setting.
- **Jumps** (Next, Previous, a row's ▶): while a song plays, the target crossfades in over 1.5 s with no silence; while paused it stays paused; from a gap, a break or a stop it just starts.
- **Timing:** starts and fades are scheduled on the browser's audio clock, so they land on time even when the tab is in the background. Chrome doesn't put a tab that's playing sound to sleep. If you take long breaks, add the site to Chrome's **Settings → Performance → Memory Saver → Always keep these sites active**, so the tab isn't unloaded while it's silent.
- **One player at a time:** only the panel where you clicked **Play audio here** plays the songs; the Player box says which. Controls in another panel (another tab, the OBS dock, a remote helper) go to that one. Clicking **Play audio here** in another panel moves the audio there: the old one fades out and the new one carries on from the same spot. If the playing tab is closed or reloaded, open it again and click **Play audio here** to pick up where it was.
- **Volume and sample rate** are in the Player box. Set the sample rate to match OBS (**Settings → Audio → Sample Rate**, 48 kHz by default), so OBS doesn't convert. A limiter keeps two loud songs in a crossfade from clipping.
- **Don't mute the tab**: OBS captures what the tab plays, so a muted tab is a silent stream. To hear less at your desk, turn the computer's volume down, or listen through OBS's audio monitoring instead.
- **Sync:** if the overlays change a moment before you hear the change on stream, add a **Sync Offset** to the capture source (**Advanced Audio Properties**) or a small delay on the overlays' browser sources.
- **Lengths:** when a song loads, the panel corrects its stored length if the tags were off by more than 0.1 s (VBR MP3s), so the songs after it stay in sync.
- **Remote helpers** can reorder, retitle, remove songs, turn them into blanks, change Into next, and use Start now / Hold, but only the streamer can add files or pick the music folder.
- **Blanks** in a playlist are files too, such as an MC or intermission clip: they play, but Now Playing hides during them.
- **Export** writes a `.cue` with `REM FILE "path"`, `REM DURATION ms` and `REM TRANSITION "crossfade 4000"` (or `cold`, `gap 5000`, `hold`) per track; loading it again restores the playlist. Playlists from before in-browser playback, with full paths, still load: each file is found in the music folder by its name.
- **Subtitles** aren't available for playlists: they follow one video's timeline.

### Cues from video chapter markers

Instead of a cue sheet you can drop the show video (MP4, MOV, MKV or WebM) and use its chapter markers. Add a marker at the start of each song in your video editor (Resolve, Premiere, Final Cut) or with ffmpeg / mkvtoolnix, name it `Artist - Title`, and export with chapters. Chapters without a ` - ` come in as a title only, ready to fill in.

Only the chapter list is read, not the video itself: [MediaInfo](https://mediaarea.net/en/MediaInfo) (WebAssembly, about 2.6 MB, downloaded the first time you pick a video) reads the few byte ranges it needs, so even a multi-GB file takes about a second. The file never leaves your computer.

### Overlay URLs

```
/?mode=cue#obsPassword=…
/up-next?mode=cue#obsPassword=…
/queue-strip?mode=cue#obsPassword=…
```

The OBS port (only when it isn't 4455) and the password go after the `#`. Browsers never send that part of the URL to the website, so the password stays out of the hosting provider's logs. `?style=compact` / `?style=overlay` work as usual: put them before the `#`.

Before the first cue, Now Playing is empty and Up Next shows song 1. During a [blank](#blanks), Now Playing is hidden. When the video stops, Now Playing shows "Waiting for the video…".

### Subtitles

An OBS Media Source can't show the soft subtitles inside a video file. The `/cue/subtitles` overlay shows them instead, as a transparent browser source on top of the video that follows the same playback position as the other cue overlays.

1. In **Subtitles** on `/cue/control`, drop the show video (or click **Rip from video**). The text subtitle tracks (ASS / SSA / SRT / WebVTT) are read straight from the MKV / WebM in the browser. Nothing is uploaded, and no ffmpeg is needed. Files muxed with mkvmerge index every subtitle line, so even a 15 GB Blu-ray remux takes under a second. Other files are scanned end to end, with a progress bar and a Cancel button.
2. Pick the tracks to keep. Each one shows its line count and first lines. Optionally switch off ASS styles you don't want, such as `Sign` for on-screen text. Then click **Save to OBS**. The subtitles are stored in OBS like the cue sheet, and every open subtitle overlay switches to them at once.
3. Copy a track's URL and add it in OBS as a **Browser source** (1920×1080) above the show video in the same scene.

```
/cue/subtitles?track=en#obsPassword=…
```

| Param | Default | |
|---|---|---|
| `track` | first track | Track id from the panel (`en`, `ja`, `zh-hans`, …); a language code also matches |
| `pos` | `bottom` | `top` swaps the slots: dialogue at the top, lines the file places at the top go to the bottom |
| `size` | `48` | Font size in px (12–200) |
| `box` | off | `box=1`: white text on a dark caption box instead of an outline |
| `offset` | `0` | Extra ms for this overlay only; positive shows lines later |

- **Look:** our own style (bold white text with a black outline), not the file's ASS fonts and effects. Override tags and karaoke timing are stripped. Lines the file places at the top (ASS alignment 7–9 or `{\an8}`) appear at the top.
- **Sync:** the overlay asks OBS for the video position four times a second. Between polls it sleeps until the next line starts or ends, so lines change on time rather than on the next poll. If they look early or late against the picture on stream, use **Sync offset** in the panel (0.1 s steps, applies to every subtitle overlay).
- **Not supported:** image subtitles (Blu-ray PGS, DVD VobSub), and subtitles inside MP4 files. For those, extract a text track with ffmpeg (`ffmpeg -i show.mp4 -map 0:s:0 subs.srt`) and drop the `.srt` / `.ass` / `.vtt` on the panel instead.
- The overlay never writes errors on stream. If nothing shows, check the browser source's console (right-click the source → Interact, or the OBS log).

---

## Browser Extension Mode

Last.fm can't report how far into a track you are and sometimes has no cover art. `?mode=extension` instead reads what is playing in your browser, straight from the YouTube or YouTube Music player, and adds a progress bar with elapsed / total time.

```
/?mode=extension
/?mode=extension&style=compact
```

How it works: the extension in `extension/` runs in each YouTube tab, reads the track (title, artist, album, art, position, duration, paused state) and `PATCH`es one row of the `extension_now_playing` table in Supabase. The widget subscribes to that row over realtime, so it works in an OBS browser source on any machine. Writes only happen on track change, play / pause / seek and a 15 s heartbeat; the widget ticks the progress bar itself. If the heartbeat stops for 45 s (browser closed), the widget goes back to "Nothing playing".

### Setup

1. Run the `extension_now_playing` section of `supabase/schema.sql` in your Supabase SQL Editor (once).
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick the `extension/` folder (works in any Chromium browser).
3. Open the extension's **Options** and paste your Supabase URL and publishable key (the same `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` as in `.env`).
4. Click the extension's toolbar icon and switch **Go live** on. It is off by default and nothing is sent to Supabase until you do; switching it off clears the widget.
5. Play something on YouTube or YouTube Music, then open `/?mode=extension`.

### Control page

`/now-playing/control` is the private control page for this mode, behind the same Google Authenticator gate as the other `*/control` pages (local and LAN dev hosts skip the gate). It shows whether the extension is connected, what is playing and when it last reported, a live preview of the overlay and a **Clear now playing** button, and it has copy buttons for the OBS browser-source URLs. Don't add it to OBS; the overlay itself (`/?mode=extension`) stays public so OBS can load it.

After pulling changes to `extension/`, click the reload icon on its card in `chrome://extensions`. The toolbar badge shows `ON` while it is publishing, `OFF` when Go live is off, `SET` when the options are missing and `ERR` when a write fails.

Notes:
- On regular YouTube, artist and title are guessed from the video title and channel (`Artist - Title`, ` - Topic` channels, `(Official Video)` noise stripped). YouTube Music provides them directly and gives the best results.
- Ads are never published; the widget freezes on the last known position while one plays.
- Only watch pages count: the YouTube home page, search and Shorts are ignored.

---

## Getting YouTube Scrobbles into Last.fm

Last.fm does **not** pull from YouTube directly — it only shows music that has been *scrobbled* (reported) to your account. To scrobble YouTube playback automatically, install a browser extension that intercepts YouTube and forwards track data to Last.fm:

### Recommended: Web Scrobbler

1. Install **[Web Scrobbler](https://web-scrobbler.com/)** for your browser (Chrome, Firefox, Edge, Safari).
2. Open the extension's options and sign in to your Last.fm account via the OAuth prompt.
3. Play any music video on YouTube — the extension reads the page title, extracts artist/track, and scrobbles it.
4. Wait ~30 seconds after the track starts; Last.fm requires at least 50% playback before a scrobble registers.

> **Tip:** Web Scrobbler also supports Spotify Web Player, SoundCloud, Bandcamp, Deezer, and dozens more — one extension covers everything.

### Alternative: Pano Scrobbler (Android)

If you play YouTube Music on Android, [Pano Scrobbler](https://play.google.com/store/apps/details?id=com.arn.scrobble) can scrobble system audio from any music app.

---

## Project Structure

```
api/                           # Vercel serverless functions
  auth/                        # login / logout / session (Google Authenticator gate)
  search.ts                    # iTunes search proxy
  tiktok-avatar.ts             # TikTok avatar scraper
extension/                     # Chrome extension (MV3, no build): content.js scrapes, background.js writes to Supabase, popup = Go live toggle
scripts/
  totp-setup.mjs               # Generates TOTP_SECRET / SESSION_SECRET (npm run totp:setup)
supabase/
  schema.sql                   # All tables, RLS policies and realtime publications
  migrate-multiple-setlists.sql # One-off upgrade for databases created before multiple set lists
src/
  types/                       # lastfm, upnext (SetlistSong, ItunesTrack), cue, subtitles, countdown, streamBanner
  hooks/
    useLastFmNowPlaying.ts     # Polling, visibility handling, now-playing detection
    useExtensionNowPlaying.ts  # Supabase realtime row fed by the browser extension (?mode=extension)
    useObs.ts                  # OBS WebSocket: show video cursor, cue show + subtitles stored in OBS, scenes (?mode=cue)
    useCueRoomHost.ts          # Cue mode remote helpers: relays the streamer's panel over Supabase broadcast
    useCueRoomClient.ts        # Cue mode remote helpers: a helper's view of the streamer's panel
    useCueSetlist.ts           # Current / next cue for the cue-mode overlays
    useSetlistSongs.ts         # Supabase realtime live set list (add/remove/reorder/replace)
    useSetlists.ts             # Manage set lists: switch the live one, create/duplicate/rename/delete
    useSongHistory.ts          # Supabase song_play_history for one set list (log a play, fetch history)
    useSimilarTracks.ts        # Last.fm track.getsimilar, for the Suggest Similar modal
    useGenerateSetlist.ts      # Draft set list from seeds (Last.fm + history)
    useYoutubePlaylistLink.ts  # "Practice on YouTube" playlist link
    useTrackSearch.ts          # iTunes search with debounce + artist-boost ranking
    useDominantColor.ts        # Canvas-based dominant color extraction
    useMarqueeOverflow.ts      # Detects text overflow for conditional marquee
    useGuestSpotlightStore.ts, useCountdownStore.ts, useStreamBannerStore.ts  # Supabase realtime overlay state
    usePwaPageMeta.ts          # Installs the Up Next control page as a PWA
  components/
    NowPlayingWidget.tsx       # Glassmorphism card, composes all subcomponents
    NowPlayingProgress.tsx     # Glowing progress bar + elapsed/total time (extension mode)
    AlbumArt.tsx               # Vinyl disc, rotation, ripple, ambient blobs
    TrackInfo.tsx              # Title/artist crossfade + marquee
    PlaybackStatusIndicator.tsx # Animated bars / paused / offline icons
    BlurredArtBackground.tsx   # Blurred/scaled art fill, shared by all card widgets
    NoThumbnailCard.tsx        # Card shell for widgets with no thumbnail (Countdown, Stream Banner)
    QueueStrip.tsx             # Upcoming-songs strip
    RequireAuth.tsx            # Google Authenticator gate for control pages
    GenerateSetlistPanel.tsx   # Generate a draft set list
    RediscoverPanel.tsx        # Set list history grouped into "haven't played in a while"
    SimilarTracksModal.tsx     # Last.fm similar-tracks modal, resolves picks through iTunes
    RowOverflowMenu.tsx, Tooltip.tsx  # Control panel UI helpers
  pages/
    UpNextOverlay.tsx          # OBS overlay — reads set list, respects ?mode=setlist / cue
    UpNextControl.tsx          # Set list builder control panel
    QueueStripOverlay.tsx      # OBS overlay — songs after Up Next
    NowPlayingControl.tsx      # Extension-mode status, preview and clear (behind the TOTP gate)
    CueControl.tsx             # Cue mode: OBS connection, cue sheet, artwork, scenes, remote helpers (no login; helpers join by invite link)
    CueSubtitlesOverlay.tsx    # Cue mode: /cue/subtitles, the show video's subtitles in sync with OBS
    GuestSpotlightOverlay.tsx / GuestSpotlightControl.tsx
    CountdownOverlay.tsx / CountdownControl.tsx
    StreamBannerOverlay.tsx / StreamBannerControl.tsx
  lib/                         # setlistIO, rediscoverIO, resolveSong, generateSetlist, cueSheet, videoChapters, mkvSubtitles (subtitle rip), subtitles, lastfm, supabaseClient, ...
  server/                      # Code shared by the Vercel functions and the Vite dev middleware
  App.tsx                      # Routes; NowPlayingPage splits on ?mode=setlist / extension / cue
```

## Tech Stack

- [Vite 8](https://vite.dev) + React 19 + TypeScript
- [Framer Motion](https://www.framer.com/motion/) — all animations
- [Tailwind CSS v4](https://tailwindcss.com) — utility classes
- [Last.fm API](https://www.last.fm/api) — `user.getrecenttracks`, similar and top tracks
- iTunes Search API — cover art and metadata, through the `/api/search` proxy
- [Supabase](https://supabase.com) — realtime set list and overlay state
- [dnd-kit](https://dndkit.com) — drag-to-reorder in the control panel
- [React Router DOM](https://reactrouter.com) — client-side routing
- [Vercel](https://vercel.com) — hosting and serverless functions (`api/`)
- [oxlint](https://oxc.rs) — `npm run lint`

---

## Up Next / Set List Feature

Shows an upcoming track overlay in OBS, controlled privately from any device via a web UI.

### Routes

| Route | Purpose |
|---|---|
| `/` | Now Playing widget (Last.fm, set list or browser extension depending on `?mode`) |
| `/up-next` | **OBS Browser Source** — overlay card, transparent background |
| `/queue-strip` | **OBS Browser Source** — the songs after Up Next, transparent background |
| `/up-next/control` | **Private control panel** — set list builder (installable as a PWA) |
| `/now-playing/control` | **Private control panel** — browser-extension status, preview and clear |

### 1. Create a Supabase project

1. Go to [supabase.com](https://supabase.com) → New project.
2. Open the **SQL Editor** and paste + run the contents of `supabase/schema.sql`.
   *(Already have a project from before multiple set lists? Run `supabase/migrate-multiple-setlists.sql` once instead. Your current list becomes "Main" and stays live.)*
3. From **Settings → API**, copy:
   - **Project URL** → `VITE_SUPABASE_URL`
   - **anon public** key → `VITE_SUPABASE_PUBLISHABLE_KEY` *(never use the service_role key)*

### 2. Set environment variables locally

```bash
cp .env.example .env
```

Add to `.env`:

```
VITE_SUPABASE_URL=https://your-project-id.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=your-anon-public-key-here
```

Optional: `VITE_YOUTUBE_API_KEY` (YouTube Data API v3) enables the auto-matching in **Generate YouTube Link** (see [Practice on YouTube](#practice-on-youtube)). The control-panel login variables are covered in [Protecting the control panels](#protecting-the-control-panels).

### 3. Set environment variables on Vercel

In your Vercel project: **Settings → Environment Variables**, add:

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_PUBLISHABLE_KEY`
- `VITE_LASTFM_API_KEY` and `VITE_LASTFM_USERNAME` (default Now Playing and Generate)
- `VITE_YOUTUBE_API_KEY` (optional)
- `TOTP_SECRET` and `SESSION_SECRET` (control-panel login, server-only)

The deployed overlays need the `VITE_` ones to reach Supabase and Last.fm. Redeploy after changing them.

### 4. Add overlays as OBS Browser Sources

1. In OBS, **Sources → + → Browser**.
2. URL: use one of the example URLs from the Set List Mode section above.
3. Recommended dimensions: **300 × 100** px for Up Next; **420 × 160** px for Now Playing.
4. Check **"Shutdown source when not visible"** to save resources.
5. Both overlays render nothing when the set list is empty — safe to always show.

### 5. Use the control panel

Bookmark `https://your-site.vercel.app/up-next/control` privately (never add it to OBS). Search for tracks (pick the iTunes **Storefront** to search), add them to the list, and manage the rows:

- **Reorder** by dragging, with ↑/↓, or with the double-chevron to jump a song to the top.
- **Hide from overlay** (the lock icon) marks a song secret: it stays in your list but the overlays skip it. **Secret All / Unhide All** toggles the whole list.
- **Reorganize** moves every enabled (non-secret) song above the secret ones, keeping the order inside each group. The overlays don't change, since they already skip secret songs.
- The row that is currently on the Now Playing overlay carries a **Now playing** tag.
- **Export / Import** saves the list to a JSON file and loads one back (overwrite or add).
- **Done** (✓) and **×** finish or remove a song; see below.

The page can be installed as a standalone app on a phone or tablet ("Add to Home Screen") for use during a stream.

#### Practice on YouTube

**Generate YouTube Link** matches each song to a YouTube video (through the YouTube Data API, so it needs `VITE_YOUTUBE_API_KEY`) and builds a temporary, anonymous playlist you can open with **Practice on YouTube**. Each row shows its matched video ID, a **Play** button for that one tutorial, and **Skip** to leave a song out.

### Multiple set lists

Keep several named set lists (one per show, say) and swap the live one from the **Live set list** picker at the top of the control panel. Swapping is immediate: the OBS overlays switch to the chosen list as soon as you pick it, and the previous list stays saved, so swapping back undoes a mis-tap. The control panel always edits the live list. To prepare another list, swap to it.

The **⋮** menu next to the picker creates, duplicates (songs only, not history), renames and deletes lists. Deleting the live list makes the next list live and removes its play history too; the last list can't be deleted. Songs marked **Done** leave the list they were played from, so duplicate a list first if you want to keep a pristine template.

### 6. Set list history & suggestions

The same SQL Editor step above also creates `song_play_history` — run the updated `supabase/schema.sql` (or just the new `song_play_history` block, if you already have the other tables) to enable this. History belongs to the set list a song was played from, so Rediscover and Generate only draw on the live list's history.

**Done → build history automatically**

Click the ✓ **Done** button on a song's row the moment you finish playing it during a stream. That one click does two things: logs an independent, timestamped entry to `song_play_history`, then removes the song from the active set list. There's no separate "save the session" step — history is just the accumulation of these per-song clicks over time. If a song repeats later in the same stream, re-add it (search, same as any other song) before marking it Done again; each click still logs its own record regardless of past plays. If logging or removal fails, the row shows an inline error instead of silently leaving history and the set list out of sync.

**Rediscover → surface older songs**

Click **Rediscover** to open a panel of songs you haven't played in a while — grouped from history by title+artist (case-insensitive), sorted oldest-last-played first, and excluding anything already in your current set list. Each row shows artwork, how long ago it was last played, and a **+ Add to set list** button. Empty until you've marked at least one song Done.

**Suggest Similar → quick related-song ideas**

Click the magnifier (**Suggest similar**) icon on any row while building a set list to open a modal of tracks Last.fm considers similar (via `track.getsimilar`), each with a match percentage. Click a result to resolve it through the same iTunes search-and-rank flow used everywhere else in the app (for clean artwork/metadata) and add it to the set list — the modal then closes automatically. Songs already in your current set list are filtered out of the suggestions. Niche tracks with no Last.fm similarity data show a quiet "No similar tracks found" state rather than an error.

---

## Protecting the control panels

On the deployed site, all five control pages (`/up-next/control`, `/now-playing/control`, `/guest-spotlight/control`, `/countdown/control`, `/stream-banner/control`) ask for a Google Authenticator code. A correct code sets a signed, HttpOnly session cookie that lasts 7 days (fixed from login, not sliding). `localhost` and LAN dev hosts skip the prompt. Overlay routes are never gated.

**One-time setup**

```bash
npm run totp:setup
```

It prints a setup key to add to Google Authenticator ("Enter a setup key") plus two values, `TOTP_SECRET` and `SESSION_SECRET`. Add both under Vercel → Project Settings → Environment Variables and redeploy. They are server-only; never give them a `VITE_` prefix. If either is missing, login fails closed.

**Recommended:** add a Vercel Firewall rate-limit rule on `/api/auth/login`. The built-in attempt throttle is per serverless instance, so it is only best-effort.

**Limitation:** this gates the control *UI* only. The Supabase RLS policies still allow public writes with the anon key (see `supabase/schema.sql`), so it does not stop someone who calls Supabase directly.

## Guest Spotlight Feature

Shows a TikTok creator card in OBS — styled to match the Up Next widget with a circular avatar, the creator's display name, and their @handle.

### Routes

| Route | Purpose |
|---|---|
| `/guest-spotlight` | **OBS Browser Source** — overlay card, transparent background |
| `/guest-spotlight/control` | **Private control panel** — enter/update the creator's info |

### 1. Run the schema migration

Open your Supabase project's **SQL Editor** and run the `guest_spotlight_state` section at the bottom of `supabase/schema.sql` (or re-run the entire file — it's idempotent if the table doesn't exist yet).

### 2. Add the overlay as an OBS Browser Source

1. In OBS, **Sources → + → Browser**.
2. URL: `https://your-site.vercel.app/guest-spotlight`
3. Recommended dimensions: **300 × 100** px.
4. The card hides itself entirely when no guest is set — safe to keep on screen at all times.

### 3. Use the control panel

Bookmark `https://your-site.vercel.app/guest-spotlight/control` privately.

**Workflow:**
1. Type the creator's @handle in the Handle field (with or without the `@` — it will be stripped).
2. Click **Fetch User** — this fires two parallel best-effort lookups:
   - **Display name** via TikTok oEmbed (falls back to the handle if oEmbed doesn't resolve it).
   - **Avatar URL** via a serverless scraper that reads TikTok's `og:image` tag.
3. Review the auto-populated Display Name, Handle, and Avatar URL fields. All three are editable — correct anything that came back wrong or empty.
4. Click **Save** to push the data live to the overlay.
5. Click **Clear** to hide the overlay card.

> **Note:** Both the oEmbed name lookup and the avatar scraper are unofficial/best-effort. TikTok can change their markup or rate-limit requests at any time. If auto-fetch fails or returns wrong data, simply edit the fields manually and Save. Fetched avatar URLs are also signed/expiring CDN links — re-running Fetch User before each stream is the practical workaround.

### Local development

The avatar scraper runs as a Vite dev-server middleware, so plain `npm run dev` is fully sufficient — no Vercel CLI required. The frontend always calls the same relative path (`/api/tiktok-avatar?handle=…`) in both dev and production.

---

## Countdown Feature

A pre-show countdown card — styled like the other overlay widgets (blurred background, glass card) but without a thumbnail, since there's no image to show. Ticks down to a target time and freezes at `00:00:00` once it hits zero.

### Routes

| Route | Purpose |
|---|---|
| `/countdown` | **OBS Browser Source** — overlay card, transparent background |
| `/countdown/control` | **Private control panel** — set the title, target time, and background |

### 1. Run the schema migration

Open your Supabase project's **SQL Editor** and run the `countdown_state` section of `supabase/schema.sql` (or re-run the entire file — it's idempotent if the table doesn't exist yet).

### 2. Add the overlay as an OBS Browser Source

1. In OBS, **Sources → + → Browser**.
2. URL: `https://your-site.vercel.app/countdown`
3. Recommended dimensions: **300 × 100** px.
4. The card always renders (title defaults to "Pre-Show") — safe to keep on screen at all times.

### 3. Use the control panel

Bookmark `https://your-site.vercel.app/countdown/control` privately.

1. Set the **Title** (defaults to "Pre-Show" if left blank).
2. Pick a **Target Time** — the local date/time the countdown should hit zero. Leave it empty to show a "Time TBD" placeholder instead of a timer.
3. Optionally paste a **Background Image URL** — a live thumbnail preview appears below the field.
4. Pick a **Width Mode**:
   - **Auto** — the card shrinks to fit the wider of the title or timer, capped at 300px. A title longer than the cap scrolls as a single-line marquee.
   - **Fixed 300px** — always 300px wide, matching Up Next / Guest Spotlight. Long titles also marquee.
   - **Manual** — set an exact **Width (px)** and **Title Max Rows**; the title wraps across up to that many lines instead of marqueeing, truncating with an ellipsis beyond that. The timer always stays on a single line.
5. Click **Save** to push changes live to the overlay.
6. Click **Reset to defaults** to clear everything back to title "Pre-Show", no target time, no background, and Auto width mode.

---

## Stream Banner Feature

A small "LIVE" banner with a pulsing red dot, meant to sit persistently in a corner of the stream. Shows a custom stream name instead of "LIVE" when one is set.

### Routes

| Route | Purpose |
|---|---|
| `/stream-banner` | **OBS Browser Source** — overlay banner, transparent background |
| `/stream-banner/control` | **Private control panel** — set the stream name and background |

### 1. Run the schema migration

Open your Supabase project's **SQL Editor** and run the `stream_banner_state` section of `supabase/schema.sql` (or re-run the entire file — it's idempotent if the table doesn't exist yet).

### 2. Add the overlay as an OBS Browser Source

1. In OBS, **Sources → + → Browser**.
2. URL: `https://your-site.vercel.app/stream-banner`
3. Recommended dimensions: **300 × 100** px.
4. Unlike Up Next / Guest Spotlight / Countdown, this overlay never hides itself — it always shows either "LIVE" or your custom stream name, so it's meant to stay visible for the whole stream.

### 3. Use the control panel

Bookmark `https://your-site.vercel.app/stream-banner/control` privately.

1. Type a **Stream Name** to replace the default "LIVE" text (e.g. "Guitar Covers Night"). Leave it empty to show "LIVE".
2. Optionally paste a **Background Image URL** — a live thumbnail preview appears below the field.
3. Pick a **Width Mode**:
   - **Auto** — the card shrinks to fit the text, capped at 300px. Text longer than the cap scrolls as a single-line marquee.
   - **Fixed 300px** — always 300px wide, matching Up Next / Guest Spotlight. Long text also marquees.
   - **Manual** — set an exact **Width (px)** and **Max Rows**; text wraps across up to that many lines instead of marqueeing, truncating with an ellipsis beyond that.
4. Click **Save** to push changes live to the overlay.
5. Click **Clear stream name** to revert to "LIVE" — this only clears the name field; the background image and width settings are left untouched.

