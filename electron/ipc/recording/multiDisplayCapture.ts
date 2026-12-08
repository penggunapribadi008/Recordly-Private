import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { app, ipcMain } from "electron";
import { readAppSetting, writeAppSetting } from "../../appSettingsStore";
import { getFfmpegBinaryPath } from "../ffmpeg/binary";
import type { WinMonitorHandle } from "../monitorResolver";
import { getScreen, moveFileWithOverwrite } from "../utils";
import {
	buildAxisExpression,
	buildCameraPlan,
	type CameraSample,
	remapCursorToCamera,
} from "./monitorCameraPlan";
import {
	buildStitchFfmpegArgs,
	computeCursorLeadInMs,
	getStitchCanvasSize,
	resolveCursorLeadInMs,
	type PixelRect,
	type StitchCrop,
	type StitchInput,
	unionRect,
} from "./multiDisplayLayout";
import { setMultiDisplayUnionRect } from "./multiDisplayState";

export const RECORD_ALL_DISPLAYS_SETTING_KEY = "recordAllDisplays";
/**
 * Opt-in: instead of one wide video with both monitors, the result shows ONE monitor at a time
 * (native size, no zoom) and switches to the other one when the cursor moves there.
 */
export const MONITOR_FOLLOW_CAMERA_SETTING_KEY = "monitorFollowCamera";

export function isMonitorFollowCameraEnabled(): boolean {
	return readAppSetting(MONITOR_FOLLOW_CAMERA_SETTING_KEY) === true;
}

const START_TIMEOUT_MS = 12_000;
const STOP_TIMEOUT_MS = 45_000;
const STITCH_TIMEOUT_MS = 30 * 60_000;

type SecondaryCapture = {
	proc: ChildProcessWithoutNullStreams;
	monitor: WinMonitorHandle;
	tempPath: string;
	output: string;
	startedAtMs: number | null;
	started: Promise<boolean>;
};

type ActiveSession = {
	primaryRect: PixelRect;
	secondaries: SecondaryCapture[];
	/** When the primary capture reported "Recording started" (ms since epoch). */
	primaryStartedAtMs?: number;
	/** Time the primary capture has spent paused so far (warm-start countdown, user pauses). */
	pausedAccumMs: number;
	pauseStartedAtMs: number | null;
	/** Video-ahead-of-cursor offset, measured when the cursor clock started. */
	cursorLeadInMs: number | null;
};

let session: ActiveSession | null = null;

export function isRecordAllDisplaysEnabled(): boolean {
	return process.platform === "win32" && readAppSetting(RECORD_ALL_DISPLAYS_SETTING_KEY) === true;
}

function toRect(monitor: WinMonitorHandle): PixelRect {
	return { x: monitor.x, y: monitor.y, width: monitor.width, height: monitor.height };
}

function startSecondary(
	exePath: string,
	monitor: WinMonitorHandle,
	timestamp: number,
	index: number,
): SecondaryCapture {
	const tempPath = path.join(app.getPath("temp"), `recordly-native-${timestamp}.display${index}.mp4`);
	const config = {
		outputPath: tempPath,
		fps: 60,
		displayId: monitor.handle,
		displayX: monitor.x,
		displayY: monitor.y,
		displayW: monitor.width,
		displayH: monitor.height,
	};

	const proc = spawn(exePath, [JSON.stringify(config)], {
		cwd: path.dirname(tempPath),
		stdio: ["pipe", "pipe", "pipe"],
		env: process.env,
	});

	const capture: SecondaryCapture = {
		proc,
		monitor,
		tempPath,
		output: "",
		startedAtMs: null,
		started: Promise.resolve(false),
	};

	capture.started = new Promise<boolean>((resolve) => {
		let settled = false;
		const finish = (ok: boolean) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			resolve(ok);
		};
		const timer = setTimeout(() => finish(false), START_TIMEOUT_MS);
		const onData = (chunk: Buffer) => {
			capture.output += chunk.toString();
			if (capture.startedAtMs === null && capture.output.includes("Recording started")) {
				capture.startedAtMs = Date.now();
				finish(true);
			}
		};
		proc.stdout.on("data", onData);
		proc.stderr.on("data", onData);
		proc.once("error", () => finish(false));
		proc.once("exit", () => finish(false));
	});

	return capture;
}

function killQuietly(capture: SecondaryCapture) {
	try {
		capture.proc.kill();
	} catch {
		/* already gone */
	}
}

async function removeQuietly(filePath: string) {
	try {
		await fs.rm(filePath, { force: true });
	} catch {
		/* best effort */
	}
}

