import { useEffect, useState } from 'react'
import { isRtlFirst, isUrdu } from '../lib/isUrdu'
import type { CommunityProfile } from '../types'

const AVATAR_COLORS = [
  '#128C7E',
  '#075E54',
  '#2563EB',
  '#7C3AED',
  '#DB2777',
  '#D97706',
  '#DC2626',
  '#059669',
]

const ZERO_WIDTH_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g

interface GroupNicknameModalProps {
  mode?: 'create' | 'edit'
  initialNickname?: string
  initialAvatarColor?: string
  onCreate: (nickname: string, avatarColor: string) => Promise<{ profile: CommunityProfile | null; error: string | null }>
  onCancel: () => void
  onSignOut?: () => Promise<void> | void
}

export default function GroupNicknameModal({
  mode = 'create',
  initialNickname = '',
  initialAvatarColor = AVATAR_COLORS[0],
  onCreate,
  onCancel,
  onSignOut,
}: GroupNicknameModalProps) {
  const isEdit = mode === 'edit'
  // Privacy guarantee: in create mode, always starts empty — never pre-filled from Google email or full_name
  const [nickname, setNickname] = useState(isEdit ? initialNickname : '')
  const [avatarColor, setAvatarColor] = useState(isEdit ? initialAvatarColor || AVATAR_COLORS[0] : AVATAR_COLORS[0])
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (mode === 'edit') {
      setNickname(initialNickname)
      setAvatarColor(initialAvatarColor || AVATAR_COLORS[0])
    } else {
      setNickname('')
      setAvatarColor(AVATAR_COLORS[0])
    }
    setError(null)
  }, [mode, initialNickname, initialAvatarColor])

  const cleanedPreview = nickname.replace(ZERO_WIDTH_RE, '').replace(/\s+/g, ' ').trim()
  const previewRtl = isRtlFirst(cleanedPreview)
  const previewUrdu = isUrdu(cleanedPreview)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (submitting) return

    const clean = nickname.replace(ZERO_WIDTH_RE, '').replace(/\s+/g, ' ').trim()
    if (clean.length < 2 || clean.length > 24) {
      setError('Display name must be between 2 and 24 characters.')
      return
    }

    setSubmitting(true)
    setError(null)
    const { error: submitErr } = await onCreate(clean, avatarColor)
    setSubmitting(false)

    if (submitErr) {
      setError(submitErr)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 sm:items-center p-0 sm:p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm rounded-t-2xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-xl sm:rounded-2xl"
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-wa-ink">
              {isEdit ? 'Edit your Display Name' : 'Choose your Display Name'}
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-wa-muted">
              {isEdit
                ? 'Update how your name and color appear in group discussions.'
                : 'Pick a display name to join group discussions. You can edit it anytime.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close"
            className="rounded-full p-1 text-wa-muted hover:bg-black/5 hover:text-wa-ink"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        {!isEdit && (
          <div className="mt-3 rounded-lg border border-wa-teal/20 bg-wa-teal/5 px-3 py-2 text-[11.5px] leading-relaxed text-wa-ink">
            <span className="font-semibold text-wa-teal">Privacy protected:</span> Your Google name and email stay strictly private and are never visible to other readers.
          </div>
        )}

        {/* Live preview */}
        <div className="mt-4 flex items-center gap-2.5 rounded-xl bg-gray-50 px-3 py-2.5 border border-black/5">
          <span
            className="flex h-8 w-8 flex-none items-center justify-center rounded-full text-xs font-bold text-white shadow-sm"
            style={{ backgroundColor: avatarColor }}
          >
            {(cleanedPreview.charAt(0) || '?').toUpperCase()}
          </span>
          <div className="min-w-0 flex-1">
            <p
              dir="auto"
              style={{ color: avatarColor, unicodeBidi: 'plaintext' }}
              className={`truncate text-xs font-semibold ${previewUrdu ? 'urdu-text' : ''} ${previewRtl ? 'text-right' : 'text-left'}`}
            >
              {cleanedPreview || 'Your Display Name'}
            </p>
            <p className="text-[10px] text-wa-muted">Preview in group chat</p>
          </div>
        </div>

        <label className="mt-4 block text-xs font-medium text-wa-muted">
          Display Name (2–24 chars)
        </label>
        <input
          type="text"
          value={nickname}
          onChange={(e) => {
            setNickname(e.target.value)
            if (error) setError(null)
          }}
          dir="auto"
          style={{ unicodeBidi: 'plaintext' }}
          placeholder="e.g. Ali, Hina, or NovelLover"
          maxLength={24}
          autoFocus
          className="mt-1 w-full rounded-lg border border-black/15 px-3 py-2.5 text-[0.95rem] text-wa-ink outline-none focus:border-wa-teal"
        />

        <label className="mt-3.5 block text-xs font-medium text-wa-muted">Badge color</label>
        <div className="mt-1.5 flex flex-wrap items-center gap-2.5">
          {AVATAR_COLORS.map((color) => {
            const selected = avatarColor === color
            return (
              <button
                key={color}
                type="button"
                onClick={() => setAvatarColor(color)}
                aria-label={`Select color ${color}`}
                className={`h-7 w-7 rounded-full transition-transform ${
                  selected ? 'scale-110 ring-2 ring-offset-2 ring-wa-ink' : 'opacity-80 hover:opacity-100'
                }`}
                style={{ backgroundColor: color }}
              />
            )
          })}
        </div>

        {error && <p className="mt-3 text-xs font-medium text-red-600">{error}</p>}

        <div className="mt-5 flex gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={submitting}
            className="flex-1 rounded-lg border border-black/10 py-2.5 text-sm font-medium text-wa-muted hover:bg-gray-50 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || cleanedPreview.length < 2}
            className="flex-1 rounded-lg bg-wa-teal py-2.5 text-sm font-semibold text-white shadow-sm disabled:opacity-50"
          >
            {submitting ? 'Saving…' : isEdit ? 'Save changes' : 'Save & Join'}
          </button>
        </div>

        {!isEdit && onSignOut && (
          <div className="mt-3 text-center">
            <button
              type="button"
              onClick={() => onSignOut()}
              className="text-[11px] text-wa-muted hover:text-wa-ink hover:underline"
            >
              Sign out of Google account
            </button>
          </div>
        )}
      </form>
    </div>
  )
}
