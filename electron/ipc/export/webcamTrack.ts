import path from "node:path";

/**
 * Webcam-only track export ("split export").
 *
 * The editor composites the webcam as an overlay on top of the screen recording.
 * For split export we additionally render the webcam as its own standalone file
 * that follows the *same edited timeline* as the screen export (same trims, same
 * speed regions, same duration) so both files can be dropped on top of each other
 * in any external editor and stay in sync.
 *
 * Everything in this module is pure (no electron imports) so it can be unit-tested
 * and exercised against a real ffmpeg binary.
 */

export type WebcamTrackTrimRegion = { startMs: number; endMs: number };
export type WebcamTrackSpeedRegion = { startMs: number; endMs: number; speed: number };
export type WebcamTrackSegment = { startMs: number; endMs: number; speed: number };
export type WebcamTrackCropRegion = { x: number; y: number; width: number; height: number };
export type WebcamTrackEncodingMode = "fast" | "balanced" | "quality";

export interface WebcamTrackExportOptions {
	/** Duration of the *main* (screen) recording in ms. Trim/speed regions are relative to it. */
	durationMs: number;
	/** Webcam start offset relative to the main recording (same meaning as WebcamOverlaySettings.timeOffsetMs). */
	timeOffsetMs: number;
	trimRegions: WebcamTrackTrimRegion[];
	speedRegions: WebcamTrackSpeedRegion[];
	/** Normalized (0..1) crop of the webcam source. */
	cropRegion: WebcamTrackCropRegion;
	mirror: boolean;
	frameRate: number;
	/** Output scale factor relative to the (cropped) webcam source, 0 < scale <= 1. */
	scale: number;
	encodingMode: WebcamTrackEncodingMode;
}

const MIN_SEGMENT_MS = 1;
const MIN_SPEED = 0.05;
const MAX_SPEED = 32;

function isFiniteNumber(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value);
}

function formatSeconds(milliseconds: number): string {
	return (milliseconds / 1000).toFixed(3);
}

function formatFactor(value: number): string {
	return value.toFixed(6);
}

/**
 * Splits the main timeline into the segments that survive trimming, each with the
 * playback speed that applies to it. Mirrors how the screen export treats
 * trim + speed regions, so the webcam file ends up with the same length.
 */
export function buildWebcamTrackSegments(
	durationMs: number,
	trimRegions: WebcamTrackTrimRegion[] = [],
	speedRegions: WebcamTrackSpeedRegion[] = [],
): WebcamTrackSegment[] {
	if (!isFiniteNumber(durationMs) || durationMs <= 0) {
		return [];
	}

	const trims = trimRegions
		.filter((region) => isFiniteNumber(region.startMs) && isFiniteNumber(region.endMs))
		.map((region) => ({
			startMs: Math.max(0, region.startMs),
			endMs: Math.min(durationMs, region.endMs),
		}))
		.filter((region) => region.endMs > region.startMs)
		.sort((left, right) => left.startMs - right.startMs);

	const keptRanges: Array<{ startMs: number; endMs: number }> = [];
	let cursorMs = 0;
	for (const trim of trims) {
		if (trim.startMs > cursorMs) {
			keptRanges.push({ startMs: cursorMs, endMs: trim.startMs });
		}
		cursorMs = Math.max(cursorMs, trim.endMs);
	}
	if (cursorMs < durationMs) {
		keptRanges.push({ startMs: cursorMs, endMs: durationMs });
	}

	const speeds = speedRegions.filter(
		(region) =>
			isFiniteNumber(region.startMs) &&
			isFiniteNumber(region.endMs) &&
			region.endMs > region.startMs &&
			isFiniteNumber(region.speed) &&
			region.speed > 0,
	);

	const segments: WebcamTrackSegment[] = [];
	for (const range of keptRanges) {
		const boundaries = new Set<number>([range.startMs, range.endMs]);
		for (const region of speeds) {
			const startMs = Math.max(range.startMs, region.startMs);
			const endMs = Math.min(range.endMs, region.endMs);
			if (endMs > startMs) {
				boundaries.add(startMs);
				boundaries.add(endMs);
			}
		}

		const ordered = [...boundaries].sort((left, right) => left - right);
		for (let index = 0; index < ordered.length - 1; index += 1) {
			const startMs = ordered[index] ?? 0;
			const endMs = ordered[index + 1] ?? 0;
			if (endMs - startMs < MIN_SEGMENT_MS) {
				continue;
			}

			const midpointMs = startMs + (endMs - startMs) / 2;
			const region = speeds.find(
				(candidate) => midpointMs >= candidate.startMs && midpointMs < candidate.endMs,
			);
			const speed = Math.min(MAX_SPEED, Math.max(MIN_SPEED, region?.speed ?? 1));
			segments.push({ startMs, endMs, speed });
		}
	}

	return segments;
}

