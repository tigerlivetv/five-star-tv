-- Football Live streams
create table if not exists public.football_streams (
  id uuid primary key default gen_random_uuid(),
  label text not null,
  stream_url text not null,
  stream_type text not null default 'hls'
    check (stream_type in ('hls', 'mp4', 'flv', 'embed')),
  is_active boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists football_streams_one_active
on public.football_streams (is_active)
where is_active = true;

alter table public.football_streams enable row level security;

drop policy if exists "Public can view active football stream"
on public.football_streams;

create policy "Public can view active football stream"
on public.football_streams
for select to anon, authenticated
using (is_active = true);

create table if not exists public.football_matches (
  id uuid primary key default gen_random_uuid(),
  competition text not null default '',
  home_team text not null,
  away_team text not null,
  home_logo_url text,
  away_logo_url text,
  kickoff_at timestamptz not null,
  status text not null default 'scheduled'
    check (status in ('scheduled', 'live', 'finished')),
  home_score integer,
  away_score integer,
  sort_order integer not null default 0,
  is_published boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.football_matches enable row level security;

drop policy if exists "Public can view published football matches"
on public.football_matches;

create policy "Public can view published football matches"
on public.football_matches
for select to anon, authenticated
using (is_published = true);

insert into storage.buckets (
  id, name, public, file_size_limit, allowed_mime_types
)
values (
  'football-logos',
  'football-logos',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update set
  public = true,
  file_size_limit = 5242880,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];
