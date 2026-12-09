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

export const DEFAULT_TOGGLE_RECORDING_HOTKEY = "Alt+Shift+R";
export const DEFAULT_PAUSE_RESUME_HOTKEY = "Alt+Shift+P";

const CODE_TO_KEY: Record<string, string> = {
	Space: "Space",
	Enter: "Enter",
	Tab: "Tab",
	Backspace: "Backspace",
	Delete: "Delete",
	Insert: "Insert",
	Home: "Home",
	End: "End",
	PageUp: "PageUp",
	PageDown: "PageDown",
	ArrowUp: "Up",
	ArrowDown: "Down",
	ArrowLeft: "Left",
	ArrowRight: "Right",
	Minus: "-",
	Equal: "=",
	BracketLeft: "[",
	BracketRight: "]",
	Backslash: "\\",
	Semicolon: ";",
	Quote: "'",
	Comma: ",",
	Period: ".",
	Slash: "/",
	Backquote: "`",
};

export type HotkeyKeyEvent = {
	code: string;
	ctrlKey: boolean;
	altKey: boolean;
	shiftKey: boolean;
	metaKey: boolean;
};

/**
 * Turns a key press into an Electron accelerator ("CommandOrControl+Shift+K"), or null when the
 * press is not a usable shortcut yet (only modifiers held, unsupported key, or a plain letter
 * with no modifier, which would hijack typing system-wide). F-keys are fine on their own.
 */
export function acceleratorFromKeyEvent(event: HotkeyKeyEvent, isMac: boolean): string | null {
	let key: string | null = null;
	const letter = /^Key([A-Z])$/.exec(event.code);
	const digit = /^Digit(\d)$/.exec(event.code);
	const fKey = /^F([1-9]|1\d|2[0-4])$/.exec(event.code);
	if (letter) key = letter[1];
	else if (digit) key = digit[1];
	else if (fKey) key = `F${fKey[1]}`;
	else key = CODE_TO_KEY[event.code] ?? null;
	if (!key) return null;

	const modifiers: string[] = [];
	if (isMac ? event.metaKey : event.ctrlKey) modifiers.push("CommandOrControl");
	if (isMac && event.ctrlKey) modifiers.push("Control");
	if (event.altKey) modifiers.push("Alt");
	if (event.shiftKey) modifiers.push("Shift");
	if (!isMac && event.metaKey) modifiers.push("Super");

	if (modifiers.length === 0 && !fKey) return null;
	return [...modifiers, key].join("+");
}
