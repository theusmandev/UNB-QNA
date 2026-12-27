import { useState } from 'react'
import { isRtlFirst, isUrdu } from '../lib/isUrdu'
import { linkify } from '../lib/linkify'
import { GROUP_REACTION_EMOJIS } from '../types'
import type { CommunityProfile, GroupMessage } from '../types'

const MUTE_PRESETS = [
  { label: 'Mute 5m', minutes: 5 },
  { label: 'Mute 15m', minutes: 15 },
  { label: 'Mute 1h', minutes: 60 },
  { label: 'Mute 24h', minutes: 1440 },
] as const

interface GroupMessageBubbleProps {
  message: GroupMessage
  profile?: CommunityProfile
  isOwn: boolean
  replyTarget?: GroupMessage | null
  replyTargetProfile?: CommunityProfile
  canReply: boolean
  canReact: boolean
  canDelete: boolean
  showModControls?: boolean
  isHighlighted?: boolean
  myReaction?: string
  isPickerOpen: boolean
  isBreakdownOpen: boolean
  onTogglePicker: (messageId: string) => void
  onToggleBreakdown: (messageId: string) => void
  onToggleReaction: (messageId: string, emoji: string) => void
  onReply: (message: GroupMessage) => void
  onDelete: (messageId: string) => Promise<void> | void
  onMuteUser?: (userId: string, minutes: number) => Promise<void> | void
  onBanUser?: (userId: string, shouldBan: boolean) => Promise<void> | void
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
  canReact,
  canDelete,
  showModControls = false,
  isHighlighted = false,
  myReaction,
  isPickerOpen,
  isBreakdownOpen,
  onTogglePicker,
  onToggleBreakdown,
  onToggleReaction,
  onReply,
  onDelete,
  onMuteUser,
  onBanUser,
  onJumpToMessage,
}: GroupMessageBubbleProps) {
  const [isExpanded, setIsExpanded] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [showModMenu, setShowModMenu] = useState(false)
  const [confirmingBan, setConfirmingBan] = useState(false)
  const [modBusy, setModBusy] = useState(false)

  const rtl = isRtlFirst(message.body)
  const urduFont = isUrdu(message.body)
  const senderName = profile?.nickname || (message.is_admin_post ? 'Urdu Novel Bank' : 'Reader')
  const senderColor = message.is_admin_post ? '#075E54' : profile?.avatar_color || '#128C7E'
  const senderUrdu = isUrdu(senderName)
  const isSenderBanned = Boolean(profile?.is_banned)
  const isSenderMuted = Boolean(profile?.muted_until && new Date(profile.muted_until).getTime() > Date.now())

  const CHARACTER_LIMIT = 450
  const isLong = message.body.length > CHARACTER_LIMIT
  const shouldTruncate = isLong && !isExpanded
  const displayText = shouldTruncate ? message.body.slice(0, CHARACTER_LIMIT) + '...' : message.body

  const sortedEntries = Object.entries(message.reaction_counts ?? {})
    .filter(([, count]) => typeof count === 'number' && count > 0)
    .sort(([emojiA, countA], [emojiB, countB]) => {
      if (countB !== countA) return countB - countA
      const idxA = GROUP_REACTION_EMOJIS.indexOf(emojiA as (typeof GROUP_REACTION_EMOJIS)[number])
      const idxB = GROUP_REACTION_EMOJIS.indexOf(emojiB as (typeof GROUP_REACTION_EMOJIS)[number])
      return (idxA === -1 ? 99 : idxA) - (idxB === -1 ? 99 : idxB)
    })
  const totalCount = sortedEntries.reduce((sum, [, count]) => sum + count, 0)
  const hasReactions = totalCount > 0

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

  async function handleMute(minutes: number) {
    if (!onMuteUser || modBusy) return
    setModBusy(true)
    try {
      await onMuteUser(message.user_id, minutes)
      setShowModMenu(false)
    } finally {
      setModBusy(false)
    }
  }

  async function handleConfirmBan() {
    if (!onBanUser || modBusy) return
    setModBusy(true)
    try {
      await onBanUser(message.user_id, true)
      setConfirmingBan(false)
      setShowModMenu(false)
    } finally {
      setModBusy(false)
    }
  }

  async function handleUnban() {
    if (!onBanUser || modBusy) return
    setModBusy(true)
    try {
      await onBanUser(message.user_id, false)
      setShowModMenu(false)
    } finally {
      setModBusy(false)
    }
  }

  return (
    <div className={`flex w-full ${isOwn ? 'justify-end' : 'justify-start'} px-3 py-1 ${hasReactions ? 'mb-2.5' : ''}`}>
      <div className={`flex flex-col min-w-0 max-w-[84%] sm:max-w-[70%] ${isOwn ? 'items-end' : 'items-start'}`}>
        <div
          className={[
            'relative w-full min-w-0 rounded-lg px-3 pt-2 shadow-bubble',
            hasReactions ? 'pb-3' : 'pb-2',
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
            {showModControls && isSenderBanned && (
              <span className="rounded-full bg-red-100 px-1.5 py-[1px] text-[9.5px] font-semibold text-red-700">
                Banned
              </span>
            )}
            {showModControls && !isSenderBanned && isSenderMuted && (
              <span className="rounded-full bg-amber-100 px-1.5 py-[1px] text-[9.5px] font-semibold text-amber-800">
                Muted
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

        {/* Footer row: compact actions + timestamp + floating reaction picker */}
        <div className="relative mt-1.5 flex flex-wrap items-center justify-between gap-2">
          {isPickerOpen && canReact && (
            <div
              data-reaction-picker
              role="toolbar"
              aria-label="Message reactions"
              className={`absolute bottom-full mb-1.5 ${
                isOwn ? 'right-0' : 'left-0'
              } z-30 flex items-center gap-1 rounded-full border border-black/10 bg-white px-2 py-1 shadow-lg`}
            >
              {GROUP_REACTION_EMOJIS.map((emoji) => {
                const selected = myReaction === emoji
                return (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => onToggleReaction(message.id, emoji)}
                    aria-label={`React with ${emoji}`}
                    aria-pressed={selected}
                    className={`flex h-8 w-8 items-center justify-center rounded-full text-lg leading-none transition-transform active:scale-90 ${
                      selected
                        ? 'bg-[#e7f8f0] ring-1 ring-[#128C7E]/50 scale-105'
                        : 'hover:bg-gray-100 hover:scale-110'
                    }`}
                  >
                    {emoji}
                  </button>
                )
              })}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5">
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

            {canReact && !confirmingDelete && (
              <button
                type="button"
                data-reaction-trigger={message.id}
                onClick={() => onTogglePicker(message.id)}
                className={`inline-flex items-center text-[11px] font-medium transition-colors ${
                  isPickerOpen ? 'text-wa-teal' : 'text-wa-muted hover:text-wa-teal'
                }`}
                aria-label="Add reaction"
                aria-expanded={isPickerOpen}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M22 11v1a10 10 0 1 1-9-10" />
                  <path d="M8 14s1.5 2 4 2 4-2 4-2" />
                  <line x1="9" y1="9" x2="9.01" y2="9" />
                  <line x1="15" y1="9" x2="15.01" y2="9" />
                  <path d="M16 5h6" />
                  <path d="M19 2v6" />
                </svg>
              </button>
            )}

            {canDelete && !confirmingDelete && (
              <button
                type="button"
                onClick={() => {
                  setShowModMenu(false)
                  setConfirmingBan(false)
                  setConfirmingDelete(true)
                }}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-wa-muted hover:text-red-600 transition-colors"
                aria-label="Delete message"
              >
                Delete
              </button>
            )}

            {showModControls && !confirmingDelete && (
              <button
                type="button"
                onClick={() => {
                  setShowModMenu((v) => !v)
                  setConfirmingBan(false)
                }}
                className={`inline-flex items-center gap-0.5 text-[11px] font-medium transition-colors ${
                  showModMenu ? 'text-wa-teal' : 'text-wa-muted hover:text-wa-ink'
                }`}
                aria-label="Admin moderation options"
              >
                Mod ▾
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

        {/* Admin-only quick moderation strip */}
        {showModControls && showModMenu && !confirmingDelete && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-black/5 pt-2 text-[11px]">
            {confirmingBan ? (
              <>
                <span className="font-medium text-red-600">Ban user?</span>
                <button
                  type="button"
                  disabled={modBusy}
                  onClick={handleConfirmBan}
                  className="rounded bg-red-600 px-2 py-0.5 font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                >
                  {modBusy ? '…' : 'Yes'}
                </button>
                <button
                  type="button"
                  disabled={modBusy}
                  onClick={() => setConfirmingBan(false)}
                  className="rounded border border-black/10 bg-white px-2 py-0.5 font-medium text-wa-muted hover:text-wa-ink disabled:opacity-50"
                >
                  Cancel
                </button>
              </>
            ) : (
              <>
                {isSenderMuted ? (
                  <button
                    type="button"
                    disabled={modBusy}
                    onClick={() => handleMute(0)}
                    className="whitespace-nowrap rounded border border-amber-300 bg-amber-50 px-2 py-0.5 font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                  >
                    Unmute
                  </button>
                ) : (
                  MUTE_PRESETS.map((preset) => (
                    <button
                      key={preset.minutes}
                      type="button"
                      disabled={modBusy}
                      onClick={() => handleMute(preset.minutes)}
                      className="whitespace-nowrap rounded border border-black/10 bg-gray-50 px-2 py-0.5 font-medium text-wa-ink hover:bg-gray-100 disabled:opacity-50"
                    >
                      {preset.label}
                    </button>
                  ))
                )}

                {isSenderBanned ? (
                  <button
                    type="button"
                    disabled={modBusy}
                    onClick={handleUnban}
                    className="whitespace-nowrap rounded border border-black/10 bg-gray-50 px-2 py-0.5 font-medium text-wa-ink hover:bg-gray-100 disabled:opacity-50"
                  >
                    Unban
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={modBusy}
                    onClick={() => setConfirmingBan(true)}
                    className="whitespace-nowrap rounded border border-red-200 bg-red-50 px-2 py-0.5 font-medium text-red-700 hover:bg-red-100 disabled:opacity-50"
                  >
                    Ban User
                  </button>
                )}
              </>
            )}
          </div>
        )}
        </div>

        {/* Floating WhatsApp-style combined reaction pill beneath/overlapping bubble bottom edge */}
        {hasReactions && (
          <div
            className={`relative -mt-2 ${isBreakdownOpen ? 'z-30' : 'z-10'} ${
              isOwn ? 'self-end me-2.5' : 'self-start ms-2.5'
            }`}
          >
            <button
              type="button"
              data-reaction-trigger={message.id}
              onClick={() => onToggleBreakdown(message.id)}
              aria-expanded={isBreakdownOpen}
              aria-label={`Reactions: ${sortedEntries.map(([e, c]) => `${e} ${c}`).join(', ')}`}
              className={`flex items-center gap-1 rounded-full border px-2 py-0.5 text-[12px] leading-none shadow-sm transition hover:brightness-95 active:scale-95 ${
                myReaction
                  ? 'border-[#128C7E]/45 bg-[#f2fbf7] text-[#075E54]'
                  : 'border-black/10 bg-white text-wa-ink'
              }`}
            >
              <span className="flex items-center -space-x-0.5">
                {sortedEntries.slice(0, 5).map(([emoji]) => (
                  <span key={emoji} className="leading-none">
                    {emoji}
                  </span>
                ))}
              </span>
              {totalCount > 1 && (
                <span className="text-[11px] font-medium tabular-nums">{totalCount}</span>
              )}
            </button>

            {isBreakdownOpen && (
              <div
                data-reaction-breakdown
                role="dialog"
                aria-label="Reaction breakdown"
                className={`absolute bottom-full mb-1.5 ${
                  isOwn ? 'right-0' : 'left-0'
                } z-30 flex w-max max-w-[calc(100vw-2rem)] flex-wrap items-center gap-1 rounded-full border border-black/10 bg-white px-2 py-1 shadow-lg`}
              >
                {sortedEntries.map(([emoji, count]) => {
                  const isMine = myReaction === emoji
                  const itemClasses = `inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[12px] font-medium leading-none transition-colors ${
                    isMine
                      ? 'border-[#128C7E]/45 bg-[#e7f8f0] text-[#075E54]'
                      : 'border-black/5 bg-gray-50 text-wa-ink'
                  } ${canReact ? 'cursor-pointer hover:brightness-95 active:scale-95' : 'cursor-default'}`

                  return canReact ? (
                    <button
                      key={emoji}
                      type="button"
                      onClick={() => onToggleReaction(message.id, emoji)}
                      aria-pressed={isMine}
                      aria-label={`${emoji} ${count}${isMine ? ' (tap to remove)' : ' (tap to react)'}`}
                      className={itemClasses}
                    >
                      <span>{emoji}</span>
                      <span className="text-[11px] tabular-nums">{count}</span>
                    </button>
                  ) : (
                    <span key={emoji} className={itemClasses}>
                      <span>{emoji}</span>
                      <span className="text-[11px] tabular-nums">{count}</span>
                    </span>
                  )
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
