import { Navigate, Outlet, useNavigate } from "react-router";
import { Puzzle } from "lucide-react";
import { useAuthStore } from "@/stores/auth/useAuthStore.ts";
import { usePluginStore } from "@/stores/plugins/pluginStore.ts";
import { meetsRole, roleHasScope } from "@/utils/scopes.ts";
import { Spinner } from "@/components/ui/spinner.tsx";
import { NavItem } from "@/components/NavItem.tsx";
import { NAV_ENTRIES } from "./nav.ts";
import { getPluginPageNavigation } from "@/plugin-host/plugin-pages.ts";

/**
 * Shell for the admin side: navigation filtered by what the signed-in role
 * may use, then the page. A browser that only holds a device token has no
 * business here and is sent back to `/`, which finds its till.
 */
export default function AppLayout() {
    const status = useAuthStore((s) => s.status);
    const user = useAuthStore((s) => s.user);
    const signOut = useAuthStore((s) => s.signOut);
    const signOutError = useAuthStore((s) => s.signOutError);
    const uiMounts = usePluginStore((s) => s.uiMounts);
    const navigate = useNavigate();

    if (status === "unknown") {
        return (
            <div className="flex min-h-screen items-center justify-center">
                <Spinner />
            </div>
        );
    }
    if (status !== "signed-in") {
        return (
            <Navigate
                to="/"
                replace
            />
        );
    }

    const role = user?.role;
    const entries = NAV_ENTRIES.filter(
        (e) =>
            (!e.scope || roleHasScope(role, e.scope)) &&
            meetsRole(role, e.minRole),
    );
    const pluginPages = getPluginPageNavigation(uiMounts);

    return (
        <div className="grid h-screen grid-cols-[16rem_1fr] overflow-hidden">
            <nav
                aria-label="Main"
                className="flex min-h-0 flex-col justify-between overflow-y-auto border-r">
                <ul>
                    {entries.map((e) => (
                        <li key={e.name}>
                            <NavItem
                                to={e.to}
                                end={e.to !== "/orders"}
                                label={e.name}
                                icon={e.icon}
                            />
                        </li>
                    ))}
                    {pluginPages.map(({ pluginName, pages }) => (
                        <li key={pluginName}>
                            <span className="px-4 py-2 text-sm font-semibold">
                                {pluginName}
                            </span>
                            <ul>
                                {pages.map((page) => (
                                    <li key={page.to}>
                                        <NavItem
                                            to={page.to}
                                            label={page.label}
                                            icon={Puzzle}
                                            end
                                        />
                                    </li>
                                ))}
                            </ul>
                        </li>
                    ))}
                </ul>
                <div className="flex flex-col gap-2 p-4 text-sm">
                    <span className="text-gray-500">{user?.name}</span>
                    <button
                        className="rounded border px-3 py-1"
                        onClick={() =>
                            void signOut().then((done) => {
                                if (done)
                                    void navigate("/login", { replace: true });
                            })
                        }>
                        Sign out
                    </button>
                    {signOutError && (
                        <span
                            role="alert"
                            className="text-red-600">
                            {signOutError}
                        </span>
                    )}
                </div>
            </nav>
            <main className="min-h-0 min-w-0 overflow-y-auto">
                <Outlet />
            </main>
        </div>
    );
}
