/**
 * Whether a storefront catalog load should display the loading spinner.
 * Initial loads and switches to a different device show the spinner;
 * background refetches for the same device (e.g. `catalog_updated`) swap items in place.
 */
export function shouldShowCatalogSpinner(
    loadedDeviceId: string | undefined,
    nextDeviceId: string | undefined,
): boolean {
    return loadedDeviceId !== nextDeviceId;
}

/**
 * Tracks the latest active request id so out-of-order responses from earlier
 * `catalog_updated` events or previous devices are ignored.
 */
export class LatestRequestTracker {
    private latest = 0;

    /** Starts a new request and returns its token, invalidating earlier ones. */
    next(): number {
        this.latest += 1;
        return this.latest;
    }

    /** Invalidates all currently in-flight requests (e.g. on unmount). */
    cancelAll(): void {
        this.latest += 1;
    }

    /** True only if `token` is still the most recent request. */
    isCurrent(token: number): boolean {
        return token === this.latest;
    }
}
