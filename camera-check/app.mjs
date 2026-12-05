import {
  beginClip,
  cameraSettings,
  failClip,
  finishClip,
  formatClip,
  noteFrame,
  noteMotion,
  withoutFrameTimes,
} from "./clip.mjs";
import { formatMotion, motionSample } from "./imu.mjs";
import { fakeScene, projectPoint } from "./project.mjs";
import {
  demoRod,
  formatRod,
  loadCalibration,
  originArrows,
  originDemoCalibration,
  projectPoseField,
} from "./rod.mjs";

const video = document.querySelector("#video");
const overlay = document.querySelector("#overlay");
const stage = document.querySelector("#stage");
const status = document.querySelector("#status");
const pixels = document.querySelector("#pixels");
const imu = document.querySelector("#imu");
const recordButton = document.querySelector("#record");
const clipText = document.querySelector("#clip");
const playback = document.querySelector("#playback");
const download = document.querySelector("#download");

const motionButton = document.querySelector("#motion");
const motionPanel = document.querySelector("#motion-panel");

const motion = {
  visible: false,
  listening: false,
  permission: "unknown",
  error: "",
  count: 0,
  sample: null,
};

const view = {
  mode: "none",
  width: 0,
  height: 0,
  projected: [],
  rod: [],
};

let rodSample = null;
let rodAxisM = 0.05;
let calibrationState = null;
let clip = { phase: "idle" };
let recorder = null;
let frameHandle = 0;
let clipUrl = "";

function paint(includeFrame) {
  const ctx = overlay.getContext("2d");
  overlay.width = view.width;
  overlay.height = view.height;
  ctx.clearRect(0, 0, view.width, view.height);
  if (includeFrame) {
    ctx.fillStyle = "#2a2a2a";
    ctx.fillRect(0, 0, view.width, view.height);
  }
  ctx.lineWidth = 2;
  ctx.font = "16px sans-serif";
  if (rodSample?.stream !== "origin") drawMarks(ctx);
  drawRod(ctx);
}

