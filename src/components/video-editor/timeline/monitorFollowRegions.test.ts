import { describe, expect, it } from "vitest";
import type { CursorTelemetryPoint } from "../types";
import {
	buildMonitorFollowRegions,
	isHorizontalMonitorLayout,
	type MonitorLayout,
} from "./monitorFollowRegions";

const twoMonitors: MonitorLayout = {
	monitors: [
		{ x: 0, y: 0, width: 0.5, height: 1 },
		{ x: 0.5, y: 0, width: 0.5, height: 1 },
	],
};

const sample = (timeMs: number, cx: number): CursorTelemetryPoint => ({ timeMs, cx, cy: 0.5 });
let counter = 0;
const makeId = () => `zoom-${++counter}`;

describe("buildMonitorFollowRegions", () => {
	it("makes one region per monitor visit, joined edge to edge", () => {
		const telemetry = [sample(0, 0.2), sample(2000, 0.3), sample(4000, 0.8), sample(7000, 0.9), sample(9000, 0.1)];
		const regions = buildMonitorFollowRegions({ layout: twoMonitors, telemetry, durationMs: 12000, makeId });
		expect(regions?.map((r) => [r.startMs, r.endMs, r.focus.cx])).toEqual([
			[0, 4000, 0.25],
			[4000, 9000, 0.75],
			[9000, 12000, 0.25],
		]);
		expect(regions?.every((r) => r.monitorFollow?.scale === 2 && r.mode === "manual")).toBe(true);
	});

	it("ignores a cursor that only brushes the other monitor", () => {
		const telemetry = [sample(0, 0.2), sample(3000, 0.7), sample(3300, 0.2), sample(8000, 0.3)];
		const regions = buildMonitorFollowRegions({ layout: twoMonitors, telemetry, durationMs: 10000, makeId });
		expect(regions).toHaveLength(1);
		expect(regions?.[0].focus.cx).toBe(0.25);
	});

	it("does not flicker when the cursor hovers on the boundary", () => {
		const telemetry = [sample(0, 0.2), sample(2000, 0.505), sample(2300, 0.495), sample(2600, 0.505), sample(6000, 0.8)];
		const regions = buildMonitorFollowRegions({ layout: twoMonitors, telemetry, durationMs: 9000, makeId });
		expect(regions?.length).toBe(2);
	});

	it("stays on the single monitor used when the cursor never leaves it", () => {
		const regions = buildMonitorFollowRegions({
			layout: twoMonitors,
			telemetry: [sample(0, 0.8), sample(5000, 0.9)],
			durationMs: 6000,
			makeId,
		});
		expect(regions?.map((r) => r.focus.cx)).toEqual([0.75]);
		expect(regions?.[0].endMs).toBe(6000);
	});

	it("handles monitors of different heights", () => {
		const layout: MonitorLayout = {
			monitors: [
				{ x: 0, y: 0.1, width: 0.4, height: 0.9 },
				{ x: 0.4, y: 0, width: 0.6, height: 1 },
			],
		};
		const regions = buildMonitorFollowRegions({ layout, telemetry: [sample(0, 0.1), sample(4000, 0.7)], durationMs: 9000, makeId });
		expect(regions).toHaveLength(2);
		expect(regions?.[0].monitorFollow?.scale).toBeCloseTo(2.5, 5);
		expect(regions?.[1].monitorFollow?.scale).toBeCloseTo(1 / 0.6, 5);
	});

	it("declines stacked (vertical) layouts and bad input", () => {
		const stacked: MonitorLayout = {
			monitors: [
				{ x: 0, y: 0, width: 1, height: 0.5 },
				{ x: 0, y: 0.5, width: 1, height: 0.5 },
			],
		};
		expect(isHorizontalMonitorLayout(stacked)).toBe(false);
		expect(buildMonitorFollowRegions({ layout: stacked, telemetry: [], durationMs: 5000, makeId })).toBeNull();
		expect(buildMonitorFollowRegions({ layout: twoMonitors, telemetry: [], durationMs: 0, makeId })).toBeNull();
	});
});
