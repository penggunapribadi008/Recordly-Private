import type { ChildProcessByStdio } from "node:child_process";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import type { Readable } from "node:stream";
import { ipcMain } from "electron";
import {
	buildWebcamTrackFfmpegArgs,
	buildWebcamTrackSegments,
	parseFfmpegProgressMs,
	resolveWebcamTrackOutputPath,
	type WebcamTrackExportOptions,
} from "../export/webcamTrack";
import { getFfmpegBinaryPath } from "../ffmpeg/binary";
import { isAllowedLocalReadPath, resolveApprovedLocalMediaPath } from "../project/manager";
import { approveUserPath } from "../utils";

type ActiveWebcamTrackJob = {
	process: ChildProcessByStdio<null, Readable, Readable> | null;
	cancelled: boolean;
};

const activeJobs = new Map<string, ActiveWebcamTrackJob>();

export type WebcamTrackExportPayload = {
	jobId: string;
	/** Absolute path of the recorded webcam file. */
	webcamPath: string;
	/** Absolute path the screen export was saved to; the webcam file is written next to it. */
	screenOutputPath: string;
	options: WebcamTrackExportOptions;
};

export type WebcamTrackExportResult = {
	success: boolean;
	path?: string;
	canceled?: boolean;
	error?: string;
};

function asFiniteNumber(value: unknown, fallback: number): number {
	return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function sanitizeOptions(raw: WebcamTrackExportOptions): WebcamTrackExportOptions {
	const crop = raw?.cropRegion;
	const encodingMode =
		raw?.encodingMode === "fast" || raw?.encodingMode === "quality" ? raw.encodingMode : "balanced";

	return {
		durationMs: asFiniteNumber(raw?.durationMs, 0),
		timeOffsetMs: asFiniteNumber(raw?.timeOffsetMs, 0),
		trimRegions: Array.isArray(raw?.trimRegions) ? raw.trimRegions : [],
		speedRegions: Array.isArray(raw?.speedRegions) ? raw.speedRegions : [],
		cropRegion: {
			x: Math.min(0.99, Math.max(0, asFiniteNumber(crop?.x, 0))),
			y: Math.min(0.99, Math.max(0, asFiniteNumber(crop?.y, 0))),
			width: Math.min(1, Math.max(0.01, asFiniteNumber(crop?.width, 1))),
			height: Math.min(1, Math.max(0.01, asFiniteNumber(crop?.height, 1))),
		},
		mirror: raw?.mirror !== false,
		frameRate: Math.min(120, Math.max(1, Math.round(asFiniteNumber(raw?.frameRate, 30)))),
		scale: Math.min(1, Math.max(0.1, asFiniteNumber(raw?.scale, 1))),
		encodingMode,
	};
}

async function pathExists(candidate: string): Promise<boolean> {
	try {
		await fs.access(candidate);
		return true;
	} catch {
		return false;
	}
}

function getPartialPath(destinationPath: string) {
	const parsed = path.parse(destinationPath);
	const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
	return path.join(parsed.dir, `.recordly-partial-${parsed.name}-${suffix}${parsed.ext}`);
}

async function removeQuietly(filePath: string | null) {
	if (!filePath) return;
	try {
		await fs.rm(filePath, { force: true });
	} catch {
		// Best-effort cleanup of partial output.
	}
}

export function registerWebcamTrackExportHandlers() {
	ipcMain.handle(
		"export-webcam-track",
		async (event, payload: WebcamTrackExportPayload): Promise<WebcamTrackExportResult> => {
			const jobId = payload?.jobId;
			if (typeof jobId !== "string" || jobId.length === 0 || jobId.length > 128) {
				return { success: false, error: "Invalid webcam export job id" };
			}
			if (activeJobs.has(jobId)) {
				return { success: false, error: "A webcam export with this id is already running" };
			}

			const job: ActiveWebcamTrackJob = { process: null, cancelled: false };
			activeJobs.set(jobId, job);
			let partialPath: string | null = null;

			try {
				if (typeof payload.webcamPath !== "string" || typeof payload.screenOutputPath !== "string") {
					throw new Error("Webcam export requires a webcam file and a screen export path");
				}

				const webcamPath = await resolveApprovedLocalMediaPath(payload.webcamPath);
				if (!webcamPath) {
					throw new Error("Webcam recording is not an approved readable media file");
				}

				const screenOutputPath = path.resolve(payload.screenOutputPath);
				if (!isAllowedLocalReadPath(screenOutputPath)) {
					throw new Error("Screen export path is not approved");
				}

				const options = sanitizeOptions(payload.options);
				const segments = buildWebcamTrackSegments(
					options.durationMs,
					options.trimRegions,
					options.speedRegions,
				);
				if (segments.length === 0) {
					throw new Error("Nothing to export: the whole timeline is trimmed away");
				}

				const finalPath = await resolveWebcamTrackOutputPath(screenOutputPath, pathExists);
				partialPath = getPartialPath(finalPath);

				const { args, outputDurationMs } = buildWebcamTrackFfmpegArgs(
					webcamPath,
					partialPath,
					options,
					segments,
				);

				await new Promise<void>((resolve, reject) => {
					const child = spawn(getFfmpegBinaryPath(), args, {
						stdio: ["ignore", "pipe", "pipe"],
						windowsHide: true,
					});
					job.process = child;

					let stderr = "";
					let lastReportedPercent = -1;
					child.stdout.setEncoding("utf8");
					child.stdout.on("data", (chunk: string) => {
						const positionMs = parseFfmpegProgressMs(chunk);
						if (positionMs === null || outputDurationMs <= 0 || event.sender.isDestroyed()) {
							return;
						}
						const percentage = Math.min(99, Math.max(0, (positionMs / outputDurationMs) * 100));
						const rounded = Math.floor(percentage);
						if (rounded === lastReportedPercent) return;
						lastReportedPercent = rounded;
						event.sender.send("export-webcam-track-progress", { jobId, percentage });
					});
					child.stderr.setEncoding("utf8");
					child.stderr.on("data", (chunk: string) => {
						// Keep only the tail; ffmpeg can be chatty on corrupt input.
						stderr = (stderr + chunk).slice(-4000);
					});
					child.once("error", reject);
					child.once("close", (code) => {
						if (job.cancelled) {
							reject(new Error("cancelled"));
						} else if (code === 0) {
							resolve();
						} else {
							reject(new Error(stderr.trim() || `ffmpeg exited with code ${code}`));
						}
					});
				});

				await fs.rename(partialPath, finalPath);
				partialPath = null;
				approveUserPath(finalPath);

				return { success: true, path: finalPath };
			} catch (error) {
				await removeQuietly(partialPath);
				if (job.cancelled) {
					return { success: false, canceled: true, error: "Webcam export canceled" };
				}
				console.error("[export-webcam-track] Failed:", error);
				return {
					success: false,
					error: error instanceof Error ? error.message : String(error),
				};
			} finally {
				activeJobs.delete(jobId);
			}
		},
	);

	ipcMain.handle("export-webcam-track-cancel", async (_event, jobId: string) => {
		const job = typeof jobId === "string" ? activeJobs.get(jobId) : undefined;
		if (!job) {
			return { success: true };
		}

		job.cancelled = true;
		try {
			job.process?.kill();
		} catch {
			// Process may already have exited.
		}
		return { success: true };
	});
}

export function cleanupWebcamTrackExportJobs() {
	for (const job of activeJobs.values()) {
		job.cancelled = true;
		try {
			job.process?.kill();
		} catch {
			// Ignore shutdown races.
		}
	}
	activeJobs.clear();
}
