-- ============================================================================
-- PHASE 2: ADMIN LOCK-DOWN + WHATSAPP-STYLE GROUP DISCUSSION (COMMUNITY)
-- ============================================================================
-- Run this script in Supabase Dashboard -> SQL Editor.
-- IMPORTANT: Edit the SEED ADMIN email right below BEFORE clicking Run!
-- This script is idempotent and safe to re-run.
-- ============================================================================


-- ============================================================================
-- STEP 0: ADMIN LOCK-DOWN & SEED ADMIN (RUNS FIRST)
-- ============================================================================

create table if not exists public.admin_users (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  email      text,
  created_at timestamptz not null default now()
);

alter table public.admin_users enable row level security;

-- Authenticated users can ONLY inspect their own row to check admin status.
-- No client INSERT/UPDATE/DELETE policies exist; manage admins via SQL Editor.
drop policy if exists "users can check own admin status" on public.admin_users;
create policy "users can check own admin status"
  on public.admin_users
  for select
  to authenticated
  using (user_id = auth.uid());

-- ============================================================================
-- >>> REQUIRED: SEED YOUR ADMIN ACCOUNT BEFORE RUNNING THIS SCRIPT <<<
-- Replace 'YOUR_ADMIN_EMAIL@example.com' with your Supabase Auth admin email.
-- This ensures your admin account is registered BEFORE policies lock down.
-- ============================================================================
insert into public.admin_users (user_id, email)
select id, email
from auth.users
where lower(email) = lower('urdunovelbank04@gmail.com')
on conflict (user_id) do update set email = excluded.email;

-- Safety abort: prevent locking yourself out if admin_users is still empty
do $func$
begin
  if not exists (select 1 from public.admin_users) then
    raise exception 'ABORTED: public.admin_users is empty. Replace YOUR_ADMIN_EMAIL@example.com at the top of this script with your existing Admin email in auth.users before running.';
  end if;
end $func$;

-- Authoritative admin check helper used across all RLS policies and RPCs
create or replace function public.is_admin()
returns boolean
language sql
security definer
set search_path = public
stable
as $func$
  select exists (
    select 1
    from public.admin_users
    where user_id = auth.uid()
  );
$func$;

grant execute on function public.is_admin() to anon, authenticated;


-- ============================================================================
-- STEP 0B: TIGHTEN EXISTING ADMIN RLS POLICIES (PREVENT OAUTH PRIVILEGE ESCALATION)
-- ============================================================================

-- ---- questions -------------------------------------------------------------
drop policy if exists "authenticated can view all questions" on public.questions;
create policy "authenticated can view all questions"
  on public.questions
  for select
  to authenticated
  using (public.is_admin());

drop policy if exists "authenticated can insert questions" on public.questions;
create policy "authenticated can insert questions"
  on public.questions
  for insert
  to authenticated
  with check (public.is_admin());

drop policy if exists "authenticated can update questions" on public.questions;
create policy "authenticated can update questions"
  on public.questions
  for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "authenticated can delete questions" on public.questions;
create policy "authenticated can delete questions"
  on public.questions
  for delete
  to authenticated
  using (public.is_admin());

-- ---- responses -------------------------------------------------------------
drop policy if exists "authenticated can view all responses" on public.responses;
create policy "authenticated can view all responses"
  on public.responses
  for select
  to authenticated
  using (public.is_admin());

drop policy if exists "authenticated can reply once" on public.responses;
create policy "authenticated can reply once"
  on public.responses
  for update
  to authenticated
  using (public.is_admin() and reply_text is null)
  with check (public.is_admin());

-- ---- updates & update_reactions --------------------------------------------
drop policy if exists "admin can insert updates" on public.updates;
create policy "admin can insert updates"
  on public.updates
  for insert
  to authenticated
  with check (public.is_admin());

drop policy if exists "admin can update updates" on public.updates;
create policy "admin can update updates"
  on public.updates
  for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "admin can delete updates" on public.updates;
