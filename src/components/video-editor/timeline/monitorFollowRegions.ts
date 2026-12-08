import type { CursorTelemetryPoint, ZoomDepth, ZoomRegion } from "../types";
import { ZOOM_DEPTH_SCALES } from "../types";
import { DEFAULT_MONITOR_FOLLOW_TRANSITION_MS } from "../videoPlayback/monitorFollowCamera";

/** Where each monitor sits inside the stitched wide video, as 0..1 fractions. */
export type MonitorLayout = {
	monitors: Array<{ x: number; y: number; width: number; height: number }>;
};

/** Cursor must be this far (fraction of the video width) inside a monitor to count as "on" it. */
const SWITCH_MARGIN = 0.015;

/** Only side-by-side monitors are supported (their vertical ranges must overlap). */
export function isHorizontalMonitorLayout(layout: MonitorLayout): boolean {
	const { monitors } = layout;
	if (monitors.length < 2) return false;
	return monitors.every((a) =>
		monitors.every((b) => a === b || (a.y < b.y + b.height && b.y < a.y + a.height)),
	);
}

function monitorIndexAt(layout: MonitorLayout, cx: number, current: number | null): number {
	const { monitors } = layout;
	const inside = (index: number, margin: number) =>
		cx >= monitors[index].x + margin && cx <= monitors[index].x + monitors[index].width - margin;

	// Keep the current monitor until the cursor is clearly inside another one.
	if (current !== null && inside(current, -SWITCH_MARGIN)) {
		const other = monitors.findIndex((_, index) => index !== current && inside(index, SWITCH_MARGIN));
		return other === -1 ? current : other;
	}
	const clear = monitors.findIndex((_, index) => inside(index, 0));
	if (clear !== -1) return clear;

	// In a gap or outside: nearest monitor by horizontal distance.
	let best = 0;
	let bestDistance = Number.POSITIVE_INFINITY;
	monitors.forEach((monitor, index) => {
		const center = monitor.x + monitor.width / 2;
		const distance = Math.abs(cx - center);
		if (distance < bestDistance) {
			bestDistance = distance;
			best = index;
		}
	});
	return best;
}

type Segment = { monitor: number; startMs: number; endMs: number };

function buildSegments(
	layout: MonitorLayout,
	telemetry: CursorTelemetryPoint[],
	durationMs: number,
): Segment[] {
	const samples = [...telemetry].sort((a, b) => a.timeMs - b.timeMs);
	const segments: Segment[] = [];
	let current: number | null = null;

	for (const sample of samples) {
		const monitor = monitorIndexAt(layout, sample.cx, current);
		if (current === null) {
			segments.push({ monitor, startMs: 0, endMs: durationMs });
		} else if (monitor !== current) {
			segments[segments.length - 1].endMs = sample.timeMs;
			segments.push({ monitor, startMs: sample.timeMs, endMs: durationMs });
		}
		current = monitor;
	}

	return segments.length > 0 ? segments : [{ monitor: 0, startMs: 0, endMs: durationMs }];
}

/** Drops stops shorter than `minDwellMs` (cursor just passing through) and merges neighbours. */
function mergeShortSegments(segments: Segment[], minDwellMs: number): Segment[] {
	let result = segments.map((segment) => ({ ...segment }));
	let changed = true;
	while (changed && result.length > 1) {
		changed = false;
		const index = result.findIndex((segment) => segment.endMs - segment.startMs < minDwellMs);
		if (index === -1) break;
		changed = true;
		if (index === 0) {
			result[1].startMs = result[0].startMs;
			result.splice(0, 1);
		} else {
			result[index - 1].endMs = result[index].endMs;
			result.splice(index, 1);
		}
		// Merge neighbours that ended up on the same monitor.
		const merged: Segment[] = [];
		for (const segment of result) {
			const last = merged[merged.length - 1];
			if (last && last.monitor === segment.monitor) last.endMs = segment.endMs;
			else merged.push({ ...segment });
		}
		result = merged;
	}
	return result;
}

function pickDepth(scale: number): ZoomDepth {
	const depths = (Object.keys(ZOOM_DEPTH_SCALES).map(Number) as ZoomDepth[]).sort((a, b) => a - b);
	return depths.find((depth) => ZOOM_DEPTH_SCALES[depth] >= scale) ?? depths[depths.length - 1];
}

/**
 * One zoom region per stretch of time the cursor spent on a monitor. Regions touch each other;
 * the camera glides between them (see monitorFollowCamera). Returns null when the layout does
 * not suit this feature.
 */
export function buildMonitorFollowRegions({
	layout,
	telemetry,
	durationMs,
	makeId,
	transitionMs = DEFAULT_MONITOR_FOLLOW_TRANSITION_MS,
}: {
	layout: MonitorLayout;
	telemetry: CursorTelemetryPoint[];
	durationMs: number;
	makeId: () => string;
	transitionMs?: number;
}): ZoomRegion[] | null {
	if (!isHorizontalMonitorLayout(layout) || !(durationMs > 0)) {
		return null;
	}

	const minDwellMs = Math.max(900, transitionMs * 1.25);
	const segments = mergeShortSegments(buildSegments(layout, telemetry, durationMs), minDwellMs);

	return segments.map((segment, index) => {
		const monitor = layout.monitors[segment.monitor];
		const scale = Math.min(6, Math.max(1.05, 1 / monitor.width));
		return {
			id: makeId(),
			startMs: Math.round(segment.startMs),
			endMs: Math.round(index === segments.length - 1 ? durationMs : segment.endMs),
			depth: pickDepth(scale),
			focus: {
				cx: monitor.x + monitor.width / 2,
				cy: monitor.y + monitor.height / 2,
			},
			mode: "manual",
			monitorFollow: { scale, transitionMs },
		};
	});
}
