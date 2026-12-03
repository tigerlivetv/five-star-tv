create table if not exists public.home_live_scores_cache (
  cache_date date primary key,
  data jsonb not null default '[]'::jsonb,
  fetched_at timestamptz not null default now()
);

alter table public.home_live_scores_cache enable row level security;

revoke all on public.home_live_scores_cache from anon, authenticated;
grant all on public.home_live_scores_cache to service_role;
