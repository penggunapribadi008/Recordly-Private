import type { ExportEncodingMode, ExportProgress, ExportQuality } from "@/lib/exporter";
import { getLocalFilePath } from "@/lib/exporter/localMediaSource";
import type { SpeedRegion, TrimRegion, WebcamOverlaySettings } from "../types";
import { normalizeWebcamCropRegion } from "../webcamOverlay";

/**
 * Split export: the screen is exported through the normal pipeline (without the
 * webcam overlay) and the webcam is rendered as its own file by the main process,
 * following the same trims / speed regions / offset so both stay in sync.
 */

type ElectronWebcamTrackPayload = Parameters<Window["electronAPI"]["exportWebcamTrack"]>[0];

export type WebcamTrackExportRequest = {
	webcamPath: string;
	options: ElectronWebcamTrackPayload["options"];
};

export type WebcamTrackExportResult = {
	success: boolean;
	path?: string;
	canceled?: boolean;
	error?: string;
};

/** Same scale factors the screen export uses for its quality presets. */
export function getWebcamTrackQualityScale(quality: ExportQuality): number {
	switch (quality) {
		case "medium":
			return 0.6;
		case "good":
			return 0.75;
		case "high":
			return 0.9;
		default:
			return 1;
	}
}

export function hasExportableWebcamSource(webcam: Pick<WebcamOverlaySettings, "sourcePath">) {
	return typeof webcam.sourcePath === "string" && webcam.sourcePath.length > 0;
}

export function buildWebcamTrackRequest({
	webcam,
	videoDurationSec,
	trimRegions,
	speedRegions,
	quality,
	encodingMode,
	frameRate,
}: {
	webcam: WebcamOverlaySettings;
	videoDurationSec: number;
	trimRegions: TrimRegion[];
	speedRegions: SpeedRegion[];
	quality: ExportQuality;
	encodingMode: ExportEncodingMode;
	frameRate: number;
}): WebcamTrackExportRequest | null {
	if (!hasExportableWebcamSource(webcam) || !webcam.sourcePath) {
		return null;
	}
	if (!Number.isFinite(videoDurationSec) || videoDurationSec <= 0) {
		return null;
	}

	const webcamPath = getLocalFilePath(webcam.sourcePath) ?? webcam.sourcePath;

	return {
		webcamPath,
		options: {
			durationMs: videoDurationSec * 1000,
			timeOffsetMs: Number.isFinite(webcam.timeOffsetMs) ? webcam.timeOffsetMs : 0,
			trimRegions: trimRegions.map(({ startMs, endMs }) => ({ startMs, endMs })),
			speedRegions: speedRegions.map(({ startMs, endMs, speed }) => ({
				startMs,
				endMs,
				speed,
			})),
			cropRegion: normalizeWebcamCropRegion(webcam.cropRegion),
			mirror: webcam.mirror !== false,
			frameRate,
			scale: getWebcamTrackQualityScale(quality),
			encodingMode,
		},
	};
}

export function toWebcamStageProgress(percentage: number): ExportProgress {
	const clamped = Math.max(0, Math.min(100, percentage));
	return {
		currentFrame: Math.round(clamped),
		totalFrames: 100,
		percentage: clamped,
		estimatedTimeRemaining: 0,
		stage: "webcam",
	};
}

export async function runWebcamTrackExport({
	request,
	screenOutputPath,
	onProgress,
	onCancelable,
}: {
	request: WebcamTrackExportRequest;
	screenOutputPath: string;
	onProgress?: (progress: ExportProgress) => void;
	/** Receives an object whose cancel() aborts the running webcam render. */
	onCancelable?: (cancelable: { cancel(): void }) => void;
}): Promise<WebcamTrackExportResult> {
	const api = window.electronAPI;
	if (!api?.exportWebcamTrack) {
		return { success: false, error: "Webcam export is not available in this build" };
	}

	const jobId = `webcam-track-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
	const unsubscribe = api.onWebcamTrackExportProgress?.((progress) => {
		if (progress.jobId === jobId) {
			onProgress?.(toWebcamStageProgress(progress.percentage));
		}
	});

	onCancelable?.({
		cancel: () => {
			void api.cancelWebcamTrackExport?.(jobId);
		},
	});
	onProgress?.(toWebcamStageProgress(0));

	try {
		return await api.exportWebcamTrack({
			jobId,
			webcamPath: request.webcamPath,
			screenOutputPath,
			options: request.options,
		});
	} catch (error) {
		return {
			success: false,
			error: error instanceof Error ? error.message : String(error),
		};
	} finally {
		unsubscribe?.();
	}
}