/**
 * Spawns a capture for every monitor other than the primary one. Call this right BEFORE the
 * primary capture is spawned so that all captures start at about the same moment, then await
 * `finishStart` once the primary reports "Recording started".
 * Returns null when the feature is off or does not apply (window capture, single monitor...).
 */
export function beginMultiDisplayCapture(options: {
	monitors: WinMonitorHandle[];
	primaryHandle: number | null;
	exePath: string;
	timestamp: number;
}): { finishStart: (primaryStartedAtMs: number) => Promise<void> } | null {
	if (!isRecordAllDisplaysEnabled() || options.primaryHandle === null) {
		return null;
	}

	const primary = options.monitors.find((monitor) => monitor.handle === options.primaryHandle);
	const others = options.monitors.filter((monitor) => monitor.handle !== options.primaryHandle);
	if (!primary || others.length === 0) {
		return null;
	}

	abortMultiDisplayCapture();

	const secondaries: SecondaryCapture[] = [];
	try {
		others.forEach((monitor, index) => {
			secondaries.push(startSecondary(options.exePath, monitor, options.timestamp, index + 1));
		});
	} catch (error) {
		console.warn("[multi-display] Failed to spawn extra monitor capture:", error);
		secondaries.forEach(killQuietly);
		return null;
	}

	const primaryRect = toRect(primary);
	session = { primaryRect, secondaries, pausedAccumMs: 0, pauseStartedAtMs: null, cursorLeadInMs: null };
	// Cursor positions are recorded against the full desktop from this moment on.
	setMultiDisplayUnionRect(unionRect([primaryRect, ...others.map(toRect)]));

	return {
		finishStart: async (primaryStartedAtMs: number) => {
			const results = await Promise.all(secondaries.map((capture) => capture.started));
			const alive = secondaries.filter((_, index) => results[index]);
			const failed = secondaries.filter((_, index) => !results[index]);
			failed.forEach(killQuietly);
			failed.forEach((capture) => void removeQuietly(capture.tempPath));

			if (!session) return;
			session.secondaries = alive;
			if (alive.length === 0) {
				console.warn("[multi-display] No extra monitor started; recording the primary only");
				session = null;
				setMultiDisplayUnionRect(null);
				return;
			}
			setMultiDisplayUnionRect(unionRect([primaryRect, ...alive.map((c) => toRect(c.monitor))]));
			// Remember how far apart the captures began (used to line them up when stitching).
			for (const capture of alive) {
				capture.startedAtMs = capture.startedAtMs ?? primaryStartedAtMs;
			}
			session.primaryStartedAtMs = primaryStartedAtMs;
		},
	};
}

export function pauseMultiDisplayCapture() {
	if (session && session.pauseStartedAtMs === null) {
		session.pauseStartedAtMs = Date.now();
	}
	for (const capture of session?.secondaries ?? []) {
		try {
			capture.proc.stdin.write("pause\n");
		} catch {
			/* ignore */
		}
	}
}

export function resumeMultiDisplayCapture() {
	if (session && session.pauseStartedAtMs !== null) {
		session.pausedAccumMs += Math.max(0, Date.now() - session.pauseStartedAtMs);
		session.pauseStartedAtMs = null;
	}
	for (const capture of session?.secondaries ?? []) {
		try {
			capture.proc.stdin.write("resume\n");
		} catch {
			/* ignore */
		}
	}
}

/** Call when the cursor clock starts; measures how far the video is ahead of it. */
export function markMultiDisplayCursorClockStarted(nowMs = Date.now()) {
	if (!session || session.cursorLeadInMs !== null || session.primaryStartedAtMs === undefined) {
		return;
	}
	session.cursorLeadInMs = computeCursorLeadInMs({
		primaryStartedAtMs: session.primaryStartedAtMs,
		cursorStartedAtMs: nowMs,
		pausedAccumMs: session.pausedAccumMs,
		pauseStartedAtMs: session.pauseStartedAtMs,
	});
}

/** Kills extra captures and forgets the session (stop failure, quit, new recording). */
export function abortMultiDisplayCapture() {
	for (const capture of session?.secondaries ?? []) {
		killQuietly(capture);
		void removeQuietly(capture.tempPath);
	}
	session = null;
	setMultiDisplayUnionRect(null);
}

