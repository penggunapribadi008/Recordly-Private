import {
	type Dispatch,
	type MutableRefObject,
	type SetStateAction,
	useEffect,
	useState,
} from "react";
import { toast } from "sonner";
import {
	buildMonitorFollowRegions,
	isHorizontalMonitorLayout,
	type MonitorLayout,
} from "../timeline/monitorFollowRegions";
import type { CursorTelemetryPoint, ZoomRegion } from "../types";

type LayoutState = {
	forPath: string | null;
	loaded: boolean;
	layout: MonitorLayout | null;
};

interface UseMonitorFollowZoomParams {
	videoPath: string | null;
	videoSourcePath: string | null;
	loading: boolean;
	isPreviewReady: boolean;
	/** Seconds. */
	duration: number;
	normalizedCursorTelemetry: CursorTelemetryPoint[];
	zoomRegions: ZoomRegion[];
	setZoomRegions: Dispatch<SetStateAction<ZoomRegion[]>>;
	/** Asks the timeline for cursor-based zoom suggestions, layered on top of the monitor camera. */
	setAutoSuggestZoomsTrigger: Dispatch<SetStateAction<number>>;
	nextZoomIdRef: MutableRefObject<number>;
	autoSuggestedVideoPathRef: MutableRefObject<string | null>;
	pendingFreshRecordingAutoZoomPathRef: MutableRefObject<string | null>;
}

/**
 * Fresh multi-monitor recordings (see "Record all monitors") get a camera that follows the
 * monitor the cursor is on, instead of the ordinary auto-zoom suggestions. The result is a set
 * of normal zoom regions, so everything stays editable on the timeline.
 */
export function useMonitorFollowZoom({
	videoPath,
	videoSourcePath,
	loading,
	isPreviewReady,
	duration,
	normalizedCursorTelemetry,
	zoomRegions,
	setZoomRegions,
	setAutoSuggestZoomsTrigger,
	nextZoomIdRef,
	autoSuggestedVideoPathRef,
	pendingFreshRecordingAutoZoomPathRef,
}: UseMonitorFollowZoomParams) {
	const [state, setState] = useState<LayoutState>({ forPath: null, loaded: false, layout: null });

	useEffect(() => {
		let cancelled = false;
		if (!videoSourcePath) {
			setState({ forPath: null, loaded: false, layout: null });
			return;
		}
		setState({ forPath: videoSourcePath, loaded: false, layout: null });
		void window.electronAPI
			?.getMonitorLayout?.(videoSourcePath)
			.then((result) => {
				if (cancelled) return;
				const layout = result?.success ? result.layout : null;
				setState({
					forPath: videoSourcePath,
					loaded: true,
					layout: layout && isHorizontalMonitorLayout(layout) ? layout : null,
				});
			})
			.catch(() => {
				if (!cancelled) setState({ forPath: videoSourcePath, loaded: true, layout: null });
			});
		return () => {
			cancelled = true;
		};
	}, [videoSourcePath]);

	const isCurrent = state.forPath !== null && state.forPath === videoSourcePath;
	// While the layout is still being read (or the recording has one) the ordinary auto-zoom
	// must wait, otherwise it would fill the timeline first.
	const suppressAutoZoom = isCurrent && (!state.loaded || state.layout !== null);

	useEffect(() => {
		if (
			!isCurrent ||
			!state.loaded ||
			!state.layout ||
			!videoPath ||
			loading ||
			!isPreviewReady ||
			duration <= 0 ||
			zoomRegions.length > 0 ||
			normalizedCursorTelemetry.length < 2 ||
			pendingFreshRecordingAutoZoomPathRef.current !== videoPath ||
			autoSuggestedVideoPathRef.current === videoPath
		) {
			return;
		}

		const regions = buildMonitorFollowRegions({
			layout: state.layout,
			telemetry: normalizedCursorTelemetry,
			durationMs: Math.round(duration * 1000),
			makeId: () => `zoom-${nextZoomIdRef.current++}`,
		});
		if (!regions || regions.length === 0) {
			setState((current) => ({ ...current, layout: null }));
			return;
		}

		autoSuggestedVideoPathRef.current = videoPath;
		pendingFreshRecordingAutoZoomPathRef.current = null;
		setZoomRegions(regions);
		// Cursor auto-zoom runs on top of the monitor camera (depth is relative to the monitor view).
		setAutoSuggestZoomsTrigger((value) => value + 1);
		toast.success("The camera now follows the monitor your cursor is on.", {
			description:
				"Edit or delete it in the zoom track. For a full-screen look set Padding to 0.",
			duration: 8000,
		});
	}, [
		autoSuggestedVideoPathRef,
		setAutoSuggestZoomsTrigger,
		duration,
		isCurrent,
		isPreviewReady,
		loading,
		nextZoomIdRef,
		normalizedCursorTelemetry,
		pendingFreshRecordingAutoZoomPathRef,
		setZoomRegions,
		state.layout,
		state.loaded,
		videoPath,
		zoomRegions.length,
	]);

	return { suppressAutoZoom };
}
