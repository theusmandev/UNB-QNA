-- ============================================================================
-- MIGRATION 003: ENABLE REALTIME FOR public.community_profiles
-- ============================================================================
-- Allows signed-in readers to receive live Mute / Unmute / Ban / Unban / Rename
-- updates via Supabase Realtime without refreshing the thread page.
-- Safe to re-run.
-- ============================================================================

do $func$
begin
  alter publication supabase_realtime add table public.community_profiles;
exception
  when duplicate_object then null;
end $func$;
