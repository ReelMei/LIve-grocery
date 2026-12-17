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
