import assert from "node:assert/strict";
import { test } from "node:test";
import {
  beginClip,
  cameraSettings,
  failClip,
  finishClip,
  formatClip,
  noteFrame,
  noteMotion,
  settingsHeld,
  withoutFrameTimes,
} from "./clip.mjs";
import { motionSample } from "./imu.mjs";

const hd = { width: 640, height: 480, frameRate: 30 };

test("cameraSettings prefers the track and falls back to the video size", () => {
  assert.deepEqual(cameraSettings({ width: 10, frameRate: 24 }, 640, 480), {
    width: 10,
    height: 480,
    frameRate: 24,
  });
  assert.deepEqual(cameraSettings({}, 640, 480), {
    width: 640,
    height: 480,
    frameRate: null,
  });
});

test("a frame noted while idle does not appear", () => {
  const idle = { phase: "idle" };
  const frame = { mediaTimeMs: 12, performanceMs: 34, width: 640, height: 480 };
  const noted = noteFrame(idle, frame);
  assert.equal(noted, idle);
  assert.equal(formatClip(noted).includes("12"), false);
});

test("motion noted while recording is kept", () => {
  const recording = beginClip(hd, 5);
  const sample = motionSample({
    interval: 16,
    accelerationIncludingGravity: { x: 0.25, y: -0.5, z: 9.8 },
    acceleration: { x: 0.25, y: -0.5, z: 0 },
    rotationRate: { alpha: 180, beta: 0, gamma: 90 },
  });
  const noted = noteMotion(recording, sample, 40);
  assert.equal(recording.motion.length, 0);
  assert.equal(noted.motion.length, 1);
  assert.equal(noted.motion[0].performanceMs, 40);
  assert.equal(noted.motion[0].intervalMs, 16);
  assert.match(formatClip(noted), /motion 1/);
  const idle = { phase: "idle" };
  assert.equal(noteMotion(idle, sample, 9), idle);
});

test("a width change makes settingsHeld false", () => {
  const recording = beginClip(hd, 0);
  const ready = finishClip(recording, { width: 320, height: 480, frameRate: 30 }, 1000, "video/webm", 10);
  assert.equal(recording.phase, "recording");
  assert.equal(ready.settingsHeld, false);
  assert.match(formatClip(ready), /settings held no/);
});

test("matching settings make settingsHeld true", () => {
  const recording = beginClip(hd, 0);
  const ready = finishClip(recording, { width: 640, height: 480, frameRate: 30 }, 1000, "video/webm", 80);
  assert.equal(ready.settingsHeld, true);
  const text = formatClip(ready);
  assert.match(text, /phase ready/);
  assert.match(text, /bytes 80/);
  assert.match(text, /640x480/);
  assert.match(text, /frame rate 30/);
  assert.match(text, /settings held yes/);
  assert.match(text, /frames 0/);
  assert.match(text, /motion 0/);
  assert.equal(settingsHeld({ width: 640, height: 480, frameRate: null }, { width: 640, height: 480, frameRate: null }), true);
  assert.equal(settingsHeld(hd, { width: 640, height: 480, frameRate: 30.009 }), true);
  assert.equal(settingsHeld(hd, { width: 640, height: 480, frameRate: 30.02 }), false);
  assert.equal(settingsHeld({ width: 640, height: 480, frameRate: null }, hd), false);
});

test("a failed clip shows its message through formatClip", () => {
  const text = formatClip(failClip("Recorder failed."));
  assert.match(text, /phase failed/);
  assert.match(text, /Recorder failed\./);
});

test("a recording without frame callbacks says timestamps are absent", () => {
  const text = formatClip(withoutFrameTimes(beginClip(hd, 0)));
  assert.match(text, /frames 0/);
  assert.match(text, /timestamps are absent/);
});
