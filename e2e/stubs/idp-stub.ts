/**
 * A stub OIDC / OAuth 2 identity provider for the sign-in and member specs.
 * It is not a real IdP: /authorize approves at once, and the identity it
 * returns is whatever the last POST /__identity set.
 *
 *   node e2e/stubs/idp-stub.ts            # http://localhost:4412 (E2E_IDP_PORT)
 *
 * Control endpoints (used by the specs):
 *   POST /__identity  {sub, email, email_verified, name}   who signs in next
 *   POST /__mode      {error: "access_denied" | null}      make /authorize
 *                      send the browser back with ?error=<value>
 *   GET  /__seen                                            what /token saw last
 */
import { createServer } from "node:http";

const PORT = Number(process.env.E2E_IDP_PORT ?? 4412);
const BASE = `http://localhost:${PORT}`;

let identity: Record<string, unknown> = {
    sub: "stub-1",
    email: "new.hire@example.com",
    email_verified: true,
    name: "New Hire",
};
let authorizeError: string | null = null;
let lastToken: Record<string, string> | null = null;
const codes = new Map<string, Record<string, unknown>>();

createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", BASE);
    let body = "";
    for await (const chunk of req) body += chunk;
    const json = (status: number, value: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(value));
    };

    if (url.pathname === "/.well-known/openid-configuration") {
        return json(200, {
            issuer: BASE,
            authorization_endpoint: `${BASE}/authorize`,
            token_endpoint: `${BASE}/token`,
            userinfo_endpoint: `${BASE}/userinfo`,
            jwks_uri: `${BASE}/jwks`,
            response_types_supported: ["code"],
            subject_types_supported: ["public"],
            id_token_signing_alg_values_supported: ["RS256"],
            code_challenge_methods_supported: ["S256"],
            scopes_supported: ["openid", "email", "profile"],
        });
    }
    if (url.pathname === "/__identity" && req.method === "POST") {
        identity = JSON.parse(body) as Record<string, unknown>;
        return json(200, { identity });
    }
    if (url.pathname === "/__mode" && req.method === "POST") {
        authorizeError =
            (JSON.parse(body) as { error: string | null }).error ?? null;
        return json(200, { error: authorizeError });
    }
    if (url.pathname === "/__seen") return json(200, { lastToken });
    if (url.pathname === "/authorize") {
        const redirect = new URL(url.searchParams.get("redirect_uri") ?? "");
        redirect.searchParams.set("state", url.searchParams.get("state") ?? "");
        if (authorizeError) {
            redirect.searchParams.set("error", authorizeError);
        } else {
            const code = `code-${codes.size + 1}-${Date.now()}`;
            codes.set(code, { ...identity });
            redirect.searchParams.set("code", code);
        }
        res.writeHead(302, { location: redirect.toString() });
        return res.end();
    }
    if (url.pathname === "/token" && req.method === "POST") {
        const params = new URLSearchParams(body);
        lastToken = Object.fromEntries(params);
        const code = params.get("code") ?? "";
        if (!codes.has(code)) return json(400, { error: "invalid_grant" });
        return json(200, {
            access_token: `at-${code}`,
            token_type: "Bearer",
            expires_in: 3600,
            scope: "openid email profile",
        });
    }
    if (url.pathname === "/userinfo") {
        const token = (req.headers.authorization ?? "").replace("Bearer ", "");
        const who = codes.get(token.replace("at-", ""));
        if (!who) return json(401, { error: "invalid_token" });
        return json(200, who);
    }
    json(404, { error: "not_found" });
}).listen(PORT, () => console.log(`stub IdP on ${BASE}`));
