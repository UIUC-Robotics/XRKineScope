import { expect, it } from "vitest";
import { formatMocap, formatMotion, joinMotion, motionSample } from "./motion";

it("prints degrees per second as radians and keeps a missing linear reading absent", () => {
  const sample = motionSample({
    interval: 16,
    accelerationIncludingGravity: { x: 0.25, y: -0.5, z: 9.8 },
    acceleration: null,
    rotationRate: { alpha: 180, beta: 0, gamma: 90 },
  });
  const text = formatMotion(sample, 1);
  expect(text).toMatch(/samples 1/);
  expect(text).toMatch(/interval 16\.000 ms/);
  expect(text).toMatch(/with gravity 0\.250 -0\.500 9\.800/);
  expect(text).toMatch(/linear absent/);
  expect(text).toMatch(/alpha 3\.142 beta 0\.000 gamma 1\.571 rad\/s/);
});

it("prints mocap position and quaternion, and joins them under the IMU lines", () => {
  const mocap = formatMocap({
    name: "CamViewer",
    position: [0.1, -0.2, 1.25],
    quaternion: [0, 0, Math.SQRT1_2, Math.SQRT1_2],
  });
  expect(mocap).toMatch(/mocap CamViewer/);
  expect(mocap).toMatch(/position 0\.100 -0\.200 1\.250 m/);
  expect(mocap).toMatch(/quaternion 0\.000 0\.000 0\.707 0\.707/);
  expect(joinMotion("samples 1", mocap)).toBe(`samples 1\n${mocap}`);
  expect(joinMotion(null, mocap)).toBe(mocap);
  expect(joinMotion("samples 1", null)).toBe("samples 1");
  expect(joinMotion(null, null)).toBeNull();
});
