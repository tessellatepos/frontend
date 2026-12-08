import { anonymous, expect } from "./fixtures.ts";
import { E2E } from "./env.ts";

anonymous(
    "[SET-1, SET-2, SET-3, SET-4, SET-6, SET-7, SET-8, SET-10] first-run setup",
    async ({ page }) => {
        await page.goto("/");
        await expect(page).toHaveURL(/\/setup$/);
        await expect(
            page.getByRole("list", { name: "Setup progress" }),
        ).toBeVisible();
        const statusResponse = await page.request.get("/api/v1/setup/status");
        expect(statusResponse.ok()).toBeTruthy();
        expect(await statusResponse.json()).toMatchObject({
            needsSetup: true,
            setupTokenRequired: true,
        });

        await page.getByLabel("Setup token").fill("wrong-token");
        await page.getByRole("button", { name: "Continue" }).click();
        await expect(
            page.getByText("That setup token is not correct."),
        ).toBeVisible();
        await page.getByLabel("Setup token").fill("e2e-setup-token");
        await page.getByRole("button", { name: "Continue" }).click();

        await expect(
            page.getByRole("heading", { name: "Create the owner account" }),
        ).toBeVisible();
        await page.getByLabel("Full name").fill("E-B Test Owner");
        await page.getByLabel("Username").fill("ebowner");
        await page.getByLabel("Email").fill("ebowner@example.test");
        await page
            .getByRole("textbox", { name: "Password", exact: true })
            .fill("short");
        await page.getByLabel("Confirm password").fill("different");
        await page.getByRole("button", { name: "Create owner" }).click();
        await expect(
            page.getByText("Fix the highlighted fields."),
        ).toBeVisible();

        await page
            .getByRole("textbox", { name: "Password", exact: true })
            .fill("E2EOwnerPassword123!");
        await page.getByLabel("Confirm password").fill("E2EOwnerPassword123!");
        await page.getByRole("button", { name: "Create owner" }).click();
        await expect(
            page.getByRole("heading", { name: "Your store" }),
        ).toBeVisible();

        const browser = page.context().browser();
        if (!browser) throw new Error("Playwright browser is unavailable");
        const resumeContext = await browser.newContext({
            baseURL: E2E.baseURL,
            locale: "en-GB",
        });
        const resumePage = await resumeContext.newPage();
        await resumePage.goto("/setup");
        await expect(resumePage).toHaveURL(/\/login\?returnTo=%2Fsetup/);
        await resumePage.getByLabel("Email or username").fill("ebowner");
        await resumePage.getByLabel("Password").fill("E2EOwnerPassword123!");
        await resumePage.getByRole("button", { name: "Sign in" }).click();
        await expect(resumePage).toHaveURL(/\/setup$/);
        await expect(
            resumePage.getByRole("heading", { name: "Your store" }),
        ).toBeVisible();

        await resumePage.getByLabel("Store name").fill("E-B Test Store");
        await resumePage
            .getByLabel("Address", { exact: true })
            .fill("1 Main St");
        await resumePage.getByLabel("Post town").fill("London");
        await resumePage.getByLabel("Postal code").fill("SW1A 1AA");
        await resumePage.getByRole("button", { name: "Save store" }).click();
        await expect(
            resumePage.getByRole("heading", { name: "All set" }),
        ).toBeVisible();
        await resumePage.getByRole("button", { name: "Finish setup" }).click();
        await expect(resumePage).toHaveURL(/\/dashboard$/);

        const complete = await resumePage.request.get("/api/v1/setup/status");
        expect(await complete.json()).toMatchObject({ needsSetup: false });
        const secondOwner = await resumePage.request.post(
            "/api/v1/setup/owner",
            {
                headers: { Origin: E2E.baseURL },
                data: {
                    setupToken: "e2e-setup-token",
                    name: "Second Owner",
                    username: "second-owner",
                    email: "second-owner@example.test",
                    password: "E2ESecondPassword123!",
                },
            },
        );
        expect(secondOwner.status()).toBe(409);
        await resumeContext.close();
    },
);
