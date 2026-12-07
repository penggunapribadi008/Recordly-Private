import { useCallback, useEffect, useState } from "react";

export type RecordingHotkeysState = {
	enabled: boolean;
	toggleRecording: string;
	pauseResume: string;
};
export type FailedHotkeyAction = "toggle-recording" | "pause-resume";

/** Reads/saves the global recording hotkeys (registered in the main process). */
export function useRecordingHotkeys() {
	const [hotkeys, setHotkeys] = useState<RecordingHotkeysState | null>(null);
	const [failed, setFailed] = useState<FailedHotkeyAction[]>([]);

	useEffect(() => {
		let cancelled = false;
		void window.electronAPI
			?.getRecordingHotkeys?.()
			.then((result) => {
				if (cancelled) return;
				setHotkeys(result.hotkeys);
				setFailed(result.failed);
			})
			.catch((error) => {
				console.warn("Failed to load recording hotkeys:", error);
			});
		return () => {
			cancelled = true;
		};
	}, []);

	const update = useCallback(async (next: RecordingHotkeysState) => {
		setHotkeys(next);
		try {
			const result = await window.electronAPI.setRecordingHotkeys(next);
			setHotkeys(result.hotkeys);
			setFailed(result.failed);
		} catch (error) {
			console.warn("Failed to save recording hotkeys:", error);
		}
	}, []);

	return { hotkeys, failed, update };
}