create policy "admin can delete updates"
  on public.updates
  for delete
  to authenticated
  using (public.is_admin());

drop policy if exists "admin can view all reactions" on public.update_reactions;
create policy "admin can view all reactions"
  on public.update_reactions
  for select
  to authenticated
  using (public.is_admin());

-- ---- site_settings ---------------------------------------------------------
drop policy if exists "admin can update site settings" on public.site_settings;
create policy "admin can update site settings"
  on public.site_settings
  for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- ---- response_reactions ----------------------------------------------------
drop policy if exists "admin can view all response reactions" on public.response_reactions;
create policy "admin can view all response reactions"
  on public.response_reactions
  for select
  to authenticated
  using (public.is_admin());


-- ============================================================================
-- STEP 0C: GUARD ADMIN SECURITY DEFINER RPCS
-- ============================================================================

drop function if exists public.get_reader_stats_for_question(uuid);
create or replace function public.get_reader_stats_for_question(p_question_id uuid)
returns table(reader_email text, total_count bigint, replied_count bigint)
language plpgsql
security definer
set search_path = public
stable
as $func$
begin
  if not public.is_admin() then
    raise exception 'Forbidden' using errcode = '42501';
  end if;

  return query
  select
    r.reader_email,
    count(*)::bigint as total_count,
    count(r.reply_text)::bigint as replied_count
  from public.responses r
  where r.question_id = p_question_id
  group by r.reader_email;
end;
$func$;

revoke all on function public.get_reader_stats_for_question(uuid) from public;
grant execute on function public.get_reader_stats_for_question(uuid) to authenticated;

drop function if exists public.get_admin_overview_stats(text, text, text, text);
create or replace function public.get_admin_overview_stats(
  p_time_global text,
  p_time_leaderboard text,
  p_question_status text,
  p_reader_type text
)
returns json
language plpgsql
security definer
set search_path = public
stable
as $func$
declare
  v_result json;
begin
  if not public.is_admin() then
    raise exception 'Forbidden' using errcode = '42501';
  end if;

  with time_bounds as (
    select
      case
        when p_time_global = 'today' then date_trunc('day', now())
        when p_time_global = 'last_7_days' then now() - interval '7 days'
        when p_time_global = 'last_30_days' then now() - interval '30 days'
        else '1970-01-01'::timestamptz
      end as global_start,
      case
        when p_time_leaderboard = 'this_week' then date_trunc('week', now())
        when p_time_leaderboard = 'this_month' then date_trunc('month', now())
        else '1970-01-01'::timestamptz
      end as leaderboard_start
  ),
  filtered_questions as (
    select id, is_active
    from public.questions q, time_bounds tb
    where q.created_at >= tb.global_start
      and (p_question_status = 'all'
           or (p_question_status = 'active' and q.is_active = true)
           or (p_question_status = 'inactive' and q.is_active = false))
  ),
  question_stats as (
    select
      count(*) as total_questions,
      count(*) filter (where is_active = true) as active_questions
    from filtered_questions
  ),
  filtered_responses as (
    select r.reader_email, r.reply_text
    from public.responses r
    join public.questions q on q.id = r.question_id,
    time_bounds tb
    where r.created_at >= tb.global_start
      and (p_question_status = 'all'
           or (p_question_status = 'active' and q.is_active = true)
           or (p_question_status = 'inactive' and q.is_active = false))
  ),
  response_stats as (
    select
      count(distinct reader_email) as unique_readers,
      count(*) filter (where reply_text is not null) as published_replies,
      count(*) filter (where reply_text is null) as pending_replies
    from filtered_responses
  ),
  update_stats as (
    select count(*) as total_updates
    from public.updates, time_bounds tb
    where created_at >= tb.global_start
  ),
  loyal_readers as (
    select
      (array_agg(reader_name order by created_at asc) filter (where reader_name is not null))[1] as reader_name,
      reader_email,
      count(*) as response_count
    from public.responses, time_bounds tb
    where created_at >= tb.leaderboard_start
    group by reader_email
    having (p_reader_type = 'all'
            or (p_reader_type = 'named' and (array_agg(reader_name order by created_at asc) filter (where reader_name is not null))[1] is not null)
            or (p_reader_type = 'anonymous' and (array_agg(reader_name order by created_at asc) filter (where reader_name is not null))[1] is null))
    order by response_count desc
    limit 20
  )
  select json_build_object(
    'total_questions', (select total_questions from question_stats),
    'active_questions', (select active_questions from question_stats),
    'unique_readers', (select unique_readers from response_stats),
    'published_replies', (select published_replies from response_stats),
    'pending_replies', (select pending_replies from response_stats),
    'total_updates', (select total_updates from update_stats),
    'loyal_readers', coalesce((select json_agg(row_to_json(loyal_readers)) from loyal_readers), '[]'::json)
  ) into v_result;

  return v_result;
