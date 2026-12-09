import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
    LatestRequestTracker,
    shouldShowCatalogSpinner,
} from "./catalogLoader.ts";

describe("shouldShowCatalogSpinner", () => {
    it("shows spinner on initial load and when deviceId changes, but not on same-device refetches", () => {
        assert.equal(shouldShowCatalogSpinner(undefined, "dev-1"), true);
        assert.equal(shouldShowCatalogSpinner("dev-1", "dev-1"), false);
        assert.equal(shouldShowCatalogSpinner("dev-1", "dev-2"), true);
    });
});

describe("LatestRequestTracker", () => {
    it("invalidates superseded catalog requests when a newer one starts", () => {
        const tracker = new LatestRequestTracker();
        const first = tracker.next();
        assert.equal(tracker.isCurrent(first), true);

        const second = tracker.next();
        assert.equal(tracker.isCurrent(first), false);
        assert.equal(tracker.isCurrent(second), true);
    });

    it("invalidates in-flight requests on cancelAll", () => {
        const tracker = new LatestRequestTracker();
        const token = tracker.next();
        assert.equal(tracker.isCurrent(token), true);

        tracker.cancelAll();
        assert.equal(tracker.isCurrent(token), false);
    });
});
