/**
 * "Record all monitors": every monitor is captured as its own video, then stitched into a
 * single wide video laid out exactly like the Windows desktop (same relative positions, black
 * where the desktop has gaps). The editor and exporter keep working with one screen video.
 *
 * Pure helpers (no electron imports) so the layout/filtergraph can be tested with real ffmpeg.
 */

export type PixelRect = { x: number; y: number; width: number; height: number };

export type StitchInput = {
	path: string;
	/** Where this monitor sits on the Windows desktop, in physical pixels. */
	rect: PixelRect;
	/** How much later than the first input this capture started. */
	startDelayMs: number;
};

export function makeEven(value: number): number {
	const rounded = Math.max(2, Math.ceil(value));
	return rounded % 2 === 0 ? rounded : rounded + 1;
}

export function unionRect(rects: PixelRect[]): PixelRect {
	if (rects.length === 0) {
		return { x: 0, y: 0, width: 0, height: 0 };
	}
	const left = Math.min(...rects.map((rect) => rect.x));
	const top = Math.min(...rects.map((rect) => rect.y));
	const right = Math.max(...rects.map((rect) => rect.x + rect.width));
	const bottom = Math.max(...rects.map((rect) => rect.y + rect.height));
	return { x: left, y: top, width: right - left, height: bottom - top };
}

/** Size of the stitched canvas (even dimensions for yuv420p). */
export function getStitchCanvasSize(rects: PixelRect[]): { width: number; height: number } {
	const union = unionRect(rects);
	return { width: makeEven(union.width), height: makeEven(union.height) };
}

/** Desktop pixel -> 0..1 position inside the stitched canvas (used for cursor telemetry). */
export function normalizePointToRect(
	point: { x: number; y: number },
	rect: PixelRect,
): { cx: number; cy: number } {
	const clamp = (value: number) => Math.min(1, Math.max(0, value));
	return {
		cx: clamp((point.x - rect.x) / Math.max(1, rect.width)),
		cy: clamp((point.y - rect.y) / Math.max(1, rect.height)),
	};
}

function seconds(ms: number): string {
	return (Math.max(0, ms) / 1000).toFixed(3);
}

/**
 * Input 0 is the primary capture and decides the output length. It is padded out to the full
 * canvas; every other monitor is overlaid at its desktop position. A monitor that started a
 * little later holds its first frame until it begins.
 */
/** Optional last step: crop the stitched canvas to a window that moves over time (ffmpeg exprs). */
export type StitchCrop = { width: number; height: number; xExpr: string; yExpr: string };

export function buildStitchFilterComplex(
	inputs: StitchInput[],
	fps: number,
	crop?: StitchCrop,
): string {
	if (inputs.length < 2) {
		throw new Error("Stitching needs at least two monitor recordings");
	}
	const frameRate = Math.max(1, Math.round(fps));
	const canvas = getStitchCanvasSize(inputs.map((input) => input.rect));
	const union = unionRect(inputs.map((input) => input.rect));
	const place = (rect: PixelRect) => ({
		x: Math.round(rect.x - union.x),
		y: Math.round(rect.y - union.y),
	});

	const parts: string[] = [];
	const primary = place(inputs[0].rect);
	parts.push(
		`[0:v:0]setpts=PTS-STARTPTS,fps=${frameRate},setsar=1,` +
			`pad=w=${canvas.width}:h=${canvas.height}:x=${primary.x}:y=${primary.y}:color=black[c0]`,
	);

	for (let index = 1; index < inputs.length; index += 1) {
		const input = inputs[index];
		const position = place(input.rect);
		// Started later -> hold the first frame until it begins; started earlier -> drop the head.
		const delay =
			input.startDelayMs > 0
				? `,tpad=start_mode=clone:start_duration=${seconds(input.startDelayMs)}`
				: input.startDelayMs < 0
					? `,trim=start=${seconds(-input.startDelayMs)},setpts=PTS-STARTPTS`
					: "";
		parts.push(`[${index}:v:0]setpts=PTS-STARTPTS,fps=${frameRate},setsar=1${delay}[m${index}]`);
		parts.push(
			`[c${index - 1}][m${index}]overlay=x=${position.x}:y=${position.y}:eof_action=pass:repeatlast=0[c${index}]`,
		);
	}

	const last = `[c${inputs.length - 1}]`;
	if (crop) {
		const maxX = Math.max(0, canvas.width - crop.width);
		const maxY = Math.max(0, canvas.height - crop.height);
		parts.push(
			`${last}crop=w=${crop.width}:h=${crop.height}:` +
				`x='clip(${crop.xExpr},0,${maxX})':y='clip(${crop.yExpr},0,${maxY})',format=yuv420p[vout]`,
		);
	} else {
		parts.push(`${last}format=yuv420p[vout]`);
	}
	return parts.join(";");
}

