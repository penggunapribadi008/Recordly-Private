import { describe, expect, it } from "vitest";
import { isValidAccelerator } from "../../../electron/recordingHotkeys";
import {
	acceleratorFromKeyEvent,
	formatHotkeyLabel,
	nextHotkeyPreset,
	PAUSE_RESUME_PRESETS,
	TOGGLE_RECORDING_PRESETS,
} from "./recordingHotkeyPresets";

describe("nextHotkeyPreset", () => {
	it("cycles through the presets and wraps around", () => {
		expect(nextHotkeyPreset("Alt+Shift+R", TOGGLE_RECORDING_PRESETS, "Alt+Shift+P")).toBe(
			"CommandOrControl+Alt+R",
		);
		const last = TOGGLE_RECORDING_PRESETS[TOGGLE_RECORDING_PRESETS.length - 1];
		expect(nextHotkeyPreset(last, TOGGLE_RECORDING_PRESETS, "Alt+Shift+P")).toBe("Alt+Shift+R");
	});

	it("skips the key already used by the other action", () => {
		// F9 is a toggle preset and also a pause preset; pause must not land on it.
		expect(nextHotkeyPreset("F10", PAUSE_RESUME_PRESETS, "F9")).toBe("Alt+Shift+P");
	});

	it("starts from the first preset when the current key is custom", () => {
		expect(nextHotkeyPreset("Ctrl+Shift+Q", TOGGLE_RECORDING_PRESETS, "Alt+Shift+P")).toBe(
			"Alt+Shift+R",
		);
	});
});

describe("formatHotkeyLabel", () => {
	it("makes accelerators readable", () => {
		expect(formatHotkeyLabel("CommandOrControl+Alt+R", false)).toBe("Ctrl + Alt + R");
		expect(formatHotkeyLabel("CommandOrControl+Alt+R", true)).toBe("Cmd + Alt + R");
		expect(formatHotkeyLabel("F9", false)).toBe("F9");
	});
});

describe("acceleratorFromKeyEvent", () => {
	const press = (
		code: string,
		mods: Partial<Record<"ctrlKey" | "altKey" | "shiftKey" | "metaKey", boolean>> = {},
	) => ({
		code,
		ctrlKey: false,
		altKey: false,
		shiftKey: false,
		metaKey: false,
		...mods,
	});

	it("builds accelerators from modifier + key", () => {
		expect(
			acceleratorFromKeyEvent(press("KeyK", { ctrlKey: true, shiftKey: true }), false),
		).toBe("CommandOrControl+Shift+K");
		expect(acceleratorFromKeyEvent(press("Digit7", { altKey: true }), false)).toBe("Alt+7");
		expect(acceleratorFromKeyEvent(press("ArrowUp", { ctrlKey: true }), false)).toBe(
			"CommandOrControl+Up",
		);
	});

	it("uses Cmd as CommandOrControl on macOS and keeps Ctrl separate", () => {
		expect(acceleratorFromKeyEvent(press("KeyK", { metaKey: true }), true)).toBe(
			"CommandOrControl+K",
		);
		expect(acceleratorFromKeyEvent(press("KeyK", { metaKey: true, ctrlKey: true }), true)).toBe(
			"CommandOrControl+Control+K",
		);
	});

	it("allows F-keys alone but not a plain letter", () => {
		expect(acceleratorFromKeyEvent(press("F9"), false)).toBe("F9");
		expect(acceleratorFromKeyEvent(press("KeyK"), false)).toBeNull();
	});

	it("ignores modifier-only and unsupported keys", () => {
		expect(acceleratorFromKeyEvent(press("ControlLeft", { ctrlKey: true }), false)).toBeNull();
		expect(acceleratorFromKeyEvent(press("Numpad1", { ctrlKey: true }), false)).toBeNull();
	});

	it("produces accelerators the main process accepts", () => {
		for (const code of ["KeyR", "Digit0", "F12", "Space", "ArrowLeft", "Minus", "Backslash"]) {
			const accelerator = acceleratorFromKeyEvent(
				press(code, { ctrlKey: true, altKey: true }),
				false,
			);
			expect(isValidAccelerator(accelerator)).toBe(true);
		}
	});
});
