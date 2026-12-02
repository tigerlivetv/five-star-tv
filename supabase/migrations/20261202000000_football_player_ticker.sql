create table if not exists public.football_player_ticker (
  id integer primary key check (id = 1),
  message text not null default '',
  is_active boolean not null default true,
  updated_at timestamptz not null default now()
);

insert into public.football_player_ticker (id, message, is_active)
values (1, '', true)
on conflict (id) do nothing;

alter table public.football_player_ticker enable row level security;

drop policy if exists "Public can view football player ticker"
on public.football_player_ticker;

create policy "Public can view football player ticker"
on public.football_player_ticker
for select to anon, authenticated
using (true);
