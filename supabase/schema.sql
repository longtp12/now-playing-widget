-- Up Next state table — single-row design (id is always 1).
-- Run this once in your Supabase project's SQL Editor.

create table up_next_state (
  id int primary key default 1,
  title text,
  artist text,
  art_url text,
  updated_at timestamptz default now(),
  constraint single_row check (id = 1)
);

insert into up_next_state (id) values (1);

-- Row Level Security
-- Wide-open read + update policies are intentional: this is a single-user
-- personal tool. Protection comes from keeping the anon key private via env
-- vars (.env is gitignored). No user auth is needed for this use case.
alter table up_next_state enable row level security;
create policy "public read"  on up_next_state for select using (true);
create policy "public write" on up_next_state for update using (true);

-- Enable realtime so the overlay receives live pushes when the control panel writes
alter publication supabase_realtime add table up_next_state;