export function getWebcamTrackOutputDurationMs(segments: WebcamTrackSegment[]): number {
	return segments.reduce(
		(total, segment) => total + (segment.endMs - segment.startMs) / segment.speed,
		0,
	);
}

function isDefaultCrop(crop: WebcamTrackCropRegion): boolean {
	return crop.x <= 0 && crop.y <= 0 && crop.width >= 1 && crop.height >= 1;
}

/**
 * Builds the -filter_complex graph.
 *
 *  1. Normalize the webcam (usually a variable-frame-rate MediaRecorder webm) to a
 *     constant frame rate, then crop / scale / mirror it.
 *  2. Re-align it to the *main* timeline: a positive offset means the webcam started
 *     later than the screen recording, so its first frame is held until it begins;
 *     a negative offset drops the head. The last frame is held if the webcam ends
 *     early. This is the same clamping behaviour the editor preview uses.
 *  3. Cut the kept segments out of that aligned stream, apply per-segment speed and
 *     concatenate them.
 */
export function buildWebcamTrackFilterComplex(
	options: WebcamTrackExportOptions,
	segments: WebcamTrackSegment[],
): { filterComplex: string; outputLabel: string; outputDurationMs: number } {
	if (segments.length === 0) {
		throw new Error("Webcam track export has nothing to render (empty timeline)");
	}

	const frameRate = Math.max(1, Math.round(options.frameRate));
	const scale = isFiniteNumber(options.scale) ? Math.min(1, Math.max(0.1, options.scale)) : 1;
	const offsetMs = isFiniteNumber(options.timeOffsetMs) ? options.timeOffsetMs : 0;

	const prepare: string[] = ["setpts=PTS-STARTPTS", `fps=${frameRate}`];

	if (!isDefaultCrop(options.cropRegion)) {
		const { x, y, width, height } = options.cropRegion;
		prepare.push(
			`crop=w=iw*${formatFactor(width)}:h=ih*${formatFactor(height)}:x=iw*${formatFactor(x)}:y=ih*${formatFactor(y)}`,
		);
	}

	// Even dimensions are required by yuv420p / libx264. Scaling also applies the
	// export quality factor, mirroring how the screen export treats "quality".
	prepare.push(`scale=w=trunc(iw*${formatFactor(scale)}/2)*2:h=trunc(ih*${formatFactor(scale)}/2)*2`);
	prepare.push("setsar=1");

	if (options.mirror) {
		prepare.push("hflip");
	}

	if (offsetMs > 0) {
		prepare.push(`tpad=start_mode=clone:start_duration=${formatSeconds(offsetMs)}`);
	} else if (offsetMs < 0) {
		prepare.push(`trim=start=${formatSeconds(-offsetMs)}`, "setpts=PTS-STARTPTS");
	}

	// Hold the last frame if the webcam ends before the screen recording does.
	prepare.push(`tpad=stop_mode=clone:stop_duration=${formatSeconds(options.durationMs)}`);

	const parts: string[] = [];
	parts.push(`[0:v:0]${prepare.join(",")}[aligned]`);

	const segmentFilter = (segment: WebcamTrackSegment) =>
		`trim=start=${formatSeconds(segment.startMs)}:end=${formatSeconds(segment.endMs)},` +
		`setpts=(PTS-STARTPTS)/${formatFactor(segment.speed)}`;

	const finish = "fps=" + frameRate + ",format=yuv420p";
	const outputLabel = "vout";

	if (segments.length === 1) {
		parts.push(`[aligned]${segmentFilter(segments[0])},${finish}[${outputLabel}]`);
	} else {
		const splitLabels = segments.map((_, index) => `[s${index}]`);
		parts.push(`[aligned]split=${segments.length}${splitLabels.join("")}`);
		segments.forEach((segment, index) => {
			parts.push(`${splitLabels[index]}${segmentFilter(segment)}[v${index}]`);
		});
		const concatInputs = segments.map((_, index) => `[v${index}]`).join("");
		parts.push(`${concatInputs}concat=n=${segments.length}:v=1:a=0,${finish}[${outputLabel}]`);
	}

	return {
		filterComplex: parts.join(";"),
		outputLabel,
		outputDurationMs: getWebcamTrackOutputDurationMs(segments),
	};
}

