/**
 * Wall-clock moment that matches time 0 of the native screen video.
 *
 * Cursor telemetry only starts once the renderer reports "recording", which is later than the
 * first video frame (IPC, webcam start, browser microphone fallback...). Timing the cursor from
 * that later moment makes the drawn cursor run ahead of the video, so it is timed from here.
 */
const MAX_ANCHOR_AGE_MS = 30_000;

let anchorMs: number | null = null;
let pausedAtMs: number | null = null;

export function startNativeVideoClock(nowMs = Date.now()) {
	anchorMs = nowMs;
	pausedAtMs = null;
}

export function pauseNativeVideoClock(nowMs = Date.now()) {
	if (anchorMs !== null && pausedAtMs === null) {
		pausedAtMs = nowMs;
	}
}

/** Paused time is not part of the video (countdown warm start), so the anchor moves with it. */
export function resumeNativeVideoClock(nowMs = Date.now()) {
	if (anchorMs !== null && pausedAtMs !== null) {
		anchorMs += Math.max(0, nowMs - pausedAtMs);
		pausedAtMs = null;
	}
}

export function clearNativeVideoClock() {
	anchorMs = null;
	pausedAtMs = null;
}

/** Returns the start time for cursor telemetry and forgets the anchor. */
export function consumeNativeVideoClockStart(nowMs = Date.now()): number {
	const anchor = pausedAtMs === null ? anchorMs : null;
	clearNativeVideoClock();
	if (anchor === null || anchor > nowMs || nowMs - anchor > MAX_ANCHOR_AGE_MS) {
		return nowMs;
	}
	return anchor;
}
