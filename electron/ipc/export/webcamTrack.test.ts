import { describe, expect, it } from "vitest";
import {
	buildWebcamTrackFfmpegArgs,
	buildWebcamTrackFilterComplex,
	buildWebcamTrackSegments,
	getWebcamTrackOutputDurationMs,
	parseFfmpegProgressMs,
	resolveWebcamTrackOutputPath,
	type WebcamTrackExportOptions,
} from "./webcamTrack";

const baseOptions: WebcamTrackExportOptions = {
	durationMs: 10_000,
	timeOffsetMs: 0,
	trimRegions: [],
	speedRegions: [],
	cropRegion: { x: 0, y: 0, width: 1, height: 1 },
	mirror: false,
	frameRate: 30,
	scale: 1,
	encodingMode: "balanced",
};

describe("buildWebcamTrackSegments", () => {
	it("returns the whole timeline when nothing is edited", () => {
		expect(buildWebcamTrackSegments(10_000)).toEqual([
			{ startMs: 0, endMs: 10_000, speed: 1 },
		]);
	});

	it("removes trims and splits on speed regions", () => {
		const segments = buildWebcamTrackSegments(
			10_000,
			[{ startMs: 3000, endMs: 5000 }],
			[{ startMs: 6000, endMs: 8000, speed: 2 }],
		);
		expect(segments).toEqual([
			{ startMs: 0, endMs: 3000, speed: 1 },
			{ startMs: 5000, endMs: 6000, speed: 1 },
			{ startMs: 6000, endMs: 8000, speed: 2 },
			{ startMs: 8000, endMs: 10_000, speed: 1 },
		]);
		expect(getWebcamTrackOutputDurationMs(segments)).toBe(7000);
	});

	it("returns nothing when everything is trimmed or duration is invalid", () => {
		expect(buildWebcamTrackSegments(1000, [{ startMs: 0, endMs: 1000 }])).toEqual([]);
		expect(buildWebcamTrackSegments(Number.NaN)).toEqual([]);
	});
});

describe("buildWebcamTrackFilterComplex", () => {
	it("holds the first frame for a positive offset and drops the head for a negative one", () => {
		const segments = buildWebcamTrackSegments(10_000);
		expect(
			buildWebcamTrackFilterComplex({ ...baseOptions, timeOffsetMs: 2000 }, segments)
				.filterComplex,
		).toContain("tpad=start_mode=clone:start_duration=2.000");
		expect(
			buildWebcamTrackFilterComplex({ ...baseOptions, timeOffsetMs: -1000 }, segments)
				.filterComplex,
		).toContain("trim=start=1.000,setpts=PTS-STARTPTS");
	});

	it("applies crop, scale and mirror, and concatenates multiple segments", () => {
		const segments = buildWebcamTrackSegments(
			10_000,
			[{ startMs: 1000, endMs: 2000 }],
			[],
		);
		const { filterComplex } = buildWebcamTrackFilterComplex(
			{
				...baseOptions,
				mirror: true,
				scale: 0.5,
				cropRegion: { x: 0.25, y: 0, width: 0.5, height: 1 },
			},
			segments,
		);
		expect(filterComplex).toContain("crop=w=iw*0.500000");
		expect(filterComplex).toContain("hflip");
		expect(filterComplex).toContain("split=2");
		expect(filterComplex).toContain("concat=n=2:v=1:a=0");
	});

	it("throws on an empty timeline", () => {
		expect(() => buildWebcamTrackFilterComplex(baseOptions, [])).toThrow();
	});
});

describe("buildWebcamTrackFfmpegArgs", () => {
	it("produces a picture-only h264 file capped at the planned duration", () => {
		const { args, outputDurationMs } = buildWebcamTrackFfmpegArgs(
			"in.webm",
			"out.mp4",
			baseOptions,
			buildWebcamTrackSegments(10_000),
		);
		expect(outputDurationMs).toBe(10_000);
		expect(args).toContain("-an");
		expect(args[args.indexOf("-c:v") + 1]).toBe("libx264");
		expect(args[args.indexOf("-t") + 1]).toBe("10.000");
		expect(args[args.length - 1]).toBe("out.mp4");
	});
});

describe("parseFfmpegProgressMs", () => {
	it("reads the latest out_time", () => {
		expect(parseFfmpegProgressMs("out_time_us=500000\nout_time_us=1500000\n")).toBe(1500);
		expect(parseFfmpegProgressMs("frame=3\n")).toBeNull();
	});
});

describe("resolveWebcamTrackOutputPath", () => {
	it("replaces a -screen suffix and avoids overwriting", async () => {
		const taken = new Set(["/out/demo-webcam.mp4"]);
		const exists = async (p: string) => taken.has(p);
		expect(await resolveWebcamTrackOutputPath("/out/demo-screen.mp4", exists)).toBe(
			"/out/demo-webcam-2.mp4",
		);
		expect(await resolveWebcamTrackOutputPath("/out/clip.mp4", async () => false)).toBe(
			"/out/clip-webcam.mp4",
		);
	});
});
