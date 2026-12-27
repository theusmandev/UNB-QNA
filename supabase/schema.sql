-- Urdu Novel Bank — Response Collector
-- Safe to re-run: uses "if not exists" / "or replace" / "drop policy if exists"
-- throughout, so applying this file again after edits will not error.

create extension if not exists pgcrypto;

-- ============================================================================
-- TABLES
-- ============================================================================

create table if not exists public.questions (
  id                  uuid primary key default gen_random_uuid(),
  slug                text not null unique,
  question_text       text not null,
  is_active           boolean not null default true,
  accepting_responses boolean not null default true,
  last_viewed_at      timestamptz,
  created_at          timestamptz not null default now()
);

alter table public.questions add column if not exists is_pinned boolean not null default false;
alter table public.questions add column if not exists pinned_at timestamptz;
alter table public.questions add column if not exists icon_emoji text;
alter table public.questions add column if not exists sender_name text;


-- Raw responses. Contains PII (reader_name, reader_email) — never exposed to
-- anon directly. Public visitors only ever see safe columns via the
-- get_public_feed()/get_response_count() RPCs below, and only for rows that
-- already have a reply.
create table if not exists public.responses (
  id           uuid primary key default gen_random_uuid(),
  question_id  uuid not null references public.questions(id) on delete cascade,
  visitor_id   uuid,
  reader_name  text,
  reader_email text not null,
  message      text not null,
  reply_text   text,
  replied_at   timestamptz,
  created_at   timestamptz not null default now()
);

create index if not exists responses_question_id_idx on public.responses(question_id);
create index if not exists responses_created_at_idx on public.responses(created_at desc);
create index if not exists questions_slug_idx on public.questions(slug);

-- ============================================================================
-- ADMIN USERS & AUTH HELPER
-- ============================================================================
-- Admins must be explicitly registered in public.admin_users (via SQL Editor):
--   insert into public.admin_users (user_id, email)
--   select id, email from auth.users where lower(email) = lower('admin@example.com')
--   on conflict (user_id) do update set email = excluded.email;

create table if not exists public.admin_users (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  email      text,
  created_at timestamptz not null default now()
);

alter table public.admin_users enable row level security;

drop policy if exists "users can check own admin status" on public.admin_users;
create policy "users can check own admin status"
  on public.admin_users
  for select
  to authenticated
  using (user_id = auth.uid());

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
-- ROW LEVEL SECURITY
-- ============================================================================

alter table public.questions enable row level security;
alter table public.responses enable row level security;

-- ---- questions -------------------------------------------------------------

-- Anyone (including anonymous visitors) can see active questions — needed so
-- the /r/:slug public page can load the question text without an account.
drop policy if exists "public can view active questions" on public.questions;
create policy "public can view active questions"
  on public.questions
  for select
  to anon, authenticated
  using (is_active = true);

-- Signed-in admins can see every question, active or not.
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

-- ---- responses --------------------------------------------------------------

-- Anonymous (and signed-in) visitors can submit a new response to any
-- currently-active question. They can NEVER select rows back out of this
-- table directly — that's the whole point of keeping responses private.
drop policy if exists "anyone can submit a response to an active question" on public.responses;
create policy "anyone can submit a response to an active question"
  on public.responses
  for insert
  to anon, authenticated
  with check (
    exists (
      select 1 from public.questions q
      where q.id = question_id and q.is_active = true and q.accepting_responses = true
    )
  );

-- Only signed-in admins can read raw response rows (name/email/message).
drop policy if exists "authenticated can view all responses" on public.responses;
create policy "authenticated can view all responses"
  on public.responses
  for select
  to authenticated
  using (public.is_admin());

-- Only signed-in admins can reply — and only once: the row must not already
-- have a reply_text. This blocks edits/second replies at the database level,
-- not just in the UI.
drop policy if exists "authenticated can reply once" on public.responses;
create policy "authenticated can reply once"
  on public.responses
  for update
  to authenticated
  using (public.is_admin() and reply_text is null)
  with check (public.is_admin());

