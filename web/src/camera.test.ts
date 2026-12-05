import { expect, it } from "vitest";
import { cameraRequests, frameFits, isPermissionError, previewDue, recordBits, sameFrameShape } from "./camera";

it("asks for a larger frame before the default camera size", () => {
  expect(cameraRequests[0]?.video.width).toEqual({ exact: 1920 });
  expect(cameraRequests[0]?.video.height).toEqual({ exact: 1440 });
  expect(cameraRequests[0]?.minLong).toBeGreaterThan(960);
  expect(cameraRequests.at(-1)).toEqual({
    video: { facingMode: { ideal: "environment" } },
    minShort: 0,
    minLong: 0,
  });
  const longs = cameraRequests.map((request) => request.minLong);
  expect(longs).toContain(3840);
  expect(longs).toContain(1920);
});

it("keeps a delivered frame only when it meets the requested size", () => {
  const hd = cameraRequests.find((request) => request.minShort === 1080 && request.minLong === 1920);
  if (!hd) throw new Error("missing 1080p request");
  expect(frameFits(1080, 1920, hd)).toBe(true);
  expect(frameFits(1920, 1080, hd)).toBe(true);
  expect(frameFits(480, 640, hd)).toBe(false);
  const fourByThree = cameraRequests[0];
  if (!fourByThree) throw new Error("missing 4:3 request");
  expect(frameFits(1440, 1920, fourByThree)).toBe(true);
  expect(frameFits(1080, 1920, fourByThree)).toBe(false);
  expect(frameFits(0, 0, hd)).toBe(true);
  const fallback = cameraRequests.at(-1);
  if (!fallback) throw new Error("missing fallback request");
  expect(frameFits(480, 640, fallback)).toBe(true);
});

it("treats a larger frame of the same shape as the saved lens", () => {
  expect(sameFrameShape(1440, 1920, 480, 640)).toBe(true);
  expect(sameFrameShape(640, 480, 480, 640)).toBe(true);
  expect(sameFrameShape(1920, 1080, 480, 640)).toBe(false);
});

it("spends enough bits for a sharp file and caps the encoder", () => {
  expect(recordBits(1920, 1440, 30)).toBe(29_030_400);
  expect(recordBits(3840, 2160, 60)).toBe(50_000_000);
});

it("sends the desktop picture on each idle tick and half as often while recording", () => {
  expect(previewDue(false, 0)).toBe(true);
  expect(previewDue(true, 100)).toBe(true);
  expect(previewDue(true, 99)).toBe(false);
});

it("stops the camera ladder only when permission is denied", () => {
  expect(isPermissionError({ name: "NotAllowedError" })).toBe(true);
  expect(isPermissionError({ name: "OverconstrainedError" })).toBe(false);
  expect(isPermissionError(new Error("nope"))).toBe(false);
});
