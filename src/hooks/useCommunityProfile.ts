import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from './useAuth'
import type { CommunityProfile } from '../types'

const IN_APP_WEBVIEW_RE = /FBAN|FBAV|Instagram|\bwv\b|Line\/|Snapchat|Twitter/i

export function detectInAppWebView(): boolean {
  if (typeof navigator === 'undefined') return false
  return IN_APP_WEBVIEW_RE.test(navigator.userAgent || '')
}

function mapProfileError(err: { code?: string; message?: string } | null): string {
  if (!err) return 'Could not save your display name. Please try again.'
  const msg = (err.message || '').toLowerCase()
  if (err.code === '23505' || msg.includes('duplicate key') || msg.includes('unique')) {
    return 'That display name is already taken. Please choose another one.'
  }
  if (msg.includes('reserved')) {
    return 'This display name is reserved and cannot be used.'
  }
  if (msg.includes('between 2 and 24')) {
    return 'Display name must be between 2 and 24 characters.'
  }
  if (msg.includes('profile_muted')) {
    return 'You cannot edit your profile while muted.'
  }
  if (msg.includes('profile_banned')) {
    return 'Your account is banned from editing profile settings.'
  }
  if (msg.includes('profile_not_found')) {
    return 'Your profile could not be found. Please refresh and try again.'
  }
  if (msg.includes('not_authenticated')) {
    return 'Please sign in with Google first.'
  }
  if (msg.includes('invalid_avatar_color')) {
    return 'Please choose a valid badge color.'
  }
  return err.message || 'Could not save your display name. Please try again.'
}

export function useCommunityProfile() {
  const { user, isAdmin, loading: authLoading, signOut } = useAuth()
  const [profile, setProfile] = useState<CommunityProfile | null>(null)
  const [profileLoading, setProfileLoading] = useState(false)
  const [webViewWarning, setWebViewWarning] = useState(false)
  const [oauthError, setOauthError] = useState<string | null>(null)
  const [nowTick, setNowTick] = useState(() => Date.now())

  const isInAppWebView = detectInAppWebView()
  const reqIdRef = useRef(0)

  const fetchProfile = useCallback(async (userId: string) => {
    const reqId = ++reqIdRef.current
    setProfileLoading(true)
    try {
      const { data, error } = await supabase
        .from('community_profiles')
        .select('user_id, nickname, avatar_color, is_banned, muted_until, created_at')
        .eq('user_id', userId)
        .maybeSingle()

      if (reqId !== reqIdRef.current) return null
      if (error) {
        setProfile(null)
        return null
      }
      const next = (data as CommunityProfile | null) ?? null
      setProfile(next)
      return next
    } finally {
      if (reqId === reqIdRef.current) {
        setProfileLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    if (authLoading) return
    if (!user?.id) {
      reqIdRef.current += 1
      setProfile(null)
      setProfileLoading(false)
      return
    }
    fetchProfile(user.id)
  }, [authLoading, user?.id, fetchProfile])

  // Live profile sync (Mute, Unmute, Ban, Unban, Rename, Delete) for the signed-in user
  useEffect(() => {
    if (authLoading || !user?.id) return
    const userId = user.id

    const channel = supabase
      .channel(`community-profile-${userId}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'community_profiles',
          filter: `user_id=eq.${userId}`,
        },
        (payload) => {
          const updated = payload.new as Partial<CommunityProfile> | null
          if (!updated || updated.user_id !== userId) return
          setProfile((prev) => (prev ? { ...prev, ...updated } : (updated as CommunityProfile)))
          setNowTick(Date.now())
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'DELETE',
          schema: 'public',
          table: 'community_profiles',
          filter: `user_id=eq.${userId}`,
        },
        (payload) => {
          const deletedUserId = (payload.old as { user_id?: string } | null)?.user_id
          if (deletedUserId && deletedUserId !== userId) return
          setProfile(null)
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [authLoading, user?.id])

  // Auto-clear mute state once muted_until passes while the user stays in a thread
  useEffect(() => {
    if (!profile?.muted_until) return
    const targetMs = new Date(profile.muted_until).getTime()
    if (Number.isNaN(targetMs)) return
    const msLeft = targetMs - Date.now()
    if (msLeft <= 0) {
      if (nowTick < targetMs) {
        setNowTick(Date.now())
      }
      return
    }
    const timer = setTimeout(() => setNowTick(Date.now()), Math.min(msLeft + 250, 2147483647))
    return () => clearTimeout(timer)
  }, [profile?.muted_until, nowTick])

  const refreshProfile = useCallback(async () => {
    if (!user?.id) return null
    return fetchProfile(user.id)
  }, [user?.id, fetchProfile])

  const signInWithGoogle = useCallback(async () => {
    setOauthError(null)
    if (isInAppWebView) {
      setWebViewWarning(true)
      return { blockedByWebView: true as const, error: null }
    }

    try {
      sessionStorage.setItem('unb_oauth_return_to', '/?tab=groups')
    } catch {
      // Ignore storage errors in restricted environments
    }

    const redirectTo = window.location.origin + window.location.pathname + window.location.search
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo, skipBrowserRedirect: true },
    })

    if (error || !data?.url) {
      try {
        sessionStorage.removeItem('unb_oauth_return_to')
      } catch {
        // Ignore storage errors
      }
      setOauthError(error?.message || 'Could not start Google sign-in. Please try again.')
      return {
        blockedByWebView: false as const,
        error: error ?? new Error('Missing OAuth redirect URL'),
      }
    }

    window.location.replace(data.url)
    return { blockedByWebView: false as const, error: null }
  }, [isInAppWebView])

  const createProfile = useCallback(
    async (nickname: string, avatarColor: string): Promise<{ profile: CommunityProfile | null; error: string | null }> => {
      if (!user?.id) {
        return { profile: null, error: 'Please sign in with Google first.' }
      }

      const { data, error } = await supabase
        .from('community_profiles')
        .insert({
          user_id: user.id,
          nickname: nickname.trim(),
          avatar_color: avatarColor,
        })
        .select('user_id, nickname, avatar_color, is_banned, muted_until, created_at')
        .single()

      if (error || !data) {
        return { profile: null, error: mapProfileError(error) }
      }

      const created = data as CommunityProfile
      setProfile(created)
      return { profile: created, error: null }
    },
    [user?.id]
  )

  const updateProfile = useCallback(
    async (nickname: string, avatarColor: string): Promise<{ profile: CommunityProfile | null; error: string | null }> => {
      if (!user?.id) {
        return { profile: null, error: 'Please sign in with Google first.' }
      }

      const { data, error } = await supabase
        .rpc('update_my_community_profile', {
          p_nickname: nickname.trim(),
          p_avatar_color: avatarColor,
        })
        .single()

      if (error || !data) {
        return { profile: null, error: mapProfileError(error) }
      }

      const updated = data as CommunityProfile
      setProfile(updated)
      return { profile: updated, error: null }
    },
    [user?.id]
  )

  const isBanned = Boolean(profile?.is_banned)
  const isMuted = Boolean(profile?.muted_until && new Date(profile.muted_until).getTime() > nowTick)

  return {
    user,
    isAdmin,
    authLoading,
    profile,
    profileLoading,
    isBanned,
    isMuted,
    mutedUntil: profile?.muted_until ?? null,
    isInAppWebView,
    webViewWarning,
    setWebViewWarning,
    oauthError,
    signInWithGoogle,
    createProfile,
    updateProfile,
    refreshProfile,
    signOut,
  }
}