end;
$func$;

revoke all on function public.get_admin_overview_stats(text, text, text, text) from public;
grant execute on function public.get_admin_overview_stats(text, text, text, text) to authenticated;

drop function if exists public.get_reader_history(text);
create or replace function public.get_reader_history(p_email text)
returns table (
  response_id uuid,
  question_slug text,
  question_text text,
  message text,
  reply_text text,
  created_at timestamptz,
  replied_at timestamptz
)
language plpgsql
security definer
set search_path = public
stable
as $func$
begin
  if not public.is_admin() then
    raise exception 'Forbidden' using errcode = '42501';
  end if;

  return query
  select
    r.id as response_id,
    q.slug as question_slug,
    q.question_text,
    r.message,
    r.reply_text,
    r.created_at,
    r.replied_at
  from public.responses r
  join public.questions q on q.id = r.question_id
  where lower(r.reader_email) = lower(p_email)
  order by r.created_at asc;
end;
$func$;

revoke all on function public.get_reader_history(text) from public;
grant execute on function public.get_reader_history(text) to authenticated;


-- ============================================================================
-- TABLE 1: public.community_profiles (PRIVACY-SAFE PUBLIC NICKNAMES)
-- ============================================================================
-- Strictly stores NO Google email, full_name, or avatar_url.

create table if not exists public.community_profiles (
  user_id      uuid primary key references auth.users(id) on delete cascade,
  nickname     text not null,
  avatar_color text not null default '#128C7E',
  is_banned    boolean not null default false,
  muted_until  timestamptz,
  created_at   timestamptz not null default now()
);

-- Case-insensitive normalized uniqueness (trigger ensures whitespace is trimmed/collapsed)
create unique index if not exists community_profiles_nickname_unique_idx
  on public.community_profiles (lower(regexp_replace(btrim(nickname), '\s+', ' ', 'g')));

-- Sanitize nickname, enforce length (2..24), and block reserved admin/brand names
create or replace function public.validate_community_profile_nickname()
returns trigger
language plpgsql
security definer
set search_path = public
as $func$
declare
  v_clean text;
  v_compact text;
  v_target_is_admin boolean;
begin
  -- Strip zero-width & bidi control characters, collapse spaces, and trim
  v_clean := regexp_replace(
    coalesce(NEW.nickname, ''),
    E'[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]',
    '',
    'g'
  );
  v_clean := btrim(regexp_replace(v_clean, '\s+', ' ', 'g'));

  if char_length(v_clean) < 2 or char_length(v_clean) > 24 then
    raise exception 'Nickname must be between 2 and 24 characters.';
  end if;

  NEW.nickname := v_clean;

  -- Allow reserved names only when caller is admin OR target profile belongs to admin_users
  v_target_is_admin := public.is_admin() or exists (
    select 1 from public.admin_users a where a.user_id = NEW.user_id
  );

  if not v_target_is_admin then
    v_compact := lower(regexp_replace(v_clean, '[\s._\-]+', '', 'g'));

    if v_compact ~ '^(admin|administrator|mod|moderator|staff|official|system|support|owner|unb)([0-9]*)$'
       or v_compact like '%urdunovelbank%'
       or v_compact like '%اردوناولبینک%'
       or v_compact like '%ایڈمن%'
       or v_compact in ('channel', 'bot', 'منتظم', 'آفیشل', 'انتظامیہ') then
      raise exception 'This nickname is reserved and cannot be used.';
    end if;
  end if;

  return NEW;
