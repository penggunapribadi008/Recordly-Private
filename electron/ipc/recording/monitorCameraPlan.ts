/**
 * "Single-monitor view": instead of keeping both monitors side by side, the finished recording is
 * cropped to ONE monitor at its native size (no zoom) and the crop window glides to the other
 * monitor when the cursor moves there. The glide uses a bell-shaped speed profile.
 *
 * Pure helpers (no electron imports): the same plan drives the ffmpeg crop expression and the
 * remapping of cursor telemetry, so both always agree.
 */

export type CameraRect = { x: number; y: number; width: number; height: number };
export type CameraSample = { timeMs: number; cx: number };
export type CameraStop = { startMs: number; monitor: number };

export type CameraPlan = {
	/** Output (crop window) size in pixels. */
	windowWidth: number;
	windowHeight: number;
	/** Whole stitched canvas in pixels. */
	canvasWidth: number;
	canvasHeight: number;
	/** Top-left of the crop window while resting on each monitor. */
	positions: Array<{ x: number; y: number }>;
	stops: CameraStop[];
	glides: Array<{ startMs: number; endMs: number }>;
};

export const CAMERA_GLIDE_MS = 800;
/** Share of the glide that happens BEFORE the cursor settles on the new monitor. */
export const CAMERA_GLIDE_LEAD = 0.35;
const SWITCH_MARGIN = 0.015;
const MIN_DWELL_MS = 1000;
/** Steepness of the logistic that stands in for the bell's integral (sigma ~ 0.21). */
const LOGISTIC_K = 8.1;
const LOGISTIC_0 = 1 / (1 + Math.exp(LOGISTIC_K * 0.5));
const LOGISTIC_1 = 1 / (1 + Math.exp(-LOGISTIC_K * 0.5));

/** 0..1 eased position of a glide whose speed is bell shaped. */
export function glideEase(progress: number): number {
	const p = Math.min(1, Math.max(0, progress));
	const value = 1 / (1 + Math.exp(-LOGISTIC_K * (p - 0.5)));
	return (value - LOGISTIC_0) / (LOGISTIC_1 - LOGISTIC_0);
}

function monitorAt(
	monitors: CameraRect[],
	canvasWidth: number,
	cx: number,
	current: number | null,
): number {
	const px = cx * canvasWidth;
	const margin = SWITCH_MARGIN * canvasWidth;
	const inside = (index: number, m: number) =>
		px >= monitors[index].x + m && px <= monitors[index].x + monitors[index].width - m;

	if (current !== null && inside(current, -margin)) {
		const other = monitors.findIndex((_, index) => index !== current && inside(index, margin));
		return other === -1 ? current : other;
	}
	const clear = monitors.findIndex((_, index) => inside(index, 0));
	if (clear !== -1) return clear;

	let best = 0;
	let bestDistance = Number.POSITIVE_INFINITY;
	monitors.forEach((monitor, index) => {
		const distance = Math.abs(px - (monitor.x + monitor.width / 2));
		if (distance < bestDistance) {
			bestDistance = distance;
			best = index;
		}
	});
	return best;
}

function mergeShortStops(stops: CameraStop[], endMs: number, minDwellMs: number): CameraStop[] {
	let result = stops.map((stop) => ({ ...stop }));
	for (;;) {
		if (result.length <= 1) return result;
		const lengths = result.map(
			(stop, index) => (result[index + 1]?.startMs ?? endMs) - stop.startMs,
		);
		const short = lengths.findIndex((length) => length < minDwellMs);
		if (short === -1) return result;
		if (short === 0) {
			result[1].startMs = result[0].startMs;
			result.splice(0, 1);
		} else {
			result.splice(short, 1);
		}
		const merged: CameraStop[] = [];
		for (const stop of result) {
			if (merged[merged.length - 1]?.monitor === stop.monitor) continue;
			merged.push(stop);
		}
		result = merged;
	}
}

/**
 * `monitors` are in canvas pixels. Returns null if there is nothing sensible to do
 * (fewer than two monitors, or monitors stacked on top of each other).
 */
