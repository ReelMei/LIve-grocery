import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react"
import { ApiError, apiRequest } from "../api"

interface SessionUser {
  id: string
  name: string
  email: string
  isAdmin: boolean
}

type Session = { user: SessionUser; token: string }
type AuthState =
  | { status: "anonymous" | "restoring" | "unavailable" }
  | { status: "authenticated"; session: Session }

interface AuthContextValue {
  state: AuthState
  authenticate: (credentials: { email: string; password: string; name?: string }) => Promise<void>
  logout: () => void
  retry: () => void
  expireSession: (token: string) => void
}

const tokenKey = "grocery.session"
const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>(() => ({
    status: localStorage.getItem(tokenKey) ? "restoring" : "anonymous",
  }))
  const [attempt, setAttempt] = useState(0)
  const restoration = useRef<AbortController | null>(null)

  const logout = useCallback(() => {
    restoration.current?.abort()
    localStorage.removeItem(tokenKey)
    setState({ status: "anonymous" })
  }, [])

  const authenticate: AuthContextValue["authenticate"] = async (credentials) => {
    const path = credentials.name === undefined ? "/auth/login" : "/auth/register"
    const session = await apiRequest<Session>(path, {
      method: "POST",
      body: JSON.stringify(credentials),
    })
    restoration.current?.abort()
    localStorage.setItem(tokenKey, session.token)
    setState({ status: "authenticated", session })
  }

  useEffect(() => {
    const token = localStorage.getItem(tokenKey)
    if (!token) {
      setState({ status: "anonymous" })
      return
    }

    const controller = new AbortController()
    restoration.current = controller
    const isCurrentAttempt = () => {
      if (controller.signal.aborted) return false
      if (localStorage.getItem(tokenKey) === token) return true
      setAttempt((previous) => previous + 1)
      return false
    }

    apiRequest<{ user: SessionUser }>("/auth/me", { signal: controller.signal }, token)
      .then(({ user }) => {
        if (isCurrentAttempt()) setState({ status: "authenticated", session: { user, token } })
      })
      .catch((error: unknown) => {
        if (!isCurrentAttempt()) return
        if (error instanceof ApiError && error.status === 401) {
          localStorage.removeItem(tokenKey)
          setState({ status: "anonymous" })
        } else {
          setState({ status: "unavailable" })
        }
      })
    return () => controller.abort()
  }, [attempt])

  const retry = () => {
    restoration.current?.abort()
    if (!localStorage.getItem(tokenKey)) {
      setState({ status: "anonymous" })
      return
    }
    setState({ status: "restoring" })
    setAttempt((previous) => previous + 1)
  }

  const expireSession = useCallback((token: string) => {
    if (localStorage.getItem(tokenKey) === token) logout()
  }, [logout])

  return (
    <AuthContext.Provider value={{ state, authenticate, logout, retry, expireSession }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) throw new Error("useAuth must be used within AuthProvider")
  return context
}