end;
$func$;

drop trigger if exists tr_validate_community_profile on public.community_profiles;
create trigger tr_validate_community_profile
  before insert or update on public.community_profiles
  for each row
  execute function public.validate_community_profile_nickname();

alter table public.community_profiles enable row level security;

drop policy if exists "public can view community profiles" on public.community_profiles;
create policy "public can view community profiles"
  on public.community_profiles
  for select
  to anon, authenticated
  using (true);

drop policy if exists "authenticated can create own profile once" on public.community_profiles;
create policy "authenticated can create own profile once"
  on public.community_profiles
  for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and is_banned = false
    and muted_until is null
  );

drop policy if exists "admin can update community profiles" on public.community_profiles;
create policy "admin can update community profiles"
  on public.community_profiles
  for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "admin can delete community profiles" on public.community_profiles;
create policy "admin can delete community profiles"
  on public.community_profiles
  for delete
  to authenticated
  using (public.is_admin());

-- Seed default community profile for seeded admin(s) so they can post immediately
insert into public.community_profiles (user_id, nickname, avatar_color)
select a.user_id, 'Urdu Novel Bank', '#075E54'
from public.admin_users a
on conflict do nothing;


-- ============================================================================
-- TABLE 2: public.group_threads
-- ============================================================================

create table if not exists public.group_threads (
  id                   uuid primary key default gen_random_uuid(),
  slug                 text not null unique,
  title                text not null,
  description          text,
  icon_emoji           text,
  is_active            boolean not null default true,
  is_locked            boolean not null default false,
  is_pinned            boolean not null default false,
  pinned_at            timestamptz,
  slow_mode_seconds    integer not null default 0 check (slow_mode_seconds between 0 and 3600),
  message_count        integer not null default 0,
  last_message_at      timestamptz,
  last_message_preview text,
  created_at           timestamptz not null default now()
);

create index if not exists group_threads_sort_idx
  on public.group_threads (is_pinned desc, pinned_at desc nulls last, last_message_at desc nulls last, created_at desc);

-- Update enforce_max_pinned() to support group_threads ('groups') alongside questions & updates
create or replace function public.enforce_max_pinned()
returns trigger
language plpgsql
as $func$
declare
  pinned_count int;
begin
  if NEW.is_pinned = true and (TG_OP = 'INSERT' or OLD.is_pinned = false) then
    execute format('select count(*) from public.%I where is_pinned = true', TG_TABLE_NAME) into pinned_count;
    if pinned_count >= 3 then
      raise exception 'You can only pin up to 3 %', (
        case TG_TABLE_NAME
          when 'questions' then 'chats'
          when 'group_threads' then 'groups'
          else 'updates'
        end
      );
    end if;
  end if;
  return NEW;
end;
$func$;

drop trigger if exists enforce_max_pinned_group_threads on public.group_threads;
create trigger enforce_max_pinned_group_threads
  before insert or update on public.group_threads
  for each row execute function public.enforce_max_pinned();

alter table public.group_threads enable row level security;

drop policy if exists "public can view active group threads" on public.group_threads;
create policy "public can view active group threads"
  on public.group_threads
  for select
  to anon, authenticated
  using (is_active = true or public.is_admin());

drop policy if exists "admin can insert group threads" on public.group_threads;
create policy "admin can insert group threads"
  on public.group_threads
  for insert
  to authenticated
  with check (public.is_admin());

