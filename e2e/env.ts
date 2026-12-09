/** Where the stack under test lives. Defaults match the local harness. */
export const E2E = {
    /** The Vite dev server (or nginx build): what a browser opens. */
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:5173",
    /** The backend, for direct API calls and the health check. */
    apiURL: process.env.E2E_API_URL ?? "http://localhost:3000",
    /** Owner created by the backend's DEV_SEED. */
    admin: {
        username: process.env.E2E_ADMIN_USER ?? "admin",
        password: process.env.E2E_ADMIN_PASSWORD ?? "password",
    },
    /**
     * Optional shell command run once before the suite to reset the database
     * and restart the backend, e.g. `bash ../../scripts/reset-and-restart.sh`.
     * Unset: the suite runs against whatever state the stack is in.
     */
    resetCmd: process.env.E2E_RESET_CMD ?? "",
    /** Saved admin session, written by global-setup. */
    adminState: new URL("./.auth/admin.json", import.meta.url).pathname,
};
