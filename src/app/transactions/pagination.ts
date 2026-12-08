/**
 * Guards paginated "load more" fetches against double-clicks and stale
 * responses resolving after filters or retries reset the query.
 */
export class LoadMoreGuard {
    private epoch = 0;
    private inFlight = false;

    /** Invalidates any in-flight load-more request when the active query resets. */
    reset(): void {
        this.epoch += 1;
        this.inFlight = false;
    }

    /**
     * Begins a load-more request if one is not already running.
     * Returns an epoch token, or null when a request is already in flight.
     */
    begin(): number | null {
        if (this.inFlight) return null;
        this.inFlight = true;
        return this.epoch;
    }

    /** True while `token` still matches the active query epoch. */
    isCurrent(token: number): boolean {
        return token === this.epoch;
    }

    /** Marks the request complete if it still belongs to the active epoch. */
    finish(token: number): boolean {
        if (token !== this.epoch) return false;
        this.inFlight = false;
        return true;
    }
}