drop policy if exists "admin can update group threads" on public.group_threads;
create policy "admin can update group threads"
  on public.group_threads
  for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "admin can delete group threads" on public.group_threads;
create policy "admin can delete group threads"
  on public.group_threads
  for delete
  to authenticated
  using (public.is_admin());


-- ============================================================================
-- TABLE 3: public.group_messages
-- ============================================================================

create table if not exists public.group_messages (
  id               uuid primary key default gen_random_uuid(),
  thread_id        uuid not null references public.group_threads(id) on delete cascade,
  user_id          uuid not null references public.community_profiles(user_id) on delete cascade,
  reply_to_id      uuid references public.group_messages(id) on delete set null,
  has_reply_parent boolean not null default false,
  body             text not null check (char_length(btrim(body)) between 1 and 2000),
  is_admin_post    boolean not null default false,
  created_at       timestamptz not null default now()
);

create index if not exists group_messages_thread_cursor_idx
  on public.group_messages (thread_id, created_at desc, id desc);

create index if not exists group_messages_slow_mode_idx
  on public.group_messages (user_id, thread_id, created_at desc);

create index if not exists group_messages_reply_to_idx
  on public.group_messages (reply_to_id);

-- Required so thread-filtered Realtime DELETE subscriptions receive payload.old.thread_id
alter table public.group_messages replica identity full;

-- BEFORE INSERT trigger: server-side sanitization, admin flagging, & atomic slow-mode
create or replace function public.before_insert_group_message()
returns trigger
language plpgsql
security definer
set search_path = public
as $func$
declare
  v_is_admin boolean;
  v_slow_mode integer;
  v_is_active boolean;
  v_is_locked boolean;
  v_is_banned boolean;
  v_muted_until timestamptz;
  v_cooldown integer;
  v_last_msg_at timestamptz;
  v_remaining integer;
begin
  v_is_admin := public.is_admin();

  -- Always set server-controlled fields; never trust client values
  NEW.is_admin_post := v_is_admin;
  NEW.created_at := now();
  NEW.has_reply_parent := (NEW.reply_to_id is not null);

  -- Normalize CRLF/CR, collapse > 3 consecutive newlines, and trim whitespace
  NEW.body := replace(replace(coalesce(NEW.body, ''), E'\r\n', E'\n'), E'\r', E'\n');
  NEW.body := btrim(regexp_replace(NEW.body, E'\n{4,}', E'\n\n\n', 'g'));

  if char_length(NEW.body) < 1 then
    raise exception 'Message cannot be empty.';
  end if;

  if not v_is_admin then
    -- Check thread & profile eligibility first so banned/locked errors aren't masked by slow-mode
    select t.slow_mode_seconds, t.is_active, t.is_locked
    into v_slow_mode, v_is_active, v_is_locked
    from public.group_threads t
    where t.id = NEW.thread_id;

    select p.is_banned, p.muted_until
    into v_is_banned, v_muted_until
    from public.community_profiles p
    where p.user_id = NEW.user_id;

    if coalesce(v_is_active, false) = true
       and coalesce(v_is_locked, false) = false
       and coalesce(v_is_banned, true) = false
       and (v_muted_until is null or v_muted_until <= NEW.created_at) then

      -- Serialize concurrent posts per (user, thread) to prevent race-condition spam
      perform pg_advisory_xact_lock(hashtext(NEW.user_id::text || ':' || NEW.thread_id::text));

      v_cooldown := greatest(coalesce(v_slow_mode, 0), 2);

      select m.created_at
      into v_last_msg_at
      from public.group_messages m
      where m.user_id = NEW.user_id
        and m.thread_id = NEW.thread_id
      order by m.created_at desc
      limit 1;

      if v_last_msg_at is not null
         and v_last_msg_at + make_interval(secs => v_cooldown) > NEW.created_at then
        v_remaining := greatest(
          1,
          ceil(extract(epoch from (v_last_msg_at + make_interval(secs => v_cooldown) - NEW.created_at)))::integer
        );
        raise exception 'SLOW_MODE:%', v_remaining using errcode = 'P0001';
      end if;
    end if;
  end if;

  return NEW;
