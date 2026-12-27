export interface Question {
  id: string
  slug: string
  question_text: string
  is_active: boolean
  accepting_responses: boolean
  created_at: string
  last_viewed_at?: string
  is_pinned?: boolean
  pinned_at?: string | null
  icon_emoji?: string | null
  sender_name?: string | null
}

/** Full row — only ever fetched by an authenticated admin. Contains PII. */
export interface ResponseRow {
  id: string
  question_id: string
  reader_name: string | null
  reader_email: string
  message: string
  reply_text: string | null
  replied_at: string | null
  created_at: string
}

/** Safe public shape returned by the get_public_feed RPC — no name/email, ever. */
export interface PublicFeedItem {
  id: string
  message: string
  reply_text: string
  replied_at: string
  reader_name: string | null
  reactions?: Record<string, number>
}

/** Locally-known identity for this visitor's device, stored in localStorage. */
export interface VisitorIdentity {
  email: string
  name: string | null
}

/** A response the visitor sent from this device, kept locally so we can show
 *  it back to them ("sent ✓") without ever reading it back from the server. */
export interface LocalPendingResponse {
  message: string
  created_at: string
}

/** Safe public shape returned by the get_active_questions_with_counts RPC */
export interface ActiveQuestionWithCount {
  slug: string
  question_text: string
  response_count: number
  published_reply_count: number
  accepting_responses: boolean
  created_at: string
  is_pinned: boolean
  pinned_at: string | null
  icon_emoji: string | null
  sender_name?: string | null
}

export interface Update {
  id: string
  title: string
  content: string
  created_at: string
  reactions?: Record<string, number>
  is_pinned: boolean
  pinned_at: string | null
}

export interface UpdateReaction {
  id: string
  update_id: string
  visitor_id: string
  reaction: string
  created_at: string
}

export interface CommunityProfile {
  user_id: string
  nickname: string
  avatar_color: string
  is_banned: boolean
  muted_until: string | null
  created_at: string
}

export interface GroupThread {
  id: string
  slug: string
  title: string
  description: string | null
  icon_emoji: string | null
  is_active: boolean
  is_locked: boolean
  is_pinned: boolean
  pinned_at: string | null
  slow_mode_seconds: number
  message_count: number
  last_message_at: string | null
  last_message_preview: string | null
  created_at: string
}

export const GROUP_REACTION_EMOJIS = ['❤️', '👍', '😂', '😮', '👏'] as const

export interface GroupMessage {
  id: string
  thread_id: string
  user_id: string
  reply_to_id: string | null
  has_reply_parent: boolean
  body: string
  is_admin_post: boolean
  reaction_counts?: Record<string, number>
  created_at: string
}
