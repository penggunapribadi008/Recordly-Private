import {
	EyeIcon,
	EyeSlashIcon,
	FolderOpenIcon,
	KeyboardIcon,
	PauseIcon,
	RecordIcon,
	TranslateIcon,
	VideoCameraIcon,
	ArrowClockwiseIcon,
	SunIcon,
	MoonIcon,
	DesktopIcon,
} from "@phosphor-icons/react";
import { type ReactElement, useEffect, useState } from "react";
import { useI18n } from "@/contexts/I18nContext";
import { useScopedT } from "@/contexts/I18nContext";
import { useTheme } from "@/contexts/ThemeContext";
import type { AppLocale } from "@/i18n/config";
import { SUPPORTED_LOCALES } from "@/i18n/config";
import styles from "../LaunchWindow.module.css";
import { useRecordingHotkeys } from "../hooks/useRecordingHotkeys";
import {
	acceleratorFromKeyEvent,
	DEFAULT_PAUSE_RESUME_HOTKEY,
	DEFAULT_TOGGLE_RECORDING_HOTKEY,
	formatHotkeyLabel,
} from "../recordingHotkeyPresets";
import { useLaunchPopoverCoordinator } from "./LaunchPopoverCoordinator";
import { DropdownItem, HudPopover } from "./PopoverScaffold";

const POPOVER_ID = "more";

const LOCALE_LABELS: Record<string, string> = {
	en: "English",
	es: "Español",
	fr: "Français",
	it: "Italiano",
	nl: "Nederlands",
	ko: "한국어",
	"pt-BR": "Português",
	"zh-CN": "簡體中文",
	"zh-TW": "繁體中文",
};

