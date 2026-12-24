import { registerHooks } from "node:module";
import { Window } from "happy-dom";
import type { DiscoveredPlugin } from "@/stores/plugins/pluginStore.ts";

const DOM_KEYS =
    "window document navigator location history localStorage sessionStorage HTMLElement HTMLInputElement HTMLButtonElement SVGElement Element Node Text DocumentFragment Event CustomEvent MouseEvent PointerEvent KeyboardEvent NodeFilter FocusEvent InputEvent MutationObserver ResizeObserver Range getComputedStyle requestAnimationFrame cancelAnimationFrame".split(
        " ",
    );
const win = new Window({ url: "http://localhost:5173/" }) as unknown as Record<
    string,
    unknown
>;
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
win.IS_REACT_ACT_ENVIRONMENT = true;
for (const key of DOM_KEYS)
    Object.defineProperty(globalThis, key, {
        value: win[key],
        configurable: true,
        writable: true,
    });

export const pluginMeta = (name: string, permissions: string[] = []) =>
    ({ name, version: "0.0.1", permissions }) as DiscoveredPlugin;

// Components import images the bundler turns into URLs; Node cannot load them.
registerHooks({
    resolve(specifier, context, nextResolve) {
        if (/\.(webp|png|jpe?g|svg)$/.test(specifier)) {
            return {
                url: `data:text/javascript,export default ${JSON.stringify(specifier)}`,
                shortCircuit: true,
            };
        }
        return nextResolve(specifier, context);
    },
});