function drawMarks(ctx) {
  for (const point of view.projected) {
    if (!point.inFront) continue;
    ctx.strokeStyle = "#3dff7a";
    ctx.beginPath();
    ctx.arc(point.u, point.v, 8, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "#3dff7a";
    ctx.fillText(point.name, point.u + 12, point.v - 10);
  }
}

function strokeArrow(ctx, color, from, to) {
  const angle = Math.atan2(to.v - from.v, to.u - from.u);
  const head = 14;
  const draw = (width, style) => {
    ctx.lineWidth = width;
    ctx.strokeStyle = style;
    ctx.beginPath();
    ctx.moveTo(from.u, from.v);
    ctx.lineTo(to.u, to.v);
    ctx.moveTo(to.u, to.v);
    ctx.lineTo(to.u - head * Math.cos(angle - 0.45), to.v - head * Math.sin(angle - 0.45));
    ctx.moveTo(to.u, to.v);
    ctx.lineTo(to.u - head * Math.cos(angle + 0.45), to.v - head * Math.sin(angle + 0.45));
    ctx.stroke();
  };
  draw(5, "#111");
  draw(3, color);
}

function drawRod(ctx) {
  const visible = view.rod.filter((station) => station.origin.inFront);
  if (visible.length === 0) return;
  if (rodSample?.stream === "origin") {
    const colors = { x: "#ff5a5a", y: "#3dff7a", z: "#6ab7ff" };
    for (const station of visible) {
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(station.origin.u, station.origin.v, 4, 0, Math.PI * 2);
      ctx.fill();
      for (const [name, tip] of Object.entries(station.axes)) {
        if (!tip.inFront) continue;
        strokeArrow(ctx, colors[name], station.origin, tip);
        ctx.fillStyle = colors[name];
        ctx.fillText(name, tip.u + 6, tip.v - 6);
      }
    }
    return;
  }
  ctx.beginPath();
  visible.forEach((station, index) => {
    if (index === 0) ctx.moveTo(station.origin.u, station.origin.v);
    else ctx.lineTo(station.origin.u, station.origin.v);
  });
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 2;
  ctx.stroke();
  const colors = { x: "#ff5a5a", y: "#3dff7a", z: "#6ab7ff" };
  for (const station of visible) {
    for (const [name, tip] of Object.entries(station.axes)) {
      if (!tip.inFront) continue;
      ctx.beginPath();
      ctx.moveTo(station.origin.u, station.origin.v);
      ctx.lineTo(tip.u, tip.v);
      ctx.strokeStyle = colors[name];
      ctx.stroke();
      ctx.fillStyle = colors[name];
      ctx.fillText(name, tip.u + 4, tip.v - 4);
    }
  }
}

function showPixels() {
  pixels.textContent = view.projected
    .map((point) =>
      point.inFront ? `${point.name} ${point.u.toFixed(3)} ${point.v.toFixed(3)}` : `${point.name} behind`,
    )
    .join("\n");
}

function currentScene() {
  const width = view.width || 640;
  const height = view.height || 480;
  if (!calibrationState) return fakeScene(width, height);
  return {
    calibration: { ...calibrationState.calibration, width, height },
    pose: calibrationState.pose,
  };
}

function fillMarks() {
  const scene = currentScene();
  const points = scene.points ?? fakeScene(view.width, view.height).points;
  view.projected = points.map((point) => projectPoint(scene.calibration, scene.pose, point));
}

function projectFrame(width, height) {
  view.width = width;
  view.height = height;
  if (rodSample?.stream === "origin") view.projected = [];
  else fillMarks();
  showPixels();
  if (rodSample) applyRod(rodSample);
}

function applyRod(sample, axisLength) {
  rodSample = sample;
  if (axisLength !== undefined) rodAxisM = axisLength;
  if (sample.stream === "origin") view.projected = [];
  else if (view.width > 0) fillMarks();
  const scene = currentScene();
  view.rod = projectPoseField(scene.calibration, scene.pose, sample, rodAxisM);
  document.querySelector("#rod").textContent = formatRod(view.rod);
  showPixels();
  if (view.width > 0) paint(view.mode !== "camera");
}

function showOrigin() {
  if (view.width === 0) useSynthetic();
  if (!calibrationState) {
    applyCalibration(originDemoCalibration(view.width, view.height));
    status.textContent = "Demo pose. The origin is 1 m in front of the lens.";
  }
  applyRod(originArrows(), 0.2);
  if (document.querySelector("#rod").textContent.includes("behind")) {
    status.textContent =
      "Origin is not in front of the camera. Load a pose that places world zero ahead of the lens.";
  }
}

function applyCalibration(input) {
  calibrationState = loadCalibration(input, view.width || 640, view.height || 480);
  if (view.width > 0) projectFrame(view.width, view.height);
}

function syncMotionToggle() {
  motionButton.textContent = motion.visible ? "Hide motion" : "Show motion";
  motionButton.setAttribute("aria-pressed", motion.visible ? "true" : "false");
  motionPanel.hidden = !motion.visible;
}

function renderMotion() {
  if (motion.permission === "denied") {
    imu.textContent = motion.error ? `Motion permission failed: ${motion.error}` : "Motion permission denied.";
    return;
  }
  if (!motion.listening) {
    imu.textContent = "";
    return;
  }
  if (!motion.sample) {
    imu.textContent = "Listening. No motion samples yet.";
    return;
  }
  imu.textContent = formatMotion(motion.sample, motion.count);
}

function onMotion(event) {
  const sample = motionSample(event);
  motion.sample = sample;
  motion.count += 1;
  const noted = noteMotion(clip, sample, performance.now());
  if (noted !== clip) {
    clip = noted;
    renderClip();
  }
  renderMotion();
}

async function enableMotion() {
  if (motion.listening || motion.permission === "denied") return;
  try {
    if (typeof DeviceMotionEvent !== "undefined" && typeof DeviceMotionEvent.requestPermission === "function") {
      const result = await DeviceMotionEvent.requestPermission();
      if (result !== "granted") {
        motion.permission = "denied";
        renderMotion();
        return;
      }
    }
    window.addEventListener("devicemotion", onMotion);
    motion.listening = true;
    motion.permission = "granted";
  } catch (error) {
    motion.permission = "denied";
    motion.error = error.message;
  }
  renderMotion();
}

function useSynthetic() {
  view.mode = "synthetic";
  stage.classList.add("synthetic");
  projectFrame(640, 480);
  paint(true);
  status.textContent = "Synthetic frame 640x480.";
  syncRecordButton();
}

async function useCamera() {
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: "environment" },
    });
  } catch {
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
  }
  video.srcObject = stream;
  await video.play();
  if (video.videoWidth === 0) {
    await new Promise((resolve) => video.addEventListener("loadeddata", resolve, { once: true }));
  }
  view.mode = "camera";
  stage.classList.remove("synthetic");
  stage.classList.add("camera");
  projectFrame(video.videoWidth, video.videoHeight);
  paint(false);
  status.textContent = `Camera ${video.videoWidth}x${video.videoHeight}.`;
  syncRecordButton();
}

