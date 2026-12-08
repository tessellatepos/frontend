import { defineConfig } from "vite";
import path from "path";
import { readFileSync } from "fs";
import tailwindcss from "@tailwindcss/vite";
import { reactRouter } from "@react-router/dev/vite";
//@ts-expect-error I'm not planning on fixing these imports, doesn't cause any issues when linting
import eslint from "vite-plugin-eslint";

// Backend the dev server proxies to; override to target a backend on another port.
const backend = process.env.VITE_BACKEND_PROXY ?? "http://localhost:3000";

// Shown on the Settings General tab.
const { version } = JSON.parse(
    readFileSync(path.resolve(__dirname, "package.json"), "utf8"),
) as { version: string };

// https://vite.dev/config/
export default defineConfig({
    plugins: [reactRouter(), tailwindcss(), eslint()],
    define: {
        __APP_VERSION__: JSON.stringify(version),
    },
    resolve: {
        alias: {
            "@": path.resolve(__dirname, "./src"),
        },
    },
    server: {
        // Playwright writes traces and reports under e2e/. Watching them makes
        // Vite full-reload every open page whenever a trace file changes,
        // which hangs or flakes the test that is running.
        watch: { ignored: ["**/e2e/**"] },
        // Let the backend own CORS headers and OPTIONS preflights for proxied
        // routes like /gateway/v1/* instead of Vite's dev CORS middleware
        // answering OPTIONS 204 before the proxy runs.
        cors: false,
        proxy: {
            "/api": backend,
            // Plugin page navigations are SPA routes; API and asset requests
            // remain on the backend regardless of their Accept header.
            "^/plugins/[^/]+/.+": {
                target: backend,
                bypass: (req) => {
                    const pathname = req.url?.split("?")[0] ?? "";
                    if (
                        /^\/plugins\/[^/]+\/(?:api|assets)(?:\/|$)/.test(
                            pathname,
                        )
                    ) {
                        return;
                    }
                    if (req.headers.accept?.includes("text/html")) {
                        return "/index.html";
                    }
                },
            },
            "/auth": backend,
            "/gateway": backend,
            "/webhooks": backend,
            "/ws": { target: backend, ws: true },
        },
    },
});