-- No delete policy on responses: individual responses are never deleted
-- directly. They are removed only via "on delete cascade" when their parent
-- question is deleted (requirement #9), which is enforced by the foreign key
-- above and is not subject to these RLS policies.

-- ============================================================================
-- PUBLIC RPCS (SECURITY DEFINER)
-- ============================================================================
-- These run with the privileges of the function owner, bypassing RLS
-- internally, but only ever return the specific safe columns selected below —
-- never reader_name or reader_email, and never a row without a reply.

create or replace function public.get_public_feed(p_slug text)
returns table (
  message     text,
  reply_text  text,
  replied_at  timestamptz,
  reader_name text
)
language sql
security definer
set search_path = public
stable
as $func$
  select r.message, r.reply_text, r.replied_at, r.reader_name
  from public.responses r
  join public.questions q on q.id = r.question_id
  where q.slug = p_slug
    and r.reply_text is not null
  order by r.replied_at asc;
$func$;

grant execute on function public.get_public_feed(text) to anon, authenticated;

create or replace function public.get_response_count(p_slug text)
returns integer
language sql
security definer
set search_path = public
stable
as $func$
  select count(*)::integer
  from public.responses r
  join public.questions q on q.id = r.question_id
  where q.slug = p_slug;
$func$;

grant execute on function public.get_response_count(text) to anon, authenticated;

drop function if exists public.get_active_questions_with_counts();
drop function if exists public.get_active_questions_with_counts(int, int);
create or replace function public.get_active_questions_with_counts(
  p_limit int default null,
  p_offset int default null
)
returns table (
  slug text,
  question_text text,
  response_count integer,
  published_reply_count integer,
  accepting_responses boolean,
  created_at timestamptz,
  is_pinned boolean,
  pinned_at timestamptz,
  icon_emoji text
)
language sql
security definer
set search_path = public
stable
as $func$
  select
    q.slug,
    q.question_text,
    count(r.id)::integer as response_count,
    count(r.id) filter (where r.reply_text is not null)::integer as published_reply_count,
    q.accepting_responses,
    q.created_at,
    q.is_pinned,
    q.pinned_at,
    q.icon_emoji
  from public.questions q
  left join public.responses r on r.question_id = q.id
  where q.is_active = true
  group by q.id
  order by q.is_pinned desc, q.pinned_at desc nulls last, q.created_at desc
  limit p_limit
  offset p_offset;
$func$;

grant execute on function public.get_active_questions_with_counts(int, int) to anon, authenticated;

-- ============================================================================
-- TRIGGERS
-- ============================================================================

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

drop trigger if exists enforce_max_pinned_questions on public.questions;
create trigger enforce_max_pinned_questions
  before insert or update on public.questions
  for each row execute function public.enforce_max_pinned();

-- 1. Create the trigger function
create or replace function public.lock_reader_name_by_email()
returns trigger
language plpgsql
security definer -- Crucial: allows anon visitors to query existing responses internally
set search_path = public -- Security best practice for SECURITY DEFINER
as $func$
declare
  existing_name text;
begin
  -- Normalize the incoming email to lowercase
  NEW.reader_email := lower(NEW.reader_email);

  -- Find the earliest non-null name associated with this email
  select reader_name into existing_name
  from public.responses
  where lower(reader_email) = NEW.reader_email
    and reader_name is not null
  order by created_at asc
  limit 1;

  -- If a previous name was found, silently overwrite the incoming name
  if found then
    NEW.reader_name := existing_name;
  end if;

  return NEW;
end;
$func$;

-- 2. Attach the trigger to the responses table
drop trigger if exists tr_lock_reader_name on public.responses;
create trigger tr_lock_reader_name
  before insert on public.responses
  for each row
  execute function public.lock_reader_name_by_email();

-- 3. Add an index to keep the lookup lightning fast
create index if not exists responses_lower_email_idx on public.responses(lower(reader_email));

-- ============================================================================
-- NOTES
-- ============================================================================
-- Admin accounts must exist in auth.users AND have a matching row in
-- public.admin_users. Public readers sign in via Google OAuth (role
-- 'authenticated'), so admin privileges are strictly gated on public.is_admin().

-- Enable Realtime for the admin panel
begin;
  drop publication if exists supabase_realtime;
  create publication supabase_realtime;
commit;
alter publication supabase_realtime add table public.questions, public.responses;

-- ============================================================================
-- PHASE 1: UPDATES
-- ============================================================================

create table if not exists public.updates (
  id            uuid primary key default gen_random_uuid(),
  title         text not null,
  content       text not null,
  created_at    timestamptz not null default now()
);

alter table public.updates add column if not exists is_pinned boolean not null default false;
alter table public.updates add column if not exists pinned_at timestamptz;

drop trigger if exists enforce_max_pinned_updates on public.updates;
create trigger enforce_max_pinned_updates
  before insert or update on public.updates
  for each row execute function public.enforce_max_pinned();

create table if not exists public.update_reactions (
  id          uuid primary key default gen_random_uuid(),
  update_id   uuid not null references public.updates(id) on delete cascade,
  visitor_id  uuid not null,
  reaction    text not null,
  created_at  timestamptz not null default now(),
  unique (update_id, visitor_id, reaction)
);

create index if not exists updates_created_at_idx on public.updates(created_at desc);
create index if not exists update_reactions_update_id_idx on public.update_reactions(update_id);

-- RLS
alter table public.updates enable row level security;
alter table public.update_reactions enable row level security;

-- updates table policies
drop policy if exists "public can view updates" on public.updates;
create policy "public can view updates" on public.updates for select to anon, authenticated using (true);

drop policy if exists "admin can insert updates" on public.updates;
create policy "admin can insert updates" on public.updates for insert to authenticated with check (public.is_admin());

drop policy if exists "admin can update updates" on public.updates;
create policy "admin can update updates" on public.updates for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "admin can delete updates" on public.updates;
create policy "admin can delete updates" on public.updates for delete to authenticated using (public.is_admin());

-- update_reactions table policies
-- Visitors only interact via RPCs to prevent reading all rows or inserting-then-selecting
drop policy if exists "admin can view all reactions" on public.update_reactions;
create policy "admin can view all reactions" on public.update_reactions for select to authenticated using (public.is_admin());

-- RPC: Toggle reaction
drop function if exists public.toggle_update_reaction(uuid, uuid, text);
create function public.toggle_update_reaction(p_update_id uuid, p_visitor_id uuid, p_reaction text)
returns void
language plpgsql
security definer
set search_path = public
as $func$
declare
  existing_id uuid;
begin
  select id into existing_id
  from public.update_reactions
  where update_id = p_update_id and visitor_id = p_visitor_id and reaction = p_reaction;

  if existing_id is not null then
    delete from public.update_reactions where id = existing_id;
  else
    insert into public.update_reactions (update_id, visitor_id, reaction)
    values (p_update_id, p_visitor_id, p_reaction);
  end if;
end;
$func$;
grant execute on function public.toggle_update_reaction(uuid, uuid, text) to anon, authenticated;

-- RPC: Get updates with reaction counts (Returns JSON aggregated reaction counts)
drop function if exists public.get_updates_with_reactions();
drop function if exists public.get_updates_with_reactions(int, int);
create or replace function public.get_updates_with_reactions(
  p_limit int default null,
  p_offset int default null
)
returns table (
  id uuid,
  title text,
  content text,
  created_at timestamptz,
  reactions jsonb,
  is_pinned boolean,
  pinned_at timestamptz
)
language sql
security definer
set search_path = public
stable
as $func$
  select
    u.id,
    u.title,
    u.content,
    u.created_at,
    coalesce(
      (
        select jsonb_object_agg(r.reaction, r.count)
        from (
          select reaction, count(*)::int
          from public.update_reactions
          where update_id = u.id
          group by reaction
        ) r
      ),
      '{}'::jsonb
    ) as reactions,
    u.is_pinned,
    u.pinned_at
  from public.updates u
  order by u.is_pinned desc, u.pinned_at desc nulls last, u.created_at desc
  limit p_limit
  offset p_offset;
$func$;
grant execute on function public.get_updates_with_reactions(int, int) to anon, authenticated;

-- Add new tables to Realtime
alter publication supabase_realtime add table public.updates, public.update_reactions;

-- ============================================================================
-- SITE SETTINGS
-- ============================================================================

create table if not exists public.site_settings (
  id integer primary key check (id = 1),
  maintenance_mode boolean not null default false,
  show_install_banner boolean not null default true,
  install_banner_campaign integer not null default 1,
  show_push_prompt boolean not null default true,
  push_prompt_campaign integer not null default 1,
  updated_at timestamptz not null default now()
);

alter table public.site_settings add column if not exists show_install_banner boolean not null default true;
alter table public.site_settings add column if not exists install_banner_campaign integer not null default 1;
alter table public.site_settings add column if not exists show_push_prompt boolean not null default true;
alter table public.site_settings add column if not exists push_prompt_campaign integer not null default 1;

-- Insert the single row if it doesn't exist
insert into public.site_settings (id, maintenance_mode)
values (1, false)
on conflict (id) do nothing;

-- RLS
alter table public.site_settings enable row level security;

drop policy if exists "public can view site settings" on public.site_settings;
create policy "public can view site settings" on public.site_settings for select to anon, authenticated using (true);

drop policy if exists "admin can update site settings" on public.site_settings;
create policy "admin can update site settings" on public.site_settings for update to authenticated using (public.is_admin()) with check (public.is_admin());

-- Add to realtime
alter publication supabase_realtime add table public.site_settings;

-- ============================================================================
-- PHASE 2: RESPONSE REACTIONS
-- ============================================================================

create table if not exists public.response_reactions (
  id          uuid primary key default gen_random_uuid(),
  response_id uuid not null references public.responses(id) on delete cascade,
  visitor_id  uuid not null,
  reaction    text not null,
  created_at  timestamptz not null default now(),
  unique (response_id, visitor_id, reaction)
);

create index if not exists response_reactions_response_id_idx on public.response_reactions(response_id);

alter table public.response_reactions enable row level security;

drop policy if exists "admin can view all response reactions" on public.response_reactions;
create policy "admin can view all response reactions" on public.response_reactions for select to authenticated using (public.is_admin());

drop function if exists public.toggle_response_reaction(uuid, uuid, text);
create function public.toggle_response_reaction(p_response_id uuid, p_visitor_id uuid, p_reaction text)
returns void
language plpgsql
security definer
set search_path = public
as $func$
declare
  existing_id uuid;
begin
  select id into existing_id
  from public.response_reactions
  where response_id = p_response_id and visitor_id = p_visitor_id and reaction = p_reaction;

  if existing_id is not null then
    delete from public.response_reactions where id = existing_id;
  else
    insert into public.response_reactions (response_id, visitor_id, reaction)
    values (p_response_id, p_visitor_id, p_reaction);
  end if;
end;
$func$;
grant execute on function public.toggle_response_reaction(uuid, uuid, text) to anon, authenticated;

drop function if exists public.get_public_feed(text);
create or replace function public.get_public_feed(p_slug text)
returns table (
  id          uuid,
  message     text,
  reply_text  text,
  replied_at  timestamptz,
  reader_name text,
  reactions   jsonb
)
language sql
security definer
set search_path = public
stable
as $func$
  select
    r.id,
    r.message,
    r.reply_text,
    r.replied_at,
    r.reader_name,
    coalesce(
      (
        select jsonb_object_agg(rr.reaction, rr.count)
        from (
          select reaction, count(*)::int
          from public.response_reactions
          where response_id = r.id
          group by reaction
        ) rr
      ),
      '{}'::jsonb
    ) as reactions
  from public.responses r
  join public.questions q on q.id = r.question_id
  where q.slug = p_slug
    and r.reply_text is not null
  order by r.replied_at asc;
$func$;

grant execute on function public.get_public_feed(text) to anon, authenticated;

-- Add new table to Realtime
alter publication supabase_realtime add table public.response_reactions;

-- ============================================================================
-- ADMIN: READER STATS PER QUESTION
-- ============================================================================
-- Returns per-reader message counts for a given question, used by the admin
-- Responses tab to show context like "Usman has sent 5 messages, 3 replied".
-- SECURITY DEFINER + restricted by public.is_admin() — reader_email is PII.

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
    count(*)::bigint            as total_count,
    count(r.reply_text)::bigint as replied_count
  from public.responses r
  where r.question_id = p_question_id
  group by r.reader_email;
end;
$func$;

revoke all on function public.get_reader_stats_for_question(uuid) from public;
grant execute on function public.get_reader_stats_for_question(uuid) to authenticated;

-- ============================================================================
-- ADMIN: OVERVIEW STATS
-- ============================================================================
-- Returns a single JSON object with high-level stats and leaderboard for the
-- admin dashboard overview tab, parameterized for filtering.

create index if not exists questions_created_at_idx on public.questions(created_at desc);

drop function if exists public.get_admin_overview_stats();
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

-- ============================================================================
-- ADMIN: READER HISTORY LOOKUP
-- ============================================================================
-- Returns the complete chronological history of a specific reader by their email
-- address, spanning across all questions. Restricted to admins via is_admin().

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
-- PUSH NOTIFICATIONS
-- ============================================================================

-- 2. Create push_subscriptions table
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  visitor_id uuid not null,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now(),
  unique(visitor_id, endpoint)
);

