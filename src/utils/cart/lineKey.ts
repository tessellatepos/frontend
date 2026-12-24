import { getCartLineKey, type CartItem } from "@tessellatepos/sdk";

/**
 * React key for a line of an order the backend returned. A line there may have
 * no catalog id (an ad-hoc Square line), which the cart's own key rejects, and
 * the position keeps a repeated line from colliding.
 */
export function orderLineKey(item: CartItem, index: number): string {
    try {
        return `${getCartLineKey(item)}#${index}`;
    } catch {
        return `${item.name ?? "line"}#${index}`;
    }
}
