import { apiRequest } from "../api";
import type {
  AdminCourier,
  AdminDashboardResponse,
  AdminOrder,
  AdminOrderFilters,
  AdminOrdersResponse,
  AdminPaymentExceptionOrder,
  AdminPaymentExceptionsResponse,
  AdminStockWarningsResponse,
  CheckoutPayload,
  CheckoutResponse,
  CourierOrder,
  DeliverySettings,
  FulfillmentStatus,
  OrderDetail,
  OrderSummary,
  PaymentStatus,
} from "../Types";

export interface ApiSavedAddress {
  id: string;
  label: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  isDefault: boolean;
  lat: number | null;
  lng: number | null;
}

export interface UpdateDeliverySettingsPayload {
  flatFeeKobo: number;
  freeDeliveryThresholdKobo: number | null;
}

export async function fetchDeliverySettings(signal?: AbortSignal): Promise<DeliverySettings> {
  const { settings } = await apiRequest<{ settings: DeliverySettings }>(
    "/delivery-settings",
    { signal },
  );
  return settings;
}

export async function fetchAdminDeliverySettings(
  token: string,
  signal?: AbortSignal,
): Promise<DeliverySettings> {
  const { settings } = await apiRequest<{ settings: DeliverySettings }>(
    "/admin/delivery-settings",
    { signal },
    token,
  );
  return settings;
}

export async function updateDeliverySettings(
  payload: UpdateDeliverySettingsPayload,
  token: string,
): Promise<DeliverySettings> {
  const { settings } = await apiRequest<{ settings: DeliverySettings }>(
    "/admin/delivery-settings",
    {
      method: "PUT",
      body: JSON.stringify(payload),
    },
    token,
  );
  return settings;
}

export async function fetchSavedAddresses(
  token: string,
  signal?: AbortSignal,
): Promise<ApiSavedAddress[]> {
  const { addresses } = await apiRequest<{ addresses: ApiSavedAddress[] }>(
    "/addresses",
    { signal },
    token,
  );
  return addresses;
}

export async function submitCheckout(
  payload: CheckoutPayload,
  idempotencyKey: string,
  token: string,
): Promise<CheckoutResponse> {
  return apiRequest<CheckoutResponse>(
    "/checkout",
    {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey },
      body: JSON.stringify(payload),
    },
    token,
  );
}

export async function retryOrderPayment(
  orderId: string,
  idempotencyKey: string,
  token: string,
): Promise<CheckoutResponse> {
  return apiRequest<CheckoutResponse>(
    `/orders/${encodeURIComponent(orderId)}/payment-attempts`,
    {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey },
      body: JSON.stringify({}),
    },
    token,
  );
}

export async function fetchMyOrders(
  token: string,
  filters?: { paymentStatus?: PaymentStatus; fulfillmentStatus?: FulfillmentStatus },
  signal?: AbortSignal,
): Promise<OrderSummary[]> {
  const params = new URLSearchParams();
  if (filters?.paymentStatus) params.set("paymentStatus", filters.paymentStatus);
  if (filters?.fulfillmentStatus) params.set("fulfillmentStatus", filters.fulfillmentStatus);
  const query = params.toString();
  const { orders } = await apiRequest<{ orders: OrderSummary[] }>(
    `/orders${query ? `?${query}` : ""}`,
    { signal },
    token,
  );
  return orders;
}

export async function fetchOrderById(
  orderId: string,
  token: string,
  signal?: AbortSignal,
): Promise<OrderDetail> {
  const { order } = await apiRequest<{ order: OrderDetail }>(
    `/orders/${encodeURIComponent(orderId)}`,
    { signal },
    token,
  );
  return order;
}

export function calculateDeliveryFeeKobo(
  subtotalKobo: number,
  settings: Pick<DeliverySettings, "flatFeeKobo" | "freeDeliveryThresholdKobo">,
): number {
  if (
    settings.freeDeliveryThresholdKobo !== null &&
    subtotalKobo >= settings.freeDeliveryThresholdKobo
  ) {
    return 0;
  }
  return settings.flatFeeKobo;
}

export async function fetchAdminDashboard(
  token: string,
  signal?: AbortSignal,
): Promise<AdminDashboardResponse> {
  return apiRequest<AdminDashboardResponse>(
    "/admin/dashboard",
    { signal },
    token,
  );
}

export async function fetchAdminOrders(
  token: string,
  filters?: AdminOrderFilters,
  signal?: AbortSignal,
): Promise<AdminOrdersResponse> {
  const params = new URLSearchParams();
  if (filters?.fulfillmentStatus) params.set("fulfillmentStatus", filters.fulfillmentStatus);
  if (filters?.paymentStatus) params.set("paymentStatus", filters.paymentStatus);
  if (filters?.limit !== undefined) params.set("limit", String(filters.limit));
  if (filters?.offset !== undefined) params.set("offset", String(filters.offset));
  const query = params.toString();
  return apiRequest<AdminOrdersResponse>(
    `/admin/orders${query ? `?${query}` : ""}`,
    { signal },
    token,
  );
}