end;
$func$;

drop trigger if exists tr_before_insert_group_message on public.group_messages;
create trigger tr_before_insert_group_message
  before insert on public.group_messages
  for each row
  execute function public.before_insert_group_message();

-- AFTER INSERT OR DELETE trigger: keep group_threads counts & preview in sync
create or replace function public.sync_group_thread_stats()
returns trigger
language plpgsql
security definer
set search_path = public
as $func$
declare
  v_thread_id uuid;
  v_count integer;
  v_last_at timestamptz;
  v_raw_body text;
  v_last_preview text;
begin
  v_thread_id := case when TG_OP = 'DELETE' then OLD.thread_id else NEW.thread_id end;

  if TG_OP = 'INSERT' then
    v_raw_body := regexp_replace(btrim(NEW.body), '\s+', ' ', 'g');
    v_last_preview := case
      when char_length(v_raw_body) > 90 then left(v_raw_body, 87) || '...'
      else v_raw_body
    end;

    update public.group_threads
    set
      message_count = message_count + 1,
      last_message_at = NEW.created_at,
      last_message_preview = v_last_preview
    where id = v_thread_id;

  elsif TG_OP = 'DELETE' then
    -- Skip work if parent thread was cascade-deleted
    if not exists (select 1 from public.group_threads where id = v_thread_id) then
      return null;
    end if;

    select count(*)::integer
    into v_count
    from public.group_messages
    where thread_id = v_thread_id;

    select m.created_at, regexp_replace(btrim(m.body), '\s+', ' ', 'g')
    into v_last_at, v_raw_body
    from public.group_messages m
    where m.thread_id = v_thread_id
    order by m.created_at desc, m.id desc
    limit 1;

    if v_raw_body is not null then
      v_last_preview := case
        when char_length(v_raw_body) > 90 then left(v_raw_body, 87) || '...'
        else v_raw_body
      end;
    else
      v_last_preview := null;
    end if;

    update public.group_threads
    set
      message_count = coalesce(v_count, 0),
      last_message_at = v_last_at,
      last_message_preview = v_last_preview
    where id = v_thread_id;
  end if;

  return null;
end;
$func$;

drop trigger if exists tr_sync_group_thread_stats on public.group_messages;
create trigger tr_sync_group_thread_stats
  after insert or delete on public.group_messages
  for each row
  execute function public.sync_group_thread_stats();

alter table public.group_messages enable row level security;

drop policy if exists "public can view messages in active threads" on public.group_messages;
create policy "public can view messages in active threads"
  on public.group_messages
  for select
  to anon, authenticated
  using (
    exists (
      select 1
      from public.group_threads t
      where t.id = thread_id
        and (t.is_active = true or public.is_admin())
    )
  );

-- Helper for group_messages INSERT policy: validates reply_to_id belongs to the
-- same thread without triggering RLS recursion on public.group_messages.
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

drop policy if exists "users can delete own messages and admin can delete any" on public.group_messages;
create policy "users can delete own messages and admin can delete any"
  on public.group_messages
  for delete
  to authenticated
  using (
    public.is_admin()
    or (
      auth.uid() = user_id
      and exists (
        select 1
        from public.community_profiles p
        where p.user_id = auth.uid()
          and p.is_banned = false
      )
    )
  );


-- ============================================================================
-- REALTIME PUBLICATION (IDEMPOTENT)
-- ============================================================================

do $func$
begin
  alter publication supabase_realtime add table public.community_profiles;
exception
  when duplicate_object then null;
end $func$;

do $func$
begin
  alter publication supabase_realtime add table public.group_threads;
exception
  when duplicate_object then null;
end $func$;

do $func$
begin
  alter publication supabase_realtime add table public.group_messages;
exception
  when duplicate_object then null;
end $func$;
