import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeScene } from "./project.mjs";
import { readFileSync } from "node:fs";
import { demoRod, formatRod, loadCalibration, originArrows, originDemoCalibration, projectPoseField } from "./rod.mjs";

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

test("origin arrows sit on world zero in the demo pose", () => {
  const scene = loadCalibration(originDemoCalibration(640, 480), 640, 480);
  const file = JSON.parse(readFileSync(new URL("./origin-demo.json", import.meta.url), "utf8"));
  const fromFile = loadCalibration(file, 640, 480);
  const stations = projectPoseField(scene.calibration, scene.pose, originArrows(), 0.2);
  assert.equal(stations.length, 1);
  assert.equal(stations[0].origin.u, 320);
  assert.equal(stations[0].origin.v, 240);
  assert.equal(stations[0].axes.x.u, 448);
  assert.equal(stations[0].axes.x.v, 240);
  assert.ok(Math.abs(stations[0].axes.y.u - 320) < 1e-9);
  assert.ok(Math.abs(stations[0].axes.y.v - 319.29557958354906) < 1e-9);
  assert.ok(Math.abs(stations[0].axes.z.u - 320) < 1e-9);
  assert.ok(Math.abs(stations[0].axes.z.v - 160.70442041645092) < 1e-9);
  assert.equal(formatRod(stations), "s 0 320.0 240.0\nx 448.0 240.0\ny 320.0 319.3\nz 320.0 160.7");
  const filed = projectPoseField(fromFile.calibration, fromFile.pose, originArrows(), 0.2);
  assert.equal(formatRod(filed), formatRod(stations));
});

test("a missing focal length is rejected", () => {
  assert.throws(() => loadCalibration({}, 640, 480), /fx/);
});
