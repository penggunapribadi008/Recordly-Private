import { describe, expect, it } from "vitest";
import type { ZoomRegion } from "../types";
import { findDominantRegion } from "./zoomRegionUtils";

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

function cursorZoom(startMs: number, endMs: number, cx: number, cy = 0.5): ZoomRegion {
	return { id: "z", startMs, endMs, depth: 2, focus: { cx, cy }, mode: "auto" };
}

const monitors = [stop("a", 0, 10000, 0.25), stop("b", 10000, 20000, 0.75)];

describe("cursor zoom layered on the monitor camera", () => {
	it("keeps the plain monitor camera when no zoom is active", () => {
		const result = findDominantRegion([...monitors, cursorZoom(4000, 6000, 0.2)], 1000);
		expect(result.blendedScale).toBeCloseTo(2, 6);
		expect(result.region?.focus.cx).toBeCloseTo(0.25, 6);
		expect(result.region?.monitorFollow).toBeDefined();
	});

	it("zooms deeper than the monitor view while a cursor zoom is held", () => {
		const result = findDominantRegion([...monitors, cursorZoom(2000, 8000, 0.2)], 5000);
		// depth 2 = 1.5x relative to the monitor view (2x) => 3x total
		expect(result.blendedScale).toBeCloseTo(3, 3);
		expect(result.region?.mode).toBe("manual");
		expect(result.region?.monitorFollow).toBeDefined();
		expect(result.region?.focus.cx).toBeCloseTo(0.2, 3);
	});

	it("never moves the view outside the monitor window", () => {
		// Focus on the other monitor (0.9) while camera sits on monitor A (window 0..0.5)
		const result = findDominantRegion([...monitors, cursorZoom(2000, 8000, 0.9)], 5000);
		const scale = result.blendedScale ?? 1;
		const focusX = result.region?.focus.cx ?? 0;
		expect(focusX + 1 / (2 * scale)).toBeLessThanOrEqual(0.5 + 1e-6);
	});

	it("blends smoothly while a zoom eases in", () => {
		const regions = [...monitors, cursorZoom(2000, 8000, 0.2)];
		let previous = 0;
		for (let t = 1000; t <= 5000; t += 100) {
			const scale = findDominantRegion(regions, t).blendedScale ?? 0;
			expect(scale).toBeGreaterThanOrEqual(previous - 1e-9);
			previous = scale;
		}
		expect(previous).toBeCloseTo(3, 3);
	});
});
