import type { ZoomFocus, ZoomRegion } from "../types";

/**
 * Camera for multi-monitor recordings: it stays on one monitor and, when the cursor moves to
 * another one, glides over to it. The glide uses a bell-shaped SPEED profile (starts gently,
 * fastest in the middle, eases to a stop), so the position follows the integral of that bell.
 * No zoom change is applied when the monitors have the same size.
 */

/** Width of the bell, as a fraction of the glide (measured from the approved design). */
const BELL_SIGMA = 0.21;
/** How much of the glide happens BEFORE the new region starts, so the camera arrives in time. */
export const MONITOR_FOLLOW_LEAD_FRACTION = 0.35;
export const DEFAULT_MONITOR_FOLLOW_TRANSITION_MS = 800;

function normalCdf(x: number) {
	// Abramowitz-Stegun 7.1.26 approximation of erf; plenty for an easing curve.
	const sign = x < 0 ? -1 : 1;
	const z = Math.abs(x) / Math.SQRT2;
	const t = 1 / (1 + 0.3275911 * z);
	const poly =
		((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t +
			0.254829592) *
		t;
	const erf = 1 - poly * Math.exp(-z * z);
	return 0.5 * (1 + sign * erf);
}

const CDF_LOW = normalCdf(-0.5 / BELL_SIGMA);
const CDF_HIGH = normalCdf(0.5 / BELL_SIGMA);

/** Eased position 0..1 (integral of the bell-shaped speed). */
export function bellPosition(progress: number): number {
	const p = Math.min(1, Math.max(0, progress));
	return (normalCdf((p - 0.5) / BELL_SIGMA) - CDF_LOW) / (CDF_HIGH - CDF_LOW);
}

/** Relative speed 0..1 (the bell itself). */
export function bellSpeed(progress: number): number {
	const p = Math.min(1, Math.max(0, progress));
	return Math.exp(-0.5 * ((p - 0.5) / BELL_SIGMA) ** 2);
}

/** Size of the output frame (stage) and of the video inside it (mask), in the same units. */
export type MonitorFollowGeometry = {
	stageWidth: number;
	stageHeight: number;
	maskWidth: number;
	maskHeight: number;
};

export function makeMonitorGeometry(
	stage: { width: number; height: number } | null | undefined,
	mask: { width: number; height: number } | null | undefined,
): MonitorFollowGeometry | undefined {
	if (!stage || !mask || !(stage.width > 0) || !(mask.width > 0)) {
		return undefined;
	}
	return {
		stageWidth: stage.width,
		stageHeight: stage.height,
		maskWidth: mask.width,
		maskHeight: mask.height,
	};
}

/**
 * Scale at which ONE monitor spans the whole width of the frame. The stored scale only makes
 * the monitor span the video; padding around the video would then let the neighbouring
 * monitor peek in at the edge. A hair of extra scale hides sub-pixel slivers.
 */
export function getMonitorFillScale(baseScale: number, geometry?: MonitorFollowGeometry): number {
	if (!geometry) return baseScale;
	const fill = (geometry.stageWidth * baseScale * 1.004) / geometry.maskWidth;
	return Math.max(baseScale, fill);
}

type FollowStop = { region: ZoomRegion; scale: number; focus: ZoomFocus };

function getFollowStops(regions: ZoomRegion[]): FollowStop[] {
	return regions
		.filter((region) => region.monitorFollow)
		.sort((a, b) => a.startMs - b.startMs)
		.map((region) => ({
			region,
			// Not enlarged to fill the frame: padding and background stay visible.
			scale: region.monitorFollow?.scale ?? 1,
			focus: region.focus,
		}));
}

/** Start/end of the glide INTO each stop (index 0 has none). Glides never overlap. */
export function getMonitorFollowGlides(
	regions: ZoomRegion[],
): Array<{ startMs: number; endMs: number }> {
	const stops = getFollowStops(regions);
	const glides: Array<{ startMs: number; endMs: number }> = [];
	let previousEnd = Number.NEGATIVE_INFINITY;
	for (let index = 0; index < stops.length; index += 1) {
		if (index === 0) {
			glides.push({ startMs: Number.NEGATIVE_INFINITY, endMs: Number.NEGATIVE_INFINITY });
			continue;
		}
		const duration = Math.max(
			1,
			stops[index].region.monitorFollow?.transitionMs ?? DEFAULT_MONITOR_FOLLOW_TRANSITION_MS,
		);
		const startMs = Math.max(
			stops[index].region.startMs - duration * MONITOR_FOLLOW_LEAD_FRACTION,
			previousEnd,
		);
		glides.push({ startMs, endMs: startMs + duration });
		previousEnd = startMs + duration;
	}
	return glides;
}

/**
 * Where the camera is at `timeMs`, or null when no region is a monitor-follow region.
 * The returned region is a manual-mode copy whose focus is already interpolated.
 */
export function computeMonitorFollowCamera(
	regions: ZoomRegion[],
	timeMs: number,
	_geometry?: MonitorFollowGeometry,
): { region: ZoomRegion; scale: number; gliding: boolean } | null {
	const stops = getFollowStops(regions);
	if (stops.length === 0) {
		return null;
	}

	const glides = getMonitorFollowGlides(regions);
	let current = 0;
	for (let index = 1; index < stops.length; index += 1) {
		if (timeMs >= glides[index].startMs) {
			current = index;
		}
	}

	const stop = stops[current];
	let focus = stop.focus;
	let scale = stop.scale;
	let gliding = false;

	if (current > 0) {
		const glide = glides[current];
		const progress = (timeMs - glide.startMs) / (glide.endMs - glide.startMs);
		if (progress < 1) {
			gliding = true;
			const eased = bellPosition(progress);
			const from = stops[current - 1];
			focus = {
				cx: from.focus.cx + (stop.focus.cx - from.focus.cx) * eased,
				cy: from.focus.cy + (stop.focus.cy - from.focus.cy) * eased,
			};
			scale = from.scale + (stop.scale - from.scale) * eased;
		}
	}

	return { region: { ...stop.region, focus, mode: "manual" }, scale, gliding };
}

/**
 * How many monitors wide the video is while the monitor camera is active (1 otherwise). The
 * cursor is sized relative to ONE monitor, not to the whole wide video, so it keeps the size
 * it has in an ordinary recording instead of being enlarged by the camera.
 */
export function getMonitorFollowCursorDivisor(
	regions: ZoomRegion[] | undefined,
	timeMs: number,
): number {
	const stops = (regions ?? [])
		.filter((region) => region.monitorFollow)
		.sort((a, b) => a.startMs - b.startMs);
	if (stops.length === 0) return 1;
	const stop = stops.find((region) => timeMs < region.endMs) ?? stops[stops.length - 1];
	return Math.max(1, stop.monitorFollow?.scale ?? 1);
}

/** Returns the viewport with `sizeReferenceWidth` set when the monitor camera is active. */
export function withMonitorCursorScale<T extends { width: number }>(
	viewport: T,
	regions: ZoomRegion[] | undefined,
	timeMs: number,
): T & { sizeReferenceWidth?: number } {
	const divisor = getMonitorFollowCursorDivisor(regions, timeMs);
	return divisor > 1 ? { ...viewport, sizeReferenceWidth: viewport.width / divisor } : viewport;
}