function stopSecondary(capture: SecondaryCapture): Promise<string | null> {
	return new Promise((resolve) => {
		let settled = false;
		const finish = (value: string | null) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			resolve(value);
		};
		const timer = setTimeout(() => {
			killQuietly(capture);
			finish(null);
		}, STOP_TIMEOUT_MS);

		capture.proc.once("close", () => {
			const match = capture.output.match(/Recording stopped\. Output path: (.+)/);
			finish(match?.[1]?.trim() || capture.tempPath);
		});
		try {
			capture.proc.stdin.write("stop\n");
		} catch {
			finish(null);
		}
	});
}

function runFfmpeg(args: string[]): Promise<void> {
	return new Promise((resolve, reject) => {
		const child = spawn(getFfmpegBinaryPath(), args, {
			stdio: ["ignore", "ignore", "pipe"],
			windowsHide: true,
		});
		let stderr = "";
		child.stderr.setEncoding("utf8");
		child.stderr.on("data", (chunk: string) => {
			stderr = (stderr + chunk).slice(-4000);
		});
		const timer = setTimeout(() => {
			child.kill();
			reject(new Error("Timed out while stitching the monitor recordings"));
		}, STITCH_TIMEOUT_MS);
		child.once("error", (error) => {
			clearTimeout(timer);
			reject(error);
		});
		child.once("close", (code) => {
			clearTimeout(timer);
			if (code === 0) resolve();
			else reject(new Error(stderr.trim() || `ffmpeg exited with code ${code}`));
		});
	});
}

export type MultiDisplayFinishResult = {
	/** True when `primaryVideoPath` now holds the stitched, all-monitor video. */
	stitched: boolean;
	/** Desktop rect covered by the video. Only set when `stitched` is true. */
	coveredRect: PixelRect | null;
	/** Every monitor shown in the stitched video (desktop pixels). Empty unless stitched. */
	monitorRects: PixelRect[];
	/** Rect of the primary monitor alone (used to remap cursor data if stitching failed). */
	primaryRect: PixelRect | null;
	/** Rect the cursor telemetry was recorded against (null if the session was never active). */
	recordedAgainstRect: PixelRect | null;
	/** Set when the video was cropped to one monitor at a time; maps cursor data to that view. */
	camera: {
		/** `timeMs` is the cursor timestamp as recorded (not yet shifted by `cursorLeadInMs`). */
		remap: (timeMs: number, cx: number, cy: number) => { cx: number; cy: number };
	} | null;
	/** Add this to every cursor timestamp so it lines up with the video (0 if not measured). */
	cursorLeadInMs: number;
	/** Where `cursorLeadInMs` came from, and both candidates (for diagnostics). */
	cursorLeadInSource: "measured" | "estimated" | "none";
	cursorLeadInMeasuredMs: number | null;
	cursorLeadInEstimatedMs: number | null;
};

/**
 * Stops the extra captures and replaces `primaryVideoPath` with one video that contains every
 * monitor. On any problem the primary video is left untouched.
 */
