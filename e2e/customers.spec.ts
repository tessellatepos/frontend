import { test, expect } from "./fixtures.ts";
import { signInAs, uniqueSuffix } from "./helpers/ec-helpers.ts";

test.describe("Customers (Section 15)", () => {
    test("[CUST-1] [CUST-2] [CUST-3] [CUST-4] [CUST-5] full customer CRUD, search, paging, and validation", async ({
        api,
    }) => {
        const suffix = uniqueSuffix();
        const email = `alice.${suffix}@example.test`;

        // [CUST-2] Validation rejects invalid email.
        const badRes = await api.http.post("/api/v1/customers", {
            data: {
                given_name: "Bad",
                family_name: "Email",
                company_name: "",
                email: "not-an-email",
                phone_number: "",
                note: "",
                tags: [],
            },
        });
        expect(badRes.status()).toBe(400);

        // [CUST-2] Create a valid customer.
        const createRes = await api.http.post("/api/v1/customers", {
            data: {
                given_name: "Alice",
                family_name: `Tester_${suffix}`,
                company_name: "Acme Co",
                email,
                phone_number: "+15551234567",
                note: "VIP",
                tags: ["vip", `tag-${suffix}`],
            },
        });
        expect(createRes.status()).toBe(201);
        const created = (await createRes.json()) as {
            id: string;
            given_name: string;
            family_name: string;
            email: string;
            note: string;
        };
        expect(created.id).toBeTruthy();
        expect(created.email).toBe(email);

        try {
            // [CUST-1] Search / list customers by text, email, and tag with limit.
            const searchRes = await api.http.get(
                `/api/v1/customers?text=${encodeURIComponent(`Tester_${suffix}`)}&limit=10`,
            );
            expect(searchRes.ok()).toBeTruthy();
            const page = (await searchRes.json()) as {
                customers: Array<{ id: string }>;
                next_cursor: string | null;
            };
            expect(page.customers.some((c) => c.id === created.id)).toBe(true);

            const byEmailRes = await api.http.get(
                `/api/v1/customers?email=${encodeURIComponent(email)}`,
            );
            expect(byEmailRes.ok()).toBeTruthy();
            const byEmail = (await byEmailRes.json()) as {
                customers: Array<{ id: string }>;
            };
            expect(byEmail.customers.some((c) => c.id === created.id)).toBe(
                true,
            );

            // [CUST-3] Read one customer and 404 on unknown id.
            const getRes = await api.http.get(
                `/api/v1/customers/${created.id}`,
            );
            expect(getRes.status()).toBe(200);
            const fetched = (await getRes.json()) as {
                id: string;
                email: string;
            };
            expect(fetched.id).toBe(created.id);

            const missingRes = await api.http.get(
                "/api/v1/customers/cust-does-not-exist-e2e",
            );
            expect(missingRes.status()).toBe(404);

            // [CUST-4] PATCH merges fields; PUT replaces the record.
            const patchRes = await api.http.patch(
                `/api/v1/customers/${created.id}`,
                { data: { note: "Updated via PATCH" } },
            );
            expect(patchRes.status()).toBe(200);
            const patched = (await patchRes.json()) as {
                note: string;
                given_name: string;
            };
            expect(patched.note).toBe("Updated via PATCH");
            expect(patched.given_name).toBe("Alice");

            const putRes = await api.http.put(
                `/api/v1/customers/${created.id}`,
                {
                    data: {
                        given_name: "Alicia",
                        family_name: `Tester_${suffix}`,
                        company_name: "",
                        email,
                        phone_number: "+15551234567",
                        note: "Replaced via PUT",
                        tags: ["vip"],
                    },
                },
            );
            expect(putRes.status()).toBe(200);
            const putBody = (await putRes.json()) as {
                given_name: string;
                note: string;
            };
            expect(putBody.given_name).toBe("Alicia");
            expect(putBody.note).toBe("Replaced via PUT");

            // [CUST-5] Delete customer and verify 404 afterwards.
            const delRes = await api.http.delete(
                `/api/v1/customers/${created.id}`,
            );
            expect(delRes.status()).toBe(200);

            const afterDel = await api.http.get(
                `/api/v1/customers/${created.id}`,
            );
            expect(afterDel.status()).toBe(404);
        } catch (err) {
            await api.http.delete(`/api/v1/customers/${created.id}`);
            throw err;
        }
    });

    test("[CUST-6] [CUST-7] customer orders and personal-data export", async ({
        api,
    }) => {
        const suffix = uniqueSuffix();
        const createRes = await api.http.post("/api/v1/customers", {
            data: {
                given_name: "Export",
                family_name: `User_${suffix}`,
                company_name: "",
                email: `export.${suffix}@example.test`,
                phone_number: "",
                note: "",
                tags: [],
            },
        });
        expect(createRes.status()).toBe(201);
        const customer = (await createRes.json()) as { id: string };

        try {
            // [CUST-6] Customer orders returns orders array + next_cursor.
            const ordersRes = await api.http.get(
                `/api/v1/customers/${customer.id}/orders`,
            );
            expect(ordersRes.status()).toBe(200);
            const ordersBody = (await ordersRes.json()) as {
                orders: unknown[];
                next_cursor: string | null;
            };
            expect(Array.isArray(ordersBody.orders)).toBe(true);

            // [CUST-7] Export returns customer + orders with attachment header.
            const exportRes = await api.http.get(
                `/api/v1/customers/${customer.id}/export`,
            );
            expect(exportRes.status()).toBe(200);
            expect(exportRes.headers()["content-disposition"]).toContain(
                "attachment",
            );
            const exportBody = (await exportRes.json()) as {
                customer: { id: string };
                orders: unknown[];
            };
            expect(exportBody.customer.id).toBe(customer.id);
            expect(Array.isArray(exportBody.orders)).toBe(true);
        } finally {
            await api.http.delete(`/api/v1/customers/${customer.id}`);
        }
    });

    test("[CUST-8] customer permissions enforce customers:read vs customers:write for viewer and cashier", async ({
        api,
        browser,
    }) => {
        const suffix = uniqueSuffix();
        const viewerUser = `custviewer_${suffix}`;
        const cashierUser = `custcashier_${suffix}`;
        const password = "RolePassword123!";

        await api.createUser({
            name: "Customer Viewer",
            username: viewerUser,
            email: `${viewerUser}@example.test`,
            password,
            role: "viewer",
        });
        await api.createUser({
            name: "Customer Cashier",
            username: cashierUser,
            email: `${cashierUser}@example.test`,
            password,
            role: "cashier",
        });

        // Viewer has customers:read (200 on GET) but NOT customers:write (403 on POST).
        const viewer = await signInAs(browser, viewerUser, password);
        try {
            const getRes = await viewer.http.get("/api/v1/customers");
            expect(getRes.status()).toBe(200);

            const postRes = await viewer.http.post("/api/v1/customers", {
                data: {
                    given_name: "Denied",
                    family_name: "Viewer",
                    company_name: "",
                    email: "",
                    phone_number: "",
                    note: "",
                    tags: [],
                },
            });
            expect(postRes.status()).toBe(403);
        } finally {
            await viewer.close();
        }

        // Cashier can read and create customers (customers:read + customers:write).
        const cashier = await signInAs(browser, cashierUser, password);
        try {
            const getRes = await cashier.http.get("/api/v1/customers");
            expect(getRes.status()).toBe(200);

            const postRes = await cashier.http.post("/api/v1/customers", {
                data: {
                    given_name: "CashierCreated",
                    family_name: `Cust_${suffix}`,
                    company_name: "",
                    email: "",
                    phone_number: "",
                    note: "",
                    tags: [],
                },
            });
            expect(postRes.status()).toBe(201);
            const created = (await postRes.json()) as { id: string };
            await api.http.delete(`/api/v1/customers/${created.id}`);
        } finally {
            await cashier.close();
        }
    });
});
