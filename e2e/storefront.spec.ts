import { expect, test } from "./fixtures.ts";
import {
    addToCart,
    createCardDevice,
    createItem,
    deleteItem,
    localLocationId,
    openTill,
    removeDevice,
    startCheckout,
    subtotal,
    uniq,
} from "./helpers/pos.ts";

// FLOWS.md section 5 (CK) and section 6 (CART). The till is the seeded LOCAL
// device; every test starts with an empty cart because the cart lives in
// browser memory.

test.describe("storefront: browsing the catalog", () => {
    test("[CK-1] the storefront lists items with prices and an empty cart", async ({
        page,
        till,
    }) => {
        await openTill(page, till.id);
        const coke = page.getByRole("button", { name: "Add Coke to cart" });
        await expect(coke).toContainText("Coke");
        await expect(coke).toContainText("$1.00");
        await expect(subtotal(page)).toHaveText("Subtotal: $0.00");
        await expect(page.getByRole("button", { name: "Clear" })).toBeVisible();
        await expect(
            page.getByRole("button", { name: "Checkout" }),
        ).toBeVisible();
    });

    test("[CK-2] a till with no location falls back to the only location", async ({
        page,
        api,
    }) => {
        // A paired card device has no location of its own.
        const device = await createCardDevice(api.http, "TERMINAL");
        try {
            expect(device.squareLocation).toBeNull();
            await openTill(page, device.id);
            await expect(
                page.getByRole("button", { name: "Add Coke to cart" }),
            ).toBeVisible();
        } finally {
            await removeDevice(api.http, device.id);
        }
    });

    test("[CK-2] with several locations and none chosen the till says so", async ({
        page,
        api,
    }) => {
        const device = await createCardDevice(api.http, "TERMINAL");
        try {
            // The backend seed has one location; present two to the page.
            await page.route("**/api/v1/locations", async (route) => {
                const real = await route.fetch();
                const list = (await real.json()) as { id: string }[];
                await route.fulfill({
                    json: [list[0], { ...list[0], id: "second-location" }],
                });
            });
            await page.goto(`/storefront/${device.id}`);
            await expect(
                page.getByText(
                    "This device has no location. Choose one under Settings → Devices.",
                ),
            ).toBeVisible();
            await expect(
                page.getByRole("button", { name: /^Add .+ to cart$/ }),
            ).toHaveCount(0);
        } finally {
            await removeDevice(api.http, device.id);
        }
    });

    test("[CK-3] an unknown device id shows an error instead of items", async ({
        page,
    }) => {
        await page.goto("/storefront/nope");
        await expect(
            page.getByText(
                /Failed to fetch device configurations|No device configurations found/,
            ),
        ).toBeVisible();
        await expect(
            page.getByRole("button", { name: /^Add .+ to cart$/ }),
        ).toHaveCount(0);
    });

    test("[CK-4] a single-variation item goes into the cart with quantity 1", async ({
        page,
        till,
    }) => {
        await openTill(page, till.id);
        await addToCart(page, "Coke");
        await expect(
            page.getByRole("button", { name: "Quantity of Coke", exact: true }),
        ).toHaveText("1");
        await expect(subtotal(page)).toHaveText("Subtotal: $1.00");
    });

    test("[CK-5] a multi-variation item asks which variation to add", async ({
        page,
        till,
    }) => {
        await openTill(page, till.id);
        // The parent card opens a chooser instead of adding anything.
        await page
            .getByRole("button", { name: /Test Item with Really Long Name/ })
            .first()
            .click();
        const chooser = page.getByRole("dialog");
        await expect(chooser).toBeVisible();
        await expect(subtotal(page)).toHaveText("Subtotal: $0.00");
        await chooser
            .getByRole("button", { name: "Add Small to cart" })
            .click();
        await page.keyboard.press("Escape");
        await expect(subtotal(page)).toHaveText("Subtotal: $8.00");
        await expect(
            page
                .getByRole("button", {
                    name: /^Quantity of Test Item with Really Long Name$/,
                })
                .first(),
        ).toHaveText("1");
    });

    test("[CK-6] a variable-price item takes the price the cashier types", async ({
        page,
        api,
        till,
    }) => {
        const name = `Open price ${uniq()}`;
        const location = await localLocationId(api.http);
        const item = await createItem(api.http, location, {
            name,
            variations: [{ name: "Regular", pricingType: "VARIABLE" }],
        });
        try {
            await openTill(page, till.id);
            const card = page.getByRole("button", {
                name: `Add ${name} to cart`,
            });
            await expect(card).toContainText("Price varies");
            await card.click();
            const dialog = page.getByRole("dialog", {
                name: `Enter price for ${name}`,
            });
            // A non-number is refused and nothing is added.
            await dialog.getByPlaceholder("0.00").fill("abc");
            await dialog.getByRole("button", { name: "Add to cart" }).click();
            await expect(
                dialog.getByText("Enter a valid price, e.g. 4.99"),
            ).toBeVisible();
            await expect(subtotal(page)).toHaveText("Subtotal: $0.00");
            await dialog.getByPlaceholder("0.00").fill("4.99");
            await dialog.getByRole("button", { name: "Add to cart" }).click();
            await expect(subtotal(page)).toHaveText("Subtotal: $4.99");
        } finally {
            await deleteItem(api.http, item.id);
        }
    });

    test("[CK-7] the loyalty plugin renders in the cart sidebar", async ({
        page,
        till,
    }) => {
        await openTill(page, till.id);
        // The plugin hides itself while the cart is empty.
        await expect(page.getByText("Loyalty points preview")).toHaveCount(0);
        await addToCart(page, "Power Ade");
        await expect(page.getByText("Loyalty points preview")).toBeVisible();
        await expect(
            page.getByText(/~1 points on this order \(subtotal \$1\.00\)/),
        ).toBeVisible();
    });

    test("[CK-8] an item changed in the catalog shows its new price on the till", async ({
        page,
        api,
        till,
    }) => {
        const name = `Priced ${uniq()}`;
        const location = await localLocationId(api.http);
        const item = await createItem(api.http, location, {
            name,
            variations: [
                {
                    name: "Regular",
                    priceMoney: { amount: 300, currency: "CAD" },
                },
            ],
        });
        try {
            await openTill(page, till.id);
            const card = page.getByRole("button", {
                name: `Add ${name} to cart`,
            });
            await expect(card).toContainText("$3.00");

            // A manager edits the price in the catalog; the open till
            // refetches when the backend announces catalog_updated.
            const edited = await api.http.put(
                `/api/v1/catalog/items/${item.id}`,
                {
                    data: {
                        name,
                        locationIds: [location],
                        variations: [
                            {
                                id: item.variations[0].itemId,
                                name: "Regular",
                                priceMoney: { amount: 450, currency: "CAD" },
                            },
                        ],
                    },
                },
            );
            expect(edited.ok(), await edited.text()).toBeTruthy();
            await expect(
                page.getByRole("button", { name: `Add ${name} to cart` }),
            ).toContainText("$4.50");

            // And a fresh load agrees.
            await page.reload();
            await expect(
                page.getByRole("button", { name: `Add ${name} to cart` }),
            ).toContainText("$4.50");
        } finally {
            await deleteItem(api.http, item.id);
        }
    });
});

