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
     * and restart the backend, e.g. `bash ../../scripts/reset-and-restart.sh` (a harness script).
     * Unset: the suite runs against whatever state the stack is in.
     */
    resetCmd: process.env.E2E_RESET_CMD ?? "",
    /**
     * Name suffix for a worker that runs its own stack next to others
     * (E2E_WORKER=a): keeps the saved session and the Playwright output apart.
     */
    workerSuffix: process.env.E2E_WORKER ? `-${process.env.E2E_WORKER}` : "",
    /** Saved admin session, written by global-setup. */
    adminState: new URL(
        `./.auth/admin${process.env.E2E_WORKER ? `-${process.env.E2E_WORKER}` : ""}.json`,
        import.meta.url,
    ).pathname,
    /** Where a spec that needs its own sign-ins may write more sessions. */
    authDir: new URL("./.auth/", import.meta.url).pathname,
};
