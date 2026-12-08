import {
	EyeIcon,
	EyeSlashIcon,
	FolderOpenIcon,
	KeyboardIcon,
	MonitorIcon,
	PauseIcon,
	RecordIcon,
	TranslateIcon,
	VideoCameraIcon,
	ArrowClockwiseIcon,
	SunIcon,
	MoonIcon,
	DesktopIcon,
} from "@phosphor-icons/react";
import type { ReactElement } from "react";
import { useI18n } from "@/contexts/I18nContext";
import { useScopedT } from "@/contexts/I18nContext";
import { useTheme } from "@/contexts/ThemeContext";
import type { AppLocale } from "@/i18n/config";
import { SUPPORTED_LOCALES } from "@/i18n/config";
import styles from "../LaunchWindow.module.css";
import { useMultiDisplayRecording } from "../hooks/useMultiDisplayRecording";
import { useRecordingHotkeys } from "../hooks/useRecordingHotkeys";
import {
	formatHotkeyLabel,
	nextHotkeyPreset,
	PAUSE_RESUME_PRESETS,
	TOGGLE_RECORDING_PRESETS,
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
	const {
		state: multiDisplay,
		setEnabled: setMultiDisplayEnabled,
		setFollowCamera,
	} = useMultiDisplayRecording();
	const isMac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform);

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
			{multiDisplay?.supported && multiDisplay.monitorCount > 1 && (
				<>
					<div className={styles.ddLabel} style={{ marginTop: 4 }}>
						{t("recording.monitors", "Monitors")}
					</div>
					<DropdownItem
						icon={<MonitorIcon size={16} />}
						selected={multiDisplay.enabled}
						onClick={() => {
							void setMultiDisplayEnabled(!multiDisplay.enabled);
						}}
					>
						{multiDisplay.enabled
							? t("recording.allMonitorsOn", "Record all monitors: on")
							: t("recording.allMonitorsOff", "Record all monitors: off")}
					</DropdownItem>
					<div
						style={{
							padding: "2px 12px 0",
							fontSize: 10,
							color: "var(--launch-text-muted)",
						}}
					>
						{multiDisplay.enabled && multiDisplay.followCamera
							? t(
									"recording.singleMonitorHint",
									"Next recording: one monitor at a time, switching with your cursor. No zoom.",
								)
							: t(
									"recording.allMonitorsHint",
									"Applies to the next screen recording. Both monitors side by side in one wide video.",
								)}
					</div>
					{multiDisplay.enabled && (
						<DropdownItem
							icon={<MonitorIcon size={16} />}
							selected={multiDisplay.followCamera}
							onClick={() => {
								void setFollowCamera(!multiDisplay.followCamera);
							}}
						>
							{multiDisplay.followCamera
								? t("recording.followCameraOn", "One monitor at a time: on")
								: t("recording.followCameraOff", "One monitor at a time: off")}
						</DropdownItem>
					)}
				</>
			)}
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
								onClick={() => {
									void updateHotkeys({
										...hotkeys,
										toggleRecording: nextHotkeyPreset(
											hotkeys.toggleRecording,
											TOGGLE_RECORDING_PRESETS,
											hotkeys.pauseResume,
										),
									});
								}}
								trailing={
									<span className="ml-auto pl-3 text-[11px] opacity-70">
										{formatHotkeyLabel(hotkeys.toggleRecording, isMac)}
										{failedHotkeys.includes("toggle-recording") ? " !" : ""}
									</span>
								}
							>
								{t("recording.hotkeyToggle", "Start / stop")}
							</DropdownItem>
							<DropdownItem
								icon={<PauseIcon size={16} />}
								onClick={() => {
									void updateHotkeys({
										...hotkeys,
										pauseResume: nextHotkeyPreset(
											hotkeys.pauseResume,
											PAUSE_RESUME_PRESETS,
											hotkeys.toggleRecording,
										),
									});
								}}
								trailing={
									<span className="ml-auto pl-3 text-[11px] opacity-70">
										{formatHotkeyLabel(hotkeys.pauseResume, isMac)}
										{failedHotkeys.includes("pause-resume") ? " !" : ""}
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
								{failedHotkeys.length > 0
									? t(
											"recording.hotkeyConflict",
											"! This key is used by another app. Click to pick another.",
										)
									: t("recording.hotkeyHint", "Click a row to change its key.")}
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