function getEncoderSettings(mode: WebcamTrackEncodingMode): { preset: string; crf: number } {
	switch (mode) {
		case "fast":
			return { preset: "veryfast", crf: 23 };
		case "quality":
			return { preset: "medium", crf: 17 };
		default:
			return { preset: "veryfast", crf: 20 };
	}
}

export function buildWebcamTrackFfmpegArgs(
	inputPath: string,
	outputPath: string,
	options: WebcamTrackExportOptions,
	segments: WebcamTrackSegment[],
): { args: string[]; outputDurationMs: number } {
	const { filterComplex, outputLabel, outputDurationMs } = buildWebcamTrackFilterComplex(
		options,
		segments,
	);
	const { preset, crf } = getEncoderSettings(options.encodingMode);

	const args = [
		"-y",
		"-hide_banner",
		"-loglevel",
		"error",
		"-nostats",
		"-progress",
		"pipe:1",
		"-i",
		inputPath,
		"-filter_complex",
		filterComplex,
		"-map",
		`[${outputLabel}]`,
		// The screen export carries the audio; the webcam file is picture only.
		"-an",
		"-c:v",
		"libx264",
		"-preset",
		preset,
		"-crf",
		String(crf),
		"-pix_fmt",
		"yuv420p",
		"-movflags",
		"+faststart",
		"-t",
		formatSeconds(outputDurationMs),
		outputPath,
	];

	return { args, outputDurationMs };
}

/** Parses the `-progress pipe:1` stream and returns the latest encoded position in ms. */
export function parseFfmpegProgressMs(chunk: string): number | null {
	let latest: number | null = null;
	for (const line of chunk.split(/\r?\n/)) {
		const match = line.match(/^out_time_(?:us|ms)=(\d+)/);
		if (match) {
			// ffmpeg reports out_time_ms in microseconds as well; both keys are microseconds.
			latest = Number(match[1]) / 1000;
		}
	}
	return latest;
}

/**
 * `<name>-screen.mp4` -> `<name>-webcam.mp4`, anything else -> `<name>-webcam.mp4`.
 * If that name is taken a numeric suffix is added instead of overwriting.
 */
export async function resolveWebcamTrackOutputPath(
	screenOutputPath: string,
	exists: (candidate: string) => Promise<boolean>,
): Promise<string> {
	const parsed = path.parse(screenOutputPath);
	const baseName = parsed.name.replace(/[-_. ]screen$/i, "") || parsed.name;

	for (let attempt = 1; attempt <= 99; attempt += 1) {
		const suffix = attempt === 1 ? "" : `-${attempt}`;
		const candidate = path.join(parsed.dir, `${baseName}-webcam${suffix}.mp4`);
		if (candidate !== screenOutputPath && !(await exists(candidate))) {
			return candidate;
		}
	}

	throw new Error("Could not find a free file name for the webcam export");
}
