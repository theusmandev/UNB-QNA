import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { isRtlFirst, isUrdu } from '../lib/isUrdu'
import { linkify } from '../lib/linkify'
import { formatSimpleDate } from '../lib/date'
import { markGroupSeen } from '../lib/groupStorage'
import { useCommunityProfile } from '../hooks/useCommunityProfile'
import { getGroupPresenceVisitorKey, useLiveGroupViewers } from '../hooks/useLiveGroupViewers'
import Header from '../components/Header'
import GroupMessageBubble from '../components/GroupMessageBubble'
import GroupNicknameModal from '../components/GroupNicknameModal'
import type { CommunityProfile, GroupMessage, GroupThread } from '../types'

const PAGE_SIZE = 40
const MESSAGE_SELECT = 'id, thread_id, user_id, reply_to_id, has_reply_parent, body, is_admin_post, reaction_counts, created_at'
const PROFILE_SELECT = 'user_id, nickname, avatar_color, is_banned, muted_until, created_at'

function formatSlowMode(seconds: number): string {
  if (seconds < 60) return `${seconds}s slow mode`
  const mins = Math.floor(seconds / 60)
  const rem = seconds % 60
  return rem === 0 ? `${mins}m slow mode` : `${mins}m ${rem}s slow mode`
}

function formatMuteUntil(iso: string | null): string {
  if (!iso) return ''
  try {
    const d = new Date(iso)
    return `${formatSimpleDate(iso)}, ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
  } catch {
    return ''
  }
}

function getDayKey(iso: string): string {
  try {
    return new Date(iso).toDateString()
  } catch {
    return ''
  }
}

export default function GroupThreadPage() {
  const { slug = '' } = useParams()
  const {
    user,
    isAdmin,
    authLoading,
    profile,
    profileLoading,
    isBanned,
    isMuted,
    mutedUntil,
    webViewWarning,
    setWebViewWarning,
    oauthError,
    signInWithGoogle,
    createProfile,
    updateProfile,
    refreshProfile,
    signOut,
  } = useCommunityProfile()

  const [thread, setThread] = useState<GroupThread | null | undefined>(undefined)
  const [messages, setMessages] = useState<GroupMessage[]>([])
  const messagesRef = useRef<GroupMessage[]>([])
  const [hasOlder, setHasOlder] = useState(false)
  const [loadingOlder, setLoadingOlder] = useState(false)

  useEffect(() => {
    messagesRef.current = messages
  }, [messages])

  const [profilesById, setProfilesById] = useState<Record<string, CommunityProfile>>({})
  const profilesRef = useRef<Record<string, CommunityProfile>>({})

  const [quotedParentsById, setQuotedParentsById] = useState<Record<string, GroupMessage>>({})
  const quotedParentsRef = useRef<Record<string, GroupMessage>>({})

  const [showNicknameModal, setShowNicknameModal] = useState(false)
  const [showEditProfileModal, setShowEditProfileModal] = useState(false)
  const autoOpenedNicknameRef = useRef(false)
  const [showProfileMenu, setShowProfileMenu] = useState(false)

  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)
  const [replyTo, setReplyTo] = useState<GroupMessage | null>(null)
  const [cooldownSeconds, setCooldownSeconds] = useState(0)
  const [copiedLink, setCopiedLink] = useState(false)

  const [unreadCount, setUnreadCount] = useState(0)
  const [isNearBottom, setIsNearBottom] = useState(true)
  const isNearBottomRef = useRef(true)
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null)
  const [jumpNotice, setJumpNotice] = useState<string | null>(null)

  const [myReactions, setMyReactions] = useState<Record<string, string>>({})
  const myReactionsRef = useRef<Record<string, string>>({})
  const fetchedReactionIdsRef = useRef<Set<string>>(new Set())
  const lastReactionUserIdRef = useRef<string | null>(null)
  const pendingReactionMsgsRef = useRef<Set<string>>(new Set())
  const [activeReactionPopover, setActiveReactionPopover] = useState<{
    messageId: string
    mode: 'picker' | 'breakdown'
  } | null>(null)

  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const messageRefs = useRef<Record<string, HTMLDivElement | null>>({})

  const pendingScrollRestoreRef = useRef<{ prevScrollHeight: number; prevScrollTop: number } | null>(null)
  const pendingInitialScrollRef = useRef(false)
  const pendingBottomScrollRef = useRef(false)

  const [viewportStyle, setViewportStyle] = useState<{ height: string; top: string } | undefined>(() => {
    if (typeof window === 'undefined' || !window.visualViewport) return undefined
    return {
      height: `${window.visualViewport.height}px`,
      top: `${window.visualViewport.offsetTop}px`,
    }
  })

  // Lock page shell to visualViewport so mobile virtual keyboards never push header or hide compose bar
  useEffect(() => {
    if (typeof window === 'undefined') return
    const vv = window.visualViewport

    const resetWindowScroll = () => {
      if (window.scrollY !== 0 || window.scrollX !== 0) {
        window.scrollTo(0, 0)
      }
    }

    if (!vv) {
      window.addEventListener('scroll', resetWindowScroll, { passive: true })
      return () => window.removeEventListener('scroll', resetWindowScroll)
    }

    let prevHeight = vv.height

    const syncViewport = () => {
      resetWindowScroll()
      const nextHeight = vv.height
      const nextTop = vv.offsetTop
      const heightStr = `${nextHeight}px`
      const topStr = `${nextTop}px`

      setViewportStyle((prev) =>
        prev && prev.height === heightStr && prev.top === topStr
          ? prev
          : { height: heightStr, top: topStr }
      )

      if (nextHeight < prevHeight && isNearBottomRef.current) {
        requestAnimationFrame(() => {
          const el = scrollContainerRef.current
          if (el && isNearBottomRef.current) {
            el.scrollTop = el.scrollHeight
          }
        })
      }
      prevHeight = nextHeight
    }

    syncViewport()
    vv.addEventListener('resize', syncViewport)
    vv.addEventListener('scroll', syncViewport)
    window.addEventListener('scroll', resetWindowScroll, { passive: true })

    return () => {
      vv.removeEventListener('resize', syncViewport)
      vv.removeEventListener('scroll', syncViewport)
      window.removeEventListener('scroll', resetWindowScroll)
    }
  }, [])

  // Keep user's own profile in cache so their own messages show nickname immediately
  useEffect(() => {
    if (profile) {
      profilesRef.current = { ...profilesRef.current, [profile.user_id]: profile }
      setProfilesById((prev) => ({ ...prev, [profile.user_id]: profile }))
    }
  }, [profile])

  // Auto-open display name modal right after Google OAuth sign-in if user has no profile yet
  useEffect(() => {
    if (!authLoading && user && !profileLoading && !profile && !autoOpenedNicknameRef.current) {
      autoOpenedNicknameRef.current = true
      setShowNicknameModal(true)
    }
    if (!user) {
      autoOpenedNicknameRef.current = false
      setShowNicknameModal(false)
      setShowEditProfileModal(false)
    }
  }, [authLoading, user, profileLoading, profile])

  // Guard Android/browser Back button after returning from external Google OAuth redirect
  useEffect(() => {
    if (authLoading) return

    let hasPendingReturn = false
    try {
      hasPendingReturn = Boolean(sessionStorage.getItem('unb_oauth_return_to'))
    } catch {
      return
    }
    if (!hasPendingReturn) return

    let disposed = false
    let pollTimer: ReturnType<typeof setTimeout> | null = null
    let listenersAttached = false

    const isCallbackUrlPending = () =>
      window.location.search.includes('code=') || window.location.hash.includes('access_token=')

    const handleFirstUserGesture = () => {
      if (listenersAttached) {
        window.removeEventListener('pointerdown', handleFirstUserGesture, true)
        window.removeEventListener('keydown', handleFirstUserGesture, true)
        listenersAttached = false
      }

      if (isCallbackUrlPending()) return

      let returnTo = '/?tab=groups'
      try {
        const stored = sessionStorage.getItem('unb_oauth_return_to')
        if (!stored) return
        returnTo = stored || '/?tab=groups'
        sessionStorage.removeItem('unb_oauth_return_to')
      } catch {
        return
      }

      if (window.history.state?.unbOAuthGuarded === true) return

      const currentUrl = window.location.pathname + window.location.search + window.location.hash
      const baseIdx = typeof window.history.state?.idx === 'number' ? window.history.state.idx : 0
      const stamp = Date.now()

      window.history.replaceState({ usr: null, key: `unb-home-${stamp}`, idx: baseIdx }, '', returnTo)
      window.history.pushState(
        { usr: null, key: `unb-thread-${stamp}`, idx: baseIdx + 1, unbOAuthGuarded: true },
        '',
        currentUrl
      )
    }

    const attachWhenReady = (attemptsLeft: number) => {
      if (disposed) return
      if (isCallbackUrlPending()) {
        if (attemptsLeft > 0) {
          pollTimer = setTimeout(() => attachWhenReady(attemptsLeft - 1), 50)
        }
        return
      }
      if (!listenersAttached) {
        listenersAttached = true
        window.addEventListener('pointerdown', handleFirstUserGesture, { capture: true, once: true })
        window.addEventListener('keydown', handleFirstUserGesture, { capture: true, once: true })
      }
    }

    attachWhenReady(40)

    return () => {
      disposed = true
      if (pollTimer) clearTimeout(pollTimer)
      if (listenersAttached) {
        window.removeEventListener('pointerdown', handleFirstUserGesture, true)
        window.removeEventListener('keydown', handleFirstUserGesture, true)
        listenersAttached = false
      }
    }
  }, [authLoading, user?.id])

  // Slow-mode countdown ticker
  useEffect(() => {
    if (cooldownSeconds <= 0) return
    const timer = setInterval(() => {
      setCooldownSeconds((s) => (s <= 1 ? 0 : s - 1))
    }, 1000)
    return () => clearInterval(timer)
  }, [cooldownSeconds])

  // Close open reaction picker or breakdown popover on outside tap/click or Escape
  useEffect(() => {
    if (!activeReactionPopover) return

    function handlePointerDown(e: PointerEvent) {
      const target = e.target as HTMLElement | null
      if (
        target?.closest('[data-reaction-picker]') ||
        target?.closest('[data-reaction-breakdown]') ||
        target?.closest('[data-reaction-trigger]')
      ) {
        return
      }
      setActiveReactionPopover(null)
    }

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setActiveReactionPopover(null)
      }
    }

    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [activeReactionPopover])

  const fetchMyReactions = useCallback(async (userId: string, messageIds: string[]) => {
    const uniqueIds = Array.from(new Set(messageIds.filter(Boolean)))
    if (!userId || uniqueIds.length === 0) return

    const { data, error } = await supabase
      .from('group_message_reactions')
      .select('message_id, emoji')
      .eq('user_id', userId)
      .in('message_id', uniqueIds)

    if (error || !data) {
      for (const id of uniqueIds) {
        fetchedReactionIdsRef.current.delete(id)
      }
      return
    }

    if (lastReactionUserIdRef.current !== userId) return
    setMyReactions((prev) => {
      const next = { ...prev }
      for (const row of data as { message_id: string; emoji: string }[]) {
        next[row.message_id] = row.emoji
      }
      myReactionsRef.current = next
      return next
    })
  }, [])

  // Batch-fetch current user's reactions for loaded messages & clear on sign-out
  useEffect(() => {
    const uid = user?.id ?? null
    if (!uid) {
      lastReactionUserIdRef.current = null
      fetchedReactionIdsRef.current.clear()
      myReactionsRef.current = {}
      setMyReactions({})
      setActiveReactionPopover((curr) => (curr?.mode === 'picker' ? null : curr))
      return
    }

    if (lastReactionUserIdRef.current !== uid) {
      lastReactionUserIdRef.current = uid
      fetchedReactionIdsRef.current.clear()
      myReactionsRef.current = {}
      setMyReactions({})
    }

    const missingIds = messages
      .map((m) => m.id)
      .filter((id) => !fetchedReactionIdsRef.current.has(id))

    if (missingIds.length === 0) return
    for (const id of missingIds) {
      fetchedReactionIdsRef.current.add(id)
    }
    fetchMyReactions(uid, missingIds)
  }, [user?.id, messages, fetchMyReactions])

  const ensureProfiles = useCallback(async (userIds: string[]) => {
    const missing = Array.from(new Set(userIds.filter((id) => id && !profilesRef.current[id])))
    if (missing.length === 0) return

    const { data } = await supabase
      .from('community_profiles')
      .select(PROFILE_SELECT)
      .in('user_id', missing)

    if (!data || data.length === 0) return
    const nextMap = { ...profilesRef.current }
    for (const p of data as CommunityProfile[]) {
      nextMap[p.user_id] = p
    }
    profilesRef.current = nextMap
    setProfilesById(nextMap)
  }, [])

  const ensureMissingQuotedParents = useCallback(
    async (msgs: GroupMessage[], existingPool: GroupMessage[]) => {
      const loadedIds = new Set(existingPool.map((m) => m.id))
      const missingParentIds = Array.from(
        new Set(
          msgs
            .map((m) => m.reply_to_id)
            .filter((id): id is string => Boolean(id))
            .filter((id) => !loadedIds.has(id) && !quotedParentsRef.current[id])
        )
      )
      if (missingParentIds.length === 0) return

      const { data } = await supabase
        .from('group_messages')
        .select(MESSAGE_SELECT)
        .in('id', missingParentIds)

      if (!data || data.length === 0) return
      const fetched = data as GroupMessage[]
      const nextParents = { ...quotedParentsRef.current }
      for (const p of fetched) {
        nextParents[p.id] = p
      }
      quotedParentsRef.current = nextParents
      setQuotedParentsById(nextParents)
      await ensureProfiles(fetched.map((p) => p.user_id))
    },
    [ensureProfiles]
  )

  // Load thread + latest 40 messages
  useEffect(() => {
    let active = true
    setThread(undefined)
    setMessages([])
    setHasOlder(false)
    setUnreadCount(0)
    setReplyTo(null)
    setSendError(null)
    setActiveReactionPopover(null)
    fetchedReactionIdsRef.current.clear()
    myReactionsRef.current = {}
    setMyReactions({})
    quotedParentsRef.current = {}
    setQuotedParentsById({})

    async function loadInitial() {
      const { data: threadRow, error: threadErr } = await supabase
        .from('group_threads')
        .select(
          'id, slug, title, description, icon_emoji, is_active, is_locked, is_pinned, pinned_at, slow_mode_seconds, message_count, last_message_at, last_message_preview, created_at'
        )
        .eq('slug', slug)
        .maybeSingle()

      if (!active) return
      if (threadErr || !threadRow) {
        setThread(null)
        return
      }

      const loadedThread = threadRow as GroupThread
      setThread(loadedThread)

      const { data: msgRows } = await supabase
        .from('group_messages')
        .select(MESSAGE_SELECT)
        .eq('thread_id', loadedThread.id)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(PAGE_SIZE + 1)

      if (!active) return
      const rows = (msgRows as GroupMessage[]) ?? []
      const more = rows.length > PAGE_SIZE
      const pageDesc = more ? rows.slice(0, PAGE_SIZE) : rows
      const chrono = [...pageDesc].reverse()

      setHasOlder(more)
      pendingInitialScrollRef.current = true
      setMessages(chrono)

      const latest = chrono[chrono.length - 1]
      markGroupSeen(loadedThread.slug, latest?.created_at || loadedThread.last_message_at)

      await Promise.all([
        ensureProfiles(chrono.map((m) => m.user_id)),
        ensureMissingQuotedParents(chrono, chrono),
      ])
    }

    loadInitial()

    return () => {
      active = false
    }
  }, [slug, ensureProfiles, ensureMissingQuotedParents])

  // Thread-scoped Realtime subscriptions (messages INSERT/DELETE + thread settings UPDATE)
  useEffect(() => {
    if (!thread?.id) return
    const threadId = thread.id
    const threadSlug = thread.slug

    const channel = supabase
      .channel(`group-thread-${threadId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'group_messages',
          filter: `thread_id=eq.${threadId}`,
        },
        async (payload) => {
          const incoming = payload.new as GroupMessage
          let didAppend = false

          setMessages((prev) => {
            if (prev.some((m) => m.id === incoming.id)) return prev
            didAppend = true
            return [...prev, incoming]
          })

          if (!didAppend) return

          if (Object.keys(incoming.reaction_counts ?? {}).length === 0) {
            fetchedReactionIdsRef.current.add(incoming.id)
          }

          markGroupSeen(threadSlug, incoming.created_at)

          if (isNearBottomRef.current || incoming.user_id === user?.id) {
            pendingBottomScrollRef.current = true
            setUnreadCount(0)
          } else {
            setUnreadCount((c) => c + 1)
          }

          await ensureProfiles([incoming.user_id])
          if (incoming.reply_to_id) {
            await ensureMissingQuotedParents([incoming], [...messagesRef.current, incoming])
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'group_messages',
          filter: `thread_id=eq.${threadId}`,
        },
        (payload) => {
          const updated = payload.new as Partial<GroupMessage> | null
          if (!updated?.id) return

          setMessages((prev) =>
            prev.map((m) =>
              m.id === updated.id
                ? { ...m, reaction_counts: updated.reaction_counts ?? {} }
                : m
            )
          )
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'DELETE',
          schema: 'public',
          table: 'group_messages',
          filter: `thread_id=eq.${threadId}`,
        },
        (payload) => {
          const deletedId = (payload.old as { id?: string })?.id
          if (!deletedId) return

          setMessages((prev) =>
            prev
              .filter((m) => m.id !== deletedId)
              .map((m) => (m.reply_to_id === deletedId ? { ...m, reply_to_id: null } : m))
          )

          if (myReactionsRef.current[deletedId]) {
            const nextMy = { ...myReactionsRef.current }
            delete nextMy[deletedId]
            myReactionsRef.current = nextMy
            setMyReactions(nextMy)
          }
          setActiveReactionPopover((curr) => (curr?.messageId === deletedId ? null : curr))

          if (quotedParentsRef.current[deletedId]) {
            const nextParents = { ...quotedParentsRef.current }
            delete nextParents[deletedId]
            quotedParentsRef.current = nextParents
            setQuotedParentsById(nextParents)
          }

          setReplyTo((curr) => (curr?.id === deletedId ? null : curr))
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'group_threads',
          filter: `id=eq.${threadId}`,
        },
        (payload) => {
          const updated = payload.new as GroupThread
          setThread((prev) => (prev ? { ...prev, ...updated } : updated))
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [thread?.id, thread?.slug, user?.id, ensureProfiles, ensureMissingQuotedParents])

  // Admin-only passive observer for live reader counts in the header (never calls .track())
  const { countsByThreadId } = useLiveGroupViewers(!authLoading && isAdmin && Boolean(thread?.id))
  const liveReaderCount = thread?.id ? (countsByThreadId[thread.id] ?? 0) : 0

  // Non-admin reader presence tracking on 'presence-groups' (send-only; no presence listener)
  useEffect(() => {
    if (authLoading || isAdmin || !thread?.id) return
    const threadId = thread.id

    let cancelled = false
    let activeChannel: ReturnType<typeof supabase.channel> | null = null
    let subscribed = false

    async function setupPresence() {
      const stale = supabase
        .getChannels()
        .filter((ch) => ch.topic === 'realtime:presence-groups')
      for (const ch of stale) {
        await supabase.removeChannel(ch)
      }
      if (cancelled) return

      const channel = supabase.channel('presence-groups', {
        config: { presence: { key: getGroupPresenceVisitorKey() } },
      })
      activeChannel = channel

      channel.subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          if (cancelled) return
          subscribed = true
          try {
            await channel.track({ threadId })
          } catch {
            // Ignore transient track failures if unmounted/disconnected mid-join
          }
        }
      })
    }

    void setupPresence()

    return () => {
      cancelled = true
      if (activeChannel) {
        if (subscribed) {
          try {
            void activeChannel.untrack().catch(() => {})
          } catch {
            // Ignore if channel was not yet joined
          }
        }
        void supabase.removeChannel(activeChannel)
      }
    }
  }, [authLoading, isAdmin, thread?.id])

  // Synchronize scroll position before paint for initial load, prepended older pages, & live incoming messages
  useLayoutEffect(() => {
    const el = scrollContainerRef.current
    if (!el) return

    if (pendingScrollRestoreRef.current) {
      const { prevScrollHeight, prevScrollTop } = pendingScrollRestoreRef.current
      pendingScrollRestoreRef.current = null
      el.scrollTop = prevScrollTop + (el.scrollHeight - prevScrollHeight)
      return
    }

    if (pendingInitialScrollRef.current) {
      pendingInitialScrollRef.current = false
      el.scrollTop = el.scrollHeight
      isNearBottomRef.current = true
      setIsNearBottom(true)
      return
    }

    if (pendingBottomScrollRef.current) {
      pendingBottomScrollRef.current = false
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
    }
  }, [messages])

  function handleScroll() {
    const el = scrollContainerRef.current
    if (!el) return
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120
    isNearBottomRef.current = nearBottom
    setIsNearBottom(nearBottom)
    if (nearBottom) {
      setUnreadCount((c) => (c > 0 ? 0 : c))
    }
  }

  async function loadOlderMessages() {
    if (!thread || loadingOlder || !hasOlder || messages.length === 0) return
    const oldest = messages[0]
    const el = scrollContainerRef.current

    setLoadingOlder(true)
    const { data } = await supabase
      .from('group_messages')
      .select(MESSAGE_SELECT)
      .eq('thread_id', thread.id)
      .or(`created_at.lt.${oldest.created_at},and(created_at.eq.${oldest.created_at},id.lt.${oldest.id})`)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(PAGE_SIZE + 1)

    const rows = (data as GroupMessage[]) ?? []
    const more = rows.length > PAGE_SIZE
    const pageDesc = more ? rows.slice(0, PAGE_SIZE) : rows
    const olderChrono = [...pageDesc].reverse()

    if (el) {
      pendingScrollRestoreRef.current = {
        prevScrollHeight: el.scrollHeight,
        prevScrollTop: el.scrollTop,
      }
    }

    const existingIds = new Set(messagesRef.current.map((m) => m.id))
    const uniqueOlder = olderChrono.filter((m) => !existingIds.has(m.id))
    const combined = [...uniqueOlder, ...messagesRef.current]

    setHasOlder(more)
    setMessages(combined)
    setLoadingOlder(false)

    await Promise.all([
      ensureProfiles(uniqueOlder.map((m) => m.user_id)),
      ensureMissingQuotedParents(uniqueOlder, combined),
    ])
  }

  function handleJumpToMessage(targetId: string) {
    const el = messageRefs.current[targetId]
    if (!el) {
      setJumpNotice('Original message is older — tap "Load older messages" at the top to view it.')
      setTimeout(() => setJumpNotice(null), 2500)
      return
    }
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    setHighlightedMsgId(targetId)
    setTimeout(() => {
      setHighlightedMsgId((curr) => (curr === targetId ? null : curr))
    }, 1600)
  }

  async function handleSend() {
    if (!thread || !user || !profile || sending || cooldownSeconds > 0) return
    const trimmed = draft.trim()
    if (!trimmed) return

    setSending(true)
    setSendError(null)

    const { data, error } = await supabase
      .from('group_messages')
      .insert({
        thread_id: thread.id,
        user_id: user.id,
        body: trimmed,
        reply_to_id: replyTo?.id ?? null,
      })
      .select(MESSAGE_SELECT)
      .single()

    setSending(false)

    if (error) {
      const raw = `${error.message || ''} ${error.details || ''}`
      const slowMatch = raw.match(/SLOW_MODE:(\d+)/)
      if (slowMatch) {
        setCooldownSeconds(parseInt(slowMatch[1], 10))
        return
      }
      if (error.code === '42501' || raw.toLowerCase().includes('row-level security')) {
        await refreshProfile()
        setSendError('You cannot send a message right now (thread may be locked or your account restricted).')
        return
      }
      setSendError(error.message || 'Could not send message. Please try again.')
      return
    }

    const inserted = data as GroupMessage
    fetchedReactionIdsRef.current.add(inserted.id)
    setDraft('')
    setReplyTo(null)
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto'
    }

    pendingBottomScrollRef.current = true
    setMessages((prev) => (prev.some((m) => m.id === inserted.id) ? prev : [...prev, inserted]))
    markGroupSeen(thread.slug, inserted.created_at)

    if (!isAdmin && thread.slow_mode_seconds > 0) {
      setCooldownSeconds(thread.slow_mode_seconds)
    }
  }

  async function handleDeleteMessage(messageId: string) {
    const { error } = await supabase.from('group_messages').delete().eq('id', messageId)
    if (error) {
      setSendError('Could not delete message. Please try again.')
      return
    }

    setMessages((prev) =>
      prev
        .filter((m) => m.id !== messageId)
        .map((m) => (m.reply_to_id === messageId ? { ...m, reply_to_id: null } : m))
    )
    if (myReactionsRef.current[messageId]) {
      const nextMy = { ...myReactionsRef.current }
      delete nextMy[messageId]
      myReactionsRef.current = nextMy
      setMyReactions(nextMy)
    }
    setActiveReactionPopover((curr) => (curr?.messageId === messageId ? null : curr))
    if (quotedParentsRef.current[messageId]) {
      const nextParents = { ...quotedParentsRef.current }
      delete nextParents[messageId]
      quotedParentsRef.current = nextParents
      setQuotedParentsById(nextParents)
    }
    setReplyTo((curr) => (curr?.id === messageId ? null : curr))
  }

  async function handleToggleReaction(messageId: string, emoji: string) {
    if (!thread || !user?.id || !profile || isBanned || isMuted || (thread.is_locked && !isAdmin)) return
    if (pendingReactionMsgsRef.current.has(messageId)) return

    const prevEmoji = myReactionsRef.current[messageId]
    const isRemoving = prevEmoji === emoji

    pendingReactionMsgsRef.current.add(messageId)
    setActiveReactionPopover(null)

    const applyDelta = (
      counts: Record<string, number> | undefined,
      addEmoji?: string,
      removeEmoji?: string
    ) => {
      const next: Record<string, number> = { ...(counts ?? {}) }
      if (removeEmoji) {
        const dec = (next[removeEmoji] ?? 0) - 1
        if (dec <= 0) delete next[removeEmoji]
        else next[removeEmoji] = dec
      }
      if (addEmoji) {
        next[addEmoji] = (next[addEmoji] ?? 0) + 1
      }
      return next
    }

    const nextMy = { ...myReactionsRef.current }
    if (isRemoving) {
      delete nextMy[messageId]
    } else {
      nextMy[messageId] = emoji
    }
    myReactionsRef.current = nextMy
    setMyReactions(nextMy)

    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId
          ? { ...m, reaction_counts: applyDelta(m.reaction_counts, isRemoving ? undefined : emoji, prevEmoji) }
          : m
      )
    )

    try {
      const { error } = isRemoving
        ? await supabase
            .from('group_message_reactions')
            .delete()
            .eq('message_id', messageId)
            .eq('user_id', user.id)
        : await supabase
            .from('group_message_reactions')
            .upsert(
              { message_id: messageId, user_id: user.id, emoji },
              { onConflict: 'message_id,user_id' }
            )

      if (error) {
        const rollbackMy = { ...myReactionsRef.current }
        if (prevEmoji) rollbackMy[messageId] = prevEmoji
        else delete rollbackMy[messageId]
        myReactionsRef.current = rollbackMy
        setMyReactions(rollbackMy)

        setMessages((prev) =>
          prev.map((m) =>
            m.id === messageId
              ? { ...m, reaction_counts: applyDelta(m.reaction_counts, prevEmoji, isRemoving ? undefined : emoji) }
              : m
          )
        )

        if (error.code === '42501' || error.message?.toLowerCase().includes('row-level security')) {
          await refreshProfile()
        }
        setSendError('Could not update reaction. Please try again.')
      }
    } finally {
      pendingReactionMsgsRef.current.delete(messageId)
    }
  }

  async function updateUserModeration(
    targetUserId: string,
    patch: Partial<Pick<CommunityProfile, 'muted_until' | 'is_banned'>>
  ) {
    if (!isAdmin) return
    const { data, error } = await supabase
      .from('community_profiles')
      .update(patch)
      .eq('user_id', targetUserId)
      .select(PROFILE_SELECT)
      .single()

    if (error || !data) {
      setSendError('Could not update member moderation status.')
      return
    }

    const updated = data as CommunityProfile
    profilesRef.current = { ...profilesRef.current, [targetUserId]: updated }
    setProfilesById((prev) => ({ ...prev, [targetUserId]: updated }))
  }

  async function handleMuteUser(targetUserId: string, minutes: number) {
    const until = minutes > 0 ? new Date(Date.now() + minutes * 60_000).toISOString() : null
    await updateUserModeration(targetUserId, { muted_until: until })
  }

  async function handleBanUser(targetUserId: string, shouldBan = true) {
    await updateUserModeration(targetUserId, { is_banned: shouldBan })
  }

  function handleDraftChange(e: React.ChangeEvent<HTMLTextAreaElement>) {
    setDraft(e.target.value)
    if (sendError) setSendError(null)
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto'
      textareaRef.current.style.height = `${textareaRef.current.scrollHeight}px`
    }
  }

  async function handleCopyLink() {
    try {
      await navigator.clipboard?.writeText(window.location.href)
      setCopiedLink(true)
      setTimeout(() => setCopiedLink(false), 1800)
    } catch {
      // Clipboard may be restricted inside some in-app WebViews
    }
  }

  if (thread === undefined) {
    return (
      <div
        className="fixed inset-0 flex items-center justify-center overflow-hidden bg-wa-bg text-sm text-wa-muted"
        style={viewportStyle}
      >
        Loading discussion…
      </div>
    )
  }

  if (thread === null) {
    return (
      <div
        className="fixed inset-0 flex flex-col items-center justify-center gap-4 overflow-hidden bg-wa-bg px-6 text-center"
        style={viewportStyle}
      >
        <div>
          <p className="mb-1 text-lg font-semibold text-wa-ink">Group thread not available</p>
          <p className="text-sm text-wa-muted">This discussion may have been closed or removed.</p>
        </div>
        <Link
          to="/?tab=groups"
          className="mt-1 inline-flex items-center justify-center rounded-full bg-wa-teal px-6 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-teal-700"
        >
          Back to Groups
        </Link>
      </div>
    )
  }

  const canParticipate = Boolean(
    user && profile && !isBanned && !isMuted && (!thread.is_locked || isAdmin)
  )
  const messagesById = new Map(messages.map((m) => [m.id, m]))
  const showScrollFab = !isNearBottom || unreadCount > 0

  const headerSubtitleParts = [
    `${thread.message_count} message${thread.message_count === 1 ? '' : 's'}`,
  ]
  if (thread.is_locked) headerSubtitleParts.push('Locked')
  if (thread.slow_mode_seconds > 0) headerSubtitleParts.push(formatSlowMode(thread.slow_mode_seconds))
  const headerSubtitle = headerSubtitleParts.join(' · ')
  const headerSubtitleNode =
    isAdmin && liveReaderCount > 0 ? (
      <span
        className="flex items-center gap-1.5 min-w-0"
        title={`${liveReaderCount} reading now (admin only)`}
      >
        <span className="truncate">{headerSubtitle}</span>
        <span aria-hidden="true" className="shrink-0">·</span>
        <span className="inline-flex shrink-0 items-center gap-1 font-medium text-emerald-200">
          <span className="relative flex h-1.5 w-1.5">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-300 opacity-75" />
            <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-400" />
          </span>
          <span>{liveReaderCount} reading</span>
        </span>
      </span>
    ) : (
      headerSubtitle
    )

  const threadDesc = thread.description ?? ''
  const descIsMultiLineOrLong = threadDesc.includes('\n') || threadDesc.length > 80
  const descRtl = isRtlFirst(threadDesc)
  const descUrdu = isUrdu(threadDesc)

  const canEditProfile = Boolean(profile && (isAdmin || (!isBanned && !isMuted)))

  async function handleEditProfile(nickname: string, avatarColor: string) {
    const res = await updateProfile(nickname, avatarColor)
    if (!res.error && res.profile) {
      profilesRef.current = { ...profilesRef.current, [res.profile.user_id]: res.profile }
      setProfilesById((prev) => ({ ...prev, [res.profile!.user_id]: res.profile! }))
      setShowEditProfileModal(false)
    }
    return res
  }

  const profileMenuButton = user ? (
    <div className="relative flex-none">
      <button
        type="button"
        onClick={() => setShowProfileMenu((v) => !v)}
        className="flex max-w-[140px] items-center gap-1.5 rounded-full bg-white/15 px-2.5 py-1 text-xs font-medium text-white hover:bg-white/25 transition-colors"
      >
        <span
          className="h-2.5 w-2.5 flex-none rounded-full ring-1 ring-white/60"
          style={{ backgroundColor: profile?.avatar_color || '#25D366' }}
        />
        <span className="truncate">{profile?.nickname || 'Set name'}</span>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>

      {showProfileMenu && (
        <>
          <div className="fixed inset-0 z-20" onClick={() => setShowProfileMenu(false)} />
          <div className="absolute right-0 top-10 z-30 w-52 rounded-xl bg-white p-3 text-wa-ink shadow-lg border border-black/10">
            <div className="border-b border-black/5 pb-2">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-sm font-semibold">
                  {profile?.nickname || 'No display name yet'}
                </span>
                {isAdmin && (
                  <span className="rounded-full bg-wa-teal px-1.5 py-0.5 text-[9px] font-semibold text-white">
                    Admin
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-[11px] text-wa-muted">
                {profile ? 'Display name' : 'Finish setup to join chat'}
              </p>
            </div>

            {profile ? (
              <button
                type="button"
                disabled={!canEditProfile}
                onClick={() => {
                  setShowProfileMenu(false)
                  setShowEditProfileModal(true)
                }}
                className="mt-2 w-full rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-wa-ink hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span>Edit profile</span>
                {!canEditProfile && (
                  <span className="mt-0.5 block text-[10px] font-normal text-wa-muted">
                    {isBanned ? 'Unavailable while banned' : 'Unavailable while muted'}
                  </span>
                )}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setShowProfileMenu(false)
                  setShowNicknameModal(true)
                }}
                className="mt-2 w-full rounded-lg bg-wa-teal/10 px-2.5 py-1.5 text-left text-xs font-semibold text-wa-teal hover:bg-wa-teal/15"
              >
                Set display name
              </button>
            )}

            <button
              type="button"
              onClick={async () => {
                setShowProfileMenu(false)
                await signOut()
              }}
              className="mt-2 w-full rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-red-600 hover:bg-red-50"
            >
              Sign out
            </button>
          </div>
        </>
      )}
    </div>
  ) : null

  return (
    <div
      className="fixed inset-0 flex flex-col overflow-hidden bg-wa-bg"
      style={viewportStyle}
    >
      {/* Top: Header + status strip */}
      <div className="shrink-0">
        <Header
          title={thread.title}
          subtitle={headerSubtitleNode}
          icon={thread.icon_emoji || '💬'}
          showBack
          backTo="/?tab=groups"
          right={profileMenuButton}
        />

        {/* Non-truncated status strip for Slow-mode / Locked pills */}
        {(thread.is_locked || thread.slow_mode_seconds > 0) && (
          <div className="flex flex-wrap items-center gap-2 border-b border-black/10 bg-[#064E46] px-3 py-1.5 text-[11px] text-white/90">
            {thread.is_locked && (
              <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2 py-0.5 font-medium">
                🔒 Locked
              </span>
            )}
            {thread.slow_mode_seconds > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2 py-0.5 font-medium">
                🕒 {formatSlowMode(thread.slow_mode_seconds)}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Middle: Scrollable chat canvas (only this container scrolls) */}
      <div className="relative flex flex-1 flex-col min-h-0">
        <div
          ref={scrollContainerRef}
          onScroll={handleScroll}
          className="chat-wallpaper flex-1 min-h-0 overflow-y-auto overscroll-contain py-3"
        >
          {/* Thread intro / guidelines card */}
          {thread.description && (
            <div className="mx-auto mb-3 max-w-xl px-3">
              <div className="rounded-lg bg-[#FCF3D7] px-3.5 py-2.5 shadow-bubble">
                <p
                  dir={descRtl ? 'rtl' : 'ltr'}
                  className={`update-body whitespace-pre-line break-words text-wa-ink ${
                    descIsMultiLineOrLong ? 'text-start' : 'text-center'
                  } ${descUrdu ? 'font-nastaliq text-sm leading-[1.9]' : 'text-xs leading-relaxed'}`}
                >
                  {linkify(thread.description)}
                </p>
              </div>
            </div>
          )}

          {/* Keyset load-older button */}
          {hasOlder && (
            <div className="mb-3 flex justify-center">
              <button
                type="button"
                onClick={loadOlderMessages}
                disabled={loadingOlder}
                className="rounded-full border border-black/10 bg-white/95 px-4 py-1.5 text-xs font-semibold text-wa-teal shadow-sm hover:bg-white disabled:opacity-50"
              >
                {loadingOlder ? 'Loading older…' : 'Load older messages'}
              </button>
            </div>
          )}

          <div className="mx-auto max-w-xl">
            {messages.length === 0 ? (
              <p className="mt-10 px-6 text-center text-sm text-wa-muted">
                No messages yet — start the conversation!
              </p>
            ) : (
              messages.map((msg, idx) => {
                const prevMsg = idx > 0 ? messages[idx - 1] : null
                const showDateChip = !prevMsg || getDayKey(prevMsg.created_at) !== getDayKey(msg.created_at)
                const isOwn = Boolean(user?.id && msg.user_id === user.id)
                const parentMsg = msg.reply_to_id
                  ? messagesById.get(msg.reply_to_id) ?? quotedParentsById[msg.reply_to_id] ?? null
                  : null
                const parentProfile = parentMsg ? profilesById[parentMsg.user_id] : undefined
                const canDelete = Boolean(isAdmin || (isOwn && !isBanned))

                return (
                  <div
                    key={msg.id}
                    ref={(el) => {
                      messageRefs.current[msg.id] = el
                    }}
                  >
                    {showDateChip && (
                      <div className="my-2 flex justify-center">
                        <span className="rounded-full bg-white/85 px-3 py-0.5 text-[11px] font-medium text-wa-muted shadow-sm">
                          {formatSimpleDate(msg.created_at)}
                        </span>
                      </div>
                    )}
                    <GroupMessageBubble
                      message={msg}
                      profile={profilesById[msg.user_id]}
                      isOwn={isOwn}
                      replyTarget={parentMsg}
                      replyTargetProfile={parentProfile}
                      canReply={canParticipate}
                      canReact={canParticipate}
                      canDelete={canDelete}
                      showModControls={Boolean(isAdmin && !msg.is_admin_post)}
                      isHighlighted={highlightedMsgId === msg.id}
                      myReaction={myReactions[msg.id]}
                      isPickerOpen={
                        activeReactionPopover?.messageId === msg.id &&
                        activeReactionPopover.mode === 'picker'
                      }
                      isBreakdownOpen={
                        activeReactionPopover?.messageId === msg.id &&
                        activeReactionPopover.mode === 'breakdown'
                      }
                      onTogglePicker={(id) =>
                        setActiveReactionPopover((curr) =>
                          curr?.messageId === id && curr.mode === 'picker'
                            ? null
                            : { messageId: id, mode: 'picker' }
                        )
                      }
                      onToggleBreakdown={(id) =>
                        setActiveReactionPopover((curr) =>
                          curr?.messageId === id && curr.mode === 'breakdown'
                            ? null
                            : { messageId: id, mode: 'breakdown' }
                        )
                      }
                      onToggleReaction={handleToggleReaction}
                      onReply={(target) => {
                        setReplyTo(target)
                        textareaRef.current?.focus({ preventScroll: true })
                      }}
                      onDelete={handleDeleteMessage}
                      onMuteUser={handleMuteUser}
                      onBanUser={handleBanUser}
                      onJumpToMessage={handleJumpToMessage}
                    />
                  </div>
                )
              })
            )}
          </div>
        </div>

        {/* Transient jump toast */}
        {jumpNotice && (
          <div className="pointer-events-none absolute top-3 left-1/2 z-20 -translate-x-1/2 rounded-full bg-wa-ink/90 px-3.5 py-1.5 text-[11px] font-medium text-white shadow">
            {jumpNotice}
          </div>
        )}

        {/* Scroll-to-bottom FAB — anchored inside the locked shell's middle flex-1 region above the bottom compose bar */}
        {showScrollFab && messages.length > 0 && (
          <button
            type="button"
            onClick={() => {
              const el = scrollContainerRef.current
              el?.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
              setUnreadCount(0)
            }}
            aria-label="Scroll to latest messages"
            className="absolute bottom-4 right-4 z-10 flex h-10 w-10 items-center justify-center rounded-full border border-gray-200 bg-white text-wa-teal shadow-md hover:bg-gray-50 transition-all"
          >
            <svg width="20" height="20" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
            </svg>
            {unreadCount > 0 && (
              <span className="absolute -top-1.5 -right-1.5 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-green-500 px-1 text-[10px] font-bold text-white shadow-sm ring-2 ring-white">
                {unreadCount}
              </span>
            )}
          </button>
        )}
      </div>

      {/* Bottom: Reply preview bar + compose input / status bar */}
      <div className="shrink-0">
      {thread.is_locked && !isAdmin ? (
        <div className="border-t border-black/5 bg-[#F0F0F0] px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] text-center text-xs font-medium text-wa-muted">
          🔒 This discussion is closed by an admin.
        </div>
      ) : authLoading || (user && profileLoading) ? (
        <div className="border-t border-black/5 bg-[#F0F0F0] px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] text-center text-xs text-wa-muted">
          Checking session…
        </div>
      ) : !user ? (
        <div className="border-t border-black/5 bg-[#F0F0F0] px-3 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))]">
          {webViewWarning && (
            <div className="mb-2 rounded-xl border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-900">
              <div className="flex items-start justify-between gap-2">
                <p className="leading-relaxed">
                  In-app browsers (WhatsApp, Facebook, Instagram) block Google sign-in. Tap{' '}
                  <span className="font-semibold">⋮</span> and choose{' '}
                  <span className="font-semibold">Open in Chrome / Safari</span>, then sign in.
                </p>
                <button
                  type="button"
                  onClick={() => setWebViewWarning(false)}
                  className="text-amber-700 hover:text-amber-950 font-bold px-1"
                  aria-label="Dismiss"
                >
                  ×
                </button>
              </div>
              <button
                type="button"
                onClick={handleCopyLink}
                className="mt-2 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
              >
                {copiedLink ? 'Link copied!' : 'Copy link to open in browser'}
              </button>
            </div>
          )}

          {oauthError && (
            <p className="mb-2 text-center text-xs font-medium text-red-600">{oauthError}</p>
          )}

          <div className="mx-auto flex max-w-xl justify-center">
            <button
              type="button"
              onClick={() => signInWithGoogle()}
              className="flex w-full items-center justify-center gap-2.5 rounded-full border border-black/10 bg-white px-4 py-2.5 text-sm font-semibold text-wa-ink shadow-sm hover:bg-gray-50 active:scale-[0.99] transition"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="#EA4335" d="M12 10.2v3.9h5.4c-.2 1.3-1.5 3.9-5.4 3.9-3.2 0-5.9-2.7-5.9-6s2.7-6 5.9-6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.7 3.5 14.5 2.5 12 2.5 6.8 2.5 2.5 6.8 2.5 12S6.8 21.5 12 21.5c6.9 0 9.1-4.8 9.1-7.3 0-.5 0-.9-.1-1.3H12z" />
                <path fill="#34A853" d="M3.7 7.6l3.2 2.3C7.7 7.7 9.7 6 12 6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.7 3.5 14.5 2.5 12 2.5c-3.7 0-6.9 2.1-8.3 5.1z" />
                <path fill="#FBBC05" d="M12 21.5c2.5 0 4.6-.8 6.1-2.2l-2.8-2.3c-.8.5-1.8.9-3.3.9-2.5 0-4.7-1.7-5.5-4l-3.2 2.5c1.5 3 4.6 5.1 8.7 5.1z" />
                <path fill="#4285F4" d="M21.1 14.2c.1-.4.1-.8.1-1.3H12v3.9h5.4c-.3 1.3-1 2.4-2.1 3.1l2.8 2.3c1.7-1.6 3-4.1 3-8z" />
              </svg>
              Continue with Google to join chat
            </button>
          </div>
        </div>
      ) : !profile ? (
        <div className="border-t border-black/5 bg-[#F0F0F0] px-4 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))]">
          <div className="mx-auto flex max-w-xl justify-center">
            <button
              type="button"
              onClick={() => setShowNicknameModal(true)}
              className="w-full rounded-full bg-wa-teal px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-teal-700"
            >
              Set your nickname to join chat
            </button>
          </div>
        </div>
      ) : isBanned ? (
        <div className="border-t border-red-200 bg-red-50 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] text-center text-xs font-medium text-red-700">
          Your account has been banned from posting in group discussions.
        </div>
      ) : isMuted ? (
        <div className="border-t border-amber-200 bg-amber-50 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] text-center text-xs font-medium text-amber-800">
          You are temporarily muted until {formatMuteUntil(mutedUntil)}.
        </div>
      ) : (
        <div className="flex flex-col border-t border-black/5 bg-[#F0F0F0]">
          {thread.is_locked && isAdmin && (
            <div className="border-b border-black/5 bg-amber-50 px-3 py-1 text-center text-[11px] font-medium text-amber-800">
              🔒 Thread locked — only Admin can post
            </div>
          )}

          {sendError && (
            <div className="flex items-center justify-between gap-2 bg-red-50 px-3 py-1.5 text-xs text-red-700 border-b border-red-100">
              <span>{sendError}</span>
              <button type="button" onClick={() => setSendError(null)} className="font-bold px-1">
                ×
              </button>
            </div>
          )}

          {cooldownSeconds > 0 && (
            <div className="bg-teal-50 px-3 py-1 text-center text-[11px] font-medium text-wa-teal border-b border-teal-100">
              Slow mode active — wait {cooldownSeconds}s before sending another message
            </div>
          )}

          {replyTo && (
            <div className="mx-2 mt-2 flex items-center justify-between gap-2 rounded-lg bg-white px-3 py-1.5 shadow-sm border-s-4"
              style={{
                borderInlineStartColor: replyTo.is_admin_post
                  ? '#075E54'
                  : profilesById[replyTo.user_id]?.avatar_color || '#128C7E',
              }}
            >
              <div className="min-w-0 flex-1">
                <p className="text-[11px] font-semibold text-wa-teal truncate">
                  Replying to {profilesById[replyTo.user_id]?.nickname || (replyTo.is_admin_post ? 'Urdu Novel Bank' : 'Reader')}
                </p>
                <p
                  dir="auto"
                  style={{ unicodeBidi: 'plaintext' }}
                  className={`truncate text-xs text-wa-muted ${
                    isUrdu(replyTo.body) ? 'font-nastaliq leading-[1.7]' : ''
                  } ${isRtlFirst(replyTo.body) ? 'text-right' : 'text-left'}`}
                >
                  {replyTo.body}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReplyTo(null)}
                aria-label="Cancel reply"
                className="flex-none rounded-full p-1 text-wa-muted hover:bg-gray-100 hover:text-wa-ink"
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M18 6L6 18M6 6l12 12" />
                </svg>
              </button>
            </div>
          )}

          <div className="flex items-end gap-2 px-2 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
            <textarea
              ref={textareaRef}
              value={draft}
              onChange={handleDraftChange}
              onFocus={() => {
                if (isNearBottomRef.current) {
                  setTimeout(() => {
                    const el = scrollContainerRef.current
                    el?.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
                  }, 150)
                }
              }}
              dir="auto"
              style={{ unicodeBidi: 'plaintext' }}
              placeholder={replyTo ? 'Write a reply…' : 'Message'}
              rows={1}
              maxLength={2000}
              disabled={sending}
              className={[
                'max-h-[30vh] min-h-[42px] flex-1 resize-none rounded-[20px] bg-white px-4 py-2.5 text-[0.95rem] leading-snug text-wa-ink shadow-sm outline-none placeholder:text-wa-muted disabled:opacity-60',
                draft && isUrdu(draft) ? 'urdu-text' : '',
              ].join(' ')}
            />
            <button
              type="button"
              onClick={handleSend}
              disabled={sending || cooldownSeconds > 0 || !draft.trim()}
              aria-label="Send message"
              className="flex h-11 w-11 flex-none items-center justify-center rounded-full bg-wa-teal text-white shadow-sm transition active:scale-95 disabled:opacity-45"
            >
              {cooldownSeconds > 0 ? (
                <span className="text-[11px] font-bold">{cooldownSeconds}s</span>
              ) : (
                <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M2 21l21-9L2 3v7l15 2-15 2z" />
                </svg>
              )}
            </button>
          </div>
        </div>
      )}
      </div>

      {showNicknameModal && user && !profile && (
        <GroupNicknameModal
          mode="create"
          onCreate={createProfile}
          onCancel={() => setShowNicknameModal(false)}
          onSignOut={signOut}
        />
      )}

      {showEditProfileModal && user && profile && (
        <GroupNicknameModal
          mode="edit"
          initialNickname={profile.nickname}
          initialAvatarColor={profile.avatar_color}
          onCreate={handleEditProfile}
          onCancel={() => setShowEditProfileModal(false)}
        />
      )}
    </div>
  )
}
