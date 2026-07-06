# Now Playing Widget

A polished, animated "Now Playing" widget that shows your current Last.fm scrobble in real time — with glassmorphism styling, vinyl record artwork rotation, and adaptive glow colors extracted from album art.

## Features

- **Live polling** — checks Last.fm every 15 seconds; pauses when the tab is hidden
- **Dominant color extraction** — card glow shifts to match the album artwork
- **Vinyl spin** — artwork rotates continuously while playing, eases to a stop when paused
- **Ripple animation** — a ring pulses outward whenever a new track is detected
- **Marquee scroll** — artist/title scrolls only when text overflows its container
- **Crossfade transitions** — track info fades in/out on track changes
- **Ambient pulse** — soft blobs behind the artwork breathe while playing
- **Graceful fallbacks** — placeholder gradient when no artwork is available; quiet error state when Last.fm is unreachable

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

### 3. Run

```bash
npm run dev
```

Open <http://localhost:5173>.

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
src/
  types/
    lastfm.ts                  # Typed Last.fm API response interfaces
  hooks/
    useLastFmNowPlaying.ts     # Polling, visibility handling, now-playing detection
    useDominantColor.ts        # Canvas-based dominant color extraction
    useMarqueeOverflow.ts      # Detects text overflow for conditional marquee
  components/
    AlbumArt.tsx               # Vinyl disc, rotation, ripple, ambient blobs
    TrackInfo.tsx              # Title/artist crossfade + marquee
    PlaybackStatusIndicator.tsx # Animated bars / paused / offline icons
    NowPlayingWidget.tsx       # Glassmorphism card, composes all subcomponents
  App.tsx                      # Root — renders widget on a dark gradient background
```

## Tech Stack

- [Vite 8](https://vite.dev) + React 19 + TypeScript
- [Framer Motion](https://www.framer.com/motion/) — all animations
- [Tailwind CSS v4](https://tailwindcss.com) — utility classes
- [Last.fm API](https://www.last.fm/api) — `user.getrecenttracks`
