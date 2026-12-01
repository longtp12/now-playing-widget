# Now Playing Widget

React 19 + Vite + TypeScript, Tailwind CSS v4 (`@import "tailwindcss"` in `src/index.css`), Supabase for the live set list, Last.fm and iTunes for track data.

## Commands

- `npm run dev` — dev server (port 5174 via `.claude/launch.json`)
- `npm run lint` — oxlint
- `npm run build` — `tsc -b` + Vite build (there is no test runner; lint + build + a manual check in the browser is the verification loop)

## Styling: use Tailwind, not inline styles

For any new or modified UI code, style with Tailwind utility classes in `className`. Do not add `style={{ ... }}` props for things Tailwind can express (spacing, colors, borders, radius, typography, flex/grid, sizing, opacity, cursor, hover/focus/disabled/responsive states).

- **Custom values:** use arbitrary values (`bg-[#161616]`, `text-[13px]`, `size-[34px]`, `border-white/[0.12]`) rather than falling back to inline style.
- **Responsive:** use breakpoint prefixes (`size-10 sm:size-[26px]`), matching the existing row buttons in `src/pages/UpNextControl.tsx`.
- **Conditional styling:** switch between complete class strings (`active ? 'border-red-400/40 text-red-400' : 'border-white/[0.12] text-[#aaa]'`). Never build class names from variables (`` `bg-${color}-500` ``): Tailwind only generates classes it can read as whole strings in source. For a set of variants (accents, badges), use a `Record<Variant, string>` of full class strings (see `TOOLBAR_ACCENTS` in `UpNextControl.tsx`, `SOURCE_BADGE` in `GenerateSetlistPanel.tsx`).
- **No competing utilities:** don't put two utilities that set the same property on one element (e.g. a base `border-white/15` plus an override `border-red-500/40`). CSS output order, not class order, decides which wins. Keep shape/base classes separate from color classes and pick exactly one color set per state.
- **Repeated class strings:** extract a `const` string or a small component (see `GHOST_BUTTON`, `SectionLabel` in `GenerateSetlistPanel.tsx`) instead of copy-pasting.
- **When inline `style` is still right:** values that are only known at runtime and unbounded, such as a color extracted from album art, a measured position or width, dnd-kit `transform`/`transition`, or an animated value. Prefer setting a CSS variable (`style={{ '--glow': color }}` plus `shadow-[0_0_24px_var(--glow)]`) so the rest stays in Tailwind.
- **Icons:** `lucide-react` at size 14–15 (see the row buttons). No emoji or text glyphs (↑ ↓ 🔒 🔁) as button icons. Check that an icon exists in the installed version first: brand icons such as `Youtube` are not in lucide 1.x.
- **Existing code:** much of `UpNextControl.tsx` and the older components still use inline styles. Don't do drive-by migrations of unrelated code, but when you edit a component's styling, convert the parts you touch to Tailwind. Match neighbouring dark-theme tokens (`#111` page, `#161616`/`#1e1e1e` surfaces, `#2a2a2a` borders, `#888`/`#aaa` secondary text).

## Set list conventions

- There are several named lists, one `setlist_songs` row each. `setlist_active` (id 1) points at the live one, and swapping it changes the OBS overlays immediately. `useSetlistSongs()` always reads and writes the live list; `useSetlists()` manages the lists. Play history (`song_play_history`) is scoped by `setlist_id`: pass `listId` to `useSongHistory`.
- Apply multi-song changes with one `replaceSongs(...)` call. Never loop `addSong`: each call closes over a stale `songs` snapshot and the writes overwrite each other.
- Dedupe songs with `songKey()` from `src/lib/rediscoverIO.ts`.
- Anything that changes the live list also changes the OBS overlays immediately; put a review/confirm step in front of bulk replaces.
- Cue mode playlist shows (`CueShow.kind === 'playlist'`, one song file per cue): each cue's `startMs` is derived from the order and the file lengths. Change the order, a length or a crossfade (`Cue.next`), then rerun `withPlaylistTimes(cues)` (`src/lib/cueSheet.ts`); never set `startMs` by hand. Playlists play in the control panel's browser tab (Web Audio, `src/lib/audioEngine.ts`), not in OBS; OBS captures the browser with Application Audio Capture. `Cue.file.path` is relative to the music folder the streamer picked (`src/lib/musicFolder.ts`). `usePlaylistPlayer` (via `useObs`) publishes a `PlayerState` (persistent slot `cuePlayer`) that every page maps onto the combined timeline with `playerMediaStatus`, so overlays need no playlist-specific code. Only the armed panel holding the fader lock (persistent slot `cueFader`) plays audio; other panels send it commands. Schedule starts and fades on the AudioContext clock, never with plain timers, and route every engine move through the hook's `run` queue. A song's own fader `Cue.volume` (0–1, opt-in per song) replaces the master volume for that song instead of scaling with it; a song without one follows the master. The limiter is the last node, after every level.