export function buildCameraPlan(options: {
	monitors: CameraRect[];
	canvasWidth: number;
	canvasHeight: number;
	samples: CameraSample[];
	glideMs?: number;
}): CameraPlan | null {
	const monitors = [...options.monitors].sort((a, b) => a.x - b.x);
	if (monitors.length < 2) return null;
	const sideBySide = monitors.every((a) =>
		monitors.every((b) => a === b || (a.y < b.y + b.height && b.y < a.y + a.height)),
	);
	if (!sideBySide) return null;

	const evenDown = (value: number) => Math.max(2, Math.floor(value / 2) * 2);
	const windowWidth = evenDown(Math.max(...monitors.map((monitor) => monitor.width)));
	const windowHeight = evenDown(Math.max(...monitors.map((monitor) => monitor.height)));
	const clamp = (value: number, max: number) => Math.min(Math.max(0, value), Math.max(0, max));
	const positions = monitors.map((monitor) => ({
		x: Math.round(
			clamp(monitor.x + (monitor.width - windowWidth) / 2, options.canvasWidth - windowWidth),
		),
		y: Math.round(
			clamp(monitor.y + (monitor.height - windowHeight) / 2, options.canvasHeight - windowHeight),
		),
	}));

	const samples = [...options.samples].sort((a, b) => a.timeMs - b.timeMs);
	const endMs = (samples[samples.length - 1]?.timeMs ?? 0) + 1;
	let stops: CameraStop[] = [];
	let current: number | null = null;
	for (const sample of samples) {
		const monitor = monitorAt(monitors, options.canvasWidth, sample.cx, current);
		if (current === null) stops.push({ startMs: 0, monitor });
		else if (monitor !== current) stops.push({ startMs: sample.timeMs, monitor });
		current = monitor;
	}
	if (stops.length === 0) stops = [{ startMs: 0, monitor: 0 }];
	stops = mergeShortStops(stops, endMs, Math.max(MIN_DWELL_MS, (options.glideMs ?? CAMERA_GLIDE_MS) * 1.25));

	const glideMs = options.glideMs ?? CAMERA_GLIDE_MS;
	const glides: Array<{ startMs: number; endMs: number }> = [];
	let previousEnd = Number.NEGATIVE_INFINITY;
	stops.forEach((stop, index) => {
		if (index === 0) {
			glides.push({ startMs: Number.NEGATIVE_INFINITY, endMs: Number.NEGATIVE_INFINITY });
			return;
		}
		const startMs = Math.max(stop.startMs - glideMs * CAMERA_GLIDE_LEAD, previousEnd);
		glides.push({ startMs, endMs: startMs + glideMs });
		previousEnd = startMs + glideMs;
	});

	return {
		windowWidth,
		windowHeight,
		canvasWidth: options.canvasWidth,
		canvasHeight: options.canvasHeight,
		positions,
		stops,
		glides,
	};
}

/** Top-left of the crop window at `timeMs`. */
export function cameraPositionAt(plan: CameraPlan, timeMs: number): { x: number; y: number } {
	let current = 0;
	for (let index = 1; index < plan.stops.length; index += 1) {
		if (timeMs >= plan.glides[index].startMs) current = index;
	}
	const target = plan.positions[plan.stops[current].monitor];
	if (current === 0) return target;
	const glide = plan.glides[current];
	const progress = (timeMs - glide.startMs) / (glide.endMs - glide.startMs);
	if (progress >= 1) return target;
	const from = plan.positions[plan.stops[current - 1].monitor];
	const eased = glideEase(progress);
	return {
		x: from.x + (target.x - from.x) * eased,
		y: from.y + (target.y - from.y) * eased,
	};
}

function num(value: number): string {
	return Number(value.toFixed(4)).toString();
}

/** ffmpeg expression (variable `t`, seconds) for one axis of the crop window position. */
export function buildAxisExpression(plan: CameraPlan, axis: "x" | "y"): string {
	const value = (stopIndex: number) => plan.positions[plan.stops[stopIndex].monitor][axis];
	const bell = (index: number) => {
		const glide = plan.glides[index];
		const p = `((t-${num(glide.startMs / 1000)})/${num((glide.endMs - glide.startMs) / 1000)})`;
		const l = `(1/(1+exp(-${LOGISTIC_K}*(${p}-0.5))))`;
		return `((${l}-${num(LOGISTIC_0)})/${num(LOGISTIC_1 - LOGISTIC_0)})`;
	};

	let expression = num(value(plan.stops.length - 1));
	for (let index = plan.stops.length - 1; index >= 1; index -= 1) {
		const from = value(index - 1);
		const to = value(index);
		const glide = plan.glides[index];
		const moving = from === to ? num(from) : `${num(from)}+(${num(to - from)})*${bell(index)}`;
		expression = `if(lt(t,${num(glide.startMs / 1000)}),${num(from)},if(lt(t,${num(glide.endMs / 1000)}),${moving},${expression}))`;
	}
	return expression;
}

/**
 * Cursor position (0..1 of the stitched canvas) -> 0..1 of what the crop window shows at that
 * time. Values are clamped, so a cursor that is off-screen waits at the edge.
 */
export function remapCursorToCamera(
	plan: CameraPlan,
	timeMs: number,
	cx: number,
	cy: number,
): { cx: number; cy: number } {
	const position = cameraPositionAt(plan, timeMs);
	const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
	return {
		cx: clamp01((cx * plan.canvasWidth - position.x) / plan.windowWidth),
		cy: clamp01((cy * plan.canvasHeight - position.y) / plan.windowHeight),
	};
}
