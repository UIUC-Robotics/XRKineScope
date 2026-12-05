import assert from "node:assert/strict";
import { test } from "node:test";
import { formatMotion, motionSample } from "./imu.mjs";

test("screen text converts degrees per second and keeps a missing linear reading absent", () => {
  const sample = motionSample({
    interval: 16,
    accelerationIncludingGravity: { x: 0.25, y: -0.5, z: 9.8 },
    acceleration: null,
    rotationRate: { alpha: 180, beta: 0, gamma: 90 },
  });
  const text = formatMotion(sample, 1);
  assert.match(text, /samples 1/);
  assert.match(text, /interval 16\.000 ms/);
  assert.match(text, /with gravity 0\.250 -0\.500 9\.800/);
  assert.match(text, /linear absent/);
  assert.match(text, /alpha 3\.142 beta 0\.000 gamma 1\.571 rad\/s/);
});
