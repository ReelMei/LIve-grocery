export interface User {
    _id: string;
    name: string;
    email: string;
    phone: string;
    avatar: string;
    addresses: Address[];
    isAdmin?: boolean;
    createdAt: string;
    updatedAt: string;
}

export interface Address {
    _id: string;
    label: string;
    address: string;
    city: string;
    state: string;
    zip: string;
    isDefault: boolean;
    lat: number;
    lng: number;
}

export interface Category {
    id?: string;
    slug: string;
    name: string;
    image: string;
    description?: string;
    isActive?: boolean;
    sortOrder?: number;
    createdAt?: string;
    updatedAt?: string;
}

export type InventoryMode = "PREPACKED" | "BULK";

export interface ProductInventory {
    onHand: number;
    reserved: number;
    available: number;
    mode: InventoryMode;
    unit: string;
}

export interface StockAdjustment {
    id: string;
    productId: string;
    adminUserId: string;
    mode: "SET" | "DELTA";
    previousOnHand: number;
    delta: number;
    newOnHand: number;
    reason: string;
    createdAt: string;
}

export interface Product {
    id?: string;
    _id: string;
    sku?: string | null;
    name: string;
    description: string;
    price: number;
    priceKobo?: number;
    originalPrice: number;
    image: string;
    category: string;
    categoryId?: string | null;
    unit: string;
    inventoryMode?: InventoryMode;
    basePortionSize?: number;
    portionUnit?: string;
    stock: number;
    inventory?: ProductInventory;
    isOrganic: boolean;
    isActive?: boolean;
    isFlashDeal?: boolean;
    isAvailable?: boolean;
    rating: number;
    reviewCount: number;
    discount: number;
    createdAt: string;
}

export interface CartItem {
    product: Product;
    quantity: number;
}

export interface OrderItem {
    product: string;
    name: string;
    image: string;
    price: number;
    quantity: number;
    unit: string;
}

export interface DeliveryPartner {
    _id: string;
    name: string;
    email: string;
    phone: string;
    avatar: string;
    vehicleType: "bike" | "scooter" | "car";
    isActive: boolean;
    createdAt: string;
}

export interface Order {
    _id: string;
    user: string | { _id: string; name: string; email: string; phone?: string };
    items: OrderItem[];
    shippingAddress: Omit<Address, "_id" | "isDefault">;
    paymentMethod: string;
    subtotal: number;
    deliveryFee: number;
    tax: number;
    total: number;
    status: string;
    statusHistory: { status: string; timestamp: string; note: string }[];
    deliveryPartner: DeliveryPartner | null;
    deliveryOtp: string;
    isPaid: boolean;
    createdAt: string;
}

export type PaymentStatus = "PENDING" | "PAID" | "FAILED" | "EXPIRED";

export type FulfillmentStatus =
    | "AWAITING_PAYMENT"
    | "CONFIRMED"
    | "ADMIN_REVIEW"
    | "ASSIGNED"
    | "PACKED"
    | "OUT_FOR_DELIVERY"
    | "DELIVERED"
    | "CANCELLED";

export type PaymentAttemptStatus =
    | "INITIALIZING"
    | "ACTIVE"
    | "SUCCEEDED"
    | "FAILED"
    | "EXPIRED"
    | "ABANDONED";

export type OrderNextAction =
    | "CONTINUE_PAYMENT"
    | "WAIT_FOR_CONFIRMATION"
    | "RETRY_PAYMENT"
    | "TRACK_ORDER"
    | "AWAIT_ADMIN_REVIEW"
    | "NONE";

export interface DeliverySettings {
    id: "default";
    flatFeeKobo: number;
    freeDeliveryThresholdKobo: number | null;
    updatedAt: string;
}

export interface PaymentAttemptSummary {
    id: string;
    reference: string;
    amountKobo: number;
    currency: string;
    status: PaymentAttemptStatus;
    authorizationUrl: string | null;
    verifiedAt: string | null;
    createdAt: string;
}

export interface OrderShippingAddress {
    label: string;
    address: string;
    city: string;
    state: string;
    zip: string;
    lat: number | null;
    lng: number | null;
}

