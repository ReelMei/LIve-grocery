import { ClockIcon, CheckIcon, TruckIcon, PackageIcon } from "lucide-react";
import type { FulfillmentStatus, OrderDetail } from "../../Types";

const STEPS: { key: FulfillmentStatus; label: string; icon: typeof ClockIcon }[] = [
  { key: "AWAITING_PAYMENT", label: "Order Placed", icon: ClockIcon },
  { key: "CONFIRMED", label: "Payment Confirmed", icon: CheckIcon },
  { key: "ASSIGNED", label: "Rider Assigned", icon: TruckIcon },
  { key: "PACKED", label: "Packed", icon: PackageIcon },
  { key: "OUT_FOR_DELIVERY", label: "Out for Delivery", icon: TruckIcon },
  { key: "DELIVERED", label: "Delivered", icon: CheckIcon },
];

export default function OrderTimeLine({ order }: { order: OrderDetail }) {
  const currentIdx = STEPS.findIndex((s) => s.key === order.fulfillmentStatus);

  return (
    <div className="bg-white rounded-2xl p-6">
      <h2 className="text-lg font-semibold text-app-green mb-6">Order Progress</h2>
      <div className="space-y-0">
        {STEPS.map((step, i) => {
          const Icon = step.icon;
          const isCompleted = currentIdx >= 0 && i <= currentIdx;
          const isCurrent = i === currentIdx;
          const historyEntry = order.statusHistory.find(
            (h) => h.fulfillmentStatus === step.key,
          );

          return (
            <div key={step.key} className="flex gap-4">
              <div className="flex flex-col items-center">
                <div
                  className={`size-9 rounded-full flex-center shrink-0 ${
                    isCompleted
                      ? "bg-app-green text-white"
                      : "bg-app-cream text-app-text-light"
                  } ${isCurrent ? "ring-4 ring-app-green/20" : ""}`}
                >
                  <Icon className="size-4" />
                </div>
                {i < STEPS.length - 1 && (
                  <div
                    className={`w-0.5 h-12 ${
                      i < currentIdx ? "bg-app-green" : "bg-app-border"
                    }`}
                  />
                )}
              </div>
              <div className="pb-6">
                <p
                  className={`text-sm font-semibold ${
                    isCompleted ? "text-app-green" : "text-app-text-light"
                  }`}
                >
                  {step.label}
                </p>
                {historyEntry && (
                  <p className="text-xs text-app-text-light mt-0.5">
                    {new Date(historyEntry.timestamp).toLocaleString("en-US", {
                      month: "short",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </p>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
