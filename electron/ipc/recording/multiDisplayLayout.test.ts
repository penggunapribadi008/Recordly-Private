import { describe, expect, it } from "vitest";
import {
	buildStitchFilterComplex,
	computeCursorLeadInMs,
	getStitchCanvasSize,
	makeEven,
	normalizePointToRect,
	remapNormalizedPoint,
	resolveCursorLeadInMs,
	unionRect,
} from "./multiDisplayLayout";

const primary = { x: 0, y: 0, width: 1920, height: 1080 };
const right = { x: 1920, y: 56, width: 1280, height: 1024 };

describe("layout helpers", () => {
	it("computes the desktop union and an even canvas", () => {
		expect(unionRect([primary, right])).toEqual({ x: 0, y: 0, width: 3200, height: 1080 });
		expect(getStitchCanvasSize([primary, right])).toEqual({ width: 3200, height: 1080 });
		expect(makeEven(1081)).toBe(1082);
	});

	it("handles a monitor to the left of the primary (negative coordinates)", () => {
		const left = { x: -1920, y: 0, width: 1920, height: 1080 };
		const size = getStitchCanvasSize([{ x: 0, y: 0, width: 2560, height: 1440 }, left]);
		expect(size).toEqual({ width: 4480, height: 1440 });
	});

	it("normalizes and remaps cursor positions", () => {
		const union = unionRect([primary, right]);
		expect(normalizePointToRect({ x: 2560, y: 540 }, union)).toEqual({ cx: 0.8, cy: 0.5 });
		const mapped = remapNormalizedPoint({ cx: 0.3, cy: 0.5 }, union, primary);
		expect(mapped.cx).toBe(0.5);
		expect(mapped.cy).toBe(0.5);
		expect(normalizePointToRect({ x: -50, y: 5000 }, union)).toEqual({ cx: 0, cy: 1 });
	});
});

describe("buildStitchFilterComplex", () => {
	it("pads the primary and overlays the other monitor at its desktop position", () => {
		const graph = buildStitchFilterComplex(
			[
				{ path: "a.mp4", rect: primary, startDelayMs: 0 },
				{ path: "b.mp4", rect: right, startDelayMs: 250 },
			],
			60,
		);
		expect(graph).toContain("pad=w=3200:h=1080:x=0:y=0");
		expect(graph).toContain("overlay=x=1920:y=56");
		expect(graph).toContain("tpad=start_mode=clone:start_duration=0.250");
	});

	it("drops the head of a capture that started earlier", () => {
		const graph = buildStitchFilterComplex(
			[
				{ path: "a.mp4", rect: primary, startDelayMs: 0 },
				{ path: "b.mp4", rect: right, startDelayMs: -400 },
			],
			60,
		);
		expect(graph).toContain("trim=start=0.400");
	});

	it("needs at least two monitors", () => {
		expect(() =>
			buildStitchFilterComplex([{ path: "a.mp4", rect: primary, startDelayMs: 0 }], 60),
		).toThrow();
	});
});

describe("computeCursorLeadInMs", () => {
	it("measures the footage recorded before the cursor clock started (warm start)", () => {
		// capture starts at 0, paused at 1500 for a 5s countdown, resumed at 6500,
		// cursor clock starts 40ms later: the video already holds 1500ms + 40ms.
		expect(
			computeCursorLeadInMs({
				primaryStartedAtMs: 0,
				cursorStartedAtMs: 6540,
				pausedAccumMs: 5000,
				pauseStartedAtMs: null,
			}),
		).toBe(1540);
	});

	it("handles a still-running pause and a plain start with no pause", () => {
		expect(
			computeCursorLeadInMs({
				primaryStartedAtMs: 1000,
				cursorStartedAtMs: 4000,
				pausedAccumMs: 0,
				pauseStartedAtMs: 2500,
			}),
		).toBe(1500);
		expect(
			computeCursorLeadInMs({
				primaryStartedAtMs: 1000,
				cursorStartedAtMs: 1300,
				pausedAccumMs: 0,
				pauseStartedAtMs: null,
			}),
		).toBe(300);
	});

	it("never returns a negative or invalid value", () => {
		expect(
			computeCursorLeadInMs({
				primaryStartedAtMs: 5000,
				cursorStartedAtMs: 4000,
				pausedAccumMs: 0,
				pauseStartedAtMs: null,
			}),
		).toBe(0);
		expect(
			computeCursorLeadInMs({
				primaryStartedAtMs: Number.NaN,
				cursorStartedAtMs: 4000,
				pausedAccumMs: 0,
				pauseStartedAtMs: null,
			}),
		).toBe(0);
	});
});

describe("resolveCursorLeadInMs", () => {
	it("prefers the direct measurement over the estimate", () => {
		expect(resolveCursorLeadInMs({ measuredMs: 900, estimatedMs: 1500 })).toEqual({
			leadInMs: 900,
			source: "measured",
		});
	});

	it("falls back to the estimate when the measurement is missing or absurd", () => {
		expect(resolveCursorLeadInMs({ measuredMs: null, estimatedMs: 1500 })).toEqual({
			leadInMs: 1500,
			source: "estimated",
		});
		expect(resolveCursorLeadInMs({ measuredMs: 90_000, estimatedMs: 1200 }).source).toBe("estimated");
		expect(resolveCursorLeadInMs({ measuredMs: Number.NaN, estimatedMs: null })).toEqual({
			leadInMs: 0,
			source: "none",
		});
	});

	it("treats a slightly negative measurement as no lead-in", () => {
		expect(resolveCursorLeadInMs({ measuredMs: -120, estimatedMs: 1500 })).toEqual({
			leadInMs: 0,
			source: "measured",
		});
	});
});
