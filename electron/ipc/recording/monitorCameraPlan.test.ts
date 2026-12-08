import { describe, expect, it } from "vitest";
import {
	buildAxisExpression,
	buildCameraPlan,
	cameraPositionAt,
	glideEase,
	remapCursorToCamera,
} from "./monitorCameraPlan";

const W = 1920;
const H = 1080;
const monitors = [
	{ x: 0, y: 0, width: W, height: H },
	{ x: W, y: 0, width: W, height: H },
];
const samples = (path: Array<[number, number]>) =>
	path.map(([timeMs, cx]) => ({ timeMs, cx }));

function makePlan(path: Array<[number, number]>) {
	const plan = buildCameraPlan({
		monitors,
		canvasWidth: 2 * W,
		canvasHeight: H,
		samples: samples(path),
	});
	if (!plan) throw new Error("expected a plan");
	return plan;
}

const visit = (): Array<[number, number]> => {
	const out: Array<[number, number]> = [];
	for (let t = 0; t <= 12000; t += 50) out.push([t, t < 3500 ? 0.2 : t < 8000 ? 0.75 : 0.25]);
	return out;
};

describe("buildCameraPlan", () => {
	it("shows one native-size monitor and follows the cursor between monitors", () => {
		const plan = makePlan(visit());
		expect([plan.windowWidth, plan.windowHeight]).toEqual([1920, 1080]);
		expect(plan.stops.map((stop) => stop.monitor)).toEqual([0, 1, 0]);
		expect(plan.positions).toEqual([
			{ x: 0, y: 0 },
			{ x: 1920, y: 0 },
		]);
	});

	it("ignores a cursor that only brushes the other monitor", () => {
		const path = visit().map(([t, cx]): [number, number] => [t, t >= 2000 && t < 2300 ? 0.8 : 0.2]);
		expect(makePlan(path).stops).toHaveLength(1);
	});

	it("declines stacked monitors and a single monitor", () => {
		const stacked = [
			{ x: 0, y: 0, width: W, height: H },
			{ x: 0, y: H, width: W, height: H },
		];
		expect(
			buildCameraPlan({ monitors: stacked, canvasWidth: W, canvasHeight: 2 * H, samples: samples(visit()) }),
		).toBeNull();
		expect(
			buildCameraPlan({ monitors: [monitors[0]], canvasWidth: W, canvasHeight: H, samples: [] }),
		).toBeNull();
	});
});

describe("camera movement", () => {
	it("rests on a monitor, glides smoothly and arrives exactly", () => {
		const plan = makePlan(visit());
		expect(cameraPositionAt(plan, 1000).x).toBe(0);
		expect(cameraPositionAt(plan, 6000).x).toBe(1920);
		expect(cameraPositionAt(plan, 11500).x).toBe(0);
		// glide into monitor 2 spans 3220..4020 (35% of 800ms before the 3500ms switch)
		expect(plan.glides[1].startMs).toBeCloseTo(3220, 5);
		const mid = cameraPositionAt(plan, 3620).x;
		expect(mid).toBeCloseTo(960, 0);
	});

	it("is fastest in the middle of a glide", () => {
		const plan = makePlan(visit());
		const speed = (t: number) => cameraPositionAt(plan, t + 10).x - cameraPositionAt(plan, t).x;
		expect(speed(3615)).toBeGreaterThan(speed(3230) * 3);
		expect(speed(3615)).toBeGreaterThan(speed(4000) * 3);
	});

	it("never moves backwards during a glide", () => {
		const plan = makePlan(visit());
		let previous = -1;
		for (let t = 3200; t <= 4050; t += 10) {
			const x = cameraPositionAt(plan, t).x;
			expect(x >= previous).toBe(true);
			previous = x;
		}
		expect(glideEase(0)).toBeCloseTo(0, 9);
		expect(glideEase(1)).toBeCloseTo(1, 9);
	});

	it("produces a valid ffmpeg expression for each axis", () => {
		const plan = makePlan(visit());
		const x = buildAxisExpression(plan, "x");
		expect(x).toContain("if(lt(t,");
		expect(x).toContain("exp(");
		expect(buildAxisExpression(plan, "y")).not.toContain("exp(");
	});
});

describe("remapCursorToCamera", () => {
	it("expresses the cursor relative to the monitor currently shown", () => {
		const plan = makePlan(visit());
		expect(remapCursorToCamera(plan, 1000, 0.2, 0.5)).toEqual({ cx: 0.4, cy: 0.5 });
		const onSecond = remapCursorToCamera(plan, 6000, 0.75, 0.5);
		expect(onSecond.cx).toBeCloseTo(0.5, 9);
	});

	it("keeps an off-screen cursor at the edge", () => {
		const plan = makePlan(visit());
		expect(remapCursorToCamera(plan, 1000, 0.9, 0.5).cx).toBe(1);
	});
});
