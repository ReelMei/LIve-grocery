import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { CartItem, Product } from "../Types";
import { getProductId, getProductPriceKobo, isProductAvailable } from "../utils/portions";

interface CartContextType {
    items: CartItem[];
    addToCart: (product: Product, quantity?: number) => void;
    removeFromCart: (productId: string) => void;
    updateQuantity: (productId: string, quantity: number) => void;
    clearCart: () => void;
    cartCount: number;
    cartTotal: number;
    cartTotalKobo: number;
    isCartOpen: boolean;
    setIsCartOpen: (open: boolean) => void;
}

const CartContext = createContext<CartContextType | undefined>(undefined);

export function CartProvider({ children }: { children: ReactNode }) {
    const [items, setItems] = useState<CartItem[]>(() => {
        try {
            const saved = localStorage.getItem("app_cart");
            return saved ? JSON.parse(saved) : [];
        } catch {
            return [];
        }
    });

    const [isCartOpen, setIsCartOpen] = useState(false);

    useEffect(() => {
        try {
            localStorage.setItem("app_cart", JSON.stringify(items));
        } catch {
            // The cart is still usable until the tab closes.
        }
    }, [items]);

    const addToCart = (product: Product, quantity = 1) => {
        if (!isProductAvailable(product) || quantity <= 0) {
            return;
        }
        const targetId = getProductId(product);
        const normalizedProduct: Product = { ...product, id: targetId, _id: targetId };
        setItems((prev) => {
            const existing = prev.find((item) => getProductId(item.product) === targetId);
            if (existing) {
                return prev.map((item) =>
                    getProductId(item.product) === targetId
                        ? { ...item, product: normalizedProduct, quantity: item.quantity + quantity }
                        : item,
                );
            }
            return [...prev, { product: normalizedProduct, quantity }];
        });
        setIsCartOpen(true);
    };

    const removeFromCart = (productId: string) => {
        setItems((prev) => prev.filter((item) => getProductId(item.product) !== productId));
    };

    const updateQuantity = (productId: string, quantity: number) => {
        if (quantity <= 0) {
            removeFromCart(productId);
            return;
        }
        setItems((prev) =>
            prev.map((item) =>
                getProductId(item.product) === productId ? { ...item, quantity } : item,
            ),
        );
    };

    const clearCart = () => {
        try {
            localStorage.setItem("app_cart", "[]");
        } catch {
            // Ignore storage write errors
        }
        setItems([]);
        setIsCartOpen(false);
    };

    const cartCount = items.reduce((sum, item) => sum + item.quantity, 0);
    const cartTotalKobo = items.reduce(
        (sum, item) => sum + getProductPriceKobo(item.product) * item.quantity,
        0,
    );
    const cartTotal = cartTotalKobo / 100;

    return (
        <CartContext.Provider
            value={{
                items,
                addToCart,
                removeFromCart,
                updateQuantity,
                clearCart,
                cartCount,
                cartTotal,
                cartTotalKobo,
                isCartOpen,
                setIsCartOpen,
            }}
        >
            {children}
        </CartContext.Provider>
    );
}

export function useCart() {
    const context = useContext(CartContext);
    if (!context) throw new Error("useCart must be used within CartProvider");
    return context;
}
