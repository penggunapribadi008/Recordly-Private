import type { PixelRect } from "./multiDisplayLayout";

/**
 * Desktop rectangle (physical pixels) covered by the stitched "all monitors" recording that is
 * currently running, or null. Kept in its own tiny module so cursor telemetry can read it
 * without importing the capture code.
 */
let activeUnionRect: PixelRect | null = null;

export function getMultiDisplayUnionRect(): PixelRect | null {
	return activeUnionRect;
}

export function setMultiDisplayUnionRect(rect: PixelRect | null) {
	activeUnionRect = rect;
}