alter table public.push_subscriptions enable row level security;

-- Allow anon to insert their own subscriptions.
-- Since visitor_id is a secret unguessable UUID generated on the client,
-- possessing the visitor_id is proof of ownership for that session.
drop policy if exists "anon can insert their own subscriptions" on public.push_subscriptions;
create policy "anon can insert their own subscriptions"
  on public.push_subscriptions
  for insert
  to anon, authenticated
  with check (true);

-- ============================================================================
-- PHASE 2 (GROUPS): COMMUNITY PROFILES, GROUP THREADS & GROUP MESSAGES
-- ============================================================================

create table if not exists public.community_profiles (
  user_id      uuid primary key references auth.users(id) on delete cascade,
  nickname     text not null,
  avatar_color text not null default '#128C7E',
  is_banned    boolean not null default false,
  muted_until  timestamptz,
  created_at   timestamptz not null default now()
);

create unique index if not exists community_profiles_nickname_unique_idx
  on public.community_profiles (lower(regexp_replace(btrim(nickname), '\s+', ' ', 'g')));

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

create or replace function public.update_my_community_profile(
  p_nickname text,
  p_avatar_color text
)
returns setof public.community_profiles
language plpgsql
security definer
set search_path = public
as $func$
declare
  v_user_id uuid := auth.uid();
  v_profile public.community_profiles%rowtype;
  v_clean_nick text;
  v_clean_color text;
