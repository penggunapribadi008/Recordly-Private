import { globalShortcut, ipcMain } from "electron";
import { readAppSetting, writeAppSetting } from "./appSettingsStore";
import {
	type RecordingHotkeyAction,
	type RecordingHotkeys,
	RECORDING_HOTKEYS_SETTING_KEY,
	sanitizeRecordingHotkeys,
} from "./recordingHotkeys";

export type RecordingHotkeyRegistration = {
	hotkeys: RecordingHotkeys;
	/** Actions whose key could not be registered (usually already taken by another app). */
	failed: RecordingHotkeyAction[];
};

let currentRegistration: RecordingHotkeyRegistration = {
	hotkeys: sanitizeRecordingHotkeys(null),
	failed: [],
};
let dispatchAction: ((action: RecordingHotkeyAction) => void) | null = null;

export function loadRecordingHotkeys(): RecordingHotkeys {
	return sanitizeRecordingHotkeys(readAppSetting(RECORDING_HOTKEYS_SETTING_KEY));
}

export function unregisterRecordingHotkeys() {
	try {
		globalShortcut.unregisterAll();
	} catch (error) {
		console.warn("[hotkeys] Failed to unregister global shortcuts:", error);
	}
}

export function registerRecordingHotkeys(
	hotkeys: RecordingHotkeys = loadRecordingHotkeys(),
): RecordingHotkeyRegistration {
	unregisterRecordingHotkeys();
	const failed: RecordingHotkeyAction[] = [];

	if (hotkeys.enabled && dispatchAction) {
		const bindings: Array<[RecordingHotkeyAction, string]> = [
			["toggle-recording", hotkeys.toggleRecording],
			["pause-resume", hotkeys.pauseResume],
		];

		for (const [action, accelerator] of bindings) {
			try {
				const ok = globalShortcut.register(accelerator, () => dispatchAction?.(action));
				if (!ok) {
					failed.push(action);
					console.warn(`[hotkeys] "${accelerator}" is unavailable (${action})`);
				}
			} catch (error) {
				failed.push(action);
				console.warn(`[hotkeys] Failed to register "${accelerator}":`, error);
			}
		}
	}

	currentRegistration = { hotkeys, failed };
	return currentRegistration;
}

/**
 * Call once after app "ready". `dispatch` forwards an action to the window that owns the
 * recorder (the HUD overlay).
 */
export function setupRecordingHotkeys(dispatch: (action: RecordingHotkeyAction) => void) {
	dispatchAction = dispatch;
	registerRecordingHotkeys();

	ipcMain.handle("get-recording-hotkeys", () => currentRegistration);

	// While the user presses a new key combination in the settings, the old global shortcuts
	// must not fire (they would start a recording). Nothing is saved by this.
	ipcMain.handle("set-recording-hotkeys-suspended", (_event, suspended: unknown) => {
		if (suspended === true) {
			unregisterRecordingHotkeys();
		} else {
			registerRecordingHotkeys();
		}
		return true;
	});

	ipcMain.handle("set-recording-hotkeys", (_event, raw: unknown) => {
		const hotkeys = sanitizeRecordingHotkeys(raw);
		writeAppSetting(RECORDING_HOTKEYS_SETTING_KEY, hotkeys);
		return registerRecordingHotkeys(hotkeys);
	});
}
