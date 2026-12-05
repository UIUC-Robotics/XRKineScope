import { formatMotion, motionSample } from "./imu.mjs";
import { fakeScene, projectPoint } from "./project.mjs";

const video = document.querySelector("#video");
const overlay = document.querySelector("#overlay");
const stage = document.querySelector("#stage");
const status = document.querySelector("#status");
const pixels = document.querySelector("#pixels");
const imu = document.querySelector("#imu");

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
};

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
  ctx.font = "14px sans-serif";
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

function showPixels() {
  pixels.textContent = view.projected
    .map((point) =>
      point.inFront ? `${point.name} ${point.u.toFixed(3)} ${point.v.toFixed(3)}` : `${point.name} behind`,
    )
    .join("\n");
}

function projectFrame(width, height) {
  const scene = fakeScene(width, height);
  view.width = width;
  view.height = height;
  view.projected = scene.points.map((point) => projectPoint(scene.calibration, scene.pose, point));
  showPixels();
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
  motion.sample = motionSample(event);
  motion.count += 1;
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

document.querySelector("#synthetic").addEventListener("click", useSynthetic);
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

const query = new URLSearchParams(location.search);
if (query.get("mode") === "synthetic") useSynthetic();
if (query.get("mode") === "camera") {
  try {
    await useCamera();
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
