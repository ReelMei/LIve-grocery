import { apiRequest } from "../api";
import type {
  CheckoutPayload,
  CheckoutResponse,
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