export function MorePopover({
	trigger,
	supportsHudCaptureProtection,
	hideHudFromCapture,
	onToggleHudCaptureProtection,
	onChooseRecordingsDirectory,
	onOpenVideoFile,
	onOpenProjectBrowser,
	showDevUpdatePreview,
	onPreviewUpdateUi,
	appVersion,
}: {
	trigger: ReactElement;
	supportsHudCaptureProtection: boolean;
	hideHudFromCapture: boolean;
	onToggleHudCaptureProtection: () => void;
	onChooseRecordingsDirectory: () => void;
	onOpenVideoFile: () => void;
	onOpenProjectBrowser: () => void;
	showDevUpdatePreview: boolean;
	onPreviewUpdateUi: () => void;
	appVersion: string | null;
}) {
	const t = useScopedT("launch");
	const { locale, setLocale } = useI18n();
	const { preference, setPreference } = useTheme();
	const { isOpen, requestOpen, requestClose } = useLaunchPopoverCoordinator();
	const open = isOpen(POPOVER_ID);
	const { hotkeys, failed: failedHotkeys, update: updateHotkeys } = useRecordingHotkeys();
	const isMac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform);
	// Which hotkey row is waiting for a new key press ("toggle" or "pause").
	const [capturing, setCapturing] = useState<"toggle" | "pause" | null>(null);
	const [captureNotice, setCaptureNotice] = useState<string | null>(null);

	// Closing the menu cancels a pending capture.
	useEffect(() => {
		if (!open) setCapturing(null);
	}, [open]);

	useEffect(() => {
		if (!capturing || !hotkeys) return;
		setCaptureNotice(null);
		// The old global shortcuts must not fire while the new keys are pressed.
		void window.electronAPI?.setRecordingHotkeysSuspended?.(true);

		const field = capturing === "toggle" ? "toggleRecording" : "pauseResume";
		const otherKey = capturing === "toggle" ? hotkeys.pauseResume : hotkeys.toggleRecording;

		const onKeyDown = (event: KeyboardEvent) => {
			event.preventDefault();
			event.stopPropagation();
			if (event.repeat) return;
			if (event.key === "Escape") {
				setCapturing(null);
				return;
			}
			const modifierOnly = ["Control", "Alt", "Shift", "Meta", "AltGraph"].includes(
				event.key,
			);
			if (modifierOnly) return;

			const next =
				event.key === "Backspace" || event.key === "Delete"
					? capturing === "toggle"
						? DEFAULT_TOGGLE_RECORDING_HOTKEY
						: DEFAULT_PAUSE_RESUME_HOTKEY
					: acceleratorFromKeyEvent(event, isMac);
			if (!next) {
				setCaptureNotice(
					t(
						"recording.hotkeyNeedsModifier",
						"Use Ctrl, Alt or Shift with a key (F-keys work alone).",
					),
				);
				return;
			}
			if (next.toLowerCase() === otherKey.toLowerCase()) {
				setCaptureNotice(
					t("recording.hotkeyTaken", "That key is already used by the other action."),
				);
				return;
			}
			setCapturing(null);
			void updateHotkeys({ ...hotkeys, [field]: next });
		};

		window.addEventListener("keydown", onKeyDown, true);
		return () => {
			window.removeEventListener("keydown", onKeyDown, true);
			void window.electronAPI?.setRecordingHotkeysSuspended?.(false);
		};
	}, [capturing, hotkeys, isMac, t, updateHotkeys]);

	return (
		<HudPopover
			open={open}
			onOpenChange={(nextOpen) => {
				if (!nextOpen) {
					requestClose(POPOVER_ID);
					return;
				}
				requestOpen(POPOVER_ID);
			}}
			trigger={trigger}
			align="end"
		>
			{supportsHudCaptureProtection && (
				<DropdownItem
					icon={hideHudFromCapture ? <EyeSlashIcon size={16} /> : <EyeIcon size={16} />}
					selected={hideHudFromCapture}
					onClick={onToggleHudCaptureProtection}
				>
					{hideHudFromCapture
						? t("recording.hideHudFromVideo")
						: t("recording.showHudInVideo")}
				</DropdownItem>
			)}
			<DropdownItem
				icon={<FolderOpenIcon size={16} />}
				onClick={() => {
					requestClose(POPOVER_ID);
					onChooseRecordingsDirectory();
				}}
			>
				{t("recording.recordingsFolder")}
			</DropdownItem>
			<DropdownItem
				icon={<VideoCameraIcon size={16} />}
				onClick={() => {
					requestClose(POPOVER_ID);
					onOpenVideoFile();
				}}
			>
				{t("recording.openVideoFile")}
			</DropdownItem>
			<DropdownItem
				icon={<FolderOpenIcon size={16} />}
				onClick={() => {
					requestClose(POPOVER_ID);
					onOpenProjectBrowser();
				}}
			>
				{t("recording.openProject")}
			</DropdownItem>
			{showDevUpdatePreview ? (
				<DropdownItem
					icon={<ArrowClockwiseIcon size={16} />}
					onClick={() => {
						requestClose(POPOVER_ID);
						onPreviewUpdateUi();
					}}
				>
					{t("recording.previewUpdateUi", "Preview Update UI")}
				</DropdownItem>
			) : null}
			{hotkeys && (
				<>
					<div className={styles.ddLabel} style={{ marginTop: 4 }}>
						{t("recording.hotkeys", "Hotkeys")}
					</div>
					<DropdownItem
						icon={<KeyboardIcon size={16} />}
						selected={hotkeys.enabled}
						onClick={() => {
							void updateHotkeys({ ...hotkeys, enabled: !hotkeys.enabled });
						}}
					>
						{hotkeys.enabled
							? t("recording.hotkeysOn", "Global hotkeys: on")
							: t("recording.hotkeysOff", "Global hotkeys: off")}
					</DropdownItem>
					{hotkeys.enabled && (
						<>
							<DropdownItem
								icon={<RecordIcon size={16} />}
								selected={capturing === "toggle"}
								onClick={() =>
									setCapturing(capturing === "toggle" ? null : "toggle")
								}
								trailing={
									<span className="ml-auto pl-3 text-[11px] opacity-70">
										{capturing === "toggle"
											? t("recording.hotkeyPress", "Press keys...")
											: `${formatHotkeyLabel(hotkeys.toggleRecording, isMac)}${
													failedHotkeys.includes("toggle-recording")
														? " !"
														: ""
												}`}
									</span>
								}
							>
								{t("recording.hotkeyToggle", "Start / stop")}
							</DropdownItem>
							<DropdownItem
								icon={<PauseIcon size={16} />}
								selected={capturing === "pause"}
								onClick={() => setCapturing(capturing === "pause" ? null : "pause")}
								trailing={
									<span className="ml-auto pl-3 text-[11px] opacity-70">
										{capturing === "pause"
											? t("recording.hotkeyPress", "Press keys...")
											: `${formatHotkeyLabel(hotkeys.pauseResume, isMac)}${
													failedHotkeys.includes("pause-resume")
														? " !"
														: ""
												}`}
									</span>
								}
							>
								{t("recording.hotkeyPause", "Pause / resume")}
							</DropdownItem>
							<div
								style={{
									padding: "2px 12px 0",
									fontSize: 10,
									color: "var(--launch-text-muted)",
								}}
							>
								{captureNotice && capturing
									? captureNotice
									: capturing
										? t(
												"recording.hotkeyCaptureHint",
												"Press the new keys. Esc cancels, Backspace resets.",
											)
										: failedHotkeys.length > 0
											? t(
													"recording.hotkeyConflict",
													"! This key is used by another app. Click to pick another.",
												)
											: t(
													"recording.hotkeyHint",
													"Click a row, then press the keys you want.",
												)}
							</div>
						</>
					)}
				</>
			)}
			<div className={styles.ddLabel} style={{ marginTop: 4 }}>
				{t("recording.appearance", "Appearance")}
			</div>
			<DropdownItem
				icon={<SunIcon size={16} />}
				selected={preference === "light"}
				onClick={() => {
					setPreference("light");
					requestClose(POPOVER_ID);
				}}
			>
				{t("common.light", "Light")}
			</DropdownItem>
			<DropdownItem
				icon={<MoonIcon size={16} />}
				selected={preference === "dark"}
				onClick={() => {
					setPreference("dark");
					requestClose(POPOVER_ID);
				}}
			>
				{t("common.dark", "Dark")}
			</DropdownItem>
			<DropdownItem
				icon={<DesktopIcon size={16} />}
				selected={preference === "system"}
				onClick={() => {
					setPreference("system");
					requestClose(POPOVER_ID);
				}}
			>
				{t("common.system", "System")}
			</DropdownItem>
			<div className={styles.ddLabel} style={{ marginTop: 4 }}>
				{t("recording.language")}
			</div>
			{SUPPORTED_LOCALES.map((code) => (
				<DropdownItem
					key={code}
					icon={<TranslateIcon size={16} />}
					selected={locale === code}
					onClick={() => {
						setLocale(code as AppLocale);
						requestClose(POPOVER_ID);
					}}
				>
					{LOCALE_LABELS[code] ?? code}
				</DropdownItem>
			))}
			{appVersion && (
				<div
					style={{
						marginTop: 8,
						padding: "4px 12px",
						fontSize: 11,
						color: "var(--launch-text-muted)",
						textAlign: "center",
						userSelect: "text",
					}}
				>
					v{appVersion}
				</div>
			)}
		</HudPopover>
	);
}
