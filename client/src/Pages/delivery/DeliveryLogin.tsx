import { useState } from "react";
import { BikeIcon } from "lucide-react";
import { heroSectionData } from "../../assets/assets";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import Loading from "../../Components/Loading";
import { ApiError, type FieldErrors } from "../../api";
import { useAuth } from "../../Context/AuthContext";

export default function DeliveryLogin() {
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [loading, setLoading] = useState(false);
    const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
    const [error, setError] = useState("");
    const { state, authenticate } = useAuth();
    const navigate = useNavigate();
    const location = useLocation();

    if (state.status === "restoring") return <Loading />;
    if (state.status === "authenticated") {
        const { user } = state.session;
        const currentRole = user.role ?? (user.isAdmin ? "admin" : "customer");
        const home = currentRole === "admin" ? "/admin" : currentRole === "courier" ? "/delivery" : "/";
        return <Navigate to={home} replace />;
    }

    const handleSubmit = async (e: React.SubmitEvent) => {
        e.preventDefault();
        if (loading) return;
        setLoading(true);
        setFieldErrors({});
        setError("");
        try {
            await authenticate({ email, password, role: "courier" });
            const from: unknown = location.state?.from;
            const destination = typeof from === "string" && from.startsWith("/") && !from.startsWith("//")
                ? from
                : "/delivery";
            navigate(destination, { replace: true });
        } catch (error) {
            if (error instanceof ApiError) setFieldErrors(error.fieldErrors);
            setError(error instanceof Error ? error.message : "Unable to sign in.");
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="min-h-screen flex">
            {/* Left Side */}
            <div className="hidden lg:flex lg:w-1/2 bg-app-green relative items-center justify-center">
                <img src={heroSectionData.hero_image} alt="" className="absolute inset-0 object-cover h-full bg-center opacity-10" />
                <div className="relative text-center px-12">
                    <h2 className="text-4xl font-semibold text-white mb-4">Delivery Partner Portal</h2>
                    <p className="text-white/60 font-serif text-xl max-w-sm mx-auto">Manage your deliveries and keep customers happy.</p>
                </div>
            </div>

            {/* Right Side Form */}
            <div className="flex-1 flex-center px-4 py-12 bg-app-cream">
                <div className="w-full max-w-md">
                    <div className="text-center mb-8">
                        <div className="flex-center gap-2 mb-4">
                            <BikeIcon className="size-7 text-app-green" />
                            <span className="text-2xl font-semibold text-app-green">Instacart</span>
                        </div>
                        <h1 className="text-2xl font-semibold text-app-green mb-2">Delivery Partner Login</h1>
                        <p className="text-sm text-app-text-light">Sign in to manage your deliveries</p>
                    </div>

                    <form onSubmit={handleSubmit} className="bg-white rounded-2xl p-8 space-y-5">
                        <div>
                            <label htmlFor="courier-email" className="block text-sm font-medium text-app-green mb-1.5">Email</label>
                            <input id="courier-email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={Boolean(fieldErrors.email?.length)} className="w-full px-4 py-2.5 rounded-xl border not-focus:border-app-border text-sm transition-colors" placeholder="partner@example.com" />
                            {fieldErrors.email?.[0] && <p className="mt-1 text-xs text-app-error">{fieldErrors.email[0]}</p>}
                        </div>
                        <div>
                            <label htmlFor="courier-password" className="block text-sm font-medium text-app-green mb-1.5">Password</label>
                            <input id="courier-password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} aria-invalid={Boolean(fieldErrors.password?.length)} className="w-full px-4 py-2.5 rounded-xl border not-focus:border-app-border text-sm transition-colors" placeholder="******" />
                            {fieldErrors.password?.[0] && <p className="mt-1 text-xs text-app-error">{fieldErrors.password[0]}</p>}
                        </div>
                        {error && <p role="alert" className="text-sm text-app-error">{error}</p>}
                        <button type="submit" disabled={loading} className="w-full py-3 bg-app-green text-white font-semibold rounded-xl hover:bg-app-green-light transition-colors disabled:opacity-60">
                            {loading ? "Signing in..." : "Sign In"}
                        </button>
                    </form>
                </div>
            </div>
        </div>
    );
}
