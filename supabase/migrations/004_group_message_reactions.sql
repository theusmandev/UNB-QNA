-- ============================================================================
-- MIGRATION 004: WHATSAPP-STYLE GROUP MESSAGE REACTIONS
-- ============================================================================
-- Adds reaction_counts jsonb cache on public.group_messages, the normalized
-- public.group_message_reactions table (1 reaction per user per message across
-- the 5 curated emojis), RLS policies, and an atomic trigger to keep counts
-- synced (broadcast automatically via existing group_messages Realtime updates).
-- Safe to re-run.
-- ============================================================================

alter table public.group_messages
  add column if not exists reaction_counts jsonb not null default '{}'::jsonb;

create table if not exists public.group_message_reactions (
  id         uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.group_messages(id) on delete cascade,
  user_id    uuid not null references public.community_profiles(user_id) on delete cascade,
  emoji      text not null check (emoji in ('❤️', '👍', '😂', '😮', '👏')),
  created_at timestamptz not null default now(),
  unique (message_id, user_id)
);

create index if not exists group_message_reactions_message_id_idx
  on public.group_message_reactions (message_id);

create index if not exists group_message_reactions_user_msg_idx
  on public.group_message_reactions (user_id, message_id);

create or replace function public.can_react_to_group_message(p_message_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $func$
  select
    auth.uid() is not null
    and exists (
      select 1
      from public.community_profiles p
      where p.user_id = auth.uid()
        and p.is_banned = false
        and (p.muted_until is null or p.muted_until <= now())
    )
    and exists (
      select 1
      from public.group_messages m
      join public.group_threads t on t.id = m.thread_id
      where m.id = p_message_id
        and (t.is_active = true or public.is_admin())
        and (t.is_locked = false or public.is_admin())
    );
$func$;

revoke all on function public.can_react_to_group_message(uuid) from public;
grant execute on function public.can_react_to_group_message(uuid) to authenticated;

create or replace function public.sync_group_message_reaction_counts()
returns trigger
language plpgsql
security definer
set search_path = public
as $func$
declare
  v_target_ids uuid[];
  v_msg_id uuid;
  v_counts jsonb;
begin
  if TG_OP = 'UPDATE' then
    if OLD.emoji = NEW.emoji and OLD.message_id = NEW.message_id then
      return null;
    end if;
    if OLD.message_id is distinct from NEW.message_id then
      v_target_ids := array[OLD.message_id, NEW.message_id];
    else
      v_target_ids := array[NEW.message_id];
    end if;
  elsif TG_OP = 'DELETE' then
    v_target_ids := array[OLD.message_id];
  else
    v_target_ids := array[NEW.message_id];
  end if;

  foreach v_msg_id in array v_target_ids loop
    if not exists (select 1 from public.group_messages where id = v_msg_id) then
      continue;
    end if;

    perform pg_advisory_xact_lock(hashtext('reaction:' || v_msg_id::text));

    select coalesce(jsonb_object_agg(r.emoji, r.cnt), '{}'::jsonb)
    into v_counts
    from (
      select emoji, count(*)::int as cnt
      from public.group_message_reactions
      where message_id = v_msg_id
      group by emoji
    ) r;

    update public.group_messages
    set reaction_counts = coalesce(v_counts, '{}'::jsonb)
    where id = v_msg_id;
  end loop;

  return null;
end;
$func$;

drop trigger if exists tr_sync_group_message_reaction_counts on public.group_message_reactions;
create trigger tr_sync_group_message_reaction_counts
  after insert or update or delete on public.group_message_reactions
  for each row
  execute function public.sync_group_message_reaction_counts();

alter table public.group_message_reactions enable row level security;

drop policy if exists "users can view own group message reactions" on public.group_message_reactions;
create policy "users can view own group message reactions"
  on public.group_message_reactions
  for select
  to authenticated
  using (auth.uid() = user_id or public.is_admin());

drop policy if exists "readers can add group message reactions" on public.group_message_reactions;
create policy "readers can add group message reactions"
  on public.group_message_reactions
  for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and public.can_react_to_group_message(message_id)
  );

drop policy if exists "readers can switch own group message reactions" on public.group_message_reactions;
create policy "readers can switch own group message reactions"
  on public.group_message_reactions
  for update
  to authenticated
  using (
    auth.uid() = user_id
    and public.can_react_to_group_message(message_id)
  )
  with check (
    auth.uid() = user_id
    and public.can_react_to_group_message(message_id)
  );

drop policy if exists "readers can remove own group message reactions" on public.group_message_reactions;
create policy "readers can remove own group message reactions"
  on public.group_message_reactions
  for delete
  to authenticated
  using (
    auth.uid() = user_id
    and public.can_react_to_group_message(message_id)
  );
