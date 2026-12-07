import { Navigate, Outlet, useLocation } from "react-router-dom"
import { useAuth } from "../Context/AuthContext"
import Loading from "./Loading"

const ProtectedRoutes = ({ role = "customer" }: { role?: "customer" | "admin" | "courier" }) => {
  const { state, retry } = useAuth()
  const { pathname, search, hash } = useLocation()
  if (state.status === "restoring") return <Loading />
  if (state.status === "unavailable") {
    return (
      <div className="mx-auto max-w-lg px-4 py-12 text-center">
        <p role="alert">Could not verify your session. Please check your connection.</p>
        <button className="mt-3 font-semibold text-app-green underline" onClick={retry}>Try again</button>
      </div>
    )
  }
  const loginPath = role === "courier" ? "/delivery/login" : "/login"
  if (state.status !== "authenticated") {
    return <Navigate to={loginPath} replace state={{ from: pathname + search + hash }} />
  }
  const { user } = state.session
  const currentRole = user.role ?? (user.isAdmin ? "admin" : "customer")
  if (currentRole !== role) {
    const home = currentRole === "admin" ? "/admin" : currentRole === "courier" ? "/delivery" : "/"
    return <Navigate to={home} replace />
  }
  return <Outlet />
}

export default ProtectedRoutes
