create table if not exists public.movies (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  youtube_url text not null,
  youtube_video_id text not null,
  cover_url text,
  description text not null default '',
  sort_order integer not null default 0,
  is_active boolean not null default true,
  is_published boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.movies enable row level security;

drop policy if exists "Public can view published movies"
on public.movies;

create policy "Public can view published movies"
on public.movies
for select
to anon, authenticated
using (is_active = true and is_published = true);

insert into storage.buckets (
  id, name, public, file_size_limit, allowed_mime_types
)
values (
  'movie-covers',
  'movie-covers',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update set
  public = true,
  file_size_limit = 5242880,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];
