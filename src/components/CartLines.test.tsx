import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { MemoryRouter } from "react-router";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { CartItem } from "@tessellatepos/sdk";
import { useCartStore } from "@/stores/cart/useCartStore.ts";
import "@/test/dom.ts";
import Cart from "./Cart.tsx";
import ItemCard from "./ItemCard.tsx";

const coffee: CartItem = {
    id: "var-coffee",
    itemId: "var-coffee",
    name: "Coffee",
    pricingType: "VARIABLE",
    parent: { id: "item-coffee", name: "Coffee" },
};

// React warns, rather than fails, when two lines share a key.
const errors: string[] = [];
const realError = console.error;
beforeEach(() => {
    errors.length = 0;
    console.error = (...args: unknown[]) => {
        errors.push(args.map(String).join(" "));
    };
});

afterEach(() => {
    console.error = realError;
    cleanup();
    useCartStore.getState().clearCart();
    assert.deepEqual(
        errors.filter((e) => /same key/.test(e)),
        [],
        "every cart line has its own React key",
    );
});

function renderTill() {
    return render(
        <MemoryRouter>
            <ItemCard item={coffee} />
            <Cart />
        </MemoryRouter>,
    );
}

/** Adds the variable-price item through the real "Enter price" dialog. */
async function addAt(user: ReturnType<typeof userEvent.setup>, price: string) {
    await user.click(
        screen.getByRole("button", { name: "Add Coffee to cart" }),
    );
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByPlaceholderText("0.00"), price);
    await user.click(
        within(dialog).getByRole("button", { name: "Add to cart" }),
    );
}

/** The cart line whose price label shows `price`. */
function lineAt(price: string) {
    const match = screen
        .getAllByRole("button", { name: "Edit price for Coffee" })
        .find((b) => b.textContent?.includes(`$${price}`));
    assert.ok(match, `no line at ${price}`);
    // The line's own root: its buttons are the only ones inside.
    return match.closest("div.flex.w-full") as HTMLElement;
}

const quantities = () =>
    screen
        .getAllByRole("button", { name: "Quantity of Coffee" })
        .map((b) => b.textContent);

describe("a variable-price item added at two prices", () => {
    it("is two lines worth 12.00, and each button acts on its own line", async () => {
        const user = userEvent.setup();
        renderTill();
        await addAt(user, "5.00");
        await addAt(user, "7.00");

        assert.equal(
            screen.getAllByRole("button", { name: "Edit price for Coffee" })
                .length,
            2,
        );
        assert.ok(screen.getByText("Subtotal: $12.00"));
        assert.deepEqual(quantities(), ["1", "1"]);

        // Plus on the 7.00 line adds to the 7.00 line; the 5.00 line stays at 1.
        await user.click(
            within(lineAt("7.00")).getByRole("button", {
                name: "Increase quantity of Coffee",
            }),
        );
        assert.deepEqual(quantities(), ["1", "2"]);
        assert.ok(screen.getByText("Subtotal: $19.00"));
        await user.click(
            within(lineAt("5.00")).getByRole("button", {
                name: "Increase quantity of Coffee",
            }),
        );
        assert.deepEqual(quantities(), ["2", "2"]);
        assert.ok(screen.getByText("Subtotal: $24.00"));

        // Minus on the 7.00 line leaves the 5.00 line alone.
        await user.click(
            within(lineAt("7.00")).getByRole("button", {
                name: "Decrease quantity of Coffee",
            }),
        );
        assert.deepEqual(quantities(), ["2", "1"]);
        assert.ok(screen.getByText("Subtotal: $17.00"));

        // Reprice the 5.00 line; the 7.00 line keeps its price and quantity.
        await user.click(
            within(lineAt("5.00")).getByRole("button", {
                name: "Edit price for Coffee",
            }),
        );
        const dialog = await screen.findByRole("dialog");
        const input = within(dialog).getByPlaceholderText("0.00");
        await user.clear(input);
        await user.type(input, "6.00");
        await user.click(
            within(dialog).getByRole("button", { name: "Save price" }),
        );
        assert.ok(lineAt("6.00"));
        assert.ok(lineAt("7.00"));
        assert.deepEqual(quantities(), ["2", "1"]);
        assert.ok(screen.getByText("Subtotal: $19.00"));

        // Remove the 7.00 line only.
        await user.click(
            within(lineAt("7.00")).getByRole("button", {
                name: "Remove Coffee from cart",
            }),
        );
        assert.equal(
            screen.getAllByRole("button", { name: "Edit price for Coffee" })
                .length,
            1,
        );
        assert.ok(screen.getByText("Subtotal: $12.00"));
        assert.deepEqual(quantities(), ["2"]);
    });

    it("adding at the same price raises the quantity instead of adding a line", async () => {
        const user = userEvent.setup();
        renderTill();
        await addAt(user, "5.00");
        await addAt(user, "5.00");
        assert.equal(
            screen.getAllByRole("button", { name: "Edit price for Coffee" })
                .length,
            1,
        );
        assert.deepEqual(quantities(), ["2"]);
        assert.ok(screen.getByText("Subtotal: $10.00"));
    });

    it("repricing a line to another line's price merges them", async () => {
        const user = userEvent.setup();
        renderTill();
        await addAt(user, "5.00");
        await addAt(user, "7.00");
        await user.click(
            within(lineAt("7.00")).getByRole("button", {
                name: "Edit price for Coffee",
            }),
        );
        const dialog = await screen.findByRole("dialog");
        const input = within(dialog).getByPlaceholderText("0.00");
        await user.clear(input);
        await user.type(input, "5.00");
        await user.click(
            within(dialog).getByRole("button", { name: "Save price" }),
        );
        assert.equal(
            screen.getAllByRole("button", { name: "Edit price for Coffee" })
                .length,
            1,
        );
        assert.deepEqual(quantities(), ["2"]);
        assert.ok(screen.getByText("Subtotal: $10.00"));
    });
});
