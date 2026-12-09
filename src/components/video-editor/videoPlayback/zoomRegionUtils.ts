import type { ZoomFocus, ZoomRegion } from "../types";
import { ZOOM_DEPTH_SCALES } from "../types";
import {
	TRANSITION_WINDOW_MS,
	ZOOM_IN_TRANSITION_WINDOW_MS,
	ZOOM_OUT_EARLY_START_MS,
} from "./constants";
import { clampFocusToScale } from "./focusUtils";
import { clamp01, easeOutZoom } from "./mathUtils";
import {
	computeMonitorFollowCamera,
	getMonitorFollowGlides,
	type MonitorFollowGeometry,
} from "./monitorFollowCamera";

const CHAINED_ZOOM_PAN_GAP_MS = 1350;
const CONNECTED_ZOOM_PAN_DURATION_MS = 1000;
const ZOOM_IN_OVERLAP_MS = 1000;
const ZOOM_ANIMATION_LEAD_MS = 200;

type DominantRegionOptions = {
	/** Output frame/video geometry; lets the multi-monitor camera fill the frame exactly. */
	monitorGeometry?: MonitorFollowGeometry;
	connectZooms?: boolean;
	zoomInDurationMs?: number;
	zoomOutDurationMs?: number;
};

type ConnectedRegionPair = {
	currentRegion: ZoomRegion;
	nextRegion: ZoomRegion;
	transitionStart: number;
	transitionEnd: number;
};

type ConnectedPanTransition = {
	progress: number;
	startFocus: ZoomFocus;
	endFocus: ZoomFocus;
	startScale: number;
	endScale: number;
};

export function computeRegionStrength(
	region: ZoomRegion,
	timeMs: number,
	options: Pick<DominantRegionOptions, "zoomInDurationMs" | "zoomOutDurationMs"> = {},
) {
	const zoomInDurationMs = Math.max(1, options.zoomInDurationMs ?? ZOOM_IN_TRANSITION_WINDOW_MS);
	const zoomOutDurationMs = Math.max(1, options.zoomOutDurationMs ?? TRANSITION_WINDOW_MS);
	const adjustedTimeMs = timeMs - ZOOM_ANIMATION_LEAD_MS;
	const leadInStart = region.startMs + ZOOM_IN_OVERLAP_MS - ZOOM_IN_TRANSITION_WINDOW_MS;
	let zoomOutStart = region.endMs - ZOOM_OUT_EARLY_START_MS;
	let zoomInEnd = leadInStart + zoomInDurationMs;

	if (zoomInEnd > zoomOutStart) {
		const midpoint = (zoomInEnd + zoomOutStart) / 2;
		zoomInEnd = midpoint;
		zoomOutStart = midpoint;
	}

	const leadOutEnd = zoomOutStart + zoomOutDurationMs;

	if (adjustedTimeMs < leadInStart || adjustedTimeMs > leadOutEnd) {
		return 0;
	}

	if (adjustedTimeMs < zoomInEnd) {
		const progress = (adjustedTimeMs - leadInStart) / zoomInDurationMs;
		return easeOutZoom(progress);
	}

	if (adjustedTimeMs <= zoomOutStart) {
		return 1;
	}

	const progress = clamp01((adjustedTimeMs - zoomOutStart) / zoomOutDurationMs);
	return 1 - easeOutZoom(progress);
}

function getResolvedFocus(region: ZoomRegion, zoomScale: number): ZoomFocus {
	return clampFocusToScale(region.focus, zoomScale);
}

function getConnectedRegionPairs(regions: ZoomRegion[]) {
	const sortedRegions = [...regions].sort((a, b) => a.startMs - b.startMs);
	const pairs: ConnectedRegionPair[] = [];

	for (let index = 0; index < sortedRegions.length - 1; index += 1) {
		const currentRegion = sortedRegions[index];
		const nextRegion = sortedRegions[index + 1];
		const gapMs = nextRegion.startMs - currentRegion.endMs;

		if (gapMs > CHAINED_ZOOM_PAN_GAP_MS) {
			continue;
		}

		pairs.push({
			currentRegion,
			nextRegion,
			transitionStart: currentRegion.endMs + ZOOM_ANIMATION_LEAD_MS,
			transitionEnd:
				currentRegion.endMs + ZOOM_ANIMATION_LEAD_MS + CONNECTED_ZOOM_PAN_DURATION_MS,
		});
	}

	return pairs;
}