export interface OrderItemDTO {
    id: string;
    productId: string;
    productName: string;
    productImage: string;
    inventoryMode: InventoryMode;
    basePortionSize: number;
    portionUnit: string;
    portions: number;
    unitsRequired: number;
    unitPriceKobo: number;
    lineTotalKobo: number;
}

export interface OrderStatusHistoryEntry {
    paymentStatus: PaymentStatus;
    fulfillmentStatus: FulfillmentStatus;
    note: string;
    timestamp: string;
    actor?: {
        role: "admin" | "courier" | "customer" | "system";
        id?: string;
    };
}

export interface OrderSummary {
    id: string;
    currency: string;
    subtotalKobo: number;
    deliveryFeeKobo: number;
    taxKobo: number;
    totalKobo: number;
    paymentStatus: PaymentStatus;
    fulfillmentStatus: FulfillmentStatus;
    nextAction: OrderNextAction;
    retryExpiresAt: string;
    paidAt: string | null;
    createdAt: string;
    latestPaymentAttempt: PaymentAttemptSummary | null;
    items: OrderItemDTO[];
}

export interface OrderDetail extends OrderSummary {
    addressId: string | null;
    shippingAddress: OrderShippingAddress;
    adminReviewReason: string | null;
    statusHistory: OrderStatusHistoryEntry[];
    deliveryPartner: {
        id?: string;
        name: string;
        phone: string;
        avatar?: string | null;
        vehicleType?: string | null;
    } | null;
    assignedAt?: string | null;
    courierAcceptedAt?: string | null;
    deliveredAt?: string | null;
    deliveryOtp?: string | null;
    liveLocation: { lat: number; lng: number } | null;
}

export interface AdminCourier {
    id: string;
    name: string;
    email: string;
    phone: string;
    avatar: string | null;
    vehicleType: string | null;
    isActive: boolean;
    createdAt: string;
    updatedAt: string;
}

export interface AdminOrder extends OrderDetail {
    user: {
        name: string;
        email: string;
        phone?: string | null;
    };
}

export interface AdminDashboardStats {
    totalOrders: number;
    totalUsers: number;
    totalProducts: number;
    outOfStockCount: number;
    lowStockCount: number;
    paymentExceptionCount: number;
}

export interface AdminDashboardResponse {
    stats: AdminDashboardStats;
    recentOrders: AdminOrder[];
}

export interface AdminOrderFilters {
    fulfillmentStatus?: FulfillmentStatus;
    paymentStatus?: PaymentStatus;
    limit?: number;
    offset?: number;
}

export interface AdminOrdersPagination {
    total: number;
    limit: number;
    offset: number;
    hasMore: boolean;
}

export interface AdminOrdersResponse {
    orders: AdminOrder[];
    pagination: AdminOrdersPagination;
}

export interface AdminStockWarningProduct {
    id: string;
    sku: string | null;
    name: string;
    category: string;
    inventoryMode: InventoryMode;
    basePortionSize: number;
    portionUnit: string;
    availableUnits: number;
    availablePortions: number;
    warningLevel: "OUT_OF_STOCK" | "LOW_STOCK";
}

export interface AdminStockWarningsResponse {
    outOfStock: AdminStockWarningProduct[];
    lowStock: AdminStockWarningProduct[];
    outOfStockCount: number;
    lowStockCount: number;
}

export interface AdminPaymentAttemptDetail extends PaymentAttemptSummary {
    provider: string;
    providerStatus: string | null;
    failureReason: string | null;
}

export interface AdminPaymentExceptionOrder extends AdminOrder {
    exceptionCategory: string;
    exceptionReason: string;
    paymentAttempts: AdminPaymentAttemptDetail[];
}

export interface AdminPaymentExceptionsResponse {
    orders: AdminPaymentExceptionOrder[];
}

export interface CourierOrder extends OrderDetail {
    customer: {
        name: string;
        phone: string;
    };
}

export interface InlineCheckoutAddress {
    label: string;
    address: string;
    city: string;
    state: string;
    zip: string;
    isDefault?: boolean;
}

export type CheckoutPayload =
    | {
          addressId: string;
          items: { productId: string; portions: number }[];
      }
    | {
          address: InlineCheckoutAddress;
          saveAddress: boolean;
          items: { productId: string; portions: number }[];
      };

export interface CheckoutResponse {
    order: OrderDetail;
    paymentAttempt: PaymentAttemptSummary;
}