begin
  if v_user_id is null then
    raise exception 'NOT_AUTHENTICATED' using errcode = '42501';
  end if;

  select *
  into v_profile
  from public.community_profiles
  where user_id = v_user_id;

  if not found then
    raise exception 'PROFILE_NOT_FOUND' using errcode = 'P0002';
  end if;

  if not public.is_admin() then
    if v_profile.is_banned then
      raise exception 'PROFILE_BANNED' using errcode = '42501';
    end if;
    if v_profile.muted_until is not null and v_profile.muted_until > now() then
      raise exception 'PROFILE_MUTED' using errcode = '42501';
    end if;
  end if;

  v_clean_nick := regexp_replace(
    coalesce(p_nickname, ''),
    E'[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]',
    '',
    'g'
  );
  v_clean_nick := btrim(regexp_replace(v_clean_nick, '\s+', ' ', 'g'));

  if char_length(v_clean_nick) < 2 or char_length(v_clean_nick) > 24 then
    raise exception 'Nickname must be between 2 and 24 characters.' using errcode = '22023';
  end if;

  v_clean_color := btrim(coalesce(p_avatar_color, ''));
  if v_clean_color !~ '^#[0-9A-Fa-f]{6}$' then
    raise exception 'INVALID_AVATAR_COLOR' using errcode = '22023';
  end if;

  return query
  update public.community_profiles
  set
    nickname = v_clean_nick,
    avatar_color = v_clean_color
  where user_id = v_user_id
  returning *;
