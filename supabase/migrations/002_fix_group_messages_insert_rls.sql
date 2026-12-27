-- ============================================================================
-- MIGRATION 002: FIX group_messages INSERT RLS RECURSION
-- ============================================================================
-- Replaces the direct self-query inside the group_messages INSERT policy with
-- a SECURITY DEFINER STABLE helper so Postgres does not hit 42P17 RLS recursion.
-- Safe to re-run.
-- ============================================================================

create or replace function public.is_valid_group_reply(p_thread_id uuid, p_reply_to_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $func$
  select
    p_reply_to_id is null
    or exists (
      select 1
      from public.group_messages parent_msg
      where parent_msg.id = p_reply_to_id
        and parent_msg.thread_id = p_thread_id
    );
$func$;

revoke all on function public.is_valid_group_reply(uuid, uuid) from public;
grant execute on function public.is_valid_group_reply(uuid, uuid) to authenticated;

drop policy if exists "readers can post messages in open threads" on public.group_messages;
create policy "readers can post messages in open threads"
  on public.group_messages
  for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and exists (
      select 1
      from public.community_profiles p
      where p.user_id = auth.uid()
        and p.is_banned = false
        and (p.muted_until is null or p.muted_until <= now())
    )
    and exists (
      select 1
      from public.group_threads t
      where t.id = thread_id
        and (t.is_active = true or public.is_admin())
        and (t.is_locked = false or public.is_admin())
    )
    and (
      reply_to_id is null
      or public.is_valid_group_reply(thread_id, reply_to_id)
    )
  );
