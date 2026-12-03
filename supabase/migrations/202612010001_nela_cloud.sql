-- NELA cloud data: text only. Audio is deliberately not stored.
-- Run in the Supabase SQL editor after creating a project.

create table if not exists public.nela_characters (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  description text not null default '' check (char_length(description) <= 1000),
  instructions text not null default '' check (char_length(instructions) <= 6000),
  voice_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id)
);

create table if not exists public.nela_conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null default 'assistant' check (kind in ('assistant', 'character')),
  title text not null default '' check (char_length(title) <= 160),
  character_id uuid,
  character_name text,
  character_instructions text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id)
);

create table if not exists public.nela_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  conversation_id uuid not null,
  role text not null check (role in ('user', 'assistant')),
  content text not null check (char_length(content) <= 20000),
  created_at timestamptz not null default now(),
  constraint nela_messages_owned_conversation_fk
    foreign key (conversation_id, user_id)
    references public.nela_conversations (id, user_id) on delete cascade
);

create table if not exists public.nela_notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null default 'note' check (kind in ('note', 'lesson_transcript')),
  title text not null default '' check (char_length(title) <= 200),
  content text not null check (char_length(content) <= 100000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.nela_reminders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  text text not null check (char_length(text) between 1 and 1000),
  due_at timestamptz not null,
  completed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists nela_characters_user_updated_idx
  on public.nela_characters (user_id, updated_at desc);
create index if not exists nela_conversations_user_updated_idx
  on public.nela_conversations (user_id, updated_at desc);
create index if not exists nela_messages_user_conversation_created_idx
  on public.nela_messages (user_id, conversation_id, created_at desc);
create index if not exists nela_notes_user_updated_idx
  on public.nela_notes (user_id, updated_at desc);
create index if not exists nela_reminders_user_due_idx
  on public.nela_reminders (user_id, due_at);

alter table public.nela_characters enable row level security;
alter table public.nela_conversations enable row level security;
alter table public.nela_messages enable row level security;
alter table public.nela_notes enable row level security;
alter table public.nela_reminders enable row level security;

revoke all on public.nela_characters, public.nela_conversations,
  public.nela_messages, public.nela_notes, public.nela_reminders from anon, authenticated;
grant select, insert, update, delete on public.nela_characters,
  public.nela_conversations, public.nela_messages,
  public.nela_notes, public.nela_reminders to authenticated;

drop policy if exists "characters_select_own" on public.nela_characters;
drop policy if exists "characters_insert_own" on public.nela_characters;
drop policy if exists "characters_update_own" on public.nela_characters;
drop policy if exists "characters_delete_own" on public.nela_characters;
drop policy if exists "conversations_select_own" on public.nela_conversations;
drop policy if exists "conversations_insert_own" on public.nela_conversations;
drop policy if exists "conversations_update_own" on public.nela_conversations;
drop policy if exists "conversations_delete_own" on public.nela_conversations;
drop policy if exists "messages_select_own" on public.nela_messages;
drop policy if exists "messages_insert_own" on public.nela_messages;
drop policy if exists "messages_update_own" on public.nela_messages;
drop policy if exists "messages_delete_own" on public.nela_messages;
drop policy if exists "notes_select_own" on public.nela_notes;
drop policy if exists "notes_insert_own" on public.nela_notes;
drop policy if exists "notes_update_own" on public.nela_notes;
drop policy if exists "notes_delete_own" on public.nela_notes;
drop policy if exists "reminders_select_own" on public.nela_reminders;
drop policy if exists "reminders_insert_own" on public.nela_reminders;
drop policy if exists "reminders_update_own" on public.nela_reminders;
drop policy if exists "reminders_delete_own" on public.nela_reminders;

create policy "characters_select_own" on public.nela_characters
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "characters_insert_own" on public.nela_characters
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "characters_update_own" on public.nela_characters
  for update to authenticated using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "characters_delete_own" on public.nela_characters
  for delete to authenticated using ((select auth.uid()) = user_id);

create policy "conversations_select_own" on public.nela_conversations
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "conversations_insert_own" on public.nela_conversations
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "conversations_update_own" on public.nela_conversations
  for update to authenticated using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "conversations_delete_own" on public.nela_conversations
  for delete to authenticated using ((select auth.uid()) = user_id);

create policy "messages_select_own" on public.nela_messages
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "messages_insert_own" on public.nela_messages
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "messages_update_own" on public.nela_messages
  for update to authenticated using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "messages_delete_own" on public.nela_messages
  for delete to authenticated using ((select auth.uid()) = user_id);

create policy "notes_select_own" on public.nela_notes
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "notes_insert_own" on public.nela_notes
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "notes_update_own" on public.nela_notes
  for update to authenticated using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "notes_delete_own" on public.nela_notes
  for delete to authenticated using ((select auth.uid()) = user_id);

create policy "reminders_select_own" on public.nela_reminders
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "reminders_insert_own" on public.nela_reminders
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "reminders_update_own" on public.nela_reminders
  for update to authenticated using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "reminders_delete_own" on public.nela_reminders
  for delete to authenticated using ((select auth.uid()) = user_id);

