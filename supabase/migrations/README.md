# Supabase SQL Migrations

Incremental, idempotent SQL migrations applied in the Supabase Dashboard SQL Editor.

## Migration Log

| # | File | Summary |
|---|------|---------|
| 001 | `001_phase2_groups_and_lockdown.sql` | Admin lock-down (`admin_users`, `is_admin()`), `community_profiles`, `group_threads`, `group_messages`, triggers, RLS policies, and Realtime setup. |
| 002 | `002_fix_group_messages_insert_rls.sql` | Adds `public.is_valid_group_reply(uuid, uuid)` `SECURITY DEFINER` helper to fix RLS recursion on `group_messages` `INSERT`. |
| 003 | `003_enable_community_profiles_realtime.sql` | Idempotently adds `public.community_profiles` to `supabase_realtime` for live Mute / Unmute / Ban / Unban / Rename updates. |
| 004 | `004_group_message_reactions.sql` | Adds `group_messages.reaction_counts`, `group_message_reactions` (`❤️`, `👍`, `😂`, `😮`, `👏`), `can_react_to_group_message(uuid)`, RLS policies, and `tr_sync_group_message_reaction_counts`. |
| 005 | `005_reader_profile_self_edit.sql` | Ensures `tr_validate_community_profile` fires on `INSERT OR UPDATE` and adds `public.update_my_community_profile(text, text)` RPC for reader display name & color self-edits. |

## Convention for All Future SQL Changes

1. **Save as the next numbered file** (`005_<description>.sql`, `006_<description>.sql`, ...) in `supabase/migrations/`.
2. **Always use `$func$` tagged dollar-quoting** (never bare `$$`) so scripts copy-paste cleanly into the Supabase SQL Editor.
3. **Keep every migration idempotent** (`if not exists`, `create or replace`, `drop policy if exists`, `drop trigger if exists`).
4. **Sync every change into `supabase/schema.sql`** so `schema.sql` remains the complete single-file source of truth for fresh setups.
