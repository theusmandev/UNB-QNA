import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { formatSimpleDate } from '../lib/date'
import { isRtlFirst, isUrdu } from '../lib/isUrdu'
import { getGroupLastSeenMap, GROUP_SEEN_EVENT, isGroupUnread } from '../lib/groupStorage'
import PoweredByBadge from './PoweredByBadge'
import type { GroupThread } from '../types'

const THREAD_SELECT =
  'id, slug, title, description, icon_emoji, is_active, is_locked, is_pinned, pinned_at, slow_mode_seconds, message_count, last_message_at, last_message_preview, created_at'

function sortGroupThreads(list: GroupThread[]): GroupThread[] {
  return [...list].sort((a, b) => {
    if (a.is_pinned !== b.is_pinned) return a.is_pinned ? -1 : 1
    if (a.is_pinned && b.is_pinned) {
      const aPin = a.pinned_at ? new Date(a.pinned_at).getTime() : 0
      const bPin = b.pinned_at ? new Date(b.pinned_at).getTime() : 0
      if (aPin !== bPin) return bPin - aPin
    }
    const aLast = a.last_message_at ? new Date(a.last_message_at).getTime() : 0
    const bLast = b.last_message_at ? new Date(b.last_message_at).getTime() : 0
    if (aLast !== bLast) return bLast - aLast
    return new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  })
}

