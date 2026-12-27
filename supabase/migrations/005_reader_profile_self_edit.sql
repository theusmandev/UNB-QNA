-- ============================================================================
-- MIGRATION 005: READER SELF-EDIT FOR DISPLAY NAME & BADGE COLOR
-- ============================================================================
-- Ensures community_profiles validation trigger runs on both INSERT and UPDATE,
-- and adds a SECURITY DEFINER RPC update_my_community_profile(text, text) so
-- signed-in non-banned, non-muted readers (and admins) can update only their
-- own nickname and avatar_color.
-- Safe to re-run.
-- ============================================================================

drop trigger if exists tr_validate_community_profile on public.community_profiles;
create trigger tr_validate_community_profile
  before insert or update on public.community_profiles
  for each row
  execute function public.validate_community_profile_nickname();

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
