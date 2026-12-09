import { describe, expect, it } from "vitest";
import type { CursorTelemetryPoint } from "../types";
import {
	buildInteractionZoomSuggestions,
	CLICK_CLUSTER_MERGE_GAP_MS,
	CLICK_CLUSTER_PAD_MS,
	detectCircleGestures,
	MAX_SUGGESTED_ZOOM_DURATION_MS,
	MIN_SUGGESTED_ZOOM_DURATION_MS,
	shouldAutoApplyFreshRecordingZoomsForSource,
} from "./zoomSuggestionUtils";

function makeClick(
	timeMs: number,
	cx = 0.5,
	cy = 0.5,
	interactionType: CursorTelemetryPoint["interactionType"] = "click",
): CursorTelemetryPoint {
	return { timeMs, cx, cy, interactionType };
}

function makeMove(timeMs: number, cx = 0.5, cy = 0.5): CursorTelemetryPoint {
	return { timeMs, cx, cy, interactionType: "move" };
}

/** Wraps click samples with surrounding move events to mimic real mixed telemetry. */
function withMoves(clicks: CursorTelemetryPoint[], totalMs: number): CursorTelemetryPoint[] {
	return [makeMove(0), ...clicks, makeMove(totalMs)];
}

const TOTAL_MS = 30_000;

/** Region end for a cluster: click window, but never shorter than the minimum zoom length. */
function expectedEnd(firstClickMs: number, lastClickMs: number) {
	return Math.max(
		lastClickMs + CLICK_CLUSTER_PAD_MS,
		firstClickMs - CLICK_CLUSTER_PAD_MS + MIN_SUGGESTED_ZOOM_DURATION_MS,
	);
}

describe("shouldAutoApplyFreshRecordingZoomsForSource", () => {
	it("allows automatic fresh-recording zooms for landscape captures", () => {
		expect(shouldAutoApplyFreshRecordingZoomsForSource(1920, 1080)).toBe(true);
		expect(shouldAutoApplyFreshRecordingZoomsForSource(1280, 960)).toBe(true);
	});

	it("blocks automatic fresh-recording zooms for narrow or near-square captures", () => {
		expect(shouldAutoApplyFreshRecordingZoomsForSource(960, 1020)).toBe(false);
		expect(shouldAutoApplyFreshRecordingZoomsForSource(1080, 1080)).toBe(false);
	});

	it("allows narrow Windows window captures when click telemetry is available", () => {
		expect(shouldAutoApplyFreshRecordingZoomsForSource(936, 1028, "win32")).toBe(true);
	});

	it("does not block when source dimensions are not available yet", () => {
		expect(shouldAutoApplyFreshRecordingZoomsForSource()).toBe(true);
	});
});