async function saveImage(name) {
  const shot = document.createElement("canvas");
  shot.width = view.width;
  shot.height = view.height;
  const ctx = shot.getContext("2d");
  if (view.mode === "camera") {
    ctx.drawImage(video, 0, 0, view.width, view.height);
    paint(false);
    ctx.drawImage(overlay, 0, 0);
  } else {
    paint(true);
    ctx.drawImage(overlay, 0, 0);
  }
  const blob = await new Promise((resolve) => shot.toBlob(resolve, "image/png"));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const response = await fetch("/save", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name,
      width: view.width,
      height: view.height,
      pixels: view.projected,
      pngBase64: btoa(binary),
    }),
  });
  if (!response.ok) throw new Error(await response.text());
  const saved = await response.json();
  status.textContent = `Saved ${name} ${view.width}x${view.height} ${saved.bytes} bytes.`;
}

function syncRecordButton() {
  const playing = view.mode === "camera" && video.readyState >= 2 && video.videoWidth > 0;
  recordButton.disabled = !playing && clip.phase !== "recording";
  recordButton.textContent = clip.phase === "recording" ? "Stop" : "Record";
}

function renderClip() {
  clipText.textContent = formatClip(clip);
  playback.hidden = clipUrl === "";
  download.hidden = clipUrl === "";
  syncRecordButton();
}

function readCameraSettings() {
  const track = video.srcObject?.getVideoTracks?.()[0];
  return cameraSettings(track?.getSettings?.() ?? {}, video.videoWidth, video.videoHeight);
}

function supportedRecordingType() {
  if (typeof MediaRecorder === "undefined") return "";
  return ["video/mp4", "video/webm"].find((type) => MediaRecorder.isTypeSupported(type)) || "";
}

function cancelFrameWatch() {
  if (frameHandle !== 0 && typeof video.cancelVideoFrameCallback === "function") {
    video.cancelVideoFrameCallback(frameHandle);
  }
  frameHandle = 0;
}

function watchFrames() {
  if (typeof video.requestVideoFrameCallback !== "function") {
    clip = withoutFrameTimes(clip);
    return;
  }
  const onFrame = (now, metadata) => {
    if (clip.phase !== "recording") return;
    clip = noteFrame(clip, {
      mediaTimeMs: metadata.mediaTime * 1000,
      performanceMs: now,
      width: metadata.width,
      height: metadata.height,
    });
    renderClip();
    frameHandle = video.requestVideoFrameCallback(onFrame);
  };
  frameHandle = video.requestVideoFrameCallback(onFrame);
}

function rememberClip(blob) {
  if (clipUrl) URL.revokeObjectURL(clipUrl);
  clipUrl = URL.createObjectURL(blob);
  playback.src = clipUrl;
  download.href = clipUrl;
  download.download = blob.type.includes("mp4") ? "clip.mp4" : "clip.webm";
}

