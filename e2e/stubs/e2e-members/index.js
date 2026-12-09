// Test-only plugin for the E-B e2e specs: one member login ("stub") whose
// OAuth 2 endpoints are the stub IdP (e2e/stubs/idp-stub.ts). The owner
// supplies the client id and secret in Settings -> Members, as in production.
const IDP = process.env.E2E_IDP_URL ?? "http://localhost:4412";

export default function register(plugin) {
    plugin.register("memberAuth", {
        id: "stub",
        label: "Stub member login",
        oauth: {
            authorizationUrl: `${IDP}/authorize`,
            tokenUrl: `${IDP}/token`,
            userInfoUrl: `${IDP}/userinfo`,
            clientId: "",
            clientSecret: "",
            scopes: ["openid", "email", "profile"],
        },
        signup: "approval",
        resolveMember(profile) {
            if (profile.email?.startsWith("blocked")) {
                return { deny: "not on the guest list" };
            }
            return { display_name: profile.name ?? profile.email };
        },
    });
}
