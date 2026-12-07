import { Outlet, useNavigate } from "react-router-dom";
import { BikeIcon, LogOutIcon } from "lucide-react";
import { useAuth } from "../../Context/AuthContext";

export default function DeliveryLayout() {
    const navigate = useNavigate();
    const { state, logout } = useAuth();

    const handleLogout = () => {
        logout();
        navigate("/delivery/login", { replace: true });
    };

    if (state.status !== "authenticated") return null;

    return (
        <div className="min-h-screen bg-app-cream">
            {/* Top Bar */}
            <header className="bg-white border-b border-app-border sticky top-0 z-40">
                <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                        <BikeIcon className="size-6 text-app-green" />
                        <span className="text-lg font-semibold text-app-green">EnzoCart Delivery</span>
                    </div>
                    <div className="flex items-center gap-3">
                        <span className="text-sm font-medium text-zinc-600">{state.session.user.name}</span>
                        <button aria-label="Sign out" onClick={handleLogout} className="p-2 text-zinc-500 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors">
                            <LogOutIcon className="size-4" />
                        </button>
                    </div>
                </div>
            </header>

            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 flex flex-col lg:flex-row gap-6">
                <main className="flex-1 min-w-0">
                    <Outlet />
                </main>
            </div>
        </div>
    );
}