export async function finishMultiDisplayCapture(
	primaryVideoPath: string,
	fps = 60,
	follow?: { getSamples: () => CameraSample[] },
	timing?: { videoDurationMs: number; cursorElapsedAtStopMs: number },
): Promise<MultiDisplayFinishResult> {
	const current = session;
	if (!current || current.secondaries.length === 0) {
		abortMultiDisplayCapture();
		return {
			stitched: false,
			coveredRect: null,
			monitorRects: [],
			primaryRect: null,
			recordedAgainstRect: null,
			camera: null,
			cursorLeadInMs: 0,
			cursorLeadInSource: "none",
			cursorLeadInMeasuredMs: null,
			cursorLeadInEstimatedMs: null,
		};
	}

	// Video length minus the time the cursor clock had been running at the moment of stopping =
	// footage that exists in the video but not on the cursor timeline.
	const measuredMs = timing
		? timing.videoDurationMs - timing.cursorElapsedAtStopMs
		: null;
	const resolvedLeadIn = resolveCursorLeadInMs({
		measuredMs,
		estimatedMs: current.cursorLeadInMs,
	});
	const estimatedMs = current.cursorLeadInMs;
	current.cursorLeadInMs = resolvedLeadIn.leadInMs;

	const primaryRect = current.primaryRect;
	const recordedAgainstRect = unionRect([
		primaryRect,
		...current.secondaries.map((capture) => toRect(capture.monitor)),
	]);
	const failure: MultiDisplayFinishResult = {
		stitched: false,
		coveredRect: null,
		monitorRects: [],
		primaryRect,
		recordedAgainstRect,
		camera: null,
		cursorLeadInMs: current.cursorLeadInMs ?? 0,
		cursorLeadInSource: resolvedLeadIn.source,
		cursorLeadInMeasuredMs: measuredMs,
		cursorLeadInEstimatedMs: estimatedMs,
	};

	const outputs = await Promise.all(current.secondaries.map(stopSecondary));
	const tempFiles = [...current.secondaries.map((capture) => capture.tempPath), ...outputs.filter(Boolean)] as string[];
	const stitchedPath = `${primaryVideoPath}.stitched.mp4`;

	try {
		const primaryStartedAt = current.primaryStartedAtMs ?? current.secondaries[0].startedAtMs ?? 0;
		const inputs: StitchInput[] = [
			{ path: primaryVideoPath, rect: primaryRect, startDelayMs: 0 },
		];
		current.secondaries.forEach((capture, index) => {
			const output = outputs[index];
			if (!output) {
				// A missing monitor would leave a hole while the cursor data still covers it.
				throw new Error(`Monitor ${index + 2} did not finish recording`);
			}
			inputs.push({
				path: output,
				rect: toRect(capture.monitor),
				startDelayMs: (capture.startedAtMs ?? primaryStartedAt) - primaryStartedAt,
			});
		});

		for (const input of inputs) {
			const stat = await fs.stat(input.path).catch(() => null);
			if (!stat || stat.size === 0) {
				throw new Error(`Monitor recording is missing or empty: ${input.path}`);
			}
		}
		if (inputs.length < 2) {
			throw new Error("No extra monitor recording was produced");
		}

		const covered = unionRect(inputs.map((input) => input.rect));

		// Single-monitor view: crop the stitched canvas to one monitor that follows the cursor.
		let crop: StitchCrop | undefined;
		let camera: MultiDisplayFinishResult["camera"] = null;
		if (follow) {
			const canvas = getStitchCanvasSize([covered]);
			const plan = buildCameraPlan({
				monitors: inputs.map((input) => ({
					x: input.rect.x - covered.x,
					y: input.rect.y - covered.y,
					width: input.rect.width,
					height: input.rect.height,
				})),
				canvasWidth: canvas.width,
				canvasHeight: canvas.height,
				// The plan lives on the video timeline, so shift the cursor timestamps onto it.
				samples: follow
					.getSamples()
					.map((sample) => ({ ...sample, timeMs: sample.timeMs + (current.cursorLeadInMs ?? 0) })),
			});
			if (plan) {
				crop = {
					width: plan.windowWidth,
					height: plan.windowHeight,
					xExpr: buildAxisExpression(plan, "x"),
					yExpr: buildAxisExpression(plan, "y"),
				};
				const leadInMs = current.cursorLeadInMs ?? 0;
				camera = {
					remap: (timeMs, cx, cy) => remapCursorToCamera(plan, timeMs + leadInMs, cx, cy),
				};
			}
		}

		await runFfmpeg(buildStitchFfmpegArgs(inputs, stitchedPath, fps, crop));
		await moveFileWithOverwrite(stitchedPath, primaryVideoPath);

		return {
			stitched: true,
			coveredRect: covered,
			monitorRects: inputs.map((input) => input.rect),
			primaryRect,
			recordedAgainstRect,
			camera,
			cursorLeadInMs: current.cursorLeadInMs ?? 0,
			cursorLeadInSource: resolvedLeadIn.source,
			cursorLeadInMeasuredMs: measuredMs,
			cursorLeadInEstimatedMs: estimatedMs,
		};
	} catch (error) {
		console.error("[multi-display] Could not stitch monitors, keeping the primary monitor only:", error);
		await removeQuietly(stitchedPath);
		return failure;
	} finally {
		await Promise.all(tempFiles.map(removeQuietly));
		session = null;
		setMultiDisplayUnionRect(null);
	}
}

function getMultiDisplayState() {
	return {
		supported: process.platform === "win32",
		monitorCount: getScreen().getAllDisplays().length,
		enabled: isRecordAllDisplaysEnabled(),
		followCamera: readAppSetting(MONITOR_FOLLOW_CAMERA_SETTING_KEY) === true,
	};
}

export function registerMultiDisplayHandlers() {
	ipcMain.handle("get-multi-display-recording", () => getMultiDisplayState());

	ipcMain.handle("set-multi-display-recording", (_event, enabled: unknown) => {
		writeAppSetting(RECORD_ALL_DISPLAYS_SETTING_KEY, enabled === true);
		return getMultiDisplayState();
	});

	ipcMain.handle("set-monitor-follow-camera", (_event, enabled: unknown) => {
		writeAppSetting(MONITOR_FOLLOW_CAMERA_SETTING_KEY, enabled === true);
		return getMultiDisplayState();
	});
}
