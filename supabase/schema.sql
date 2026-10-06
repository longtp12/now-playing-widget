-- ============================================================
-- MIGRATION NOTE
-- If you previously created up_next_state from an older version
-- of this schema, drop it before running the new section below:
--
--   drop table if exists up_next_state;
--
-- The set-list model (setlist_songs) fully replaces it.
-- ============================================================

-- Set-list table — single-row design (id is always 1).
-- The full ordered song array is stored as JSONB.
-- Run this once in your Supabase project's SQL Editor.

create table setlist_songs (
  id int primary key default 1,
  songs jsonb not null default '[]',
  constraint single_row check (id = 1)
);

insert into setlist_songs (id) values (1);

-- Row Level Security
-- Wide-open read + update policies are intentional: this is a single-user
-- personal tool. Protection comes from keeping the anon key private via env
-- vars (.env is gitignored). No user auth is needed for this use case.
alter table setlist_songs enable row level security;
create policy "public read"  on setlist_songs for select using (true);
create policy "public write" on setlist_songs for update using (true);

-- Enable realtime so overlays receive live pushes when the control panel writes
alter publication supabase_realtime add table setlist_songs;

-- ============================================================
-- Guest Spotlight — single-row state for the TikTok creator card
-- ============================================================

create table guest_spotlight_state (
  id int primary key default 1,
  display_name text,
  handle text,
  avatar_url text,
  updated_at timestamptz default now(),
  constraint single_row check (id = 1)
);

insert into guest_spotlight_state (id) values (1);

alter table guest_spotlight_state enable row level security;
create policy "public read"  on guest_spotlight_state for select using (true);
create policy "public write" on guest_spotlight_state for update using (true);

alter publication supabase_realtime add table guest_spotlight_state;

-- ============================================================
-- Countdown — single-row state for the pre-show countdown card
-- ============================================================

create table countdown_state (
  id int primary key default 1,
  title text default 'Pre-Show',
  target_time timestamptz,
  background_url text,
  -- 'auto' | 'fixed' | 'manual' — see CountdownWidthMode in src/types/countdown.ts
  width_mode text default 'auto',
  manual_width int,
  manual_rows int,
  constraint single_row check (id = 1)
);

insert into countdown_state (id) values (1);

alter table countdown_state enable row level security;
create policy "public read" on countdown_state for select using (true);
create policy "public write" on countdown_state for update using (true);

alter publication supabase_realtime add table countdown_state;

-- ============================================================
-- Stream Banner — single-row state for the persistent LIVE banner
-- ============================================================

create table stream_banner_state (
  id int primary key default 1,
  stream_name text,
  background_url text,
  -- 'auto' | 'fixed' | 'manual' — see StreamBannerWidthMode in src/types/streamBanner.ts
  width_mode text default 'auto',
  manual_width int,
  manual_rows int,
  constraint single_row check (id = 1)
);

insert into stream_banner_state (id) values (1);

alter table stream_banner_state enable row level security;
create policy "public read" on stream_banner_state for select using (true);
create policy "public write" on stream_banner_state for update using (true);

alter publication supabase_realtime add table stream_banner_state;

-- ============================================================
-- Set List History — archival log of songs marked "Done" during a stream
-- ============================================================
-- Append-only: rows are written by "Done" clicks in the control panel and
-- read by the Rediscover panel. Not realtime-synced (write-once, read-when-
-- needed) and intentionally decoupled from the live setlist_songs table.

create table song_play_history (
  id uuid primary key default gen_random_uuid(),
  played_at timestamptz not null default now(),
  title text not null,
  artist text not null,
  art_url text
);

alter table song_play_history enable row level security;
create policy "public read" on song_play_history for select using (true);
create policy "public write" on song_play_history for insert with check (true);

-- ============================================================
-- Extension Now Playing — single-row state written by the browser extension
-- ============================================================
-- The extension in extension/ scrapes the playing YouTube / YouTube Music tab
-- and PATCHes this row. The widget (?mode=extension) subscribes to it.
-- Only sparse events are written (track change, play/pause/seek, 15s heartbeat);
-- the widget interpolates position between them.

create table extension_now_playing (
  id int primary key default 1,
  video_id text,
  title text,
  artist text,
  album text,
  artwork_url text,
  -- 'youtube' | 'ytmusic'
  source text,
  -- 'playing' | 'paused' | 'offline'
  status text not null default 'offline',
  position_ms int,
  -- null for live streams
  duration_ms int,
  playback_rate real not null default 1,
  updated_at timestamptz default now(),
  constraint single_row check (id = 1)
);

insert into extension_now_playing (id) values (1);

alter table extension_now_playing enable row level security;
create policy "public read"  on extension_now_playing for select using (true);
create policy "public write" on extension_now_playing for update using (true);

alter publication supabase_realtime add table extension_now_playing;
