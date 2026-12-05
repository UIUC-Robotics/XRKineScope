import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeScene } from "./project.mjs";
import { demoRod, formatRod, loadCalibration, projectPoseField } from "./rod.mjs";

test("a camera-frame rod lands on the principal point and a local x tip", () => {
  const scene = fakeScene(640, 480);
  const stations = projectPoseField(scene.calibration, scene.pose, demoRod());
  assert.equal(stations[0].origin.u, 320);
  assert.equal(stations[0].origin.v, 240);
  assert.equal(stations[0].axes.x.u, 352);
  assert.equal(stations[0].axes.x.v, 240);
  assert.equal(stations[1].origin.u, 352);
  assert.match(formatRod(stations), /s 0 320\.0 240\.0/);
});

test("a wider focal length moves the second station", () => {
  const loaded = loadCalibration({ fx: 800 }, 640, 480);
  const stations = projectPoseField(loaded.calibration, loaded.pose, demoRod());
  assert.equal(stations[1].origin.u, 360);
  assert.equal(stations[1].origin.v, 240);
});

test("a missing focal length is rejected", () => {
  assert.throws(() => loadCalibration({}, 640, 480), /fx/);
});
