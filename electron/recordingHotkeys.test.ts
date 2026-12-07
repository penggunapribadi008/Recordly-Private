import { describe, expect, it } from "vitest";
import {
	DEFAULT_RECORDING_HOTKEYS,
	isValidAccelerator,
	sanitizeRecordingHotkeys,
} from "./recordingHotkeys";

describe("isValidAccelerator", () => {
	it("accepts modifier combos and bare function keys", () => {
		expect(isValidAccelerator("Alt+Shift+R")).toBe(true);
		expect(isValidAccelerator("CommandOrControl+Shift+F9")).toBe(true);
		expect(isValidAccelerator("F10")).toBe(true);
		expect(isValidAccelerator("Ctrl+Alt+Space")).toBe(true);
	});

	it("rejects plain letters, modifier-only and malformed values", () => {
		expect(isValidAccelerator("R")).toBe(false);
		expect(isValidAccelerator("Ctrl+Shift")).toBe(false);
		expect(isValidAccelerator("Ctrl+A+B")).toBe(false);
		expect(isValidAccelerator("Ctrl++R")).toBe(false);
		expect(isValidAccelerator("")).toBe(false);
		expect(isValidAccelerator(42)).toBe(false);
	});
});

describe("sanitizeRecordingHotkeys", () => {
	it("falls back to defaults for missing or invalid input", () => {
		expect(sanitizeRecordingHotkeys(null)).toEqual(DEFAULT_RECORDING_HOTKEYS);
		expect(sanitizeRecordingHotkeys({ toggleRecording: "R" })).toEqual(
			DEFAULT_RECORDING_HOTKEYS,
		);
	});

	it("keeps valid custom keys and the enabled flag", () => {
		expect(
			sanitizeRecordingHotkeys({
				enabled: false,
				toggleRecording: "Ctrl+Shift+F9",
				pauseResume: "Ctrl+Shift+F10",
			}),
		).toEqual({ enabled: false, toggleRecording: "Ctrl+Shift+F9", pauseResume: "Ctrl+Shift+F10" });
	});

	it("never lets both actions share one key", () => {
		const result = sanitizeRecordingHotkeys({
			toggleRecording: "Alt+Shift+P",
			pauseResume: "alt+shift+p",
		});
		expect(result.toggleRecording.toLowerCase()).not.toBe(result.pauseResume.toLowerCase());
	});
});