function getActiveRegion(
	regions: ZoomRegion[],
	timeMs: number,
	connectedPairs: ConnectedRegionPair[],
	options: DominantRegionOptions,
) {
	const activeRegions = regions
		.map((region) => {
			const outgoingPair = connectedPairs.find((pair) => pair.currentRegion.id === region.id);
			if (outgoingPair) {
				if (timeMs >= outgoingPair.transitionStart) {
					return { region, strength: 0 };
				}

				const zoomOutStart =
					outgoingPair.currentRegion.endMs -
					ZOOM_OUT_EARLY_START_MS +
					ZOOM_ANIMATION_LEAD_MS;
				if (timeMs >= zoomOutStart) {
					return { region, strength: 1 };
				}
			}

			const incomingPair = connectedPairs.find((pair) => pair.nextRegion.id === region.id);
			if (incomingPair) {
				if (timeMs < incomingPair.transitionStart) {
					return { region, strength: 0 };
				}

				const nextRegionZoomOutStart =
					incomingPair.nextRegion.endMs -
					ZOOM_OUT_EARLY_START_MS +
					ZOOM_ANIMATION_LEAD_MS;
				if (timeMs < nextRegionZoomOutStart) {
					return { region, strength: 1 };
				}
			}

			return { region, strength: computeRegionStrength(region, timeMs, options) };
		})
		.filter((entry) => entry.strength > 0)
		.sort((left, right) => {
			if (right.strength !== left.strength) {
				return right.strength - left.strength;
			}

			return right.region.startMs - left.region.startMs;
		});

	if (activeRegions.length === 0) {
		return null;
	}

	const activeRegion = activeRegions[0].region;
	const activeScale = ZOOM_DEPTH_SCALES[activeRegion.depth];

	return {
		region: {
			...activeRegion,
			focus: getResolvedFocus(activeRegion, activeScale),
		},
		strength: activeRegions[0].strength,
		blendedScale: null,
	};
}

function getConnectedRegionHold(timeMs: number, connectedPairs: ConnectedRegionPair[]) {
	for (const pair of connectedPairs) {
		if (timeMs >= pair.transitionEnd && timeMs < pair.nextRegion.startMs) {
			const nextScale = ZOOM_DEPTH_SCALES[pair.nextRegion.depth];
			return {
				region: {
					...pair.nextRegion,
					focus: getResolvedFocus(pair.nextRegion, nextScale),
				},
				strength: 1,
				blendedScale: null,
			};
		}
	}

	return null;
}

/**
 * Multi-monitor recordings: the monitor camera is the BASE view; ordinary zoom regions (the
 * app's own cursor auto-zoom, manual zooms) run on top of it exactly like on a single monitor.
 * Their depth is relative to the monitor view (1.5x = 1.5x closer than the monitor fills the
 * frame). Callers feed `monitorLayer` to `resolveMonitorLayerTarget` after the usual cursor
 * follow, so the focus stays inside the monitor window.
 */
/** Zoom animation lengths used for cursor zooms on top of the monitor camera (snappier). */
const MONITOR_LAYER_ZOOM_IN_MS = 900;
const MONITOR_LAYER_ZOOM_OUT_MS = 700;
/** The zoom must be fully out this long before the camera starts gliding to another monitor. */
const MONITOR_GLIDE_CLEARANCE_BEFORE_MS = 350;
const MONITOR_GLIDE_CLEARANCE_AFTER_MS = 150;
/** Pieces of a zoom that is cut by a glide are dropped when shorter than this. */
const MIN_ZOOM_PIECE_MS = 1200;

/**
 * Cursor zooms never run while the camera glides to another monitor: a zoom that would overlap
 * the glide is cut so it is fully zoomed out before the glide starts, and the part after the glide
 * starts again once the camera has arrived.
 */
function trimZoomsAroundMonitorGlides(
	overlays: ZoomRegion[],
	glides: Array<{ startMs: number; endMs: number }>,
	zoomOutDurationMs: number,
): ZoomRegion[] {
	const forbidden = glides
		.filter((glide) => Number.isFinite(glide.startMs) && Number.isFinite(glide.endMs))
		.map((glide) => ({
			start: glide.startMs - MONITOR_GLIDE_CLEARANCE_BEFORE_MS,
			end: glide.endMs + MONITOR_GLIDE_CLEARANCE_AFTER_MS,
		}));
	if (forbidden.length === 0) return overlays;

	// First/last moment a region has any strength (see computeRegionStrength).
	const firstMs = (region: ZoomRegion) =>
		region.startMs + ZOOM_IN_OVERLAP_MS - ZOOM_IN_TRANSITION_WINDOW_MS + ZOOM_ANIMATION_LEAD_MS;
	const lastMs = (region: ZoomRegion) =>
		region.endMs - ZOOM_OUT_EARLY_START_MS + zoomOutDurationMs + ZOOM_ANIMATION_LEAD_MS;

	let pieces = overlays;
	for (const window of forbidden) {
		const next: ZoomRegion[] = [];
		for (const piece of pieces) {
			if (lastMs(piece) <= window.start || firstMs(piece) >= window.end) {
				next.push(piece);
				continue;
			}
			const leftEnd =
				window.start - zoomOutDurationMs + ZOOM_OUT_EARLY_START_MS - ZOOM_ANIMATION_LEAD_MS;
			if (leftEnd - piece.startMs >= MIN_ZOOM_PIECE_MS) {
				next.push({ ...piece, endMs: leftEnd });
			}
			const rightStart =
				window.end -
				ZOOM_IN_OVERLAP_MS +
				ZOOM_IN_TRANSITION_WINDOW_MS -
				ZOOM_ANIMATION_LEAD_MS;
			if (piece.endMs - rightStart >= MIN_ZOOM_PIECE_MS) {
				next.push({ ...piece, startMs: rightStart });
			}
		}
		pieces = next;
	}
	return pieces;
}

