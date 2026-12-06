import { expect, it } from "vitest";
import type { Extrinsic } from "./anchors";
import { paintTakeFrame } from "./compose";
import type { CalibrationCache } from "./session";

const identity: Extrinsic = {
  pose: { rotation: { x: 0, y: 0, z: 0, w: 1 }, translation: [0, 0, 0] },
  rms: 0.1,
  width: 64,
  height: 64,
  savedAt: "2020-01-01T00:00:00.000Z",
  body: null,
  bodyAt: null,
};

const cache = {
  fx: 64,
  fy: 64,
  cx: 32,
  cy: 32,
  k1: 0,
  k2: 0,
  p1: 0,
  p2: 0,
  k3: 0,
  width: 64,
  height: 64,
  rms: 0.1,
  board: { innerCols: 9, innerRows: 6, squareSizeM: 0.025 },
  viewCount: 4,
  savedAt: "2020-01-01T00:00:00.000Z",
} satisfies CalibrationCache;

function look(contrast: number) {
  return {
    contrast,
    opacity: 1,
    debug: false,
    stream: true,
    origin: false,
    bodies: false,
    markers: false,
  };
}

it("bakes the contrast and overlay from the time they changed", () => {
  const varied = new Uint8Array(64 * 64 * 3);
  for (let index = 0; index < varied.length; index += 3) {
    const value = (index / 3) % 2 === 0 ? 0 : 255;
    varied[index] = value;
    varied[index + 1] = value;
    varied[index + 2] = value;
  }
  const early = varied.slice();
  const late = varied.slice();
  const looks = [
    { date: 0, look: look(1) },
    { date: 1000, look: look(0) },
  ];
  paintTakeFrame(early, 64, 64, 100, cache, identity, looks, [], [], null);
  paintTakeFrame(late, 64, 64, 1000, cache, identity, looks, [], [], null);
  expect(spread(early)).toBeGreaterThan(200);
  expect(spread(late)).toBeLessThan(8);

  const before = new Uint8Array(64 * 64 * 3).fill(128);
  const after = before.slice();
  const scenes = [
    { date: 0, samples: [] },
    {
      date: 1000,
      samples: [
        {
          stream: "pose/tip",
          source: "stream",
          frame: "camera" as const,
          kind: "pose" as const,
          position: [0, 0, 1] as const,
          rotation: [0, 0, 0, 1] as const,
        },
      ],
    },
  ];
  const shown = [{ date: 0, look: look(1) }];
  paintTakeFrame(before, 64, 64, 100, cache, identity, shown, [], scenes, null);
  paintTakeFrame(after, 64, 64, 1000, cache, identity, shown, [], scenes, null);
  expect(chroma(before)).toBe(0);
  expect(chroma(after)).toBeGreaterThan(20);
});

function spread(rgb: Uint8Array): number {
  let min = 255;
  let max = 0;
  for (let index = 0; index < rgb.length; index += 3) {
    const luma = ((rgb[index] ?? 0) + (rgb[index + 1] ?? 0) + (rgb[index + 2] ?? 0)) / 3;
    if (luma < min) min = luma;
    if (luma > max) max = luma;
  }
  return max - min;
}

function chroma(rgb: Uint8Array): number {
  let ink = 0;
  for (let index = 0; index < rgb.length; index += 3) {
    const red = rgb[index] ?? 0;
    const green = rgb[index + 1] ?? 0;
    const blue = rgb[index + 2] ?? 0;
    const luma = (red + green + blue) / 3;
    if (Math.abs(red - luma) + Math.abs(green - luma) + Math.abs(blue - luma) > 40) ink += 1;
  }
  return ink;
}
