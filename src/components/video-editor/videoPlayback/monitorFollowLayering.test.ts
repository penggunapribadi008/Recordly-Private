import { describe, expect, it } from "vitest";
import type { ZoomRegion } from "../types";
import { findDominantRegion, resolveMonitorLayerTarget } from "./zoomRegionUtils";

function stop(id: string, startMs: number, endMs: number, cx: number): ZoomRegion {
	return {
		id,
		startMs,
		endMs,
		depth: 4,
		focus: { cx, cy: 0.5 },
		mode: "manual",
		monitorFollow: { scale: 2, transitionMs: 800 },
	};
}

function cursorZoom(startMs: number, endMs: number, cx: number): ZoomRegion {
	return { id: "z", startMs, endMs, depth: 2, focus: { cx, cy: 0.5 }, mode: "auto" };
}

const monitors = [stop("a", 0, 10000, 0.25), stop("b", 10000, 20000, 0.75)];

describe("cursor zoom layered on the monitor camera", () => {
	it("keeps the plain monitor camera when no zoom is active", () => {
		const result = findDominantRegion([...monitors, cursorZoom(4000, 6000, 0.2)], 1000);
		expect(result.monitorLayer).toBeUndefined();
		expect(result.blendedScale).toBeCloseTo(2, 6);
		expect(result.region?.focus.cx).toBeCloseTo(0.25, 6);
	});

	it("hands the ordinary auto zoom back untouched, with the monitor as base", () => {
		const result = findDominantRegion([...monitors, cursorZoom(2000, 8000, 0.1)], 5000);
		expect(result.region?.id).toBe("z");
		expect(result.region?.mode).toBe("auto");
		// original focus, not clamped toward the middle of the wide video
		expect(result.region?.focus.cx).toBeCloseTo(0.1, 6);
		expect(result.monitorLayer).toEqual({ focus: { cx: 0.25, cy: 0.5 }, scale: 2 });
		expect(result.strength).toBeGreaterThan(0);
	});

	it("reports gliding only while the camera moves between monitors", () => {
		expect(findDominantRegion(monitors, 3000).monitorGliding).toBe(false);
		expect(findDominantRegion(monitors, 9900).monitorGliding).toBe(true);
	});

	it("zooms deeper than the monitor view: depth is relative to the monitor", () => {
		const layer = { focus: { cx: 0.25, cy: 0.5 }, scale: 2 };
		const full = resolveMonitorLayerTarget(layer, 3, { cx: 0.2, cy: 0.5 }, 1);
		expect(full.scale).toBeCloseTo(3, 6);
		expect(full.focus.cx).toBeCloseTo(0.2, 6);
		expect(full.progress).toBe(1);
		const none = resolveMonitorLayerTarget(layer, 3, { cx: 0.2, cy: 0.5 }, 0);
		expect(none.scale).toBeCloseTo(2, 6);
		expect(none.focus.cx).toBeCloseTo(0.25, 6);
	});

	it("never moves the view outside the monitor window", () => {
		const layer = { focus: { cx: 0.25, cy: 0.5 }, scale: 2 };
		const far = resolveMonitorLayerTarget(layer, 3, { cx: 0.9, cy: 0.5 }, 1);
		expect(far.focus.cx + 1 / (2 * far.scale)).toBeLessThanOrEqual(0.5 + 1e-6);
		const left = resolveMonitorLayerTarget(layer, 3, { cx: 0.0, cy: 0.5 }, 1);
		expect(left.focus.cx - 1 / (2 * left.scale)).toBeGreaterThanOrEqual(0 - 1e-6);
	});

	it("eases in monotonically", () => {
		const layer = { focus: { cx: 0.25, cy: 0.5 }, scale: 2 };
		let previous = 0;
		for (let i = 0; i <= 20; i += 1) {
			const { scale } = resolveMonitorLayerTarget(layer, 3, { cx: 0.2, cy: 0.5 }, i / 20);
			expect(scale).toBeGreaterThanOrEqual(previous - 1e-9);
			previous = scale;
		}
	});
});

describe("cursor zoom around monitor glides", () => {
	const twoMonitors = [stop("a", 0, 10000, 0.25), stop("b", 10000, 20000, 0.75)];
	// Glide into monitor B runs 9720..10520 (800ms, 35% lead).

	it("is fully zoomed out before the camera starts to glide", () => {
		const zoom = cursorZoom(7000, 12000, 0.2);
		for (let t = 9400; t <= 10700; t += 50) {
			const result = findDominantRegion([...twoMonitors, zoom], t);
			expect(result.monitorLayer).toBeUndefined();
		}
	});

	it("still zooms before the glide and again after it", () => {
		const zoom = cursorZoom(6000, 14000, 0.2);
		expect(findDominantRegion([...twoMonitors, zoom], 8000).monitorLayer).toBeDefined();
		expect(findDominantRegion([...twoMonitors, zoom], 13000).monitorLayer).toBeDefined();
	});

	it("drops a zoom that would only be a sliver around the glide", () => {
		const zoom = cursorZoom(9500, 10300, 0.2);
		for (let t = 8500; t <= 11500; t += 100) {
			expect(findDominantRegion([...twoMonitors, zoom], t).monitorLayer).toBeUndefined();
		}
	});
});
