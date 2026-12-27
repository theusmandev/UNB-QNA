import { CSSProperties, useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { channelName, supabase } from '../lib/supabase'
import { formatSimpleDate } from '../lib/date'
import { isRtlFirst, isUrdu } from '../lib/isUrdu'
import { getGroupLastSeenMap, GROUP_SEEN_EVENT, isGroupUnread } from '../lib/groupStorage'
import { useLocalIdentity } from '../hooks/useLocalIdentity'
import { useSiteSettings } from '../contexts/SiteSettingsContext'
import Header from '../components/Header'
import GroupsTab from '../components/GroupsTab'
import UpdatesTab from '../components/UpdatesTab'
import PoweredByBadge from '../components/PoweredByBadge'
import type { ActiveQuestionWithCount, GroupThread } from '../types'

type HomeTab = 'chats' | 'groups' | 'updates'
const TAB_ORDER: HomeTab[] = ['chats', 'groups', 'updates']

function MarqueeTitle({ text, isUrduText }: { text: string; isUrduText: boolean }) {
  const containerRef = useRef<HTMLDivElement>(null)
  const textRef = useRef<HTMLSpanElement>(null)
  const [scrollStyle, setScrollStyle] = useState<CSSProperties>({})
  const [overflows, setOverflows] = useState(false)

  useEffect(() => {
    const container = containerRef.current
    const el = textRef.current
    if (!container || !el) return

    function measure() {
      if (!container || !el) return
      // The text length (el) vs the available lane width (container)
      const overflow = el.offsetWidth - container.offsetWidth
      if (overflow > 4) {
        // Scroll direction depends on which end has the hidden content:
        // RTL-first text is right-aligned → hidden content is on the left → scroll right (+)
        // LTR-first text is left-aligned  → hidden content is on the right → scroll left (−)
        const isRtl = isRtlFirst(text)
        const dist = isRtl ? overflow : -overflow
        const duration = Math.min(Math.max(Math.abs(overflow) / 30, 2), 7)
        setScrollStyle({
          '--marquee-dist': `${dist}px`,
          '--marquee-duration': `${duration}s`,
        } as CSSProperties)
        setOverflows(true)
      } else {
        setScrollStyle({})
        setOverflows(false)
      }
    }

    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(container)
    return () => ro.disconnect()
  }, [text])

  return (
    <div 
      ref={containerRef}
      dir="auto"
      className={`text-[15px] font-semibold text-wa-ink ${isUrduText ? 'urdu-text' : ''}`}
      style={{
        unicodeBidi: 'plaintext',
        // 'clip' hides horizontal overflow without forcing overflowY to 'auto' (which causes scrollbars)
        overflowX: 'clip',
        overflowY: 'visible',
        whiteSpace: 'nowrap',
      }}
    >
      <span
        ref={textRef}
        style={{
          display: 'inline-block',
          ...scrollStyle,
        }}
        className={overflows ? 'marquee-scroll' : ''}
      >
        {text}
      </span>
    </div>
  )
}

declare global {
  interface Window {
    globalDeferredPrompt: any;
  }
}

export default function Home() {
  const [questions, setQuestions] = useState<ActiveQuestionWithCount[]>(() => {
    try {
      const cached = localStorage.getItem('unb_cached_chats')
      if (cached) return JSON.parse(cached)
    } catch {}
    return []
  })
  const [loading, setLoading] = useState(() => {
    try {
      return !localStorage.getItem('unb_cached_chats')
    } catch {
      return true
    }
  })
  const [loadingMore, setLoadingMore] = useState(false)
  const [hasMore, setHasMore] = useState(false)
  const [searchParams, setSearchParams] = useSearchParams()
  const tabParam = searchParams.get('tab')
  const activeTab: HomeTab =
    tabParam === 'groups' ? 'groups' : tabParam === 'updates' ? 'updates' : 'chats'
  const [hasUnreadUpdates, setHasUnreadUpdates] = useState(false)
  const [groupMeta, setGroupMeta] = useState<Pick<GroupThread, 'slug' | 'last_message_at'>[]>([])
  const [groupLastSeen, setGroupLastSeen] = useState<Record<string, string>>(() => getGroupLastSeenMap())

  function setActiveTab(nextTab: HomeTab) {
    if (nextTab === 'chats') {
      setSearchParams({}, { replace: true })
    } else {
      setSearchParams({ tab: nextTab }, { replace: true })
    }
  }
  
  // PWA Install states
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null)
  const [showIOSPrompt, setShowIOSPrompt] = useState(false)
  const [isInstalled, setIsInstalled] = useState(false)
  const { showInstallBanner, installBannerCampaign } = useSiteSettings()
  const [dismissedCampaign, setDismissedCampaign] = useState(() => {
    const stored = localStorage.getItem('unb_dismissed_campaign')
    if (stored) return parseInt(stored, 10)
    if (localStorage.getItem('unb_dismiss_install') === 'true') return 1
    return 0
  })

  const isDismissed = dismissedCampaign >= installBannerCampaign

  const navigate = useNavigate()
  
  // We just need the visitorId for reactions
  const { visitorId } = useLocalIdentity('home')

  const touchStartX = useRef<number | null>(null)
  const touchStartY = useRef<number | null>(null)

  function handleTouchStart(e: React.TouchEvent) {
    touchStartX.current = e.touches[0].clientX
    touchStartY.current = e.touches[0].clientY
  }

  function handleTouchEnd(e: React.TouchEvent) {
    if (touchStartX.current === null || touchStartY.current === null) return
    
    const endX = e.changedTouches[0].clientX
    const endY = e.changedTouches[0].clientY
    
    const deltaX = endX - touchStartX.current
    const deltaY = endY - touchStartY.current
    
    if (Math.abs(deltaX) > 50 && Math.abs(deltaY) < 40) {
      const idx = TAB_ORDER.indexOf(activeTab)
      if (deltaX < 0 && idx < TAB_ORDER.length - 1) {
        setActiveTab(TAB_ORDER[idx + 1])
      } else if (deltaX > 0 && idx > 0) {
        setActiveTab(TAB_ORDER[idx - 1])
      }
    }
    
    touchStartX.current = null
    touchStartY.current = null
  }

  useEffect(() => {
    async function loadInitial() {
      const { data } = await supabase.rpc('get_active_questions_with_counts', {
        p_limit: 21,
        p_offset: 0
      })
      const items = (data as ActiveQuestionWithCount[]) ?? []
      let newQuestions = []
      if (items.length > 20) {
        setHasMore(true)
        newQuestions = items.slice(0, 20)
      } else {
        setHasMore(false)
        newQuestions = items
      }
      
      setQuestions(newQuestions)
      try { localStorage.setItem('unb_cached_chats', JSON.stringify(newQuestions)) } catch {}
      setLoading(false)
    }
    loadInitial()

    // PWA: Check if already installed
    if (window.matchMedia('(display-mode: standalone)').matches || (window.navigator as any).standalone) {
      setIsInstalled(true)
    }

    // PWA: Android / Desktop install prompt
    if (window.globalDeferredPrompt) {
      setDeferredPrompt(window.globalDeferredPrompt)
    }
    
    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault()
      window.globalDeferredPrompt = e
      setDeferredPrompt(e)
    }
    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt)

    // PWA: iOS Safari manual install prompt (only show if not installed and not dismissed)
    const ua = window.navigator.userAgent
    const isIOS = /ipad|iphone|ipod/.test(ua.toLowerCase())
    if (isIOS && !(window.navigator as any).standalone && !isInstalled) {
      setShowIOSPrompt(true)
    }

    // Check for unread updates
    async function checkUpdates() {
      const { data } = await supabase.from('updates').select('created_at').order('created_at', { ascending: false }).limit(1).maybeSingle()
      if (data) {
        const lastSeen = localStorage.getItem('unb_last_seen_update')
        if (!lastSeen || new Date(data.created_at) > new Date(lastSeen)) {
          setHasUnreadUpdates(true)
        }
      }
    }
    checkUpdates()

    const channel = supabase.channel('home-updates-badge')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'updates' }, () => {
        setHasUnreadUpdates(true)
      })
      .subscribe()

    // Check for unread groups (lightweight metadata + group_threads Realtime only)
    async function checkGroups() {
      const { data } = await supabase
        .from('group_threads')
        .select('slug, last_message_at')
        .eq('is_active', true)
      if (data) {
        setGroupMeta(data as Pick<GroupThread, 'slug' | 'last_message_at'>[])
      }
    }
    checkGroups()

    const groupsChannel = supabase.channel('home-groups-badge')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'group_threads' }, () => {
        checkGroups()
      })
      .subscribe()

    function refreshGroupSeen() {
      setGroupLastSeen(getGroupLastSeenMap())
    }
    window.addEventListener(GROUP_SEEN_EVENT, refreshGroupSeen)
    window.addEventListener('storage', refreshGroupSeen)

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt)
      window.removeEventListener(GROUP_SEEN_EVENT, refreshGroupSeen)
      window.removeEventListener('storage', refreshGroupSeen)
      supabase.removeChannel(channel)
      supabase.removeChannel(groupsChannel)
    }
  }, [isInstalled])

  useEffect(() => {
    if (activeTab === 'updates') {
      setHasUnreadUpdates(false)
      localStorage.setItem('unb_last_seen_update', new Date().toISOString())
    }
  }, [activeTab])

  async function handleInstallApp() {
    if (!deferredPrompt) return
    deferredPrompt.prompt()
    const { outcome } = await deferredPrompt.userChoice
    if (outcome === 'accepted') {
      setIsInstalled(true)
    }
    setDeferredPrompt(null)
  }

  function dismissInstall() {
    setDismissedCampaign(installBannerCampaign)
    localStorage.setItem('unb_dismissed_campaign', installBannerCampaign.toString())
  }

  async function loadMore() {
    if (loadingMore || !hasMore) return
    setLoadingMore(true)
    const { data } = await supabase.rpc('get_active_questions_with_counts', {
      p_limit: 11,
      p_offset: questions.length
    })
    const items = (data as ActiveQuestionWithCount[]) ?? []
    if (items.length > 10) {
      setHasMore(true)
      setQuestions((prev) => [...prev, ...items.slice(0, 10)])
    } else {
      setHasMore(false)
      setQuestions((prev) => [...prev, ...items])
    }
    setLoadingMore(false)
  }

  let totalUnreadChats = 0
  try {
    const viewed = JSON.parse(localStorage.getItem('unb_viewed_counts') || '{}')
    questions.forEach(q => {
      if (q.published_reply_count > 0) {
        totalUnreadChats += Math.max(0, q.published_reply_count - (viewed[q.slug] || 0))
      }
    })
  } catch {}

  const unreadGroupsCount = groupMeta.filter((g) => isGroupUnread(g, groupLastSeen)).length

  const rightHeader = (
    <a
      href="https://whatsapp.com/channel/0029VaurdEY0wajrnyeAl50Y"
      target="_blank"
      rel="noopener noreferrer"
      className="group inline-flex items-center gap-1.5 rounded-full shrink-0 whitespace-nowrap bg-gradient-to-b from-[#1FC760] to-[#12944B] text-white font-bold tracking-tight border-[1.5px] border-white/95 shadow-[0_2.5px_0_#043B34,0_4px_10px_rgba(0,0,0,0.18)] -rotate-2 hover:rotate-0 hover:brightness-105 active:translate-y-[1px] active:shadow-[0_1px_0_#043B34] transition-all duration-150 motion-reduce:transform-none px-2.5 py-1.5 text-[12px] sm:px-3 sm:py-1.5 sm:text-[13px] leading-none"
      aria-label="Open Urdu Novel Bank WhatsApp Channel"
      title="Open WhatsApp Channel"
    >
      <svg className="h-4 w-4 shrink-0 text-white drop-shadow-[0_1px_0_rgba(0,0,0,0.15)]" viewBox="0 0 24 24" fill="currentColor" fillRule="evenodd" aria-hidden="true">
        <path d="M12.04 2C6.51 2 2 6.51 2 12.04c0 1.77.46 3.5 1.34 5.02L2 22l5.08-1.33a10.02 10.02 0 0 0 4.96 1.3h.01c5.53 0 10.03-4.5 10.03-10.03C22.08 6.51 17.57 2 12.04 2zm5.83 14.21c-.25.7-1.44 1.34-2 1.42-.51.08-1.15.11-1.85-.11-.43-.14-.98-.32-1.69-.63-2.97-1.28-4.91-4.27-5.06-4.47-.15-.2-1.21-1.61-1.21-3.07 0-1.46.76-2.18 1.03-2.48.27-.3.59-.37.79-.37.2 0 .4 0 .57.01.18.01.43-.07.67.51.25.6.85 2.07.92 2.22.08.15.13.33.02.53-.1.2-.15.33-.3.5-.15.18-.32.4-.45.54-.15.15-.31.31-.13.61.18.3.8 1.31 1.71 2.13 1.18 1.05 2.17 1.37 2.47 1.52.3.15.48.13.66-.08.18-.2.76-.89.96-1.19.2-.3.4-.25.68-.15.28.1 1.76.83 2.06.98.3.15.5.23.58.35.08.13.08.73-.17 1.43z" />
      </svg>
      <span className="drop-shadow-[0_1px_0_rgba(0,0,0,0.12)]">
        <span className="hidden sm:inline">WhatsApp </span>Channel
      </span>
      <svg
        className="h-3.5 w-3.5 shrink-0 text-white/95 transition-transform duration-150 group-hover:translate-x-[1px] group-hover:-translate-y-[1px]"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M7 17L17 7" />
        <path d="M7 7h10v10" />
      </svg>
    </a>
  )

  return (
    <div className="flex flex-col min-h-[100dvh] bg-white">
      <Header subtitle="Response Collector" right={rightHeader} />

      {/* PWA Install Banner */}
      {!isInstalled && !isDismissed && showInstallBanner && (deferredPrompt || showIOSPrompt) && (
        <div className="bg-wa-teal/10 px-4 py-3 flex items-center justify-between gap-3 border-b border-wa-teal/20">
          <div className="flex-1 min-w-0">
            <h4 className="text-sm font-semibold text-wa-ink">Install Urdu Novel Bank</h4>
            <p className="text-xs text-wa-muted mt-0.5">
              {showIOSPrompt 
                ? "Tap Share in your browser, then 'Add to Home Screen' for quick access." 
                : "Add this app to your home screen for quick access."}
            </p>
          </div>
          <div className="flex items-center gap-2 flex-none">
            {deferredPrompt && (
              <button 
                onClick={handleInstallApp}
                className="rounded-full bg-wa-teal px-3 py-1.5 text-xs font-semibold text-white shadow-sm"
              >
                Install
              </button>
            )}
            <button onClick={dismissInstall} className="text-wa-muted p-1">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M18 6L6 18M6 6l12 12"/>
              </svg>
            </button>
          </div>
        </div>
      )}

      <div 
        className="flex-1 overflow-y-auto bg-gray-50/50 flex flex-col"
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
      >
        {activeTab === 'chats' ? (
          loading ? (
            <div className="flex h-32 items-center justify-center text-sm text-wa-muted">
              Loading…
            </div>
          ) : questions.length === 0 ? (
            <div className="flex h-32 items-center justify-center text-sm text-wa-muted">
              No active questions at the moment.
            </div>
          ) : (
            /* flex-col so mt-auto on the badge footer docks it to the bottom */
            <div className="flex flex-col flex-1">
              <ul className="divide-y divide-black/5 bg-white">
                {questions.map((q) => {
                  let unreadCount = 0
                  if (q.published_reply_count > 0) {
                    try {
                      const viewed = JSON.parse(localStorage.getItem('unb_viewed_counts') || '{}')
                      unreadCount = Math.max(0, q.published_reply_count - (viewed[q.slug] || 0))
                    } catch {
                      unreadCount = q.published_reply_count
                    }
                  }

                  return (
                    <li
                      key={q.slug}
                      onClick={() => navigate(`/r/${q.slug}`)}
                      className="flex cursor-pointer items-center gap-3 px-4 py-3 hover:bg-gray-50 active:bg-gray-100"
                    >
                      <div className="flex h-12 w-12 flex-none items-center justify-center rounded-full bg-wa-header text-xl font-semibold text-white">
                        {q.icon_emoji || channelName.charAt(0)}
                      </div>
                      <div className="min-w-0 flex-1 flex items-center justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <MarqueeTitle
                            text={q.question_text}
                            isUrduText={isUrdu(q.question_text)}
                          />
                          <div className="mt-0.5 flex items-center gap-2">
                            <p className="text-[13px] text-wa-muted">
                              {q.response_count} response{q.response_count === 1 ? '' : 's'}
                            </p>
                            {q.accepting_responses && (
                              <span className="rounded-full bg-green-100 px-1.5 py-0.5 text-[10px] font-medium text-green-700">
                                Active
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex flex-none flex-col items-end justify-center gap-1">
                          <div className="flex items-center gap-1">
                            {q.is_pinned && (
                              <svg className="text-wa-muted" width="10" height="10" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"></path>
                              </svg>
                            )}
                            <span className="text-[11px] text-wa-muted">{formatSimpleDate(q.created_at)}</span>
                          </div>
                          {unreadCount > 0 ? (
                            <span className="flex h-5 min-w-[20px] items-center justify-center rounded-full bg-green-500 px-1.5 text-[10px] font-bold text-white shadow-sm">
                              {unreadCount}
                            </span>
                          ) : (
                            <div className="h-5" />
                          )}
                        </div>
                      </div>
                    </li>
                  )
                })}
              </ul>
              {hasMore && (
                <div className="flex justify-center py-6">
                  <button
                    onClick={loadMore}
                    disabled={loadingMore}
                    className="rounded-full bg-white px-5 py-2 text-[14px] font-medium text-wa-teal shadow-sm border border-wa-teal/20 active:bg-gray-50 disabled:opacity-50 transition-all hover:shadow-md"
                  >
                    {loadingMore ? 'Loading…' : 'Load more'}
                  </button>
                </div>
              )}
              {/* WhatsApp-style end-of-list branded footer — mt-auto docks it to the bottom */}
              {!loadingMore && (
                <div className="mt-auto flex justify-center pt-3 pb-4">
                  <PoweredByBadge />
                </div>
              )}
            </div>
          )
        ) : activeTab === 'groups' ? (
          <GroupsTab />
        ) : (
          <UpdatesTab visitorId={visitorId} />
        )}
      </div>
      
      <div className="sticky bottom-0 z-40 flex w-full bg-[#F0F0F0] border-t border-black/5 pb-[env(safe-area-inset-bottom)] mt-auto">
        <button 
          onClick={() => setActiveTab('chats')}
          className={`relative flex-1 flex flex-col items-center justify-center py-2.5 gap-1 transition-colors ${activeTab === 'chats' ? 'text-wa-teal' : 'text-wa-muted hover:bg-black/5'}`}
        >
          <div className="relative">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
            </svg>
            {totalUnreadChats > 0 && (
              <span className="absolute -top-1.5 -right-2.5 flex h-4.5 min-w-[18px] items-center justify-center rounded-full bg-green-500 px-1 text-[9px] font-bold text-white shadow-sm ring-2 ring-[#F0F0F0]">
                {totalUnreadChats}
              </span>
            )}
          </div>
          <span className="text-[10px] font-medium">Chats</span>
        </button>

        <button 
          onClick={() => setActiveTab('groups')}
          className={`relative flex-1 flex flex-col items-center justify-center py-2.5 gap-1 transition-colors ${activeTab === 'groups' ? 'text-wa-teal' : 'text-wa-muted hover:bg-black/5'}`}
        >
          <div className="relative">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path>
              <circle cx="9" cy="7" r="4"></circle>
              <path d="M23 21v-2a4 4 0 0 0-3-3.87"></path>
              <path d="M16 3.13a4 4 0 0 1 0 7.75"></path>
            </svg>
            {unreadGroupsCount > 0 && (
              <span className="absolute -top-1.5 -right-2.5 flex h-4.5 min-w-[18px] items-center justify-center rounded-full bg-green-500 px-1 text-[9px] font-bold text-white shadow-sm ring-2 ring-[#F0F0F0]">
                {unreadGroupsCount}
              </span>
            )}
          </div>
          <span className="text-[10px] font-medium">Groups</span>
        </button>

        <button 
          onClick={() => setActiveTab('updates')}
          className={`relative flex-1 flex flex-col items-center justify-center py-2.5 gap-1 transition-colors ${activeTab === 'updates' ? 'text-wa-teal' : 'text-wa-muted hover:bg-black/5'}`}
        >
          <div className="relative">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10"></circle>
              <path d="M12 8v4l3 3"></path>
            </svg>
            {hasUnreadUpdates && (
              <span className="absolute top-0 right-0 h-2.5 w-2.5 rounded-full bg-green-500 ring-2 ring-[#F0F0F0]" />
            )}
          </div>
          <span className="text-[10px] font-medium">Updates</span>
        </button>
      </div>
    </div>
  )
}
