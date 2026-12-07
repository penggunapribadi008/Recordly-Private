export const TOGGLE_RECORDING_PRESETS = [
	"Alt+Shift+R",
	"CommandOrControl+Alt+R",
	"CommandOrControl+Shift+F9",
	"F9",
	"F8",
];

export const PAUSE_RESUME_PRESETS = [
	"Alt+Shift+P",
	"CommandOrControl+Alt+P",
	"CommandOrControl+Shift+F10",
	"F10",
	"F9",
];

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * Next preset after `current`, skipping whatever the *other* action already uses so the two
 * actions can never end up on the same key. An unknown `current` (e.g. a key typed into
 * the settings file) starts from the first preset.
 */
export function nextHotkeyPreset(
	current: string,
	presets: string[],
	otherActionKey: string,
): string {
	const currentIndex = presets.findIndex((preset) => same(preset, current));
	for (let step = 1; step <= presets.length; step += 1) {
		const candidate = presets[(currentIndex + step + presets.length) % presets.length];
		if (!same(candidate, otherActionKey) && !same(candidate, current)) {
			return candidate;
		}
	}
	return current;
}

/** "CommandOrControl+Alt+R" -> "Ctrl+Alt+R" (or ⌘ on macOS) for display. */
export function formatHotkeyLabel(accelerator: string, isMac: boolean): string {
	return accelerator
		.replace(/CommandOrControl|CmdOrCtrl/gi, isMac ? "Cmd" : "Ctrl")
		.replace(/\+/g, " + ");
}
