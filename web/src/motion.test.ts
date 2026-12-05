import { expect, it } from "vitest";
import { formatMotion, motionSample } from "./motion";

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
