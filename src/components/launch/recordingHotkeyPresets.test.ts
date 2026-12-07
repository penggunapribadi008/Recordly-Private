import { describe, expect, it } from "vitest";
import {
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
