import CartItem from "@/components/CartItem";
import { Button } from "@/components/ui/button";
import type { CartItem as CartItemType } from "@tessellatepos/sdk";
import { convertCentsToDollars, getCartLineKey } from "@tessellatepos/sdk";
import { useNavigate } from "react-router";
import { PluginUIMountPoint } from "@tessellatepos/plugin-sdk";
import { useCartStore } from "@/stores/cart/useCartStore.ts";
import { PluginHost } from "@/plugin-host/PluginHost.tsx";

export default function Cart() {
    const { cart, customer, clearCart } = useCartStore();
    const navigate = useNavigate();
    const total = cart.getTotal();

    const createOrder = () => {
        navigate("/storefront/cart");
    };

    return (
        <div className="bg-gray-200 w-full flex-1 min-h-0 flex flex-col">
            <div className="flex-1 overflow-auto overscroll-auto no-scrollbar p-3">
                <div className="space-y-1">
                    {cart.getItems().map((item: CartItemType) => (
                        <div
                            key={getCartLineKey(item)}
                            className="w-full">
                            <CartItem item={item} />
                        </div>
                    ))}
                </div>
            </div>
            {customer && (
                <div className="bg-gray-100 p-3 text-sm">
                    <p className="font-medium">
                        {[customer.given_name, customer.family_name]
                            .filter(Boolean)
                            .join(" ") ||
                            customer.company_name ||
                            customer.email}
                    </p>
                    <PluginHost mount={PluginUIMountPoint.CUSTOMER_PANEL} />
                </div>
            )}
            <div className="sticky bottom-0 mt-4 flex gap-2 flex-col justify-center bg-gray-300 w-full p-4">
                <div className={"text-2xl font-medium leading-snug"}>
                    Subtotal: ${convertCentsToDollars(total)}
                </div>
                <Button
                    className="bg-red-400 p-8 text-xl"
                    size="lg"
                    variant="default"
                    onClick={clearCart}>
                    Clear
                </Button>
                <Button
                    className="bg-blue-600 p-8 text-xl"
                    size="lg"
                    variant="default"
                    onClick={createOrder}>
                    Checkout
                </Button>
            </div>
        </div>
    );
}
