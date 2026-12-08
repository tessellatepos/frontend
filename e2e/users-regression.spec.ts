import { expect, test } from "./fixtures.ts";

test("[USR-1, USR-2, USR-3, USR-4, USR-5] create staff, validate, change role, ban, and reset password", async ({
    page,
}) => {
    const suffix = Date.now();
    const name = `E-B Cashier ${suffix}`;
    const username = `eb_cashier_${suffix}`;
    const email = `eb-cashier-${suffix}@example.test`;
    await page.goto("/settings?tab=users");
    for (const header of ["Username", "Email", "Role", "Status", "Actions"]) {
        await expect(
            page.getByRole("columnheader", { name: header }),
        ).toBeVisible();
    }

    await page.getByRole("button", { name: "Add user" }).click();
    await page.getByLabel("Full name").fill(name);
    await page.getByLabel("Username").fill(username);
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Role", { exact: true }).selectOption("cashier");
    await page
        .getByRole("textbox", { name: "Password", exact: true })
        .fill("short");
    await page.getByLabel("Confirm password").fill("not-matching");
    await page.getByRole("button", { name: "Create user" }).click();
    await expect(page.getByText("Use at least 8 characters.")).toBeVisible();

    await page
        .getByRole("textbox", { name: "Password", exact: true })
        .fill("E2EInitialPassword123!");
    await page.getByLabel("Confirm password").fill("E2EInitialPassword123!");
    await page.getByRole("button", { name: "Create user" }).click();
    await expect(page.getByRole("status")).toContainText(`Created ${name}.`);

    const row = page.getByRole("row").filter({ hasText: name });
    await expect(row).toBeVisible();
    await expect(row.getByRole("combobox")).toHaveValue("cashier");

    await page.getByRole("button", { name: "Add user" }).click();
    await page.getByLabel("Full name").fill(`Duplicate ${suffix}`);
    await page.getByLabel("Username").fill(username);
    await page.getByLabel("Email").fill(`duplicate-${suffix}@example.test`);
    await page.getByLabel("Role", { exact: true }).selectOption("viewer");
    await page
        .getByRole("textbox", { name: "Password", exact: true })
        .fill("E2EDuplicatePassword123!");
    await page.getByLabel("Confirm password").fill("E2EDuplicatePassword123!");
    await page.getByRole("button", { name: "Create user" }).click();
    await expect(page.getByRole("alert")).toContainText(
        "A user with that email or username already exists.",
    );
    await page.getByRole("button", { name: "Cancel" }).click();

    await row.getByRole("combobox").selectOption("manager");
    await expect(row.getByRole("combobox")).toHaveValue("manager");
    await row.getByRole("button", { name: `Ban ${name}` }).click();
    await expect(row).toContainText("Banned");
    await row.getByRole("button", { name: `Unban ${name}` }).click();
    await expect(row).toContainText("Active");

    await row
        .getByRole("button", { name: `Reset password for ${name}` })
        .click();
    await page
        .getByRole("textbox", { name: "New password", exact: true })
        .fill("E2EReplacementPassword123!");
    await page
        .getByLabel("Confirm new password")
        .fill("E2EReplacementPassword123!");
    await page.getByRole("button", { name: "Set password" }).click();
    await expect(page.getByRole("status")).toContainText(
        `Password updated for ${name}.`,
    );

    await page.goto("about:blank"); // no signed-out redirect racing the next goto
    await page.context().clearCookies();
    await page.goto("/login");
    await page.getByLabel("Email or username").fill(username);
    await page.getByLabel("Password").fill("E2EInitialPassword123!");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("alert")).toHaveText(
        "Incorrect email, username or password.",
    );
    await page.getByLabel("Password").fill("E2EReplacementPassword123!");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
});
