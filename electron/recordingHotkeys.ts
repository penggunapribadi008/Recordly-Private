/**
 * Global recording hotkeys (work even when Recordly is not focused).
 * Pure helpers only (no electron imports) so they can be unit-tested.
 */

export type RecordingHotkeyAction = "toggle-recording" | "pause-resume";

export interface RecordingHotkeys {
	enabled: boolean;
	/** Start recording, or stop it when one is already running. */
	toggleRecording: string;
	/** Pause a running recording, or resume a paused one. */
	pauseResume: string;
}

export const RECORDING_HOTKEYS_SETTING_KEY = "recordingHotkeys";

export const DEFAULT_RECORDING_HOTKEYS: RecordingHotkeys = {
	enabled: true,
	toggleRecording: "Alt+Shift+R",
	pauseResume: "Alt+Shift+P",
};

const MODIFIERS = new Set([
	"command",
	"cmd",
	"control",
	"ctrl",
	"commandorcontrol",
	"cmdorctrl",
	"alt",
	"option",
	"altgr",
	"shift",
	"super",
	"meta",
]);

const NAMED_KEYS = new Set([
	"space",
	"tab",
	"enter",
	"return",
	"escape",
	"esc",
	"backspace",
	"delete",
	"insert",
	"home",
	"end",
	"pageup",
	"pagedown",
	"up",
	"down",
	"left",
	"right",
	"plus",
	"printscreen",
]);

function isKeyToken(token: string): boolean {
	const lower = token.toLowerCase();
	return (
		/^[a-z0-9]$/i.test(token) ||
		/^f([1-9]|1\d|2[0-4])$/.test(lower) ||
		NAMED_KEYS.has(lower) ||
		/^[`\-=[\]\\;',./]$/.test(token)
	);
}

/**
 * Conservative accelerator check (Electron has no public validator). Requires one real key
 * plus at least one modifier, so a plain letter can never be hijacked system-wide. F-keys
 * are allowed on their own.
 */
export function isValidAccelerator(value: unknown): value is string {
	if (typeof value !== "string") return false;
	const tokens = value.split("+").map((token) => token.trim());
	if (tokens.length === 0 || tokens.some((token) => token.length === 0)) return false;

	const keys = tokens.filter((token) => !MODIFIERS.has(token.toLowerCase()));
	const modifiers = tokens.length - keys.length;
	if (keys.length !== 1 || !isKeyToken(keys[0])) return false;

	const isFunctionKey = /^f([1-9]|1\d|2[0-4])$/i.test(keys[0]);
	return modifiers > 0 || isFunctionKey;
}

export function sanitizeRecordingHotkeys(raw: unknown): RecordingHotkeys {
	const source = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
	const toggle = isValidAccelerator(source.toggleRecording)
		? source.toggleRecording.trim()
		: DEFAULT_RECORDING_HOTKEYS.toggleRecording;
	let pause = isValidAccelerator(source.pauseResume)
		? source.pauseResume.trim()
		: DEFAULT_RECORDING_HOTKEYS.pauseResume;

	// Two actions on the same key would make one of them unreachable.
	if (pause.toLowerCase() === toggle.toLowerCase()) {
		pause = DEFAULT_RECORDING_HOTKEYS.pauseResume;
		if (pause.toLowerCase() === toggle.toLowerCase()) {
			pause = "Alt+Shift+O";
		}
	}

	return {
		enabled: source.enabled === false ? false : true,
		toggleRecording: toggle,
		pauseResume: pause,
	};
}
