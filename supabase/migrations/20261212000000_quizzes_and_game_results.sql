create table if not exists public.quizzes (
  id text primary key,
  title text not null,
  questions jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint quizzes_questions_array check (jsonb_typeof(questions) = 'array')
);

create table if not exists public.game_results (
  id text primary key,
  quiz_title text not null,
  played_at timestamptz not null default now(),
  player_count integer not null check (player_count >= 0),
  winner text,
  standings jsonb not null,
  constraint game_results_standings_array check (jsonb_typeof(standings) = 'array')
);

create index if not exists quizzes_updated_at_idx
  on public.quizzes (updated_at desc);
create index if not exists game_results_played_at_idx
  on public.game_results (played_at desc);

alter table public.quizzes enable row level security;
alter table public.game_results enable row level security;

revoke all on public.quizzes from public;
revoke all on public.game_results from public;
revoke all on public.quizzes from anon, authenticated;
revoke all on public.game_results from anon, authenticated;
grant all on public.quizzes to service_role;
grant all on public.game_results to service_role;
