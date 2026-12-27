import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

const GROUP_PRESENCE_CHANNEL = 'presence-groups'
const GROUP_PRESENCE_TOPIC = `realtime:${GROUP_PRESENCE_CHANNEL}`
const VISITOR_ID_KEY = 'unb_visitor_id'

let fallbackVisitorKey: string | null = null

function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

/**
 * Returns a persistent anonymous visitor UUID stored in localStorage under
 * `'unb_visitor_id'` (matching useLocalIdentity), falling back to an in-memory
 * UUID if storage is unavailable.
 */
export function getGroupPresenceVisitorKey(): string {
  try {
    const existing = localStorage.getItem(VISITOR_ID_KEY)
    if (existing) return existing
    const created = fallbackVisitorKey || generateUuid()
    fallbackVisitorKey = created
    localStorage.setItem(VISITOR_ID_KEY, created)
    return created
  } catch {
    if (!fallbackVisitorKey) {
      fallbackVisitorKey = generateUuid()
    }
    return fallbackVisitorKey
  }
}

export interface LiveGroupViewersState {
  countsByThreadId: Record<string, number>
  totalLive: number
}

const EMPTY_STATE: LiveGroupViewersState = {
  countsByThreadId: {},
  totalLive: 0,
}

/**
 * Admin-only observer hook for the `'presence-groups'` Realtime Presence channel.
 * Subscribes passively (never calls .track()) and deduplicates multi-tab readers
 * by presenceKey so counts reflect unique active readers per thread and overall.
 */
export function useLiveGroupViewers(enabled = true): LiveGroupViewersState {
  const [viewerState, setViewerState] = useState<LiveGroupViewersState>(EMPTY_STATE)

  useEffect(() => {
    if (!enabled) {
      setViewerState(EMPTY_STATE)
      return
    }

    let cancelled = false
    let activeChannel: ReturnType<typeof supabase.channel> | null = null

    async function setup() {
      const stale = supabase
        .getChannels()
        .filter((ch) => ch.topic === GROUP_PRESENCE_TOPIC)
      for (const ch of stale) {
        await supabase.removeChannel(ch)
      }
      if (cancelled) return

      const channel = supabase.channel(GROUP_PRESENCE_CHANNEL)
      activeChannel = channel

      channel
        .on('presence', { event: 'sync' }, () => {
          if (cancelled) return
          const state = channel.presenceState<{ threadId?: unknown }>()
          const keysByThread = new Map<string, Set<string>>()
          const overallKeys = new Set<string>()

          for (const presenceKey in state) {
            const presences = state[presenceKey]
            for (const presence of presences) {
              if (typeof presence.threadId === 'string' && presence.threadId.length > 0) {
                let threadKeys = keysByThread.get(presence.threadId)
                if (!threadKeys) {
                  threadKeys = new Set<string>()
                  keysByThread.set(presence.threadId, threadKeys)
                }
                threadKeys.add(presenceKey)
                overallKeys.add(presenceKey)
              }
            }
          }

          const countsByThreadId: Record<string, number> = {}
          for (const [threadId, keys] of keysByThread) {
            countsByThreadId[threadId] = keys.size
          }

          setViewerState({
            countsByThreadId,
            totalLive: overallKeys.size,
          })
        })
        .subscribe()
    }

    void setup()

    return () => {
      cancelled = true
      if (activeChannel) {
        void supabase.removeChannel(activeChannel)
      }
    }
  }, [enabled])

  return viewerState
}