export function buildStitchFfmpegArgs(
	inputs: StitchInput[],
	outputPath: string,
	fps: number,
	crop?: StitchCrop,
): string[] {
	const args = ["-y", "-hide_banner", "-loglevel", "error", "-nostats"];
	for (const input of inputs) {
		args.push("-i", input.path);
	}
	args.push(
		"-filter_complex",
		buildStitchFilterComplex(inputs, fps, crop),
		"-map",
		"[vout]",
		"-an",
		"-c:v",
		"libx264",
		// Screen recordings are re-encoded again on export, so favour speed at stop time.
		"-preset",
		"ultrafast",
		"-crf",
		"18",
		"-pix_fmt",
		"yuv420p",
		"-movflags",
		"+faststart",
		outputPath,
	);
	return args;
}

/** Re-expresses a 0..1 position from one rect's space in another's (used if stitching fails). */
export function remapNormalizedPoint(
	point: { cx: number; cy: number },
	from: PixelRect,
	to: PixelRect,
): { cx: number; cy: number } {
	const clamp = (value: number) => Math.min(1, Math.max(0, value));
	const x = from.x + point.cx * from.width;
	const y = from.y + point.cy * from.height;
	return {
		cx: clamp((x - to.x) / Math.max(1, to.width)),
		cy: clamp((y - to.y) / Math.max(1, to.height)),
	};
}

/** Sidecar saved next to a stitched recording so the editor knows where each monitor sits. */
export type MonitorLayoutSidecar = {
	version: 1;
	/** Monitors in left-to-right order, as 0..1 fractions of the stitched video. */
	monitors: Array<{ x: number; y: number; width: number; height: number }>;
};

export function getMonitorLayoutPath(videoPath: string): string {
	return `${videoPath}.monitors.json`;
}

export function buildMonitorLayoutSidecar(
	monitors: PixelRect[],
	covered: PixelRect,
): MonitorLayoutSidecar {
	const canvas = getStitchCanvasSize([covered]);
	const round = (value: number) => Math.round(value * 10000) / 10000;
	return {
		version: 1,
		monitors: [...monitors]
			.sort((a, b) => a.x - b.x)
			.map((rect) => ({
				x: round((rect.x - covered.x) / canvas.width),
				y: round((rect.y - covered.y) / canvas.height),
				width: round(rect.width / canvas.width),
				height: round(rect.height / canvas.height),
			})),
	};
}

/**
 * How far the video runs ahead of the cursor clock when that clock starts.
 *
 * Recordly starts the native capture first (often pausing it straight away for the countdown) and
 * only starts the cursor clock afterwards, so the video already holds some footage that the
 * cursor timeline knows nothing about. Adding this value to every cursor timestamp lines the two
 * up. Paused time is not part of the video, so it is subtracted.
 */
export function computeCursorLeadInMs(options: {
	primaryStartedAtMs: number;
	cursorStartedAtMs: number;
	pausedAccumMs: number;
	pauseStartedAtMs: number | null;
}): number {
	const runningPause =
		options.pauseStartedAtMs === null
			? 0
			: Math.max(0, options.cursorStartedAtMs - options.pauseStartedAtMs);
	const lead =
		options.cursorStartedAtMs -
		options.primaryStartedAtMs -
		options.pausedAccumMs -
		runningPause;
	return Number.isFinite(lead) ? Math.max(0, lead) : 0;
}

/**
 * Picks the cursor lead-in. The direct measurement (video length minus how long the cursor clock
 * has been running when recording stops) does not depend on how start/pause happened, so it wins
 * whenever it is plausible; the estimate from start/pause bookkeeping is the fallback.
 */
export function resolveCursorLeadInMs(options: {
	measuredMs: number | null;
	estimatedMs: number | null;
}): { leadInMs: number; source: "measured" | "estimated" | "none" } {
	const plausible = (value: number | null): value is number =>
		value !== null && Number.isFinite(value) && value >= -500 && value <= 30_000;
	if (plausible(options.measuredMs)) {
		return { leadInMs: Math.max(0, options.measuredMs), source: "measured" };
	}
	if (plausible(options.estimatedMs)) {
		return { leadInMs: Math.max(0, options.estimatedMs), source: "estimated" };
	}
	return { leadInMs: 0, source: "none" };
}
