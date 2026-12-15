import { Navigate } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'

export default function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, isAdmin, loading } = useAuth()

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center text-wa-muted text-sm">Loading…</div>
    )
  }

  if (!user) {
    return <Navigate to="/admin/login" replace />
  }

  // Non-admin reader accounts (e.g. Google OAuth) redirect home to avoid /admin/login loops
  if (!isAdmin) {
    return <Navigate to="/" replace />
  }

  return <>{children}</>
}
