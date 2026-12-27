import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { publicBaseUrl, supabase } from '../lib/supabase'
import { formatSimpleDate } from '../lib/date'
import { isRtlFirst, isUrdu } from '../lib/isUrdu'
import { slugify } from '../lib/slug'
import { useAuth } from '../hooks/useAuth'
import { useLiveGroupViewers } from '../hooks/useLiveGroupViewers'
import type { CommunityProfile, GroupThread } from '../types'

type SubTab = 'threads' | 'members'
type MemberFilter = 'all' | 'muted' | 'banned'

const THREAD_SELECT =
  'id, slug, title, description, icon_emoji, is_active, is_locked, is_pinned, pinned_at, slow_mode_seconds, message_count, last_message_at, last_message_preview, created_at'
const PROFILE_SELECT = 'user_id, nickname, avatar_color, is_banned, muted_until, created_at'

const EMOJI_PRESETS = ['💬', '📚', '✨', '🔥', '📢', '🖋️', '💭', '🌙']
const SLOW_MODE_PRESETS = [
  { label: 'Off', seconds: 0 },
  { label: '5s', seconds: 5 },
  { label: '10s', seconds: 10 },
  { label: '30s', seconds: 30 },
  { label: '60s', seconds: 60 },
]
const AVATAR_COLORS = [
  '#075E54',
  '#128C7E',
  '#2563EB',
  '#7C3AED',
  '#DB2777',
  '#D97706',
  '#DC2626',
  '#059669',
]

function isCurrentlyMuted(profile: CommunityProfile): boolean {
  return Boolean(profile.muted_until && new Date(profile.muted_until).getTime() > Date.now())
}

