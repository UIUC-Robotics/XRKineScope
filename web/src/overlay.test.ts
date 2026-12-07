import { expect, it } from "vitest";
import type { CalibrationCache } from "./session";
import { dateForMediaTime, lensOnFrame, markersNearest, mediaTimeAt, parseTake } from "./overlay";

const cache = {
  fx: 50,
  fy: 40,
  cx: 50,
  cy: 50,
  k1: 0.2,
  k2: 0,
  p1: 0,
  p2: 0,
  k3: 0,
  width: 100,
  height: 100,
  rms: 0.1,
  board: { innerCols: 9, innerRows: 6, squareSizeM: 0.025 },
  viewCount: 4,
  savedAt: "2026-01-01T00:00:00.000Z",
} satisfies CalibrationCache;

it("scales the lens onto the camera frame and keeps distortion", () => {
  expect(lensOnFrame(cache, 200, 100)).toEqual({
    fx: 100,
    fy: 40,
    cx: 100,
    cy: 50,
    k1: 0.2,
    k2: 0,
    p1: 0,
    p2: 0,
    k3: 0,
  });
});

it("times a file frame from the camera callbacks", () => {
  const stamps = [
    { mediaTime: 5, date: 1000 },
    { mediaTime: 6, date: 2000 },
  ];
  expect(mediaTimeAt(stamps, 10, 20)).toBeCloseTo(5.5);
  expect(dateForMediaTime(stamps, 5.5, 0)).toBe(1500);
  expect(dateForMediaTime([], 0.5, 1000)).toBe(1500);
  const live = [
    { mediaTime: 0, date: 1000 },
    { mediaTime: 0, date: 1100 },
  ];
  expect(dateForMediaTime(live, 0.5, 0)).toBe(1500);
});

it("picks the marker sample closest to a frame", () => {
  const early = [{ id: "a", position: [0, 0, 1] as const }];
  const late = [{ id: "b", position: [1, 0, 1] as const }];
  const samples = [
    { date: 0, markers: early },
    { date: 100, markers: late },
  ];
  expect(markersNearest(samples, 40)).toBe(early);
  expect(markersNearest(samples, 80)).toBe(late);
  expect(markersNearest([], 80)).toEqual([]);
});

it("rejects a take whose file name leaves the captures folder", () => {
  expect(parseTake({ file: "../clip-1.mp4", takeId: "6f1b9c3e-1b2a-4c5d-8e9f-0a1b2c3d4e5f", startedDate: 1, width: 16, height: 16, frameRate: null, frames: [] })).toBeNull();
  expect(parseTake({ file: "phone-a/../clip-1.mp4", takeId: "6f1b9c3e-1b2a-4c5d-8e9f-0a1b2c3d4e5f", startedDate: 1, width: 16, height: 16, frameRate: null, frames: [] })).toBeNull();
  const filed = parseTake({
    file: "phone-a/clip-1.mp4",
    takeId: "6f1b9c3e-1b2a-4c5d-8e9f-0a1b2c3d4e5f",
    startedDate: 1,
    width: 16,
    height: 16,
    frameRate: null,
    frames: [],
  });
  expect(filed?.camera).toBe("phone-a");
  const take = parseTake({
    file: "clip-1.mp4",
    takeId: "6f1b9c3e-1b2a-4c5d-8e9f-0a1b2c3d4e5f",
    startedDate: 1,
    width: 16,
    height: 16,
    frameRate: 60,
    frames: [{ mediaTime: 0, date: 1 }],
  });
  expect(take?.frameRate).toBe(60);
  expect(take?.glyphPx).toBe(1);
  expect(parseTake({ ...take, glyphPx: 0 })).toBeNull();
  expect(parseTake({ file: "clip-1.mp4", takeId: "6f1b9c3e-1b2a-4c5d-8e9f-0a1b2c3d4e5f", startedDate: 1, width: 16, height: 16, frameRate: 60, frames: [], glyphPx: 2.5 })?.glyphPx).toBe(2.5);
  expect(take?.frames).toEqual([{ mediaTime: 0, date: 1 }]);
});
