import { useState } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import { channelName } from '../lib/supabase'
import PoweredByBadge from '../components/PoweredByBadge'

export default function AdminLogin() {
  const { user, isAdmin, loading, signIn, signOut } = useAuth()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [signingOut, setSigningOut] = useState(false)

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-wa-bg text-sm text-wa-muted">
        Loading…
      </div>
    )
  }

  if (user && isAdmin) {
    return <Navigate to="/admin" replace />
  }

  async function handleReaderSignOut() {
    setSigningOut(true)
    await signOut()
    setSigningOut(false)
  }

  if (user && !isAdmin) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-wa-bg px-4 gap-3">
        <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-sm text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-wa-header text-xl font-semibold text-white">
            {channelName.charAt(0)}
          </div>
          <h1 className="text-lg font-semibold text-wa-ink">{channelName} Admin</h1>
          <p className="mt-2 text-sm text-wa-muted">
            You are signed in as a reader account
            {user.email ? ` (${user.email})` : ''}. Sign out to access Admin Login.
          </p>

          <button
            type="button"
            onClick={handleReaderSignOut}
            disabled={signingOut}
            className="mt-5 w-full rounded-lg bg-wa-teal py-2.5 text-sm font-semibold text-white disabled:opacity-60"
          >
            {signingOut ? 'Signing out…' : 'Sign out'}
          </button>

          <Link
            to="/"
            className="mt-3 inline-block text-xs font-medium text-wa-teal hover:underline"
          >
            Back to Home
          </Link>
        </div>
        <PoweredByBadge />
      </div>
    )
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setSubmitting(true)
    setError(null)
    const { error: signInError, isAdmin: verifiedAdmin } = await signIn(email, password)
    setSubmitting(false)
    if (signInError) {
      setError('Incorrect email or password.')
      return
    }
    if (!verifiedAdmin) {
      setError('This account does not have admin privileges.')
      return
    }
    navigate('/admin')
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-wa-bg px-4 gap-3">
      <form onSubmit={handleSubmit} className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-sm">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-wa-header text-xl font-semibold text-white">
          {channelName.charAt(0)}
        </div>
        <h1 className="text-center text-lg font-semibold text-wa-ink">{channelName} Admin</h1>
        <p className="mt-1 text-center text-sm text-wa-muted">Sign in to manage questions & responses</p>

        <label className="mt-5 block text-xs font-medium text-wa-muted">Email</label>
        <input
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="mt-1 w-full rounded-lg border border-black/10 px-3 py-2.5 text-sm outline-none focus:border-wa-teal"
        />

        <label className="mt-3 block text-xs font-medium text-wa-muted">Password</label>
        <input
          type="password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="mt-1 w-full rounded-lg border border-black/10 px-3 py-2.5 text-sm outline-none focus:border-wa-teal"
        />

        {error && <p className="mt-3 text-xs text-red-600">{error}</p>}

        <button
          type="submit"
          disabled={submitting}
          className="mt-5 w-full rounded-lg bg-wa-teal py-2.5 text-sm font-semibold text-white disabled:opacity-60"
        >
          {submitting ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
      <PoweredByBadge />
    </div>
  )
}
