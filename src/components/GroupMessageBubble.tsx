import { useState } from 'react'
import { isRtlFirst, isUrdu } from '../lib/isUrdu'
import { linkify } from '../lib/linkify'
import type { CommunityProfile, GroupMessage } from '../types'

interface GroupMessageBubbleProps {
  message: GroupMessage
  profile?: CommunityProfile
  isOwn: boolean
  replyTarget?: GroupMessage | null
  replyTargetProfile?: CommunityProfile
  canReply: boolean
  canDelete: boolean
  isHighlighted?: boolean
  onReply: (message: GroupMessage) => void
  onDelete: (messageId: string) => Promise<void> | void
  onJumpToMessage: (messageId: string) => void
}

function formatTime(iso?: string) {
  if (!iso) return ''
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  } catch {
    return ''
  }
}

export default function GroupMessageBubble({
  message,
  profile,
  isOwn,
  replyTarget,
  replyTargetProfile,
  canReply,
  canDelete,
  isHighlighted = false,
  onReply,
  onDelete,
  onJumpToMessage,
}: GroupMessageBubbleProps) {
  const [isExpanded, setIsExpanded] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const rtl = isRtlFirst(message.body)
  const urduFont = isUrdu(message.body)
  const senderName = profile?.nickname || (message.is_admin_post ? 'Urdu Novel Bank' : 'Reader')
  const senderColor = message.is_admin_post ? '#075E54' : profile?.avatar_color || '#128C7E'
  const senderUrdu = isUrdu(senderName)

  const CHARACTER_LIMIT = 450
  const isLong = message.body.length > CHARACTER_LIMIT
  const shouldTruncate = isLong && !isExpanded
  const displayText = shouldTruncate ? message.body.slice(0, CHARACTER_LIMIT) + '...' : message.body

  // Signature Admin bubble accent derived strictly from server-set is_admin_post
  let bubbleColor = isOwn ? 'bg-wa-outgoing' : 'bg-wa-incoming'
  if (message.is_admin_post) {
    bubbleColor = isOwn
      ? 'bg-[#D7F7EF] border border-wa-teal/35'
      : 'bg-[#EEFBF7] border border-wa-teal/35'
  }

  async function handleConfirmDelete() {
    if (deleting) return
    setDeleting(true)
    try {
      await onDelete(message.id)
    } finally {
      setDeleting(false)
      setConfirmingDelete(false)
    }
  }

  return (
    <div className={`flex w-full ${isOwn ? 'justify-end' : 'justify-start'} px-3 py-1`}>
      <div
        className={[
          'relative min-w-0 max-w-[84%] sm:max-w-[70%] rounded-lg px-3 py-2 shadow-bubble',
          bubbleColor,
          isOwn ? 'bubble-tail-out' : 'bubble-tail-in',
          isHighlighted ? 'ring-2 ring-wa-teal ring-offset-1 transition-all duration-300' : '',
        ].join(' ')}
      >
        {/* Sender header: shown on all incoming bubbles and all verified Admin posts */}
        {(!isOwn || message.is_admin_post) && (
          <div className="mb-1 flex flex-wrap items-center gap-1.5">
            <span
              dir="auto"
              style={{ color: senderColor, unicodeBidi: 'plaintext' }}
              className={`text-xs font-semibold leading-tight ${senderUrdu ? 'font-nastaliq leading-[1.8]' : ''}`}
            >
              {isOwn ? `${senderName} (You)` : senderName}
            </span>
            {message.is_admin_post && (
              <span className="inline-flex items-center gap-0.5 rounded-full bg-wa-teal px-1.5 py-[1px] text-[9.5px] font-semibold text-white shadow-sm">
                <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
                Admin
              </span>
            )}
          </div>
        )}

        {/* Quoted reply block */}
        {(message.has_reply_parent || message.reply_to_id) && (
          message.reply_to_id && replyTarget ? (
            <button
              type="button"
              onClick={() => onJumpToMessage(replyTarget.id)}
              className="mb-1.5 block w-full rounded-md bg-black/[0.045] px-2.5 py-1.5 text-start border-s-4 hover:bg-black/[0.07] transition-colors"
              style={{
                borderInlineStartColor: replyTarget.is_admin_post
                  ? '#075E54'
                  : replyTargetProfile?.avatar_color || '#128C7E',
              }}
            >
              <div className="flex items-center gap-1.5">
                <span
                  dir="auto"
                  style={{
                    color: replyTarget.is_admin_post ? '#075E54' : replyTargetProfile?.avatar_color || '#128C7E',
                    unicodeBidi: 'plaintext',
                  }}
                  className={`truncate text-[11px] font-semibold ${
                    isUrdu(replyTargetProfile?.nickname || '') ? 'font-nastaliq leading-[1.7]' : ''
                  }`}
                >
                  {replyTargetProfile?.nickname || (replyTarget.is_admin_post ? 'Urdu Novel Bank' : 'Reader')}
                </span>
                {replyTarget.is_admin_post && (
                  <span className="rounded bg-wa-teal/15 px-1 text-[9px] font-semibold text-wa-teal">
                    Admin
                  </span>
                )}
              </div>
              <p
                dir="auto"
                style={{ unicodeBidi: 'plaintext' }}
                className={`mt-0.5 line-clamp-2 text-xs text-wa-muted ${
                  isUrdu(replyTarget.body) ? 'font-nastaliq leading-[1.8]' : ''
                } ${isRtlFirst(replyTarget.body) ? 'text-right' : 'text-left'}`}
              >
                {replyTarget.body}
              </p>
            </button>
          ) : message.reply_to_id ? (
            <div className="mb-1.5 rounded-md border-s-4 border-wa-teal/40 bg-black/[0.035] px-2.5 py-1.5">
              <p className="text-[11px] italic text-wa-muted">Loading quoted message…</p>
            </div>
          ) : (
            <div className="mb-1.5 rounded-md border-s-4 border-gray-300 bg-black/[0.035] px-2.5 py-1.5">
              <p className="text-xs italic text-wa-muted">Message deleted</p>
            </div>
          )
        )}

        {/* Message body: clickable links via linkify() + .update-body URL wrap & LTR isolation */}
        <div
          dir="auto"
          style={{ unicodeBidi: 'plaintext' }}
          className={[
            'update-body whitespace-pre-wrap text-[0.95rem] leading-relaxed text-wa-ink',
            urduFont ? 'urdu-text' : '',
            rtl ? 'text-right' : 'text-left',
          ].join(' ')}
        >
          {linkify(displayText)}
          {shouldTruncate && (
            <button
              type="button"
              onClick={() => setIsExpanded(true)}
              className="mx-1 inline-block text-sm font-medium text-wa-teal hover:underline"
            >
              Read more
            </button>
          )}
        </div>

        {isLong && isExpanded && (
          <button
            type="button"
            onClick={() => setIsExpanded(false)}
            className={`mt-1 block w-full text-[0.85rem] font-medium text-wa-teal hover:underline ${
              rtl ? 'text-right' : 'text-left'
            }`}
          >
            Show less
          </button>
        )}

        {/* Footer row: compact actions + timestamp */}
        <div className="mt-1.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            {canReply && !confirmingDelete && (
              <button
                type="button"
                onClick={() => onReply(message)}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-wa-muted hover:text-wa-teal transition-colors"
                aria-label="Reply to message"
              >
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="9 17 4 12 9 7" />
                  <path d="M20 18v-2a4 4 0 0 0-4-4H4" />
                </svg>
                Reply
              </button>
            )}

            {canDelete && !confirmingDelete && (
              <button
                type="button"
                onClick={() => setConfirmingDelete(true)}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-wa-muted hover:text-red-600 transition-colors"
                aria-label="Delete message"
              >
                Delete
              </button>
            )}

            {canDelete && confirmingDelete && (
              <div className="flex items-center gap-1.5 text-[11px]">
                <span className="font-medium text-red-600">Delete?</span>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={handleConfirmDelete}
                  className="rounded bg-red-600 px-1.5 py-0.5 font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                >
                  {deleting ? '…' : 'Yes'}
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => setConfirmingDelete(false)}
                  className="rounded border border-black/10 bg-white px-1.5 py-0.5 font-medium text-wa-muted hover:text-wa-ink disabled:opacity-50"
                >
                  No
                </button>
              </div>
            )}
          </div>

          <span className="flex-none text-[10px] text-wa-muted">{formatTime(message.created_at)}</span>
        </div>
      </div>
    </div>
  )
}
