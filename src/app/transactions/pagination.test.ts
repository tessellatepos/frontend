import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { LoadMoreGuard } from "./pagination.ts";

describe("LoadMoreGuard", () => {
    it("blocks duplicate concurrent loadMore calls until the first finishes", () => {
        const guard = new LoadMoreGuard();
        const first = guard.begin();
        assert.notEqual(first, null);
        assert.equal(guard.begin(), null);

        assert.equal(guard.isCurrent(first!), true);
        assert.equal(guard.finish(first!), true);

        const next = guard.begin();
        assert.notEqual(next, null);
        assert.equal(guard.finish(next!), true);
    });

    it("invalidates in-flight loadMore when filters reset and allows a fresh loadMore", () => {
        const guard = new LoadMoreGuard();
        const staleToken = guard.begin();
        assert.notEqual(staleToken, null);

        // Filter changes while the first loadMore is still pending.
        guard.reset();

        assert.equal(guard.isCurrent(staleToken!), false);
        assert.equal(guard.finish(staleToken!), false);

        // A new loadMore under the new filter is allowed immediately.
        const freshToken = guard.begin();
        assert.notEqual(freshToken, null);
        assert.equal(guard.isCurrent(freshToken!), true);

        // Late completion of the stale request must not clear the fresh in-flight guard.
        assert.equal(guard.finish(staleToken!), false);
        assert.equal(guard.begin(), null);
        assert.equal(guard.finish(freshToken!), true);
    });
});