export async function fetchAdminStockWarnings(
  token: string,
  signal?: AbortSignal,
): Promise<AdminStockWarningsResponse> {
  return apiRequest<AdminStockWarningsResponse>(
    "/admin/stock-warnings",
    { signal },
    token,
  );
}

export async function fetchAdminPaymentExceptions(
  token: string,
  signal?: AbortSignal,
  options?: { limit?: number },
): Promise<AdminPaymentExceptionOrder[]> {
  const params = new URLSearchParams();
  if (options?.limit !== undefined) params.set("limit", String(options.limit));
  const query = params.toString();
  const { orders } = await apiRequest<AdminPaymentExceptionsResponse>(
    `/admin/payment-exceptions${query ? `?${query}` : ""}`,
    { signal },
    token,
  );
  return orders;
}

export async function fetchAdminCouriers(
  token: string,
  signal?: AbortSignal,
): Promise<AdminCourier[]> {
  const { couriers } = await apiRequest<{ couriers: AdminCourier[] }>(
    "/admin/couriers",
    { signal },
    token,
  );
  return couriers;
}

export async function assignOrderToCourier(
  orderId: string,
  courierId: string,
  token: string,
): Promise<AdminOrder> {
  const { order } = await apiRequest<{ order: AdminOrder }>(
    `/orders/${encodeURIComponent(orderId)}/assign`,
    {
      method: "POST",
      body: JSON.stringify({ courierId }),
    },
    token,
  );
  return order;
}

export async function reassignOrderToCourier(
  orderId: string,
  courierId: string,
  token: string,
  reason?: string,
): Promise<AdminOrder> {
  const trimmedReason = reason?.trim();
  const { order } = await apiRequest<{ order: AdminOrder }>(
    `/orders/${encodeURIComponent(orderId)}/reassign`,
    {
      method: "POST",
      body: JSON.stringify({
        courierId,
        ...(trimmedReason ? { reason: trimmedReason } : {}),
      }),
    },
    token,
  );
  return order;
}

export async function cancelCustomerOrder(
  orderId: string,
  token: string,
  reason?: string,
): Promise<OrderDetail> {
  const trimmedReason = reason?.trim();
  const { order } = await apiRequest<{ order: OrderDetail }>(
    `/orders/${encodeURIComponent(orderId)}/cancel`,
    {
      method: "POST",
      body: JSON.stringify(trimmedReason ? { reason: trimmedReason } : {}),
    },
    token,
  );
  return order;
}

export async function updateAdminOrderStatus(
  orderId: string,
  fulfillmentStatus: FulfillmentStatus,
  token: string,
  note?: string,
): Promise<OrderDetail> {
  const { order } = await apiRequest<{ order: OrderDetail }>(
    `/orders/${encodeURIComponent(orderId)}/status`,
    {
      method: "PUT",
      body: JSON.stringify({ fulfillmentStatus, ...(note ? { note } : {}) }),
    },
    token,
  );
  return order;
}

export async function fetchCourierOrders(
  token: string,
  signal?: AbortSignal,
): Promise<CourierOrder[]> {
  const { orders } = await apiRequest<{ orders: CourierOrder[] }>(
    "/courier/orders",
    { signal },
    token,
  );
  return orders;
}

export async function acceptCourierOrder(
  orderId: string,
  token: string,
): Promise<CourierOrder> {
  const { order } = await apiRequest<{ order: CourierOrder }>(
    `/courier/orders/${encodeURIComponent(orderId)}/accept`,
    { method: "POST" },
    token,
  );
  return order;
}

export async function advanceCourierOrderStatus(
  orderId: string,
  fulfillmentStatus: "PACKED" | "OUT_FOR_DELIVERY",
  token: string,
): Promise<CourierOrder> {
  const { order } = await apiRequest<{ order: CourierOrder }>(
    `/courier/orders/${encodeURIComponent(orderId)}/status`,
    {
      method: "PATCH",
      body: JSON.stringify({ fulfillmentStatus }),
    },
    token,
  );
  return order;
}

export async function verifyCourierOrderOtp(
  orderId: string,
  otp: string,
  token: string,
): Promise<CourierOrder> {
  const { order } = await apiRequest<{ order: CourierOrder }>(
    `/courier/orders/${encodeURIComponent(orderId)}/verify-otp`,
    {
      method: "POST",
      body: JSON.stringify({ otp }),
    },
    token,
  );
  return order;
}
