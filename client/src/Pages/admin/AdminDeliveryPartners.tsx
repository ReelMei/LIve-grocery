import { useEffect, useState } from "react";
import { PlusIcon, XIcon, TruckIcon, PhoneIcon, MailIcon } from "lucide-react";
import Loading from "../../Components/Loading";
import { ApiError, apiRequest } from "../../api";
import { useAuth } from "../../Context/AuthContext";

interface Courier {
    id: string;
    name: string;
    email: string;
    phone: string;
    vehicleType: string | null;
    isActive: boolean;
}

const emptyForm = { name: "", email: "", password: "", phone: "", vehicleType: "bike" };
const courierPath = "/admin/couriers";

function errorMessage(error: unknown) {
    if (error instanceof ApiError) {
        const details = Object.values(error.fieldErrors).flat().filter(Boolean).join(" ");
        return details || error.message;
    }
    return "The request failed. Please try again.";
}

export default function AdminDeliveryPartners() {
    const { state, expireSession } = useAuth();
    const token = state.status === "authenticated" ? state.session.token : undefined;
    const [partners, setPartners] = useState<Courier[]>([]);
    const [loading, setLoading] = useState(true);
    const [attempt, setAttempt] = useState(0);
    const [listError, setListError] = useState("");
    const [statusError, setStatusError] = useState("");
    const [formError, setFormError] = useState("");
    const [showForm, setShowForm] = useState(false);
    const [saving, setSaving] = useState(false);
    const [changing, setChanging] = useState<string | null>(null);
    const [form, setForm] = useState(emptyForm);

    useEffect(() => {
        if (!token) return;
        const controller = new AbortController();
        apiRequest<{ couriers: Courier[] }>(courierPath, { signal: controller.signal }, token)
            .then(({ couriers }) => {
                if (!controller.signal.aborted) setPartners(couriers);
            })
            .catch((error: unknown) => {
                if (controller.signal.aborted) return;
                if (error instanceof ApiError && error.status === 401) expireSession(token);
                setListError(errorMessage(error));
            })
            .finally(() => {
                if (!controller.signal.aborted) setLoading(false);
            });
        return () => controller.abort();
    }, [attempt, expireSession, token]);

    const closeForm = () => {
        setShowForm(false);
        setForm(emptyForm);
        setFormError("");
    };

    const handleSubmit = async (e: React.SubmitEvent) => {
        e.preventDefault();
        if (!token || saving) return;
        setSaving(true);
        setFormError("");
        try {
            const { courier } = await apiRequest<{ courier: Courier }>(courierPath, {
                method: "POST",
                body: JSON.stringify(form),
            }, token);
            setPartners((current) => [courier, ...current]);
            closeForm();
        } catch (error) {
            if (error instanceof ApiError && error.status === 401) expireSession(token);
            setFormError(errorMessage(error));
        } finally {
            setSaving(false);
        }
    };

    const toggleActive = async (id: string, isActive: boolean) => {
        if (!token || changing) return;
        setChanging(id);
        setStatusError("");
        try {
            const { courier } = await apiRequest<{ courier: Courier }>(`${courierPath}/${id}`, {
                method: "PATCH",
                body: JSON.stringify({ isActive: !isActive }),
            }, token);
            setPartners((current) => current.map((partner) => partner.id === id ? courier : partner));
        } catch (error) {
            if (error instanceof ApiError && error.status === 401) expireSession(token);
            setStatusError(errorMessage(error));
        } finally {
            setChanging(null);
        }
    };

    if (loading) return <Loading />;
    if (listError) return (
        <div className="space-y-2">
            <p role="alert" className="text-app-error">{listError}</p>
            <button onClick={() => {
                setLoading(true);
                setListError("");
                setAttempt((value) => value + 1);
            }} className="font-semibold text-app-green underline">
                Try again
            </button>
        </div>
    );

    return (
        <div className="space-y-6">
            <div className="flex items-center justify-between">
                <h1 className="text-xl font-semibold text-zinc-900">Delivery Partners</h1>
                <button onClick={() => setShowForm(true)} className="px-4 py-2 bg-app-green text-white text-sm font-semibold rounded-xl hover:bg-app-green-light transition-colors flex items-center gap-2">
                    <PlusIcon className="size-4" /> Add Partner
                </button>
            </div>
            {statusError && <p role="alert" className="text-sm text-app-error">{statusError}</p>}

            {/* Partners Grid */}
            {partners.length === 0 ? (
                <div className="text-center py-16 bg-white rounded-2xl border border-app-border">
                    <TruckIcon className="size-12 text-app-border mx-auto mb-3" />
                    <p className="text-lg font-semibold text-zinc-900 mb-1">No delivery partners</p>
                    <p className="text-sm text-zinc-500">Onboard your first partner to get started</p>
                </div>
            ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                    {partners.map((p) => (
                        <div key={p.id} className="bg-white rounded-2xl border border-app-border p-5 space-y-3">
                            <div className="flex items-center justify-between">
                                <div className="flex items-center gap-3">
                                    <div className="size-10 rounded-full bg-app-green flex-center">
                                        <span className="text-white font-semibold text-sm">{p.name.charAt(0)}</span>
                                    </div>
                                    <div>
                                        <p className="font-semibold text-zinc-900 text-sm">{p.name}</p>
                                        <p className="text-xs text-zinc-500 capitalize">{p.vehicleType}</p>
                                    </div>
                                </div>
                                <span className={`px-2.5 py-1 text-[10px] font-semibold rounded-full ${p.isActive ? "bg-green-100 text-green-700" : "bg-red-100 text-red-700"}`}>
                                    {p.isActive ? "Active" : "Inactive"}
                                </span>
                            </div>
                            <div className="space-y-1.5 text-sm text-zinc-600">
                                <p className="flex items-center gap-2"><MailIcon className="w-3.5 h-3.5 text-zinc-400" /> {p.email}</p>
                                <p className="flex items-center gap-2"><PhoneIcon className="w-3.5 h-3.5 text-zinc-400" /> {p.phone}</p>
                            </div>
                            <button disabled={changing !== null} onClick={() => toggleActive(p.id, p.isActive)} className={`w-full py-2 text-xs font-medium rounded-lg transition-colors disabled:opacity-60 ${p.isActive ? "bg-red-50 text-red-600 hover:bg-red-100" : "bg-green-50 text-green-600 hover:bg-green-100"}`}>
                                {changing === p.id ? "Saving..." : p.isActive ? "Deactivate" : "Activate"}
                            </button>
                        </div>
                    ))}
                </div>
            )}

            {/* Add Partner Modal */}
            {showForm && (
                <>
                    <div className="fixed inset-0 bg-app-cream/80 backdrop-blur z-50" />
                    <div className="fixed inset-0 z-50 flex-center p-4">
                        <form onSubmit={handleSubmit} role="dialog" aria-modal="true" aria-labelledby="new-courier-title" className="bg-white rounded-2xl p-6 w-full max-w-lg animate-fade-in">
                            <div className="flex items-center justify-between mb-5">
                                <h2 id="new-courier-title" className="text-lg font-semibold text-app-green">Onboard Delivery Partner</h2>
                                <button type="button" aria-label="Close" disabled={saving} onClick={closeForm} className="p-2 hover:bg-app-cream rounded-lg"><XIcon className="size-5" /></button>
                            </div>
                            <div className="space-y-4">
                                <div>
                                    <label htmlFor="new-courier-name" className="block text-sm font-medium text-app-green mb-1.5">Full Name</label>
                                    <input id="new-courier-name" type="text" required maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="w-full px-4 py-2.5 text-sm rounded-xl border border-app-border focus:border-app-green outline-none" />
                                </div>
                                <div className="grid grid-cols-2 gap-3">
                                    <div>
                                        <label htmlFor="new-courier-email" className="block text-sm font-medium text-app-green mb-1.5">Email</label>
                                        <input id="new-courier-email" type="email" required maxLength={254} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="w-full px-4 py-2.5 text-sm rounded-xl border border-app-border focus:border-app-green outline-none" />
                                    </div>
                                    <div>
                                        <label htmlFor="new-courier-password" className="block text-sm font-medium text-app-green mb-1.5">Password</label>
                                        <input id="new-courier-password" type="password" autoComplete="new-password" required minLength={6} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} className="w-full px-4 py-2.5 text-sm rounded-xl border border-app-border focus:border-app-green outline-none" />
                                    </div>
                                </div>
                                <div className="grid grid-cols-2 gap-3">
                                    <div>
                                        <label htmlFor="new-courier-phone" className="block text-sm font-medium text-app-green mb-1.5">Phone</label>
                                        <input id="new-courier-phone" type="tel" required maxLength={40} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="w-full px-4 py-2.5 text-sm rounded-xl border border-app-border focus:border-app-green outline-none" />
                                    </div>
                                    <div>
                                        <label htmlFor="new-courier-vehicle" className="block text-sm font-medium text-app-green mb-1.5">Vehicle Type</label>
                                        <select id="new-courier-vehicle" value={form.vehicleType} onChange={(e) => setForm({ ...form, vehicleType: e.target.value })} className="w-full px-4 py-2.5 text-sm rounded-xl border border-app-border focus:border-app-green outline-none bg-white">
                                            <option value="bike">Bike</option>
                                            <option value="scooter">Scooter</option>
                                            <option value="car">Car</option>
                                        </select>
                                    </div>
                                </div>
                            </div>
                            {formError && <p role="alert" className="mt-4 text-sm text-app-error">{formError}</p>}
                            <button type="submit" disabled={saving} className="mt-6 w-full py-3 bg-app-green text-white font-semibold rounded-xl hover:bg-app-green-light transition-colors disabled:opacity-60">
                                {saving ? "Creating..." : "Create Partner"}
                            </button>
                        </form>
                    </div>
                </>
            )}
        </div>
    );
}
