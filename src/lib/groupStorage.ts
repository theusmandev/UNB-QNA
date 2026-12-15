import type { GroupThread } from '../types'

const GROUP_LAST_SEEN_KEY = 'unb_group_last_seen'
export const GROUP_SEEN_EVENT = 'unb-group-seen-updated'

export function getGroupLastSeenMap(): Record<string, string> {
  try {
    const raw = localStorage.getItem(GROUP_LAST_SEEN_KEY)
    return raw ? JSON.parse(raw) : {}
  } catch {
    return {}
  }
}

export function markGroupSeen(slug: string, timestamp?: string | null): void {
  if (!slug) return
  try {
    const map = getGroupLastSeenMap()
    const nextIso = timestamp || new Date().toISOString()
    const existingIso = map[slug]
    if (existingIso && new Date(existingIso).getTime() >= new Date(nextIso).getTime()) {
      return
    }
    map[slug] = nextIso
    localStorage.setItem(GROUP_LAST_SEEN_KEY, JSON.stringify(map))
    window.dispatchEvent(new CustomEvent(GROUP_SEEN_EVENT))
  } catch {
    // Ignore localStorage errors
  }
}

export function isGroupUnread(thread: Pick<GroupThread, 'slug' | 'last_message_at'>, lastSeenMap: Record<string, string>): boolean {
  if (!thread.last_message_at) return false
  const seen = lastSeenMap[thread.slug]
  if (!seen) return true
  return new Date(thread.last_message_at).getTime() > new Date(seen).getTime()
}
