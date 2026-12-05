import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeScene, identityPose, projectPoint } from "./project.mjs";

test("a point on the optical axis lands on the principal point", () => {
  const calibration = {
    fx: 500,
    fy: 400,
    cx: 320,
    cy: 240,
    k1: 0,
    k2: 0,
    p1: 0,
    p2: 0,
    k3: 0,
  };
  const hit = projectPoint(calibration, identityPose(), { name: "axis", x: 0, y: 0, z: 2 });
  assert.equal(hit.inFront, true);
  assert.equal(hit.u, 320);
  assert.equal(hit.v, 240);
});

test("OpenCV distortion matches a hand-computed pixel", () => {
  const calibration = {
    fx: 1000,
    fy: 1000,
    cx: 640,
    cy: 360,
    k1: 0.2,
    k2: 0,
    p1: 0,
    p2: 0,
    k3: 0,
  };
  const hit = projectPoint(calibration, identityPose(), {
    name: "off",
    x: 0.1,
    y: -0.05,
    z: 1,
  });
  assert.equal(hit.inFront, true);
  assert.ok(Math.abs(hit.u - 740.25) < 1e-9);
  assert.ok(Math.abs(hit.v - 309.875) < 1e-9);
});

test("a point behind the camera is rejected", () => {
  const { calibration, pose } = fakeScene(640, 480);
  const hit = projectPoint(calibration, pose, { name: "back", x: 0, y: 0, z: -1 });
  assert.equal(hit.inFront, false);
  assert.equal(hit.u, undefined);
});

test("fake scene places the center and the right-hand point", () => {
  const scene = fakeScene(640, 480);
  const center = projectPoint(scene.calibration, scene.pose, scene.points[0]);
  const right = projectPoint(scene.calibration, scene.pose, scene.points[1]);
  assert.equal(center.u, 320);
  assert.equal(center.v, 240);
  assert.equal(right.u, 384);
  assert.equal(right.v, 240);
});
