import { useState, useRef, useEffect } from 'react'
import { isUrdu } from '../lib/isUrdu'
import { linkify } from '../lib/linkify'

type Variant = 'reader' | 'reader-pending' | 'channel'

interface ChatBubbleProps {
  id?: string
  text: string
  variant: Variant
  /** Shown above the bubble text — e.g. the channel name on admin replies. */
  label?: string
  timestamp?: string
  showTick?: boolean
  reactions?: Record<string, number>
  myReactions?: string[]
  isPickerOpen?: boolean
  isBreakdownOpen?: boolean
  onTogglePicker?: (id: string) => void
  onToggleBreakdown?: (id: string) => void
  onReact?: (id: string, reaction: string) => void
}

function formatTime(iso?: string) {
  if (!iso) return ''
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  } catch {
    return ''
  }
}

const EMOJIS = ['👍', '❤️', '😂', '😮', '🙏'] as const

export default function ChatBubble({
  id,
  text,
  variant,
  label,
  timestamp,
  showTick,
  reactions,
  myReactions = [],
  isPickerOpen: controlledPickerOpen,
  isBreakdownOpen: controlledBreakdownOpen,
  onTogglePicker,
  onToggleBreakdown,
  onReact,
}: ChatBubbleProps) {
  const rtl = isUrdu(text)
  const isOutgoingSide = variant === 'channel'
  const canReact = Boolean(variant === 'channel' && id && onReact)

  const bubbleColor =
    variant === 'channel' ? 'bg-wa-outgoing' : variant === 'reader-pending' ? 'bg-white/70' : 'bg-wa-incoming'

  const [localPopover, setLocalPopover] = useState<'picker' | 'breakdown' | null>(null)
  const [pickerPosition, setPickerPosition] = useState<'top' | 'bottom'>('top')
  const bubbleRef = useRef<HTMLDivElement>(null)
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastTapRef = useRef<number>(0)

  const isPickerOpen = controlledPickerOpen !== undefined ? controlledPickerOpen : localPopover === 'picker'
  const isBreakdownOpen = controlledBreakdownOpen !== undefined ? controlledBreakdownOpen : localPopover === 'breakdown'

  const [isExpanded, setIsExpanded] = useState(false)
  const CHARACTER_LIMIT = 350
  const isLong = text.length > CHARACTER_LIMIT
  const shouldTruncate = isLong && !isExpanded
  const displayText = shouldTruncate ? text.slice(0, CHARACTER_LIMIT) + '...' : text

  useEffect(() => {
    return () => {
      if (pressTimer.current) clearTimeout(pressTimer.current)
    }
  }, [])

  // Close uncontrolled fallback popover on outside tap or Escape
  useEffect(() => {
    if (controlledPickerOpen !== undefined || controlledBreakdownOpen !== undefined || !localPopover) return

    function handleDocPointerDown(e: PointerEvent) {
      const target = e.target as HTMLElement | null
      if (
        target?.closest('[data-reaction-picker]') ||
        target?.closest('[data-reaction-breakdown]') ||
        target?.closest('[data-reaction-trigger]')
      ) {
        return
      }
      setLocalPopover(null)
    }

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setLocalPopover(null)
    }

    document.addEventListener('pointerdown', handleDocPointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handleDocPointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [controlledPickerOpen, controlledBreakdownOpen, localPopover])

  const updatePickerDirection = () => {
    if (bubbleRef.current) {
      const rect = bubbleRef.current.getBoundingClientRect()
      setPickerPosition(rect.top < 60 ? 'bottom' : 'top')
    }
  }

  const openPicker = () => {
    if (!canReact || !id) return
    updatePickerDirection()
    if (onTogglePicker) {
      if (!isPickerOpen) onTogglePicker(id)
    } else {
      setLocalPopover('picker')
    }
  }

  const togglePicker = () => {
    if (!canReact || !id) return
    updatePickerDirection()
    if (onTogglePicker) {
      onTogglePicker(id)
    } else {
      setLocalPopover((curr) => (curr === 'picker' ? null : 'picker'))
    }
  }

  const toggleBreakdown = () => {
    if (!id) return
    if (onToggleBreakdown) {
      onToggleBreakdown(id)
    } else {
      setLocalPopover((curr) => (curr === 'breakdown' ? null : 'breakdown'))
    }
  }

  const closePopover = () => {
    if (onTogglePicker && isPickerOpen && id) {
      onTogglePicker(id)
    } else if (onToggleBreakdown && isBreakdownOpen && id) {
      onToggleBreakdown(id)
    } else {
      setLocalPopover(null)
    }
  }

  const handlePointerDown = (e: React.PointerEvent) => {
    if (!canReact) return
    if (e.button !== 0 && e.pointerType === 'mouse') return

    const target = e.target as HTMLElement
    if (
      target.closest('[data-expand-toggle]') ||
      target.closest('[data-reaction-trigger]') ||
      target.closest('[data-reaction-picker]') ||
      target.closest('[data-reaction-breakdown]') ||
      target.closest('a')
    ) {
      return
    }

    const now = Date.now()
    if (now - lastTapRef.current < 300) {
      if (pressTimer.current) clearTimeout(pressTimer.current)
      openPicker()
      return
    }
    lastTapRef.current = now

    pressTimer.current = setTimeout(() => {
      openPicker()
    }, 500)
  }

  const cancelPress = () => {
    if (pressTimer.current) {
      clearTimeout(pressTimer.current)
      pressTimer.current = null
    }
  }

  const handleContextMenu = (e: React.MouseEvent) => {
    if (!canReact) return
    const target = e.target as HTMLElement
    if (
      target.closest('[data-expand-toggle]') ||
      target.closest('[data-reaction-trigger]') ||
      target.closest('a')
    ) {
      return
    }
    e.preventDefault()
    openPicker()
  }

  const sortedEntries = Object.entries(reactions ?? {})
    .filter(([, count]) => typeof count === 'number' && count > 0)
    .sort(([emojiA, countA], [emojiB, countB]) => {
      if (countB !== countA) return countB - countA
      const idxA = EMOJIS.indexOf(emojiA as (typeof EMOJIS)[number])
      const idxB = EMOJIS.indexOf(emojiB as (typeof EMOJIS)[number])
      return (idxA === -1 ? 99 : idxA) - (idxB === -1 ? 99 : idxB)
    })
  const totalCount = sortedEntries.reduce((sum, [, count]) => sum + count, 0)
  const hasReactions = totalCount > 0
  const hasMyReaction = myReactions.some((emoji) => (reactions?.[emoji] ?? 0) > 0)
  const showFooter = Boolean(canReact || timestamp || showTick || variant === 'reader-pending')

  return (
    <div className={`flex w-full ${isOutgoingSide ? 'justify-end' : 'justify-start'} px-3 py-1 ${hasReactions ? 'mb-2.5' : ''}`}>
      <div className={`flex flex-col min-w-0 max-w-[82%] sm:max-w-[70%] ${isOutgoingSide ? 'items-end' : 'items-start'}`}>
        <div
          ref={bubbleRef}
          onPointerDown={handlePointerDown}
          onPointerUp={cancelPress}
          onPointerMove={cancelPress}
          onPointerCancel={cancelPress}
          onContextMenu={handleContextMenu}
          style={
            variant === 'channel'
              ? ({
                  WebkitUserSelect: 'none',
                  MozUserSelect: 'none',
                  userSelect: 'none',
                  WebkitTouchCallout: 'none',
                } as React.CSSProperties)
              : undefined
          }
          className={[
            'relative w-full min-w-0 rounded-lg px-3 pt-2 shadow-bubble',
            hasReactions ? 'pb-3' : 'pb-2',
            bubbleColor,
            isOutgoingSide ? 'bubble-tail-out' : 'bubble-tail-in',
            variant === 'reader-pending' ? 'border border-dashed border-wa-muted/40' : '',
          ].join(' ')}
        >
          {label && <p className="text-xs font-semibold text-wa-teal mb-0.5">{label}</p>}
          <div
            dir="auto"
            style={{ unicodeBidi: 'plaintext' }}
            className={[
              'whitespace-pre-wrap break-words text-[0.95rem] leading-relaxed text-wa-ink',
              rtl ? 'urdu-text' : '',
            ].join(' ')}
          >
            {variant === 'channel' ? linkify(displayText) : displayText}
            {shouldTruncate && (
              <button
                type="button"
                data-expand-toggle="true"
                onClick={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  setIsExpanded(true)
                }}
                onPointerDown={(e) => e.stopPropagation()}
                className="text-wa-teal font-medium cursor-pointer select-none mx-1 inline-block bg-transparent border-none p-0"
                style={{ touchAction: 'manipulation' }}
              >
                Read more
              </button>
            )}
          </div>
          {isLong && isExpanded && (
            <button
              type="button"
              data-expand-toggle="true"
              onClick={(e) => {
                e.preventDefault()
                e.stopPropagation()
                setIsExpanded(false)
              }}
              onPointerDown={(e) => e.stopPropagation()}
              className={`text-wa-teal text-[0.9rem] font-medium cursor-pointer select-none mt-1 block w-full bg-transparent border-none p-0 ${
                rtl ? 'text-right' : 'text-left'
              }`}
              style={{ touchAction: 'manipulation' }}
            >
              Show less
            </button>
          )}

          {showFooter && (
            <div className="relative mt-1.5 flex items-center justify-between gap-2">
              {isPickerOpen && canReact && (
                <div
                  data-reaction-picker
                  role="toolbar"
                  aria-label="Message reactions"
                  onPointerDown={(e) => e.stopPropagation()}
                  className={`absolute ${
                    pickerPosition === 'bottom' ? 'top-full mt-1.5' : 'bottom-full mb-1.5'
                  } ${
                    isOutgoingSide ? 'right-0' : 'left-0'
                  } z-30 flex w-max max-w-[calc(100vw-2rem)] items-center gap-1 rounded-full border border-black/10 bg-white px-2 py-1 shadow-lg`}
                >
                  {EMOJIS.map((emoji) => {
                    const selected = myReactions.includes(emoji)
                    return (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => {
                          closePopover()
                          if (id && onReact) onReact(id, emoji)
                        }}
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

              <div className="flex items-center gap-2">
                {canReact && (
                  <button
                    type="button"
                    data-reaction-trigger={id}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation()
                      togglePicker()
                    }}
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
              </div>

              <div className={`flex items-center gap-1 flex-none ${rtl && !canReact ? 'order-first' : ''}`}>
                {variant === 'reader-pending' && (
                  <span className="text-[11px] italic text-wa-muted">Sent · awaiting reply</span>
                )}
                {timestamp && <span className="text-[10px] text-wa-muted">{formatTime(timestamp)}</span>}
                {showTick && (
                  <svg width="14" height="10" viewBox="0 0 16 11" className="text-wa-muted" fill="none">
                    <path
                      d="M1 5.5L5 9.5L11.5 1.5M5.5 9.5L15 1"
                      stroke="currentColor"
                      strokeWidth="1.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Floating WhatsApp-style combined reaction pill beneath/overlapping bubble bottom edge */}
        {hasReactions && (
          <div
            className={`relative -mt-2 ${isBreakdownOpen ? 'z-30' : 'z-10'} ${
              isOutgoingSide ? 'self-end me-2.5' : 'self-start ms-2.5'
            }`}
          >
            <button
              type="button"
              data-reaction-trigger={id}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation()
                toggleBreakdown()
              }}
              aria-expanded={isBreakdownOpen}
              aria-label={`Reactions: ${sortedEntries.map(([e, c]) => `${e} ${c}`).join(', ')}`}
              className={`flex items-center gap-1 rounded-full border px-2 py-0.5 text-[12px] leading-none shadow-sm transition hover:brightness-95 active:scale-95 ${
                hasMyReaction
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
                onPointerDown={(e) => e.stopPropagation()}
                className={`absolute bottom-full mb-1.5 ${
                  isOutgoingSide ? 'right-0' : 'left-0'
                } z-30 flex w-max max-w-[calc(100vw-2rem)] flex-wrap items-center gap-1 rounded-full border border-black/10 bg-white px-2 py-1 shadow-lg`}
              >
                {sortedEntries.map(([emoji, count]) => {
                  const isMine = myReactions.includes(emoji)
                  const itemClasses = `inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[12px] font-medium leading-none transition-colors ${
                    isMine
                      ? 'border-[#128C7E]/45 bg-[#e7f8f0] text-[#075E54]'
                      : 'border-black/5 bg-gray-50 text-wa-ink'
                  } ${canReact ? 'cursor-pointer hover:brightness-95 active:scale-95' : 'cursor-default'}`

                  return canReact && id && onReact ? (
                    <button
                      key={emoji}
                      type="button"
                      onClick={() => {
                        closePopover()
                        onReact(id, emoji)
                      }}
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
