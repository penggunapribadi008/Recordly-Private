import { describe, expect, it } from "vitest";
import type { ZoomRegion } from "../types";
import {
	bellPosition,
	bellSpeed,
	computeMonitorFollowCamera,
	getMonitorFillScale,
	getMonitorFollowCursorDivisor,
	getMonitorFollowGlides,
	makeMonitorGeometry,
	withMonitorCursorScale,
} from "./monitorFollowCamera";

function stop(id: string, startMs: number, endMs: number, cx: number, transitionMs = 1000): ZoomRegion {
	return {
		id,
		startMs,
		endMs,
		depth: 4,
		focus: { cx, cy: 0.5 },
		mode: "manual",
		monitorFollow: { scale: 2, transitionMs },
	};
}

const regions = [stop("a", 0, 5000, 0.25), stop("b", 5000, 9000, 0.75), stop("c", 9000, 12000, 0.25)];

describe("bell curve", () => {
	it("runs from 0 to 1 and is symmetric", () => {
		expect(bellPosition(0)).toBeCloseTo(0, 6);
		expect(bellPosition(1)).toBeCloseTo(1, 6);
		expect(bellPosition(0.5)).toBeCloseTo(0.5, 6);
		expect(bellPosition(0.25) + bellPosition(0.75)).toBeCloseTo(1, 6);
	});

	it("never moves backwards", () => {
		let previous = -1;
		for (let i = 0; i <= 100; i += 1) {
			const value = bellPosition(i / 100);
			expect(value >= previous).toBe(true);
			previous = value;
		}
	});

	it("is fastest in the middle and nearly still at the ends", () => {
		expect(bellSpeed(0.5)).toBe(1);
		expect(bellSpeed(0)).toBeLessThan(0.1);
		expect(bellSpeed(1)).toBeLessThan(0.1);
	});
});

describe("computeMonitorFollowCamera", () => {
	it("returns null without monitor-follow regions", () => {
		const plain: ZoomRegion = { id: "z", startMs: 0, endMs: 1000, depth: 2, focus: { cx: 0.5, cy: 0.5 } };
		expect(computeMonitorFollowCamera([plain], 500)).toBeNull();
	});

	it("holds the first monitor from the very start", () => {
		const camera = computeMonitorFollowCamera(regions, 0);
		expect(camera?.region.focus.cx).toBe(0.25);
		expect(camera?.scale).toBe(2);
		expect(camera?.region.mode).toBe("manual");
	});

	it("starts gliding before the next region begins and arrives on the new monitor", () => {
		// glide into "b": 1000ms long, 35% of it (350ms) before 5000ms -> 4650..5650
		const glides = getMonitorFollowGlides(regions);
		expect(glides[1]).toEqual({ startMs: 4650, endMs: 5650 });
		expect(computeMonitorFollowCamera(regions, 4600)?.region.focus.cx).toBe(0.25);
		const mid = computeMonitorFollowCamera(regions, 5150)?.region.focus.cx ?? 0;
		expect(mid).toBeCloseTo(0.5, 2);
		expect(computeMonitorFollowCamera(regions, 5700)?.region.focus.cx).toBe(0.75);
	});

	it("glides continuously with no jump at the end of a glide", () => {
		const before = computeMonitorFollowCamera(regions, 5649)?.region.focus.cx ?? 0;
		const after = computeMonitorFollowCamera(regions, 5651)?.region.focus.cx ?? 0;
		expect(Math.abs(after - before)).toBeLessThan(0.002);
	});

	it("never overlaps glides even if regions are very close", () => {
		const tight = [stop("a", 0, 1000, 0.25), stop("b", 1000, 1200, 0.75), stop("c", 1200, 4000, 0.25)];
		const glides = getMonitorFollowGlides(tight);
		expect(glides[2].startMs).toBeGreaterThanOrEqual(glides[1].endMs);
	});
});

describe("fitting one monitor to the frame", () => {
	// 16:9 frame, wide video (two 16:9 monitors) with a small margin around it.
	const geometry = makeMonitorGeometry({ width: 1600, height: 900 }, { width: 1472, height: 414 });

	it("zooms past the stored scale so padding cannot show the neighbouring monitor", () => {
		const scale = getMonitorFillScale(2, geometry);
		expect(scale).toBeCloseTo((1600 * 2 * 1.004) / 1472, 6);
		expect(scale).toBeGreaterThan(2);
		// One monitor then spans (at least) the whole frame width.
		expect((1472 / 2) * scale).toBeGreaterThanOrEqual(1600);
	});

	it("does not change the scale without padding or without geometry", () => {
		expect(getMonitorFillScale(2, undefined)).toBe(2);
		const tight = makeMonitorGeometry({ width: 1600, height: 900 }, { width: 1600, height: 450 });
		expect(getMonitorFillScale(2, tight)).toBeCloseTo(2 * 1.004, 6);
	});

	it("is used by the camera and ignores invalid geometry", () => {
		const camera = computeMonitorFollowCamera(regions, 0, geometry);
		// The camera keeps the stored scale so the background stays visible around the monitor.
		expect(camera?.scale).toBe(2);
		expect(makeMonitorGeometry({ width: 0, height: 900 }, { width: 10, height: 10 })).toBeUndefined();
		expect(makeMonitorGeometry(null, { width: 10, height: 10 })).toBeUndefined();
	});
});

describe("cursor size on the multi-monitor camera", () => {
	it("is sized relative to one monitor instead of the whole wide video", () => {
		expect(getMonitorFollowCursorDivisor(regions, 1000)).toBe(2);
		const viewport = { x: 0, y: 0, width: 1472, height: 414 };
		expect(withMonitorCursorScale(viewport, regions, 1000).sizeReferenceWidth).toBe(736);
	});

	it("leaves ordinary recordings untouched", () => {
		const plain: ZoomRegion = { id: "z", startMs: 0, endMs: 1000, depth: 2, focus: { cx: 0.5, cy: 0.5 } };
		const viewport = { x: 0, y: 0, width: 1472, height: 414 };
		expect(getMonitorFollowCursorDivisor([plain], 500)).toBe(1);
		expect(getMonitorFollowCursorDivisor(undefined, 500)).toBe(1);
		expect(withMonitorCursorScale(viewport, [plain], 500)).toBe(viewport);
	});
});
