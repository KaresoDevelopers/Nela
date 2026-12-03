-- Mark messages sent with NELA's web-search mode so search history can be
-- queried separately while remaining in the user's protected message history.
alter table public.nela_messages
  add column if not exists online_search boolean not null default false;

