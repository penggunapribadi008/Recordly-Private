import { type Container, Graphics } from "pixi.js";
import type { ZoomRegion } from "../types";
import { computeMonitorFollowCamera } from "./monitorFollowCamera";

const masks = new WeakMap<Container, Graphics>();

/**
 * Multi-monitor recordings: only one monitor-sized window of the wide video is visible, so the
 * background stays around it like a single-monitor recording. The window moves with the camera,
 * which makes the monitors slide inside a frame that stays put on screen.
 */
export function updateMonitorWindowMask(
	container: Container,
	regions: ZoomRegion[],
	timeMs: number,
	videoRect: { x: number; y: number; width: number; height: number } | null | undefined,
	enabled = true,
) {
	let mask = masks.get(container);
	const camera = enabled ? computeMonitorFollowCamera(regions, timeMs) : null;
	if (!camera || !videoRect) {
		if (mask && !mask.destroyed) {
			container.mask = null;
			mask.visible = false;
		}
		return;
	}
	if (!mask || mask.destroyed) {
		mask = new Graphics();
		masks.set(container, mask);
		container.addChild(mask);
	}
	const width = videoRect.width / camera.scale;
	const x = videoRect.x + camera.region.focus.cx * videoRect.width - width / 2;
	mask.visible = true;
	mask.clear();
	mask.rect(x, videoRect.y, width, videoRect.height).fill({ color: 0xffffff });
	container.mask = mask;
}
