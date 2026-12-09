import { MonitorIcon } from "@phosphor-icons/react";
import { useCallback, useMemo, type ReactNode, useState } from "react";
import { useScopedT } from "@/contexts/I18nContext";
import { cn } from "@/lib/utils";
import { useMultiDisplayRecording } from "../hooks/useMultiDisplayRecording";
import { SourceSelector } from "../SourceSelector";
import { useLaunchPopoverCoordinator } from "./LaunchPopoverCoordinator";
import {
	mapRawSource,
	isScreenSource,
	isWindowSource,
	type DesktopSource,
} from "./launchPopoverTypes";

const POPOVER_ID = "sources";

export function SourcePopover({
	trigger,
	selectedSource,
	onSourceSelect,
	onOpen,
}: {
	trigger: ReactNode;
	selectedSource: string;
	onSourceSelect: (source: DesktopSource) => Promise<void> | void;
	onOpen?: () => void;
}) {
	const { isOpen, requestOpen, requestClose } = useLaunchPopoverCoordinator();
	const [sources, setSources] = useState<DesktopSource[]>([]);
	const [loading, setLoading] = useState(false);
	const open = isOpen(POPOVER_ID);
	const t = useScopedT("launch");
	const { state: multiDisplay, setEnabled: setMultiDisplayEnabled } = useMultiDisplayRecording();

	const fetchSources = useCallback(async () => {
		if (!window.electronAPI) return;
		setLoading(true);
		try {
			const rawSources = await window.electronAPI.getSources({
				types: ["screen", "window"],
				thumbnailSize: { width: 160, height: 90 },
				fetchWindowIcons: true,
			});
			setSources(rawSources.map((s) => mapRawSource(s as DesktopSource)));
		} catch (error) {
			console.error("Failed to fetch sources:", error);
		} finally {
			setLoading(false);
		}
	}, []);

	const screenSources = useMemo(() => sources.filter(isScreenSource), [sources]);
	const windowSources = useMemo(() => sources.filter(isWindowSource), [sources]);

	// "Record all monitors" (Windows, 2+ monitors) sits at the very top of the screen list.
	const allMonitorsToggle =
		multiDisplay?.supported && multiDisplay.monitorCount > 1 ? (
			<button
				type="button"
				className={cn(
					"source-selector-item group min-h-[46px] w-full rounded-[11px] px-3 py-2.5 text-left font-medium flex items-center justify-start gap-3 mb-1",
					multiDisplay.enabled && "source-selector-item-selected",
				)}
				onClick={() => {
					void setMultiDisplayEnabled(!multiDisplay.enabled);
				}}
			>
				<div className="source-selector-thumb-fallback w-12 h-8 rounded-[8px] flex items-center justify-center flex-shrink-0">
					<MonitorIcon className="w-5 h-5 source-selector-muted" />
				</div>
				<div className="flex-1 min-w-0 flex flex-col items-start text-left">
					<div className="text-sm font-medium source-selector-text w-full">
						{multiDisplay.enabled
							? t("recording.allMonitorsOn", "Record all monitors: on")
							: t("recording.allMonitorsOff", "Record all monitors: off")}
					</div>
					<div className="text-xs source-selector-subtle w-full">
						{t(
							"recording.allMonitorsHint",
							"Applies to the next screen recording. Joined into one wide video.",
						)}
					</div>
				</div>
			</button>
		) : null;

	return (
		<SourceSelector
			header={allMonitorsToggle}
			screenSources={screenSources}
			windowSources={windowSources}
			selectedSource={selectedSource}
			loading={loading}
			onSourceSelect={async (source) => {
				try {
					await onSourceSelect(source);
					requestClose(POPOVER_ID);
				} catch (error) {
					console.error("Failed to select source:", error);
				}
			}}
			onFetchSources={fetchSources}
			open={open}
			onOpenChange={(nextOpen) => {
				if (!nextOpen) {
					requestClose(POPOVER_ID);
					return;
				}
				onOpen?.();
				requestOpen(POPOVER_ID);
			}}
		>
			{trigger}
		</SourceSelector>
	);
}