describe("buildInteractionZoomSuggestions (click-cluster logic)", () => {
	it("creates one zoom track for a single isolated click with 500ms padding", () => {
		const telemetry = withMoves([makeClick(5_000)], TOTAL_MS);

		const result = buildInteractionZoomSuggestions({
			cursorTelemetry: telemetry,
			totalMs: TOTAL_MS,
			defaultDurationMs: 3_000,
		});

		expect(result.status).toBe("ok");
		expect(result.suggestions).toHaveLength(1);

		const [s] = result.suggestions;
		expect(s.start).toBe(5_000 - CLICK_CLUSTER_PAD_MS);
		expect(s.end).toBe(expectedEnd(5_000, 5_000));
	});

	it("accepts a single explicit click sample without needing surrounding moves", () => {
		const result = buildInteractionZoomSuggestions({
			cursorTelemetry: [makeClick(5_000)],
			totalMs: TOTAL_MS,
			defaultDurationMs: 3_000,
		});

		expect(result.status).toBe("ok");
		expect(result.suggestions).toHaveLength(1);
	});

	it.each([
		"right-click",
		"middle-click",
	] as const)("accepts %s telemetry like a standard click", (interactionType) => {
		const result = buildInteractionZoomSuggestions({
			cursorTelemetry: withMoves([makeClick(5_000, 0.5, 0.5, interactionType)], TOTAL_MS),
			totalMs: TOTAL_MS,
			defaultDurationMs: 3_000,
		});

		expect(result.status).toBe("ok");
		expect(result.suggestions).toHaveLength(1);

		const [suggestion] = result.suggestions;
		expect(suggestion.start).toBe(5_000 - CLICK_CLUSTER_PAD_MS);
		expect(suggestion.end).toBe(expectedEnd(5_000, 5_000));
	});

	it("merges two clicks within the merge gap into one zoom track", () => {
		const telemetry = withMoves(
			[makeClick(4_000), makeClick(4_000 + CLICK_CLUSTER_MERGE_GAP_MS - 1)],
			TOTAL_MS,
		);

		const result = buildInteractionZoomSuggestions({
			cursorTelemetry: telemetry,
			totalMs: TOTAL_MS,
			defaultDurationMs: 3_000,
		});

		expect(result.status).toBe("ok");
		expect(result.suggestions).toHaveLength(1);

		const [s] = result.suggestions;
		const lastClickMs = 4_000 + CLICK_CLUSTER_MERGE_GAP_MS - 1;
		expect(s.start).toBe(4_000 - CLICK_CLUSTER_PAD_MS);
		expect(s.end).toBe(expectedEnd(4_000, lastClickMs));
	});

	it("splits two clicks more than the merge gap apart into separate zoom tracks", () => {
		const click1 = 3_000;
		const click2 = 3_000 + CLICK_CLUSTER_MERGE_GAP_MS + 1; // just outside the merge gap

		const telemetry = withMoves([makeClick(click1), makeClick(click2)], TOTAL_MS);

		const result = buildInteractionZoomSuggestions({
			cursorTelemetry: telemetry,
			totalMs: TOTAL_MS,
			defaultDurationMs: 3_000,
		});

		expect(result.status).toBe("ok");
		expect(result.suggestions).toHaveLength(2);

		const [a, b] = result.suggestions;
		expect(a.start).toBe(click1 - CLICK_CLUSTER_PAD_MS);
		expect(a.end).toBe(expectedEnd(click1, click1));
		expect(b.start).toBe(click2 - CLICK_CLUSTER_PAD_MS);
		expect(b.end).toBe(expectedEnd(click2, click2));
	});

	it("chains multiple clicks: 3 in a row within the merge gap each become one track", () => {
		// click at 0, 2000, 4000 — each gap is 2000ms < 2500ms
		const telemetry = withMoves([makeClick(0), makeClick(2_000), makeClick(4_000)], TOTAL_MS);

		const result = buildInteractionZoomSuggestions({
			cursorTelemetry: telemetry,
			totalMs: TOTAL_MS,
			defaultDurationMs: 3_000,
		});

		expect(result.status).toBe("ok");
		expect(result.suggestions).toHaveLength(1);

		const [s] = result.suggestions;
		expect(s.start).toBe(0); // clamped to 0 (would be -500)
		expect(s.end).toBe(expectedEnd(0, 4_000));
	});

	it("returns no-interactions when there are no click telemetry points", () => {
		// Move events only — no clicks
		const telemetry: CursorTelemetryPoint[] = [
			{ timeMs: 0, cx: 0.5, cy: 0.5, interactionType: "move" },
			{ timeMs: 1_000, cx: 0.5, cy: 0.5, interactionType: "move" },
			{ timeMs: 2_000, cx: 0.6, cy: 0.6, interactionType: "move" },
			{ timeMs: TOTAL_MS, cx: 0.6, cy: 0.6, interactionType: "move" },
		];

		const result = buildInteractionZoomSuggestions({
			cursorTelemetry: telemetry,
			totalMs: TOTAL_MS,
			defaultDurationMs: 3_000,
		});

		expect(result.status).toBe("no-interactions");
		expect(result.suggestions).toHaveLength(0);
	});

	it("ignores dwell-derived click-like heuristics when there are no explicit clicks", () => {
		const telemetry: CursorTelemetryPoint[] = [
			makeMove(0, 0.5, 0.5),
			makeMove(200, 0.5005, 0.5005),
			makeMove(400, 0.5008, 0.5008),
			makeMove(600, 0.501, 0.501),
		];

		const result = buildInteractionZoomSuggestions({
			cursorTelemetry: telemetry,
			totalMs: TOTAL_MS,
			defaultDurationMs: 3_000,
		});

		expect(result.status).toBe("no-interactions");
		expect(result.suggestions).toHaveLength(0);
	});

	it("skips clusters that overlap reserved spans", () => {
		const click = 5_000;

		const result = buildInteractionZoomSuggestions({
			cursorTelemetry: withMoves([makeClick(click)], TOTAL_MS),
			totalMs: TOTAL_MS,
			defaultDurationMs: 3_000,
			reservedSpans: [{ start: 4_000, end: 6_000 }], // overlaps the cluster window
		});

		expect(result.status).toBe("no-slots");
		expect(result.suggestions).toHaveLength(0);
	});

	it("clamps start to 0 and end to totalMs at video boundaries", () => {
		const result = buildInteractionZoomSuggestions({
			cursorTelemetry: withMoves([makeClick(200)], 1_000),
			totalMs: 1_000,
			defaultDurationMs: 3_000,
		});

		expect(result.status).toBe("ok");
		const [s] = result.suggestions;
		expect(s.start).toBeGreaterThanOrEqual(0);
		expect(s.end).toBeLessThanOrEqual(1_000);
	});
});