function formatMuteRemaining(iso: string | null): string {
  if (!iso) return ''
  try {
    const d = new Date(iso)
    return `${formatSimpleDate(iso)}, ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
  } catch {
    return ''
  }
}

function mapProfileSaveError(err: { code?: string; message?: string } | null): string {
  if (!err) return 'Failed to save profile.'
  const msg = (err.message || '').toLowerCase()
  if (err.code === '23505' || msg.includes('duplicate key') || msg.includes('unique')) {
    return 'That nickname is already taken by another member.'
  }
  if (msg.includes('between 2 and 24')) {
    return 'Nickname must be between 2 and 24 characters.'
  }
  return err.message || 'Failed to save profile.'
}

interface ThreadFormModalProps {
  editingThread: GroupThread | null
  onClose: () => void
  onSaved: () => void
}

function ThreadFormModal({ editingThread, onClose, onSaved }: ThreadFormModalProps) {
  const isEdit = Boolean(editingThread)
  const [title, setTitle] = useState(editingThread?.title ?? '')
  const [slug, setSlug] = useState(editingThread?.slug ?? '')
  const [slugTouched, setSlugTouched] = useState(false)
  const [description, setDescription] = useState(editingThread?.description ?? '')
  const [iconEmoji, setIconEmoji] = useState(editingThread?.icon_emoji ?? '💬')
  const [slowModeSeconds, setSlowModeSeconds] = useState<number>(editingThread?.slow_mode_seconds ?? 0)
  const [isActive, setIsActive] = useState<boolean>(editingThread?.is_active ?? true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function handleTitleChange(val: string) {
    setTitle(val)
    if (!isEdit && !slugTouched) {
      setSlug(slugify(val))
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (saving) return

    const cleanTitle = title.trim()
    if (!cleanTitle) {
      setError('Thread title is required.')
      return
    }

    const clampedSlowMode = Math.max(0, Math.min(3600, Math.floor(Number(slowModeSeconds) || 0)))
    const cleanDesc = description.replace(/\r\n?/g, '\n').trim() || null
    const cleanEmoji = iconEmoji.trim() || null

    if (isEdit && editingThread) {
      setSaving(true)
      setError(null)
      const { error: updateErr } = await supabase
        .from('group_threads')
        .update({
          title: cleanTitle,
          description: cleanDesc,
          icon_emoji: cleanEmoji,
          slow_mode_seconds: clampedSlowMode,
          is_active: isActive,
        })
        .eq('id', editingThread.id)
      setSaving(false)

      if (updateErr) {
        setError(updateErr.message || 'Failed to update thread.')
        return
      }
      onSaved()
      onClose()
      return
    }

    let finalSlug = ''
    if (slug.trim()) {
      const normalized = slug.trim().toLowerCase().replace(/\s+/g, '-')
      if (!/^[a-z0-9-]+$/.test(normalized)) {
        setError('Slug can only contain lowercase letters, numbers, and hyphens.')
        return
      }
      finalSlug = normalized
    } else {
      finalSlug = slugify(cleanTitle)
    }

    setSaving(true)
    setError(null)
    const { error: insertErr } = await supabase.from('group_threads').insert({
      title: cleanTitle,
      slug: finalSlug,
      description: cleanDesc,
      icon_emoji: cleanEmoji,
      slow_mode_seconds: clampedSlowMode,
      is_active: isActive,
    })
    setSaving(false)

    if (insertErr) {
      if (insertErr.code === '23505') {
        setError('This slug is already taken. Try a different link slug.')
      } else {
        setError(insertErr.message || 'Could not create group thread.')
      }
      return
    }

    onSaved()
    onClose()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-0 sm:items-center sm:p-4">
      <form
        onSubmit={handleSubmit}
        className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-xl sm:rounded-2xl"
      >
        <div className="flex items-center justify-between border-b border-black/5 pb-3">
          <h3 className="text-base font-semibold text-wa-ink">
            {isEdit ? 'Edit group thread' : 'Create a new group thread'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-full p-1 text-wa-muted hover:bg-black/5 hover:text-wa-ink"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="mt-4 space-y-4">
          <div>
            <label className="block text-xs font-medium text-wa-muted">Thread Title</label>
            <input
              type="text"
              value={title}
              onChange={(e) => handleTitleChange(e.target.value)}
              dir="auto"
              placeholder="e.g. Peer-e-Kamil Discussion"
              required
              autoFocus
              className="mt-1 w-full rounded-lg border border-black/10 px-3 py-2.5 text-sm text-wa-ink outline-none focus:border-wa-teal"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-wa-muted">
              URL Slug {isEdit && <span className="font-normal">(locked after creation)</span>}
            </label>
            <div className="mt-1 flex items-center rounded-lg border border-black/10 bg-gray-50 px-3 py-2">
              <span className="text-xs text-wa-muted mr-1">/g/</span>
              <input
                type="text"
                value={slug}
                disabled={isEdit}
                onChange={(e) => {
                  setSlugTouched(true)
                  setSlug(e.target.value)
                  if (error) setError(null)
                }}
                placeholder="auto-generated-slug"
                className="w-full bg-transparent text-sm text-wa-ink outline-none disabled:text-wa-muted"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-wa-muted">Description / Rules (optional)</label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              dir="auto"
              rows={4}
              placeholder="Topic intro or discussion guidelines..."
              className="mt-1 w-full rounded-lg border border-black/10 px-3 py-2 text-sm text-wa-ink outline-none focus:border-wa-teal"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-wa-muted">Group Emoji</label>
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              {EMOJI_PRESETS.map((em) => (
                <button
                  key={em}
                  type="button"
                  onClick={() => setIconEmoji(em)}
                  className={`flex h-9 w-9 items-center justify-center rounded-lg border text-lg transition ${
                    iconEmoji === em
                      ? 'border-wa-teal bg-wa-teal/10 shadow-sm'
                      : 'border-black/10 bg-white hover:bg-gray-50'
                  }`}
                >
                  {em}
                </button>
              ))}
              <input
                type="text"
                value={iconEmoji}
                onChange={(e) => setIconEmoji(e.target.value)}
                maxLength={5}
                placeholder="Emoji"
                className="h-9 w-16 rounded-lg border border-black/10 px-2 text-center text-sm outline-none focus:border-wa-teal"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-wa-muted">Slow Mode (seconds between messages)</label>
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              {SLOW_MODE_PRESETS.map((preset) => (
                <button
                  key={preset.seconds}
                  type="button"
                  onClick={() => setSlowModeSeconds(preset.seconds)}
                  className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                    slowModeSeconds === preset.seconds
                      ? 'border-wa-teal bg-wa-teal text-white'
                      : 'border-black/10 bg-white text-wa-ink hover:bg-gray-50'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
              <div className="flex items-center gap-1.5 ml-auto">
                <span className="text-xs text-wa-muted">Custom:</span>
                <input
                  type="number"
                  min={0}
                  max={3600}
                  value={slowModeSeconds}
                  onChange={(e) => setSlowModeSeconds(Math.max(0, Math.min(3600, parseInt(e.target.value, 10) || 0)))}
                  className="w-20 rounded-lg border border-black/10 px-2 py-1.5 text-xs text-wa-ink outline-none focus:border-wa-teal"
                />
                <span className="text-xs text-wa-muted">s</span>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between rounded-xl border border-black/5 bg-gray-50 px-3 py-2.5">
            <div>
              <p className="text-sm font-medium text-wa-ink">Visible to public</p>
              <p className="text-xs text-wa-muted">Hidden threads are only visible to Admins</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={isActive}
              onClick={() => setIsActive((v) => !v)}
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ${
                isActive ? 'bg-wa-teal' : 'bg-gray-300'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition duration-200 ${
                  isActive ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          {error && <p className="text-xs font-medium text-red-600">{error}</p>}
        </div>

        <div className="mt-5 flex justify-end gap-2 border-t border-black/5 pt-4">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="rounded-lg border border-black/10 px-4 py-2 text-sm font-medium text-wa-muted hover:bg-gray-50 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving || !title.trim()}
            className="rounded-lg bg-wa-teal px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            {saving ? 'Saving…' : isEdit ? 'Save changes' : 'Create thread'}
          </button>
        </div>
      </form>
    </div>
  )
}

export default function AdminGroupsTab() {
  const { user } = useAuth()
  const { countsByThreadId, totalLive } = useLiveGroupViewers(true)
  const [subTab, setSubTab] = useState<SubTab>('threads')

  // Threads state
  const [threads, setThreads] = useState<GroupThread[]>([])
  const [threadsLoading, setThreadsLoading] = useState(true)
  const [threadActionError, setThreadActionError] = useState<string | null>(null)
  const [copiedSlug, setCopiedSlug] = useState<string | null>(null)
  const [showThreadModal, setShowThreadModal] = useState(false)
  const [editingThread, setEditingThread] = useState<GroupThread | null>(null)

  // Members & Admin Chat Identity state
  const [members, setMembers] = useState<CommunityProfile[]>([])
  const [membersLoading, setMembersLoading] = useState(true)
  const [memberSearch, setMemberSearch] = useState('')
  const [memberFilter, setMemberFilter] = useState<MemberFilter>('all')
  const [memberActionError, setMemberActionError] = useState<string | null>(null)

  // Admin own profile edit state
  const [editingAdminProfile, setEditingAdminProfile] = useState(false)
  const [adminNickDraft, setAdminNickDraft] = useState('')
  const [adminColorDraft, setAdminColorDraft] = useState(AVATAR_COLORS[0])
  const [adminProfileSaving, setAdminProfileSaving] = useState(false)
  const [adminProfileError, setAdminProfileError] = useState<string | null>(null)

  // Inline member nickname editing
  const [editingMemberId, setEditingMemberId] = useState<string | null>(null)
  const [memberNickDraft, setMemberNickDraft] = useState('')
  const [memberNickSaving, setMemberNickSaving] = useState(false)

  const loadThreads = useCallback(async () => {
    const { data } = await supabase
      .from('group_threads')
      .select(THREAD_SELECT)
      .order('is_pinned', { ascending: false })
      .order('created_at', { ascending: false })

    setThreads((data as GroupThread[]) ?? [])
    setThreadsLoading(false)
  }, [])

  const loadMembers = useCallback(async () => {
    const { data } = await supabase
      .from('community_profiles')
      .select(PROFILE_SELECT)
      .order('created_at', { ascending: false })

    setMembers((data as CommunityProfile[]) ?? [])
    setMembersLoading(false)
  }, [])

  useEffect(() => {
    loadThreads()
    loadMembers()

    const channel = supabase
      .channel('admin-groups')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'group_threads' }, loadThreads)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'community_profiles' }, loadMembers)
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [loadThreads, loadMembers])

  const adminProfile = user?.id ? members.find((m) => m.user_id === user.id) ?? null : null

  // ---- Thread actions ----

  async function updateThreadFields(id: string, patch: Partial<GroupThread>) {
    setThreadActionError(null)
    const { error } = await supabase.from('group_threads').update(patch).eq('id', id)
    if (error) {
      setThreadActionError(error.message)
      return
    }
    loadThreads()
  }

  function toggleThreadLock(t: GroupThread) {
    return updateThreadFields(t.id, { is_locked: !t.is_locked })
  }

  function toggleThreadPin(t: GroupThread) {
    return updateThreadFields(t.id, {
      is_pinned: !t.is_pinned,
      pinned_at: !t.is_pinned ? new Date().toISOString() : null,
    })
  }

  function toggleThreadActive(t: GroupThread) {
    return updateThreadFields(t.id, { is_active: !t.is_active })
  }

  async function deleteThread(t: GroupThread) {
    const confirmed = confirm(
      `Delete "${t.title}" and ALL ${t.message_count} message(s) inside it? This permanently deletes the entire discussion and cannot be undone.`
    )
    if (!confirmed) return
    setThreadActionError(null)
    const { error } = await supabase.from('group_threads').delete().eq('id', t.id)
    if (error) {
      setThreadActionError(error.message)
      return
    }
    loadThreads()
  }

  async function copyShareLink(slug: string) {
    try {
      await navigator.clipboard?.writeText(`${publicBaseUrl}/g/${slug}`)
      setCopiedSlug(slug)
      setTimeout(() => setCopiedSlug(null), 1500)
    } catch {
      // Ignore clipboard permissions errors
    }
  }

  // ---- Admin own chat profile save ----

  function startEditAdminProfile() {
    setAdminNickDraft(adminProfile?.nickname ?? 'Urdu Novel Bank')
    setAdminColorDraft(adminProfile?.avatar_color ?? AVATAR_COLORS[0])
    setAdminProfileError(null)
    setEditingAdminProfile(true)
  }

  async function saveAdminProfile(e: React.FormEvent) {
    e.preventDefault()
    if (!user?.id || adminProfileSaving) return
    const clean = adminNickDraft.trim()
    if (clean.length < 2 || clean.length > 24) {
      setAdminProfileError('Nickname must be between 2 and 24 characters.')
      return
    }

    setAdminProfileSaving(true)
    setAdminProfileError(null)

    const { error } = adminProfile
      ? await supabase
          .from('community_profiles')
          .update({ nickname: clean, avatar_color: adminColorDraft })
          .eq('user_id', user.id)
      : await supabase
          .from('community_profiles')
          .insert({ user_id: user.id, nickname: clean, avatar_color: adminColorDraft })

    setAdminProfileSaving(false)
    if (error) {
      setAdminProfileError(mapProfileSaveError(error))
      return
    }

    setEditingAdminProfile(false)
    loadMembers()
  }

  // ---- Member moderation actions ----

  async function updateMemberFields(
    targetUserId: string,
    patch: Partial<Pick<CommunityProfile, 'muted_until' | 'is_banned'>>
  ) {
    if (targetUserId === user?.id) return
    setMemberActionError(null)
    const { error } = await supabase
      .from('community_profiles')
      .update(patch)
      .eq('user_id', targetUserId)
    if (error) {
      setMemberActionError(error.message)
      return
    }
    loadMembers()
  }

  function muteMember(m: CommunityProfile, minutes: number) {
    return updateMemberFields(m.user_id, {
      muted_until: new Date(Date.now() + minutes * 60_000).toISOString(),
    })
  }

  function unmuteMember(m: CommunityProfile) {
    return updateMemberFields(m.user_id, { muted_until: null })
  }

  function toggleBanMember(m: CommunityProfile) {
    if (!m.is_banned) {
      const ok = confirm(
        `Ban "${m.nickname}"? They will no longer be able to post or delete messages in any group thread.`
      )
      if (!ok) return
    }
    return updateMemberFields(m.user_id, { is_banned: !m.is_banned })
  }

  async function saveMemberNickname(m: CommunityProfile) {
    const clean = memberNickDraft.trim()
    if (clean.length < 2 || clean.length > 24) {
      setMemberActionError('Nickname must be between 2 and 24 characters.')
      return
    }
    setMemberNickSaving(true)
    setMemberActionError(null)
    const { error } = await supabase
      .from('community_profiles')
      .update({ nickname: clean })
      .eq('user_id', m.user_id)
    setMemberNickSaving(false)
    if (error) {
      setMemberActionError(mapProfileSaveError(error))
      return
    }
    setEditingMemberId(null)
    loadMembers()
  }

  const mutedCount = members.filter(isCurrentlyMuted).length
  const bannedCount = members.filter((m) => m.is_banned).length
  const filteredMembers = members.filter((m) => {
    if (memberFilter === 'muted' && !isCurrentlyMuted(m)) return false
    if (memberFilter === 'banned' && !m.is_banned) return false
    if (memberSearch.trim()) {
      return m.nickname.toLowerCase().includes(memberSearch.trim().toLowerCase())
    }
    return true
  })

  return (
    <div className="space-y-5">
      {/* Compact top sub-switcher + Admin Chat Profile indicator */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white p-3 shadow-sm">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSubTab('threads')}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              subTab === 'threads'
                ? 'bg-wa-teal text-white shadow-sm'
                : 'text-wa-muted hover:bg-gray-100 hover:text-wa-ink'
            }`}
          >
            Threads ({threads.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('members')}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              subTab === 'members'
                ? 'bg-wa-teal text-white shadow-sm'
                : 'text-wa-muted hover:bg-gray-100 hover:text-wa-ink'
            }`}
          >
            Members & Moderation ({members.length})
          </button>
        </div>

        {/* Compact Admin Chat Profile shortcut */}
        <button
          type="button"
          onClick={() => {
            setSubTab('members')
            startEditAdminProfile()
          }}
          className="flex items-center gap-2 rounded-full border border-black/10 bg-gray-50 px-3 py-1 text-xs hover:bg-gray-100 transition"
          title="Edit your Admin Chat Profile"
        >
          <span
            className="h-2.5 w-2.5 rounded-full"
            style={{ backgroundColor: adminProfile?.avatar_color || AVATAR_COLORS[0] }}
          />
          <span className="font-medium text-wa-ink">
            {adminProfile ? adminProfile.nickname : 'Set Admin Chat Profile'}
          </span>
          <span className="text-[10px] font-semibold text-wa-teal">Edit</span>
        </button>
      </div>

      {/* ================================================================== */}
      {/* SUB-SECTION A: THREADS MANAGEMENT                                  */}
      {/* ================================================================== */}
      {subTab === 'threads' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-wa-ink">Group Discussion Threads</h2>
              <p className="text-xs text-wa-muted">Create, lock, pin, or moderate community chat rooms.</p>
            </div>
            <div className="flex items-center gap-2">
              {totalLive > 0 && (
                <div
                  className="inline-flex items-center gap-1.5 rounded-full bg-green-50 px-3 py-1 text-xs font-medium text-green-700 border border-green-200 shadow-sm"
                  title={`${totalLive} reading now across all groups`}
                >
                  <span className="relative flex h-2 w-2">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75"></span>
                    <span className="relative inline-flex rounded-full h-2 w-2 bg-green-500"></span>
                  </span>
                  <span>{totalLive} reading now</span>
                </div>
              )}
              <button
                type="button"
                onClick={() => {
                  setEditingThread(null)
                  setShowThreadModal(true)
                }}
                className="rounded-lg bg-wa-teal px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-teal-700"
              >
                + New Thread
              </button>
            </div>
          </div>

          {threadActionError && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
              <span>{threadActionError}</span>
              <button type="button" onClick={() => setThreadActionError(null)} className="font-bold px-1">
                ×
              </button>
            </div>
          )}

          {threadsLoading && <p className="text-sm text-wa-muted">Loading threads…</p>}
          {!threadsLoading && threads.length === 0 && (
            <div className="rounded-xl bg-white p-6 text-center shadow-sm">
              <p className="text-sm font-medium text-wa-ink">No group threads yet</p>
              <p className="mt-1 text-xs text-wa-muted">Create your first group thread above to open discussions.</p>
            </div>
          )}

          <ul className="space-y-3">
            {threads.map((t) => (
              <li key={t.id} className="rounded-xl bg-white p-4 shadow-sm">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="flex min-w-0 items-start gap-3">
                    <div className="flex h-10 w-10 flex-none items-center justify-center rounded-full bg-wa-header text-lg text-white">
                      {t.icon_emoji || '💬'}
                    </div>
                    <div className="min-w-0">
                      <h3
                        dir="auto"
                        style={{ unicodeBidi: 'plaintext' }}
                        className={`text-sm font-semibold text-wa-ink ${isUrdu(t.title) ? 'urdu-text' : ''} ${
                          isRtlFirst(t.title) ? 'text-right' : 'text-left'
                        }`}
                      >
                        {t.title}
                      </h3>
                      <p className="mt-0.5 text-[11px] text-wa-muted">
                        {t.message_count} message{t.message_count === 1 ? '' : 's'} · /g/{t.slug} ·{' '}
                        {t.last_message_at
                          ? `Last activity ${formatSimpleDate(t.last_message_at)}`
                          : `Created ${formatSimpleDate(t.created_at)}`}
                      </p>
                      {t.description && (
                        <p
                          dir="auto"
                          style={{ unicodeBidi: 'plaintext' }}
                          className="mt-1 line-clamp-2 text-xs text-wa-muted"
                        >
                          {t.description}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Status badges */}
                  <div className="flex flex-wrap items-center gap-1.5 sm:shrink-0">
                    {t.is_pinned && (
                      <span className="rounded-full bg-wa-teal/10 px-2 py-0.5 text-[10px] font-semibold text-wa-teal">
                        Pinned
                      </span>
                    )}
                    {t.is_locked && (
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                        Locked
                      </span>
                    )}
                    {t.slow_mode_seconds > 0 && (
                      <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-medium text-blue-700 border border-blue-200">
                        Slow-mode {t.slow_mode_seconds}s
                      </span>
                    )}
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        t.is_active ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500'
                      }`}
                    >
                      {t.is_active ? 'Active' : 'Hidden'}
                    </span>
                    {(countsByThreadId[t.id] ?? 0) > 0 && (
                      <span
                        className="inline-flex items-center gap-1 rounded-full bg-green-50 px-2 py-0.5 text-[10px] font-medium text-green-700 border border-green-200"
                        title={`${countsByThreadId[t.id]} reading now`}
                      >
                        <span className="relative flex h-1.5 w-1.5">
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75"></span>
                          <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-green-500"></span>
                        </span>
                        👁️ {countsByThreadId[t.id]}
                      </span>
                    )}
                  </div>
                </div>

                {/* Quick Action Bar */}
                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-black/5 pt-3">
                  <Link
                    to={`/g/${t.slug}`}
                    className="rounded-lg bg-wa-teal px-2.5 py-1 text-xs font-medium text-white shadow-sm hover:bg-teal-700"
                  >
                    Open Chat
                  </Link>
                  <button
                    type="button"
                    onClick={() => copyShareLink(t.slug)}
                    className="rounded-lg border border-black/10 px-2.5 py-1 text-xs font-medium text-wa-ink hover:bg-gray-50"
                  >
                    {copiedSlug === t.slug ? 'Copied!' : 'Copy link'}
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleThreadLock(t)}
                    className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${
                      t.is_locked
                        ? 'border-amber-300 bg-amber-50 text-amber-800'
                        : 'border-black/10 text-wa-ink hover:bg-gray-50'
                    }`}
                  >
                    {t.is_locked ? 'Unlock' : 'Lock'}
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleThreadPin(t)}
                    className={`flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium ${
                      t.is_pinned
                        ? 'border-wa-teal bg-wa-teal/10 text-wa-teal'
                        : 'border-black/10 text-wa-ink hover:bg-gray-50'
                    }`}
                  >
                    {t.is_pinned ? 'Unpin' : 'Pin'}
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleThreadActive(t)}
                    className="rounded-lg border border-black/10 px-2.5 py-1 text-xs font-medium text-wa-ink hover:bg-gray-50"
                  >
                    {t.is_active ? 'Hide' : 'Show'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingThread(t)
                      setShowThreadModal(true)
                    }}
                    className="rounded-lg border border-black/10 px-2.5 py-1 text-xs font-medium text-wa-ink hover:bg-gray-50"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteThread(t)}
                    className="ml-auto rounded-lg border border-red-200 px-2.5 py-1 text-xs font-medium text-red-600 hover:bg-red-50"
                  >
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* ================================================================== */}
      {/* SUB-SECTION B: MEMBERS & MODERATION                                */}
      {/* ================================================================== */}
      {subTab === 'members' && (
        <div className="space-y-5">
          {/* Admin Chat Identity Card */}
          <div className="rounded-xl bg-white p-4 shadow-sm border border-wa-teal/20">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <span
                  className="flex h-10 w-10 flex-none items-center justify-center rounded-full text-sm font-bold text-white shadow-sm"
                  style={{ backgroundColor: adminProfile?.avatar_color || AVATAR_COLORS[0] }}
                >
                  {(adminProfile?.nickname?.charAt(0) || 'A').toUpperCase()}
                </span>
                <div>
                  <div className="flex items-center gap-1.5">
                    <h3 className="text-sm font-semibold text-wa-ink">
                      {adminProfile ? adminProfile.nickname : 'Admin Chat Identity'}
                    </h3>
                    <span className="rounded-full bg-wa-teal px-1.5 py-[1px] text-[9.5px] font-semibold text-white">
                      Admin
                    </span>
                  </div>
                  <p className="text-xs text-wa-muted">
                    {adminProfile
                      ? 'Your official display name & badge color inside group chats.'
                      : 'Create your community profile so you can post in group threads.'}
                  </p>
                </div>
              </div>

              {!editingAdminProfile && (
                <button
                  type="button"
                  onClick={startEditAdminProfile}
                  className="rounded-lg border border-black/10 px-3 py-1.5 text-xs font-semibold text-wa-ink hover:bg-gray-50"
                >
                  {adminProfile ? 'Edit Profile' : 'Create Profile'}
                </button>
              )}
            </div>

            {editingAdminProfile && (
              <form onSubmit={saveAdminProfile} className="mt-4 space-y-3 border-t border-black/5 pt-3">
                <div>
                  <label className="block text-xs font-medium text-wa-muted">Admin Nickname (2–24 chars)</label>
                  <input
                    type="text"
                    value={adminNickDraft}
                    onChange={(e) => setAdminNickDraft(e.target.value)}
                    maxLength={24}
                    required
                    className="mt-1 w-full rounded-lg border border-black/10 px-3 py-2 text-sm outline-none focus:border-wa-teal"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-wa-muted">Badge Color</label>
                  <div className="mt-1.5 flex flex-wrap gap-2">
                    {AVATAR_COLORS.map((color) => (
                      <button
                        key={color}
                        type="button"
                        onClick={() => setAdminColorDraft(color)}
                        className={`h-7 w-7 rounded-full transition-transform ${
                          adminColorDraft === color ? 'scale-110 ring-2 ring-offset-2 ring-wa-ink' : 'opacity-80 hover:opacity-100'
                        }`}
                        style={{ backgroundColor: color }}
                      />
                    ))}
                  </div>
                </div>
                {adminProfileError && <p className="text-xs font-medium text-red-600">{adminProfileError}</p>}
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingAdminProfile(false)}
                    disabled={adminProfileSaving}
                    className="rounded-lg border border-black/10 px-3 py-1.5 text-xs font-medium text-wa-muted"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={adminProfileSaving}
                    className="rounded-lg bg-wa-teal px-3.5 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                  >
                    {adminProfileSaving ? 'Saving…' : 'Save Profile'}
                  </button>
                </div>
              </form>
            )}
          </div>

          {/* Search & Filter Chips */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <input
              type="search"
              value={memberSearch}
              onChange={(e) => setMemberSearch(e.target.value)}
              placeholder="Search members by nickname…"
              className="w-full sm:max-w-xs rounded-lg border border-black/10 bg-white px-3 py-2 text-sm outline-none focus:border-wa-teal"
            />
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: `All (${members.length})` },
                  { id: 'muted', label: `Muted (${mutedCount})` },
                  { id: 'banned', label: `Banned (${bannedCount})` },
                ] as const
              ).map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setMemberFilter(chip.id)}
                  className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                    memberFilter === chip.id
                      ? 'bg-wa-teal text-white shadow-sm'
                      : 'bg-white text-wa-muted border border-black/10 hover:text-wa-ink'
                  }`}
                >
                  {chip.label}
                </button>
              ))}
            </div>
          </div>

          {memberActionError && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
              <span>{memberActionError}</span>
              <button type="button" onClick={() => setMemberActionError(null)} className="font-bold px-1">
                ×
              </button>
            </div>
          )}

          {membersLoading && <p className="text-sm text-wa-muted">Loading members…</p>}
          {!membersLoading && filteredMembers.length === 0 && (
            <div className="rounded-xl bg-white p-6 text-center shadow-sm">
              <p className="text-sm text-wa-muted">No matching members found.</p>
            </div>
          )}

          <ul className="space-y-2.5">
            {filteredMembers.map((m) => {
              const isSelfAdmin = Boolean(user?.id && m.user_id === user.id)
              const muted = isCurrentlyMuted(m)
              const isEditingThisNick = editingMemberId === m.user_id

              return (
                <li key={m.user_id} className="rounded-xl bg-white p-3.5 shadow-sm">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex min-w-0 items-center gap-3">
                      <span
                        className="flex h-9 w-9 flex-none items-center justify-center rounded-full text-xs font-bold text-white"
                        style={{ backgroundColor: m.avatar_color || '#128C7E' }}
                      >
                        {(m.nickname.charAt(0) || '?').toUpperCase()}
                      </span>
                      <div className="min-w-0 flex-1">
                        {isEditingThisNick ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <input
                              type="text"
                              value={memberNickDraft}
                              onChange={(e) => setMemberNickDraft(e.target.value)}
                              maxLength={24}
                              autoFocus
                              className="w-44 rounded border border-black/15 px-2 py-1 text-xs outline-none focus:border-wa-teal"
                            />
                            <button
                              type="button"
                              disabled={memberNickSaving}
                              onClick={() => saveMemberNickname(m)}
                              className="rounded bg-wa-teal px-2 py-1 text-[11px] font-semibold text-white disabled:opacity-50"
                            >
                              {memberNickSaving ? '…' : 'Save'}
                            </button>
                            <button
                              type="button"
                              disabled={memberNickSaving}
                              onClick={() => setEditingMemberId(null)}
                              className="rounded border border-black/10 px-2 py-1 text-[11px] font-medium text-wa-muted"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              dir="auto"
                              style={{ unicodeBidi: 'plaintext' }}
                              className={`truncate text-sm font-semibold text-wa-ink ${
                                isUrdu(m.nickname) ? 'font-nastaliq leading-[1.8]' : ''
                              }`}
                            >
                              {m.nickname}
                            </span>
                            {isSelfAdmin && (
                              <span className="rounded-full bg-wa-teal px-1.5 py-[1px] text-[9.5px] font-semibold text-white">
                                Admin (You)
                              </span>
                            )}
                            {m.is_banned && (
                              <span className="rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-semibold text-red-700">
                                Banned
                              </span>
                            )}
                            {muted && (
                              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                                Muted until {formatMuteRemaining(m.muted_until)}
                              </span>
                            )}
                          </div>
                        )}
                        <p className="mt-0.5 text-[11px] text-wa-muted">
                          Joined {formatSimpleDate(m.created_at)}
                        </p>
                      </div>
                    </div>

                    {/* Moderation controls */}
                    <div className="flex flex-wrap items-center gap-2">
                      {!isEditingThisNick && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingMemberId(m.user_id)
                            setMemberNickDraft(m.nickname)
                            setMemberActionError(null)
                          }}
                          className="rounded-lg border border-black/10 px-2.5 py-1 text-xs font-medium text-wa-ink hover:bg-gray-50"
                        >
                          Rename
                        </button>
                      )}

                      {isSelfAdmin ? (
                        <span className="text-[11px] italic text-wa-muted">Protected Admin</span>
                      ) : (
                        <>
                          {muted ? (
                            <button
                              type="button"
                              onClick={() => unmuteMember(m)}
                              className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100"
                            >
                              Unmute
                            </button>
                          ) : (
                            <select
                              value=""
                              onChange={(e) => {
                                const mins = parseInt(e.target.value, 10)
                                if (mins > 0) muteMember(m, mins)
                              }}
                              aria-label={`Mute ${m.nickname}`}
                              className="rounded-lg border border-black/10 bg-white px-2 py-1 text-xs font-medium text-wa-ink outline-none focus:border-wa-teal"
                            >
                              <option value="">Mute…</option>
                              <option value="5">5 min</option>
                              <option value="15">15 min</option>
                              <option value="60">1 hour</option>
                              <option value="1440">24 hours</option>
                              <option value="10080">7 days</option>
                            </select>
                          )}

                          <button
                            type="button"
                            onClick={() => toggleBanMember(m)}
                            className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${
                              m.is_banned
                                ? 'border-black/10 bg-gray-50 text-wa-ink hover:bg-gray-100'
                                : 'border-red-200 text-red-600 hover:bg-red-50'
                            }`}
                          >
                            {m.is_banned ? 'Unban' : 'Ban'}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </li>
              )
            })}
          </ul>
        </div>
      )}

      {showThreadModal && (
        <ThreadFormModal
          editingThread={editingThread}
          onClose={() => {
            setShowThreadModal(false)
            setEditingThread(null)
          }}
          onSaved={loadThreads}
        />
      )}
    </div>
  )
}
