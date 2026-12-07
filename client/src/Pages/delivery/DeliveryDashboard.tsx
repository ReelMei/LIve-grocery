import { PackageIcon } from "lucide-react";

export default function DeliveryDashboard() {
    return (
        <div className="text-center py-16 bg-white rounded-2xl border border-app-border">
            <PackageIcon className="size-12 text-app-border mx-auto mb-3" />
            <h1 className="text-lg font-semibold text-zinc-900 mb-1">Deliveries</h1>
            <p className="text-sm text-zinc-500">Delivery assignments aren’t available yet.</p>
        </div>
    );
}