function circleMoves(startMs: number, loops: number, radius = 0.04, cx = 0.5, cy = 0.5) {
	const points: CursorTelemetryPoint[] = [];
	const steps = Math.round(loops * 36);
	for (let i = 0; i <= steps; i += 1) {
		const angle = (i / 36) * 2 * Math.PI;
		points.push(
			makeMove(
				startMs + i * 25,
				cx + Math.cos(angle) * radius,
				cy + Math.sin(angle) * radius,
			),
		);
	}
	return points;
}

describe("detectCircleGestures", () => {
	it("detects a cursor swirling in circles", () => {
		const gestures = detectCircleGestures([makeMove(0, 0.2, 0.2), ...circleMoves(1_000, 2)]);
		expect(gestures).toHaveLength(1);
		expect(gestures[0].focus.cx).toBeCloseTo(0.5, 1);
		expect(gestures[0].focus.cy).toBeCloseTo(0.5, 1);
	});

	it("ignores a straight move across the screen", () => {
		const line = Array.from({ length: 80 }, (_, i) => makeMove(i * 25, 0.1 + i * 0.01, 0.5));
		expect(detectCircleGestures(line)).toHaveLength(0);
	});

	it("ignores shaking back and forth", () => {
		const shake = Array.from({ length: 80 }, (_, i) =>
			makeMove(i * 25, 0.5 + (i % 2 === 0 ? 0.03 : -0.03), 0.5),
		);
		expect(detectCircleGestures(shake)).toHaveLength(0);
	});

	it("turns a swirl into a zoom suggestion, and a plain wander into none", () => {
		const swirl = buildInteractionZoomSuggestions({
			cursorTelemetry: [makeMove(0), ...circleMoves(5_000, 2), makeMove(TOTAL_MS)],
			totalMs: TOTAL_MS,
			defaultDurationMs: 3_000,
		});
		expect(swirl.status).toBe("ok");
		expect(swirl.suggestions[0].focus.cx).toBeCloseTo(0.5, 1);

		const wander = buildInteractionZoomSuggestions({
			cursorTelemetry: Array.from({ length: 80 }, (_, i) =>
				makeMove(i * 100, 0.1 + i * 0.01, 0.5),
			),
			totalMs: TOTAL_MS,
			defaultDurationMs: 3_000,
		});
		expect(wander.suggestions).toHaveLength(0);
	});
});

describe("zoom length limits", () => {
	it("never suggests a zoom longer than the maximum", () => {
		const clicks = Array.from({ length: 12 }, (_, i) => makeClick(2_000 + i * 2_500));
		const result = buildInteractionZoomSuggestions({
			cursorTelemetry: withMoves(clicks, TOTAL_MS),
			totalMs: TOTAL_MS,
			defaultDurationMs: 3_000,
		});
		expect(result.suggestions.length).toBeGreaterThan(1);
		for (const s of result.suggestions) {
			expect(s.end - s.start).toBeLessThanOrEqual(
				MAX_SUGGESTED_ZOOM_DURATION_MS + 2 * CLICK_CLUSTER_PAD_MS,
			);
		}
	});
});