export default function GroupsTab() {
  const navigate = useNavigate()
  const [threads, setThreads] = useState<GroupThread[]>(() => {
    try {
      const cached = localStorage.getItem('unb_cached_groups')
      if (cached) return JSON.parse(cached)
    } catch {}
    return []
  })
  const [loading, setLoading] = useState(() => {
    try {
      return !localStorage.getItem('unb_cached_groups')
    } catch {
      return true
    }
  })
  const [lastSeenMap, setLastSeenMap] = useState<Record<string, string>>(() => getGroupLastSeenMap())

  useEffect(() => {
    function refreshSeen() {
      setLastSeenMap(getGroupLastSeenMap())
    }
    window.addEventListener(GROUP_SEEN_EVENT, refreshSeen)
    window.addEventListener('storage', refreshSeen)
    return () => {
      window.removeEventListener(GROUP_SEEN_EVENT, refreshSeen)
      window.removeEventListener('storage', refreshSeen)
    }
  }, [])

  useEffect(() => {
    let active = true

    async function loadThreads() {
      const { data } = await supabase
        .from('group_threads')
        .select(THREAD_SELECT)
        .eq('is_active', true)
        .order('is_pinned', { ascending: false })
        .order('pinned_at', { ascending: false, nullsFirst: false })
        .order('last_message_at', { ascending: false, nullsFirst: false })
        .order('created_at', { ascending: false })

      if (!active) return
      const items = (data as GroupThread[]) ?? []
      setThreads(items)
      try {
        localStorage.setItem('unb_cached_groups', JSON.stringify(items))
      } catch {}
      setLoading(false)
    }

    loadThreads()

    // Subscribe ONLY to public.group_threads (never unfiltered group_messages) to protect Free Tier quota
    const channel = supabase
      .channel('public-group-threads')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'group_threads' }, (payload) => {
        setThreads((prev) => {
          let next = prev
          if (payload.eventType === 'INSERT') {
            const inserted = payload.new as GroupThread
            if (!inserted.is_active) return prev
            if (prev.some((t) => t.id === inserted.id)) return prev
            next = sortGroupThreads([inserted, ...prev])
          } else if (payload.eventType === 'UPDATE') {
            const updated = payload.new as GroupThread
            if (!updated.is_active) {
              next = prev.filter((t) => t.id !== updated.id)
            } else if (prev.some((t) => t.id === updated.id)) {
              next = sortGroupThreads(prev.map((t) => (t.id === updated.id ? updated : t)))
            } else {
              next = sortGroupThreads([updated, ...prev])
            }
          } else if (payload.eventType === 'DELETE') {
            const deletedId = (payload.old as { id?: string })?.id
            if (deletedId) {
              next = prev.filter((t) => t.id !== deletedId)
            }
          }
          try {
            localStorage.setItem('unb_cached_groups', JSON.stringify(next))
          } catch {}
          return next
        })
      })
      .subscribe()

    return () => {
      active = false
      supabase.removeChannel(channel)
    }
  }, [])

  if (loading) {
    return <div className="flex h-32 items-center justify-center text-sm text-wa-muted">Loading groups…</div>
  }

  if (threads.length === 0) {
    return (
      <div className="flex flex-1 flex-col">
        <div className="flex flex-1 flex-col items-center justify-center px-6 py-12 text-center">
          <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-wa-teal/10 text-2xl">
            💬
          </div>
          <p className="text-sm font-medium text-wa-ink">No active group discussions yet</p>
          <p className="mt-1 text-xs text-wa-muted">
            Check back soon — new community threads will appear here.
          </p>
        </div>
        <div className="mt-auto flex justify-center pt-3 pb-4">
          <PoweredByBadge />
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-1 flex-col">
      <ul className="divide-y divide-black/5 bg-white">
        {threads.map((thread) => {
          const unread = isGroupUnread(thread, lastSeenMap)
          const fallbackDesc = thread.description?.replace(/\s+/g, ' ').trim()
          const previewText = thread.last_message_preview || fallbackDesc || 'Tap to join discussion'
          const titleUrdu = isUrdu(thread.title)
          const titleRtl = isRtlFirst(thread.title)
          const previewUrdu = isUrdu(previewText)
          const previewRtl = isRtlFirst(previewText)

          return (
            <li
              key={thread.id}
              onClick={() => navigate(`/g/${thread.slug}`)}
              className="flex cursor-pointer items-center gap-3 px-4 py-3 hover:bg-gray-50 active:bg-gray-100"
            >
              <div className="flex h-12 w-12 flex-none items-center justify-center rounded-full bg-wa-header text-xl font-semibold text-white">
                {thread.icon_emoji || '💬'}
              </div>

              <div className="min-w-0 flex-1 flex items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <h3
                      dir="auto"
                      style={{ unicodeBidi: 'plaintext' }}
                      className={`truncate text-[15px] font-semibold text-wa-ink ${titleUrdu ? 'urdu-text' : ''} ${
                        titleRtl ? 'text-right' : 'text-left'
                      }`}
                    >
                      {thread.title}
                    </h3>
                    {thread.is_locked && (
                      <span
                        title="Locked thread"
                        className="flex-none text-wa-muted"
                        aria-label="Locked"
                      >
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                          <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                          <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                        </svg>
                      </span>
                    )}
                  </div>

                  <p
                    dir="auto"
                    style={{ unicodeBidi: 'plaintext' }}
                    className={`mt-0.5 truncate text-[13px] ${
                      unread ? 'font-medium text-wa-ink' : 'text-wa-muted'
                    } ${previewUrdu ? 'font-nastaliq leading-[1.9]' : ''} ${previewRtl ? 'text-right' : 'text-left'}`}
                  >
                    {previewText}
                  </p>
                </div>

                <div className="flex flex-none flex-col items-end justify-center gap-1">
                  <div className="flex items-center gap-1">
                    {thread.is_pinned && (
                      <svg
                        className="text-wa-muted"
                        width="10"
                        height="10"
                        viewBox="0 0 24 24"
                        fill="currentColor"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-label="Pinned"
                      >
                        <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
                      </svg>
                    )}
                    <span className={`text-[11px] ${unread ? 'font-semibold text-green-600' : 'text-wa-muted'}`}>
                      {formatSimpleDate(thread.last_message_at || thread.created_at)}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 h-5">
                    {thread.message_count > 0 && (
                      <span className="rounded-full bg-gray-100 px-1.5 py-0.5 text-[10px] font-medium text-wa-muted">
                        {thread.message_count}
                      </span>
                    )}
                    {unread && (
                      <span
                        className="h-2.5 w-2.5 rounded-full bg-green-500 shadow-sm"
                        aria-label="Unread messages"
                      />
                    )}
                  </div>
                </div>
              </div>
            </li>
          )
        })}
      </ul>

      <div className="mt-auto flex justify-center pt-3 pb-4">
        <PoweredByBadge />
      </div>
    </div>
  )
}
