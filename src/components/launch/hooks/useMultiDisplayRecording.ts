import { useCallback, useEffect, useState } from "react";

type MultiDisplayRecordingState = {
	supported: boolean;
	monitorCount: number;
	enabled: boolean;
	/** Opt-in "camera follows the active monitor" after recording. */
	followCamera: boolean;
};

/** "Record all monitors" setting (Windows, 2+ monitors). Applies to the next recording. */
export function useMultiDisplayRecording() {
	const [state, setState] = useState<MultiDisplayRecordingState | null>(null);

	useEffect(() => {
		let cancelled = false;
		void window.electronAPI
			?.getMultiDisplayRecording?.()
			.then((result) => {
				if (!cancelled) setState(result);
			})
			.catch((error) => {
				console.warn("Failed to load multi-monitor setting:", error);
			});
		return () => {
			cancelled = true;
		};
	}, []);

	const setEnabled = useCallback(async (enabled: boolean) => {
		setState((current) => (current ? { ...current, enabled } : current));
		try {
			setState(await window.electronAPI.setMultiDisplayRecording(enabled));
		} catch (error) {
			console.warn("Failed to save multi-monitor setting:", error);
		}
	}, []);

	const setFollowCamera = useCallback(async (followCamera: boolean) => {
		setState((current) => (current ? { ...current, followCamera } : current));
		try {
			setState(await window.electronAPI.setMonitorFollowCamera(followCamera));
		} catch (error) {
			console.warn("Failed to save camera-follow setting:", error);
		}
	}, []);

	return { state, setEnabled, setFollowCamera };
}
