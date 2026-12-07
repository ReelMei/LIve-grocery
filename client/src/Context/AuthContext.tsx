import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react"
import { ApiError, apiRequest } from "../api"

interface SessionUser {
  id: string
  name: string
  email: string
  isAdmin: boolean
  role?: "courier"
}

type Session = { user: SessionUser; token: string }
type AuthState =
  | { status: "anonymous" | "restoring" | "unavailable" }
  | { status: "authenticated"; session: Session }

interface AuthContextValue {
  state: AuthState
  authenticate: (credentials: { email: string; password: string } & (
    { name?: string; role?: never } | { name?: never; role: "courier" }
  )) => Promise<void>
  logout: () => void
  retry: () => void
  expireSession: (token: string) => void
}

const tokenKey = "grocery.session"
const AuthContext = createContext<AuthContextValue | null>(null)

function storedToken() {
  try {
    return localStorage.getItem(tokenKey)
  } catch {
    return null
  }
}

function persistToken(token: string | null) {
  try {
    if (token === null) localStorage.removeItem(tokenKey)
    else localStorage.setItem(tokenKey, token)
  } catch {
    // The current tab can still use its in-memory session.
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>(() => ({
    status: storedToken() ? "restoring" : "anonymous",
  }))
  const [attempt, setAttempt] = useState(0)
  const restoration = useRef<AbortController | null>(null)
  const activeToken = useRef(storedToken())

  const logout = useCallback(() => {
    restoration.current?.abort()
    if (storedToken() === activeToken.current) persistToken(null)
    activeToken.current = null
    setState({ status: "anonymous" })
  }, [])

  const authenticate: AuthContextValue["authenticate"] = async (credentials) => {
    const path = credentials.name === undefined ? "/auth/login" : "/auth/register"
    const session = await apiRequest<Session>(path, {
      method: "POST",
      body: JSON.stringify(credentials),
    })
    restoration.current?.abort()
    persistToken(session.token)
    activeToken.current = session.token
    setState({ status: "authenticated", session })
  }

  useEffect(() => {
    const token = storedToken()
    activeToken.current = token
    if (!token) {
      setState({ status: "anonymous" })
      return
    }

    const controller = new AbortController()
    restoration.current = controller
    const isCurrentAttempt = () => {
      if (controller.signal.aborted) return false
      if (storedToken() === token) return true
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
          persistToken(null)
          activeToken.current = null
          setState({ status: "anonymous" })
        } else {
          setState({ status: "unavailable" })
        }
      })
    return () => controller.abort()
  }, [attempt])

  useEffect(() => {
    const syncSession = (event: StorageEvent) => {
      if (event.key !== null && event.key !== tokenKey) return
      const token = storedToken()
      if (token === activeToken.current) return
      restoration.current?.abort()
      activeToken.current = token
      setState({ status: token ? "restoring" : "anonymous" })
      setAttempt((previous) => previous + 1)
    }
    window.addEventListener("storage", syncSession)
    return () => window.removeEventListener("storage", syncSession)
  }, [])

  const retry = () => {
    restoration.current?.abort()
    if (!storedToken()) {
      setState({ status: "anonymous" })
      return
    }
    setState({ status: "restoring" })
    setAttempt((previous) => previous + 1)
  }

  const expireSession = useCallback((token: string) => {
    if (activeToken.current === token) logout()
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
