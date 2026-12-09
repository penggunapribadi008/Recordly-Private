import { beforeEach, describe, expect, it } from "vitest";
import {
	clearNativeVideoClock,
	consumeNativeVideoClockStart,
	pauseNativeVideoClock,
	resumeNativeVideoClock,
	startNativeVideoClock,
} from "./nativeVideoClock";

describe("nativeVideoClock", () => {
	beforeEach(() => clearNativeVideoClock());

	it("times the cursor from the first video frame", () => {
		startNativeVideoClock(1_000);
		expect(consumeNativeVideoClockStart(1_800)).toBe(1_000);
		expect(consumeNativeVideoClockStart(2_000)).toBe(2_000);
	});

	it("skips the paused countdown", () => {
		startNativeVideoClock(1_000);
		pauseNativeVideoClock(1_100);
		resumeNativeVideoClock(4_100);
		expect(consumeNativeVideoClockStart(4_500)).toBe(4_000);
	});

	it("ignores a stale anchor", () => {
		startNativeVideoClock(1_000);
		expect(consumeNativeVideoClockStart(100_000)).toBe(100_000);
	});
});
