import { useEffect, useRef, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'

async function checkIsAdmin(userId: string): Promise<boolean> {
  try {
    const { data, error } = await supabase
      .from('admin_users')
      .select('user_id')
      .eq('user_id', userId)
      .maybeSingle()

    return !error && Boolean(data?.user_id)
  } catch {
    return false
  }
}

export function useAuth() {
  const [session, setSession] = useState<Session | null>(null)
  const [isAdmin, setIsAdmin] = useState(false)
  const [loading, setLoading] = useState(true)

  const checkedUserIdRef = useRef<string | null>(null)
  const reqIdRef = useRef(0)

  useEffect(() => {
    let mounted = true

    async function syncSession(nextSession: Session | null) {
      const reqId = ++reqIdRef.current
      const userId = nextSession?.user?.id ?? null

      if (!userId) {
        checkedUserIdRef.current = null
        if (!mounted) return
        setSession(null)
        setIsAdmin(false)
        setLoading(false)
        return
      }

      // Only show loading while verifying a newly switched user; ignore silent token refreshes
      if (checkedUserIdRef.current !== userId && mounted) {
        setLoading(true)
      }

      const adminOk = await checkIsAdmin(userId)
      if (!mounted || reqId !== reqIdRef.current) return

      checkedUserIdRef.current = userId
      setSession(nextSession)
      setIsAdmin(adminOk)
      setLoading(false)
    }

    supabase.auth.getSession().then(({ data }) => {
      syncSession(data.session)
    })

    const { data: listener } = supabase.auth.onAuthStateChange((_event, newSession) => {
      syncSession(newSession)
    })

    return () => {
      mounted = false
      listener.subscription.unsubscribe()
    }
  }, [])

  async function signIn(email: string, password: string) {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) {
      return { error, isAdmin: false }
    }

    const userId = data.user?.id
    if (!userId) {
      await supabase.auth.signOut()
      return { error: null, isAdmin: false }
    }

    const adminOk = await checkIsAdmin(userId)
    if (!adminOk) {
      await supabase.auth.signOut()
      return { error: null, isAdmin: false }
    }

    reqIdRef.current += 1
    checkedUserIdRef.current = userId
    setSession(data.session)
    setIsAdmin(true)
    setLoading(false)
    return { error: null, isAdmin: true }
  }

  async function signOut() {
    reqIdRef.current += 1
    checkedUserIdRef.current = null
    await supabase.auth.signOut()
    setSession(null)
    setIsAdmin(false)
    setLoading(false)
  }

  return { session, user: session?.user ?? null, isAdmin, loading, signIn, signOut }
}