test.describe("cart", () => {
    test("[CART-1] + raises the quantity and the subtotal", async ({
        page,
        till,
    }) => {
        await openTill(page, till.id);
        await addToCart(page, "Coke");
        await page
            .getByRole("button", {
                name: "Increase quantity of Coke",
                exact: true,
            })
            .click();
        await expect(
            page.getByRole("button", { name: "Quantity of Coke", exact: true }),
        ).toHaveText("2");
        await expect(subtotal(page)).toHaveText("Subtotal: $2.00");
        // Tapping the same item card again adds to the same line.
        await addToCart(page, "Coke");
        await expect(
            page.getByRole("button", { name: "Quantity of Coke", exact: true }),
        ).toHaveText("3");
        await expect(subtotal(page)).toHaveText("Subtotal: $3.00");
    });

    test("[CART-2] - lowers the quantity and removes the line at zero", async ({
        page,
        till,
    }) => {
        await openTill(page, till.id);
        await addToCart(page, "Coke");
        await page
            .getByRole("button", {
                name: "Increase quantity of Coke",
                exact: true,
            })
            .click();
        const minus = page.getByRole("button", {
            name: "Decrease quantity of Coke",
            exact: true,
        });
        await minus.click();
        await expect(
            page.getByRole("button", { name: "Quantity of Coke", exact: true }),
        ).toHaveText("1");
        await expect(subtotal(page)).toHaveText("Subtotal: $1.00");
        await minus.click();
        await expect(minus).toHaveCount(0);
        await expect(subtotal(page)).toHaveText("Subtotal: $0.00");
    });

    test("[CART-2] the remove button drops the whole line", async ({
        page,
        till,
    }) => {
        await openTill(page, till.id);
        await addToCart(page, "Coke");
        await page
            .getByRole("button", {
                name: "Increase quantity of Coke",
                exact: true,
            })
            .click();
        await page
            .getByRole("button", { name: "Remove Coke from cart", exact: true })
            .click();
        await expect(subtotal(page)).toHaveText("Subtotal: $0.00");
    });

    test("[CART-3] a cart line's price can be edited, but not at checkout", async ({
        page,
        till,
    }) => {
        await openTill(page, till.id);
        await addToCart(page, "Coke");
        await page
            .getByRole("button", { name: "Edit price for Coke", exact: true })
            .click();
        const dialog = page.getByRole("dialog", {
            name: "Edit price for Coke",
            exact: true,
        });
        await expect(dialog.getByPlaceholder("0.00")).toHaveValue("1.00");
        await dialog.getByPlaceholder("0.00").fill("nope");
        await dialog.getByRole("button", { name: "Save price" }).click();
        await expect(
            dialog.getByText("Enter a valid price, e.g. 4.99"),
        ).toBeVisible();
        await dialog.getByPlaceholder("0.00").fill("2.50");
        await dialog.getByRole("button", { name: "Save price" }).click();
        await expect(subtotal(page)).toHaveText("Subtotal: $2.50");

        await startCheckout(page);
        await expect(
            page.getByRole("button", {
                name: "Edit price for Coke",
                exact: true,
            }),
        ).toHaveCount(0);
        await expect(page.getByText("Quantity:")).toBeVisible();
    });

    test("[CART-4] Clear empties the cart", async ({ page, till }) => {
        await openTill(page, till.id);
        await addToCart(page, "Coke");
        await addToCart(page, "Lays Chips");
        await expect(subtotal(page)).toHaveText("Subtotal: $2.00");
        await page.getByRole("button", { name: "Clear" }).click();
        await expect(subtotal(page)).toHaveText("Subtotal: $0.00");
        await expect(
            page.getByRole("button", { name: /^Quantity of / }),
        ).toHaveCount(0);
    });

    test("[CART-5] the subtotal is the sum of price times quantity", async ({
        page,
        till,
    }) => {
        await openTill(page, till.id);
        // 3 x $0.75 + 2 x $2.00 + 1 x $2.25 = $8.50
        for (let i = 0; i < 3; i++) await addToCart(page, "Quaker Chewy Bar");
        for (let i = 0; i < 2; i++) await addToCart(page, "Mr. Noodles");
        await addToCart(page, "Peace Tea");
        await expect(subtotal(page)).toHaveText("Subtotal: $8.50");
    });

    test("[CART-6] the cart survives a trip to checkout and back", async ({
        page,
        till,
    }) => {
        await openTill(page, till.id);
        await addToCart(page, "Coke");
        await addToCart(page, "Mr. Noodles");
        await startCheckout(page);
        await page.getByRole("button", { name: "Back to items" }).click();
        await expect(page).toHaveURL(new RegExp(`/storefront/${till.id}$`));
        await expect(subtotal(page)).toHaveText("Subtotal: $3.00");
        await expect(
            page.getByRole("button", {
                name: "Quantity of Mr. Noodles",
                exact: true,
            }),
        ).toHaveText("1");
    });

    test("[CART-7] checking out an empty cart says so and offers Retry", async ({
        page,
        till,
    }) => {
        await openTill(page, till.id);
        await page.getByRole("button", { name: "Checkout" }).click();
        await expect(page.getByText("Cart is empty")).toBeVisible();
        await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
        // Retry on a still-empty cart keeps the message.
        await page.getByRole("button", { name: "Retry" }).click();
        await expect(page.getByText("Cart is empty")).toBeVisible();
    });
});