function startRecording() {
  if (clip.phase === "recording") return;
  const mimeType = supportedRecordingType();
  if (!mimeType) {
    clip = failClip("This browser cannot record video/mp4 or video/webm.");
    renderClip();
    return;
  }
  const tracks = video.srcObject?.getVideoTracks?.() ?? [];
  if (tracks.length === 0) {
    clip = failClip("The camera has no video track.");
    renderClip();
    return;
  }
  let nextRecorder;
  try {
    nextRecorder = new MediaRecorder(new MediaStream(tracks), { mimeType });
  } catch (error) {
    clip = failClip(error.message);
    renderClip();
    return;
  }
  const chunks = [];
  nextRecorder.addEventListener("dataavailable", (event) => {
    if (event.data.size > 0) chunks.push(event.data);
  });
  nextRecorder.addEventListener("error", (event) => {
    cancelFrameWatch();
    clip = failClip(event.error?.message || "Recorder failed.");
    renderClip();
  });
  nextRecorder.addEventListener("stop", () => {
    cancelFrameWatch();
    if (clip.phase !== "recording") {
      renderClip();
      return;
    }
    const blob = new Blob(chunks, { type: nextRecorder.mimeType || mimeType });
    rememberClip(blob);
    clip = finishClip(clip, readCameraSettings(), performance.now(), blob.type || mimeType, blob.size);
    renderClip();
  });
  clip = beginClip(readCameraSettings(), performance.now());
  recorder = nextRecorder;
  try {
    recorder.start();
  } catch (error) {
    clip = failClip(error.message);
    renderClip();
    return;
  }
  watchFrames();
  renderClip();
}

function stopRecording() {
  cancelFrameWatch();
  if (recorder && recorder.state === "recording") recorder.stop();
}

function recordFor(ms) {
  startRecording();
  if (clip.phase !== "recording") return;
  window.setTimeout(() => {
    if (clip.phase === "recording") stopRecording();
  }, ms);
}

document.querySelector("#synthetic").addEventListener("click", useSynthetic);
document.querySelector("#rod-demo").addEventListener("click", () => {
  if (view.width === 0) useSynthetic();
  applyRod(demoRod(), 0.05);
});
document.querySelector("#origin").addEventListener("click", showOrigin);
document.querySelector("#fx").addEventListener("change", (event) => {
  const scene = currentScene();
  applyCalibration({
    ...scene.calibration,
    fx: Number(event.target.value),
    fy: Number(event.target.value),
    pose: scene.pose,
  });
});
document.querySelector("#calibration-file").addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    applyCalibration(JSON.parse(await file.text()));
    showOrigin();
    if (!document.querySelector("#rod").textContent.includes("behind")) {
      status.textContent = `Calibration loaded from ${file.name}. Origin arrows are on world zero.`;
    }
  } catch (error) {
    status.textContent = `Calibration failed: ${error.message}`;
  }
});
recordButton.addEventListener("click", () => {
  if (clip.phase === "recording") stopRecording();
  else startRecording();
});
motionButton.addEventListener("click", () => {
  motion.visible = !motion.visible;
  syncMotionToggle();
  if (motion.visible) void enableMotion();
  renderMotion();
});
document.querySelector("#camera").addEventListener("click", async () => {
  try {
    await useCamera();
  } catch (error) {
    status.textContent = `Camera failed: ${error.message}`;
  }
});
document.querySelector("#save").addEventListener("click", async () => {
  try {
    await saveImage(`frame-${Date.now()}`);
  } catch (error) {
    status.textContent = `Save failed: ${error.message}`;
  }
});

renderClip();

function connectIngest() {
  const protocol = location.protocol === "https:" ? "wss" : "ws";
  const socket = new WebSocket(`${protocol}://${location.host}/v1/ingest`);
  socket.addEventListener("message", (event) => {
    let sample;
    try {
      sample = JSON.parse(event.data);
    } catch (error) {
      status.textContent = `Rod message was not JSON: ${error.message}`;
      return;
    }
    if (sample.kind !== "pose_field") return;
    if (view.width === 0) useSynthetic();
    applyRod(sample, 0.05);
  });
}

connectIngest();

const query = new URLSearchParams(location.search);
if (query.get("mode") === "synthetic") useSynthetic();
if (query.get("rod") === "1") applyRod(demoRod(), 0.05);
if (query.get("origin") === "1") showOrigin();
if (query.get("mode") === "camera") {
  try {
    await useCamera();
    const recordMs = Number(query.get("recordms"));
    if (Number.isFinite(recordMs) && recordMs > 0) recordFor(recordMs);
  } catch (error) {
    status.textContent = `Camera failed: ${error.message}`;
  }
}
if (query.get("autosave") === "1" && view.mode !== "none") {
  try {
    await saveImage(query.get("name") || view.mode);
  } catch (error) {
    status.textContent = `Save failed: ${error.message}`;
  }
}