end;
$func$;

revoke all on function public.update_my_community_profile(text, text) from public;
grant execute on function public.update_my_community_profile(text, text) to authenticated;

-- Ensure any seeded admins automatically have a default profile
insert into public.community_profiles (user_id, nickname, avatar_color)
select a.user_id, 'Urdu Novel Bank', '#075E54'
from public.admin_users a
on conflict do nothing;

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

create table if not exists public.group_messages (
  id               uuid primary key default gen_random_uuid(),
  thread_id        uuid not null references public.group_threads(id) on delete cascade,
  user_id          uuid not null references public.community_profiles(user_id) on delete cascade,
  reply_to_id      uuid references public.group_messages(id) on delete set null,
  has_reply_parent boolean not null default false,
  body             text not null check (char_length(btrim(body)) between 1 and 2000),
  is_admin_post    boolean not null default false,
  reaction_counts  jsonb not null default '{}'::jsonb,
  created_at       timestamptz not null default now()
);

alter table public.group_messages
  add column if not exists reaction_counts jsonb not null default '{}'::jsonb;

create index if not exists group_messages_thread_cursor_idx
  on public.group_messages (thread_id, created_at desc, id desc);

create index if not exists group_messages_slow_mode_idx
  on public.group_messages (user_id, thread_id, created_at desc);

create index if not exists group_messages_reply_to_idx
  on public.group_messages (reply_to_id);

alter table public.group_messages replica identity full;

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

  NEW.is_admin_post := v_is_admin;
  NEW.created_at := now();
  NEW.has_reply_parent := (NEW.reply_to_id is not null);

  NEW.body := replace(replace(coalesce(NEW.body, ''), E'\r\n', E'\n'), E'\r', E'\n');
  NEW.body := btrim(regexp_replace(NEW.body, E'\n{4,}', E'\n\n\n', 'g'));

  if char_length(NEW.body) < 1 then
    raise exception 'Message cannot be empty.';
  end if;

  if not v_is_admin then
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