export type MonitorLayer = {
	/** Center of the monitor window (0..1 of the wide video). */
	focus: ZoomFocus;
	/** How many monitors wide the video is, i.e. the scale at which one monitor fills the frame. */
	scale: number;
};

type DominantRegionResult = {
	region: ZoomRegion | null;
	strength: number;
	blendedScale: number | null;
	transition: ConnectedPanTransition | null;
	/** Set when an ordinary zoom is layered on the monitor camera. */
	monitorLayer?: MonitorLayer;
	/** True while the camera glides between monitors; the window mask follows that path exactly. */
	monitorGliding?: boolean;
};

/**
 * Final camera target when a zoom is layered on the monitor camera. `zoomScale` must already be
 * the TOTAL scale (monitor scale x relative depth) and `regionFocus` the focus after cursor follow.
 */
export function resolveMonitorLayerTarget(
	layer: MonitorLayer,
	zoomScale: number,
	regionFocus: ZoomFocus,
	strength: number,
	/** Cursor-follow state: told where the camera really is so it does not run off the window. */
	cursorState?: {
		focusX: number;
		focusY: number;
		frozenFocusX: number;
		frozenFocusY: number;
	},
): { scale: number; focus: ZoomFocus; progress: number } {
	const mix = clamp01(strength);
	const halfWindow = 1 / (2 * layer.scale);
	const halfView = 1 / (2 * Math.max(zoomScale, layer.scale));
	const limit = Math.max(0, halfWindow - halfView);
	const clampedCx = Math.min(
		layer.focus.cx + limit,
		Math.max(layer.focus.cx - limit, regionFocus.cx),
	);
	const clampedCy = clampFocusToScale(regionFocus, zoomScale).cy;
	if (cursorState) {
		cursorState.focusX = cursorState.frozenFocusX = clampedCx;
		cursorState.focusY = cursorState.frozenFocusY = clampedCy;
	}
	return {
		scale: layer.scale + (zoomScale - layer.scale) * mix,
		focus: {
			cx: layer.focus.cx + (clampedCx - layer.focus.cx) * mix,
			cy: layer.focus.cy + (clampedCy - layer.focus.cy) * mix,
		},
		progress: 1,
	};
}

export function findDominantRegion(
	regions: ZoomRegion[],
	timeMs: number,
	options: DominantRegionOptions = {},
): DominantRegionResult {
	// Multi-monitor recordings: a dedicated camera path is the base, ordinary zooms sit on top.
	const monitorCamera = computeMonitorFollowCamera(regions, timeMs, options.monitorGeometry);
	if (monitorCamera) {
		const zoomOutDurationMs = Math.min(
			options.zoomOutDurationMs ?? TRANSITION_WINDOW_MS,
			MONITOR_LAYER_ZOOM_OUT_MS,
		);
		const overlay = findOrdinaryDominantRegion(
			trimZoomsAroundMonitorGlides(
				regions.filter((region) => !region.monitorFollow),
				getMonitorFollowGlides(regions),
				zoomOutDurationMs,
			),
			timeMs,
			{
				...options,
				zoomInDurationMs: Math.min(
					options.zoomInDurationMs ?? ZOOM_IN_TRANSITION_WINDOW_MS,
					MONITOR_LAYER_ZOOM_IN_MS,
				),
				zoomOutDurationMs,
			},
		);
		if (overlay.region && overlay.strength > 0) {
			// The ordinary focus was clamped for the RELATIVE depth, which would drag it toward
			// the middle of the wide video. Hand back the original; callers clamp for the total scale.
			const overlayId = overlay.region.id;
			const original = regions.find((region) => region.id === overlayId);
			return {
				...overlay,
				region: original ? { ...overlay.region, focus: original.focus } : overlay.region,
				monitorLayer: { focus: monitorCamera.region.focus, scale: monitorCamera.scale },
				monitorGliding: monitorCamera.gliding,
			};
		}
		return {
			region: monitorCamera.region,
			strength: 1,
			blendedScale: monitorCamera.scale,
			transition: null,
			monitorGliding: monitorCamera.gliding,
		};
	}

	return findOrdinaryDominantRegion(regions, timeMs, options);
}

function findOrdinaryDominantRegion(
	regions: ZoomRegion[],
	timeMs: number,
	options: DominantRegionOptions,
): DominantRegionResult {
	const connectedPairs = options.connectZooms ? getConnectedRegionPairs(regions) : [];

	if (options.connectZooms) {
		const connectedHold = getConnectedRegionHold(timeMs, connectedPairs);
		if (connectedHold) {
			return { ...connectedHold, transition: null };
		}
	}

	const activeRegion = getActiveRegion(regions, timeMs, connectedPairs, options);
	return activeRegion
		? { ...activeRegion, transition: null }
		: { region: null, strength: 0, blendedScale: null, transition: null };
}
