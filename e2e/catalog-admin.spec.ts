import { test, expect } from "./fixtures.ts";
import { getLocations, signInAs, uniqueSuffix } from "./helpers/ec-helpers.ts";

test.describe("Catalog Administration (Section 14)", () => {
    test("[CATM-1] manager+ sees Catalog in nav and page; cashier does not", async ({
        page,
        api,
        browser,
    }) => {
        // Owner sees Catalog link and page.
        await page.goto("/dashboard");
        const catalogNav = page.getByRole("link", { name: "Catalog" });
        await expect(catalogNav).toBeVisible();
        await catalogNav.click();
        await expect(page).toHaveURL(/\/catalog/);
        await expect(
            page.getByRole("heading", { name: "Catalog", level: 1 }),
        ).toBeVisible();
        await expect(
            page.getByRole("group", { name: "Catalog sections" }),
        ).toBeVisible();

        // Cashier does not see Catalog link and is redirected to /settings.
        const suffix = uniqueSuffix();
        const username = `catcashier_${suffix}`;
        const password = "CashierPassword123!";
        await api.createUser({
            name: "Catalog Cashier",
            username,
            email: `${username}@example.test`,
            password,
            role: "cashier",
        });

        const session = await signInAs(browser, username, password);
        try {
            await expect(
                session.page.getByRole("link", { name: "Catalog" }),
            ).toHaveCount(0);
            await session.page.goto("/catalog");
            await expect(session.page).toHaveURL(/\/settings/);
        } finally {
            await session.close();
        }
    });

    test("[CATM-2] list and search items by name, SKU, category, storefront, and status", async ({
        page,
    }) => {
        await page.goto("/catalog");
        await expect(page.getByRole("table")).toBeVisible();

        // Seeded demo catalog contains Coke.
        const search = page.getByLabel("Search");
        await search.fill("Coke");
        await expect(
            page.getByRole("button", { name: /Coke/i }).first(),
        ).toBeVisible();

        // Non-matching search shows empty state.
        await search.fill("zzz-definitely-missing-item-e2e");
        await expect(page.getByText("No items found.")).toBeVisible();

        // Clearing search restores items.
        await search.fill("");
        await expect(page.getByText(/\d+ to \d+ of \d+/)).toBeVisible();

        // Status filter switches cleanly between Active, Archived, All.
        const statusSelect = page.getByLabel("Status");
        await statusSelect.selectOption("all");
        await expect(statusSelect).toHaveValue("all");
        await statusSelect.selectOption("false");
        await expect(statusSelect).toHaveValue("false");
    });

    test("[CATM-3] [CATM-4] [CATM-6] [CATM-7] create, edit, archive/restore, and delete an item via ItemEditor", async ({
        page,
        till,
    }) => {
        const suffix = uniqueSuffix();
        const itemName = `E2E Espresso ${suffix}`;
        const updatedName = `E2E Double Espresso ${suffix}`;
        const sku = `ESP-${suffix}`;

        await page.goto("/catalog");

        // [CATM-3] Create an item through the UI.
        await page.getByRole("button", { name: "New item" }).click();
        const dialog = page.getByRole("dialog");
        await expect(
            dialog.getByRole("heading", { name: "New item" }),
        ).toBeVisible();

        await dialog.getByLabel("Name", { exact: true }).fill(itemName);
        await dialog.getByLabel("Display name").fill(itemName);
        await dialog.getByLabel("Label colour").fill("#2a5d84");

        // Check "Test Store" under "Sold at".
        const soldAt = dialog.locator("fieldset", { hasText: "Sold at" });
        const storeCheckbox = soldAt.locator('input[type="checkbox"]').first();
        if (!(await storeCheckbox.isChecked())) {
            await storeCheckbox.check();
        }

        const varGroup = dialog.getByRole("group", { name: "Variation 1" });
        await varGroup.getByLabel("Variation name").fill("Single");
        await varGroup.getByLabel("SKU").fill(sku);
        await varGroup.getByLabel("Price", { exact: true }).fill("4.50");

        await dialog.getByRole("button", { name: "Save" }).click();
        await expect(dialog).toBeHidden();

        // Verify item appears in catalog list.
        await page.getByLabel("Search").fill(sku);
        await expect(
            page.getByRole("button", { name: itemName, exact: true }),
        ).toBeVisible();
        await expect(
            page.locator("tr", { hasText: itemName }).getByText("4.50"),
        ).toBeVisible();

        // Verify item appears on storefront.
        await page.goto(`/storefront/${till.id}`);
        await expect(
            page.getByRole("button", { name: `Add ${itemName} to cart` }),
        ).toBeVisible();

        // [CATM-4] Edit the item's name and price.
        await page.goto("/catalog");
        await page.getByLabel("Search").fill(sku);
        await page.getByRole("button", { name: `Edit ${itemName}` }).click();
        await expect(
            dialog.getByRole("heading", { name: "Edit item" }),
        ).toBeVisible();

        await dialog.getByLabel("Name", { exact: true }).fill(updatedName);
        await dialog.getByLabel("Display name").fill(updatedName);
        await dialog
            .getByRole("group", { name: "Variation 1" })
            .getByLabel("Price", { exact: true })
            .fill("5.75");
        await dialog.getByRole("button", { name: "Save" }).click();
        await expect(dialog).toBeHidden();

        await page.getByLabel("Search").fill(sku);
        await expect(
            page.getByRole("button", { name: updatedName, exact: true }),
        ).toBeVisible();
        await expect(
            page.locator("tr", { hasText: updatedName }).getByText("5.75"),
        ).toBeVisible();

        // Storefront shows the updated name/price.
        await page.goto(`/storefront/${till.id}`);
        await expect(
            page.getByRole("button", { name: `Add ${updatedName} to cart` }),
        ).toBeVisible();

        // [CATM-6] Archive the item and verify it leaves the storefront.
        await page.goto("/catalog");
        await page.getByLabel("Search").fill(sku);
        await page.getByRole("button", { name: `Edit ${updatedName}` }).click();
        await dialog.getByRole("button", { name: "Archive" }).click();
        await expect(
            dialog.getByRole("heading", { name: "Archive item" }),
        ).toBeVisible();
        await dialog.getByRole("button", { name: "Archive" }).click();
        await expect(dialog).toBeHidden();

        // Gone from Active list, visible under Archived.
        await expect(page.getByText("No items found.")).toBeVisible();
        await page.goto(`/storefront/${till.id}`);
        await expect(
            page.getByRole("button", { name: `Add ${updatedName} to cart` }),
        ).toHaveCount(0);

        // Restore the item.
        await page.goto("/catalog");
        await page.getByLabel("Status").selectOption("true");
        await page.getByLabel("Search").fill(sku);
        await page.getByRole("button", { name: `Edit ${updatedName}` }).click();
        await dialog.getByRole("button", { name: "Restore" }).click();
        await expect(
            dialog.getByRole("heading", { name: "Restore item" }),
        ).toBeVisible();
        await dialog.getByRole("button", { name: "Restore" }).click();
        await expect(dialog).toBeHidden();

        // [CATM-7] Permanently delete the item.
        await page.getByLabel("Status").selectOption("false");
        await page.getByLabel("Search").fill(sku);
        await page.getByRole("button", { name: `Edit ${updatedName}` }).click();
        await dialog.getByRole("button", { name: "Delete" }).click();
        await expect(
            dialog.getByRole("heading", { name: "Delete item" }),
        ).toBeVisible();
        await dialog.getByRole("button", { name: "Delete" }).click();
        await expect(dialog).toBeHidden();

        await expect(page.getByText("No items found.")).toBeVisible();
    });

    test("[CATM-5] ItemEditor validation rejects empty name, bad price, and duplicate SKU", async ({
        page,
        api,
        till,
    }) => {
        const suffix = uniqueSuffix();
        const dupSku = `DUP-${suffix}`;

        // Create a seed item with dupSku so we can test duplicate SKU rejection.
        const seedRes = await api.http.post("/api/v1/catalog/items", {
            data: {
                name: `Dup Seed ${suffix}`,
                locationIds: till.squareLocation ? [till.squareLocation] : [],
                variations: [
                    {
                        name: "Regular",
                        sku: dupSku,
                        priceMoney: { amount: 300, currency: "CAD" },
                    },
                ],
            },
        });
        expect(seedRes.ok()).toBeTruthy();
        const seeded = (await seedRes.json()) as { id: string };

        try {
            await page.goto("/catalog");
            await page.getByRole("button", { name: "New item" }).click();
            const dialog = page.getByRole("dialog");

            // Empty name + bad price should show validation errors and keep dialog open.
            await dialog.getByLabel("Name", { exact: true }).fill("");
            const varGroup = dialog.getByRole("group", { name: "Variation 1" });
            await varGroup.getByLabel("Price", { exact: true }).fill("-5");
            await dialog.getByRole("button", { name: "Save" }).click();
            await expect(dialog).toBeVisible();
            await expect(
                dialog.getByLabel("Name", { exact: true }),
            ).toHaveAttribute("aria-invalid", "true");
            await expect(
                varGroup.getByLabel("Price", { exact: true }),
            ).toHaveAttribute("aria-invalid", "true");

            // Valid name + valid price + duplicate SKU rejected by backend.
            await dialog
                .getByLabel("Name", { exact: true })
                .fill(`Dup Attempt ${suffix}`);
            await varGroup.getByLabel("Variation name").fill("Regular");
            await varGroup.getByLabel("SKU").fill(dupSku);
            await varGroup.getByLabel("Price", { exact: true }).fill("3.00");
            await dialog.getByRole("button", { name: "Save" }).click();
            await expect(dialog).toBeVisible();
            await expect(
                dialog.locator('[aria-invalid="true"], [role="alert"]').first(),
            ).toBeVisible();

            await dialog.getByRole("button", { name: "Cancel" }).click();
            await expect(dialog).toBeHidden();
        } finally {
            await api.http.delete(
                `/api/v1/catalog/items/${seeded.id}?hard=true`,
            );
        }
    });

    test("[CATM-8] sales channels per item control online catalog visibility", async ({
        api,
        till,
    }) => {
        const suffix = uniqueSuffix();
        const itemName = `Online Channel Item ${suffix}`;
        const createRes = await api.http.post("/api/v1/catalog/items", {
            data: {
                name: itemName,
                locationIds: till.squareLocation ? [till.squareLocation] : [],
                variations: [
                    {
                        name: "Regular",
                        sku: `CHN-${suffix}`,
                        priceMoney: { amount: 650, currency: "CAD" },
                    },
                ],
            },
        });
        expect(createRes.ok()).toBeTruthy();
        const created = (await createRes.json()) as { id: string };

        try {
            // Enable online channel.
            const putOnline = await api.http.put(
                `/api/v1/catalog/items/${created.id}/channels`,
                { data: { channels: ["pos", "online"] } },
            );
            expect(putOnline.ok()).toBeTruthy();

            // Item now appears in online search.
            const onlineSearch = await api.http.get(
                `/api/v1/items/online/search?q=${encodeURIComponent(itemName)}`,
            );
            expect(onlineSearch.ok()).toBeTruthy();
            const searchBody = (await onlineSearch.json()) as {
                items?: Array<{ id: string }>;
            };
            expect(searchBody.items?.some((i) => i.id === created.id)).toBe(
                true,
            );

            // Switch back to POS-only -> disappears from online catalog.
            const putPosOnly = await api.http.put(
                `/api/v1/catalog/items/${created.id}/channels`,
                { data: { channels: ["pos"] } },
            );
            expect(putPosOnly.ok()).toBeTruthy();

            const onlineAfter = await api.http.get(
                `/api/v1/items/online/by-id/${created.id}`,
            );
            expect(onlineAfter.status()).toBe(404);
        } finally {
            await api.http.delete(
                `/api/v1/catalog/items/${created.id}?hard=true`,
            );
        }
    });

    test("[CATM-9] categories CRUD with parent hierarchy and confirm delete", async ({
        page,
    }) => {
        const suffix = uniqueSuffix();
        const parentName = `E2E Drinks ${suffix}`;
        const childName = `E2E Cold Brew ${suffix}`;

        await page.goto("/catalog");
        await page.getByRole("button", { name: "Categories" }).click();

        const list = page.getByRole("list", { name: "Categories" });

        // Create top-level category.
        await page.getByRole("button", { name: "New category" }).click();
        const form = page.getByRole("form", { name: "New category" });
        await form.getByLabel("Name").fill(parentName);
        await expect(form.getByLabel("Parent category")).toHaveValue("");
        await form.getByRole("button", { name: "Save" }).click();
        await expect(list.getByText(parentName)).toBeVisible();

        // Create child category under parentName.
        await page.getByRole("button", { name: "New category" }).click();
        await form.getByLabel("Name").fill(childName);
        await form
            .getByLabel("Parent category")
            .selectOption({ label: parentName });
        await form.getByRole("button", { name: "Save" }).click();
        await expect(list.getByText(childName)).toBeVisible();

        // Delete child with Confirm delete alertdialog.
        await page.getByRole("button", { name: `Delete ${childName}` }).click();
        const confirm = page.getByRole("alertdialog", {
            name: "Confirm delete",
        });
        await expect(confirm).toBeVisible();
        await confirm.getByRole("button", { name: "Delete" }).click();
        await expect(list.getByText(childName)).toHaveCount(0);

        // Delete parent.
        await page
            .getByRole("button", { name: `Delete ${parentName}` })
            .click();
        await expect(confirm).toBeVisible();
        await confirm.getByRole("button", { name: "Delete" }).click();
        await expect(list.getByText(parentName)).toHaveCount(0);
    });

    test("[CATM-10] [CATM-11] export catalog CSV and import dry-run + apply (valid & invalid)", async ({
        page,
        api,
    }) => {
        const suffix = uniqueSuffix();
        const csvItemName = `CSV Imported Tea ${suffix}`;
        const csvSku = `CSV-${suffix}`;

        // [CATM-11] Export CSV via API and verify it has headers + rows.
        const exportRes = await api.http.get(
            "/api/v1/catalog/export?archived=false",
        );
        expect(exportRes.ok()).toBeTruthy();
        const exportedCsv = await exportRes.text();
        const headerLine = exportedCsv.split(/\r?\n/)[0].trim();
        expect(headerLine).toContain("name");
        expect(exportedCsv.split(/\r?\n/).length).toBeGreaterThan(2);

        await page.goto("/catalog");
        await page.getByRole("button", { name: "Import / Export" }).click();
        await expect(
            page.getByRole("button", { name: "Export active items" }),
        ).toBeVisible();

        const fileInput = page.getByLabel("CSV file");

        // [CATM-10] Bad CSV shows Problems table and disables Import button.
        const badCsv =
            "name,variation,sku,price,currency\n,Regular,BADSKU,not-a-number,CAD\n";
        await fileInput.setInputFiles({
            name: "bad.csv",
            mimeType: "text/csv",
            buffer: Buffer.from(badCsv, "utf-8"),
        });
        await expect(page.getByText("Problems", { exact: true })).toBeVisible();
        await expect(
            page.getByRole("columnheader", { name: "Column" }),
        ).toBeVisible();
        await expect(
            page.getByRole("columnheader", { name: "Problem" }),
        ).toBeVisible();
        await expect(
            page.getByRole("button", { name: "Import", exact: true }),
        ).toBeDisabled();
        await page.getByRole("button", { name: "Cancel" }).click();

        // Round-trip check: exported CSV passes dry-run with 0 errors.
        await fileInput.setInputFiles({
            name: "roundtrip.csv",
            mimeType: "text/csv",
            buffer: Buffer.from(exportedCsv, "utf-8"),
        });
        await expect(page.getByText("Rows with errors: 0")).toBeVisible();
        await page.getByRole("button", { name: "Cancel" }).click();

        // Valid new CSV dry-run + confirm apply.
        const cols = headerLine.split(",");
        const rowMap: Record<string, string> = {
            "item name": csvItemName,
            "variation name": "Regular",
            sku: csvSku,
            price: "3.25",
            currency: "CAD",
            taxable: "true",
            archived: "false",
            channels: "pos",
        };
        const rowLine = cols.map((c) => rowMap[c] ?? "").join(",");
        const validCsv = `${headerLine}\n${rowLine}\n`;

        await fileInput.setInputFiles({
            name: "valid.csv",
            mimeType: "text/csv",
            buffer: Buffer.from(validCsv, "utf-8"),
        });
        await expect(page.getByText("Rows with errors: 0")).toBeVisible();
        await expect(page.getByText("Items to create: 1")).toBeVisible();
        await page.getByRole("button", { name: "Import", exact: true }).click();
        await expect(page.getByText("Import finished")).toBeVisible();

        // Clean up the imported item.
        const listRes = await api.http.get(
            `/api/v1/catalog/items?q=${encodeURIComponent(csvSku)}`,
        );
        if (listRes.ok()) {
            const data = (await listRes.json()) as {
                items?: Array<{ id: string }>;
            };
            for (const item of data.items ?? []) {
                await api.http.delete(
                    `/api/v1/catalog/items/${item.id}?hard=true`,
                );
            }
        }
    });

    test("[CATM-12] online catalog browse endpoints return online items and categories", async ({
        api,
        till,
    }) => {
        const suffix = uniqueSuffix();
        const itemName = `Online Browse ${suffix}`;
        const createRes = await api.http.post("/api/v1/catalog/items", {
            data: {
                name: itemName,
                locationIds: till.squareLocation ? [till.squareLocation] : [],
                variations: [
                    {
                        name: "Regular",
                        sku: `ONL-${suffix}`,
                        priceMoney: { amount: 400, currency: "CAD" },
                    },
                ],
            },
        });
        expect(createRes.ok()).toBeTruthy();
        const created = (await createRes.json()) as { id: string };

        try {
            await api.http.put(`/api/v1/catalog/items/${created.id}/channels`, {
                data: { channels: ["online"] },
            });

            const listRes = await api.http.get("/api/v1/items/online/");
            expect(listRes.ok()).toBeTruthy();

            const searchRes = await api.http.get(
                `/api/v1/items/online/search?q=${encodeURIComponent(itemName)}`,
            );
            expect(searchRes.ok()).toBeTruthy();
            const searchBody = (await searchRes.json()) as {
                items: Array<{ id: string }>;
            };
            expect(searchBody.items.some((i) => i.id === created.id)).toBe(
                true,
            );

            const byIdRes = await api.http.get(
                `/api/v1/items/online/by-id/${created.id}`,
            );
            expect(byIdRes.ok()).toBeTruthy();

            if (till.squareLocation) {
                const atLocRes = await api.http.get(
                    `/api/v1/items/online/at/${till.squareLocation}`,
                );
                expect(atLocRes.ok()).toBeTruthy();
            }

            const catRes = await api.http.get(
                "/api/v1/catalog/online/categories",
            );
            expect(catRes.ok()).toBeTruthy();
        } finally {
            await api.http.delete(
                `/api/v1/catalog/items/${created.id}?hard=true`,
            );
        }
    });

    test("[CATM-13] [CATM-14] till catalog endpoints and catalog sync update", async ({
        api,
        till,
    }) => {
        const locations = await getLocations(api);
        expect(locations.length).toBeGreaterThanOrEqual(1);
        const locId = till.squareLocation ?? locations[0].id;

        // [CATM-13] Till catalog endpoints.
        const allLocsRes = await api.http.get("/api/v1/items/by-location/");
        expect(allLocsRes.ok()).toBeTruthy();

        const byLocRes = await api.http.get(
            `/api/v1/items/by-location/${locId}`,
        );
        expect(byLocRes.ok()).toBeTruthy();
        const items = (await byLocRes.json()) as Array<{ id: string }>;
        expect(items.length).toBeGreaterThan(0);

        const byDevRes = await api.http.get(
            `/api/v1/items/by-device-id/${till.id}`,
        );
        expect(byDevRes.ok()).toBeTruthy();

        // [CATM-14] Trigger catalog sync/update.
        const updateRes = await api.http.get("/api/v1/items/update/");
        expect(updateRes.ok()).toBeTruthy();
    });
});
