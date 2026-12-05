import { spawn } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fakeScene, projectPoint } from "./project.mjs";

const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const pagePort = Number(process.env.CAMERA_CHECK_PORT || 8731);
const debugPort = Number(process.env.CAMERA_CHECK_DEBUG_PORT || 9229);

const server = spawn(process.execPath, ["server.mjs"], {
  cwd: import.meta.dirname,
  env: { ...process.env, CAMERA_CHECK_PORT: String(pagePort) },
  stdio: ["ignore", "pipe", "pipe"],
});
const profile = await mkdtemp(join(tmpdir(), "xrk-camera-check-"));
const browser = spawn(
  chrome,
  [
    "--headless=new",
    "--disable-gpu",
    "--no-first-run",
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${profile}`,
    "--use-fake-device-for-media-stream",
    "--use-fake-ui-for-media-stream",
    "about:blank",
  ],
  { stdio: "ignore" },
);

function stop() {
  browser.kill("SIGTERM");
  server.kill("SIGTERM");
}

async function waitFor(url) {
  const started = Date.now();
  while (Date.now() - started < 10000) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // Chrome or the server is still starting.
    }
    await delay(100);
  }
  throw new Error(`timed out waiting for ${url}`);
}

function cdp(ws) {
  let next = 0;
  const pending = new Map();
  ws.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    const waiter = pending.get(message.id);
    if (!waiter) return;
    pending.delete(message.id);
    if (message.error) waiter.reject(new Error(message.error.message));
    else waiter.resolve(message.result);
  });
  return (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++next;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
}

async function runMode(mode) {
  const targetUrl = `http://127.0.0.1:${pagePort}/?mode=${mode}&autosave=1&name=${mode}-check`;
  const created = await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(targetUrl)}`, {
    method: "PUT",
  });
  const target = await created.json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });
  const send = cdp(ws);
  let text = "";
  const started = Date.now();
  while (Date.now() - started < 10000) {
    const result = await send("Runtime.evaluate", {
      expression: "document.querySelector('#status').textContent",
      returnByValue: true,
    });
    text = result.result.value || "";
    if (text.startsWith("Saved ") || text.startsWith("Camera failed") || text.startsWith("Save failed")) break;
    await delay(100);
  }
  let imu = "";
  if (mode === "synthetic") {
    await send("Runtime.evaluate", {
      expression: "document.querySelector('#motion').click()",
    });
    const motionStarted = Date.now();
    while (Date.now() - motionStarted < 5000) {
      const result = await send("Runtime.evaluate", {
        expression: "document.querySelector('#imu').textContent",
        returnByValue: true,
      });
      imu = result.result.value || "";
      if (imu.startsWith("Listening.")) break;
      await delay(50);
    }
    const injected = await send("Runtime.evaluate", {
      expression: `(() => {
        try {
          window.dispatchEvent(new DeviceMotionEvent("devicemotion", {
            acceleration: { x: 0.25, y: -0.5, z: 0 },
            accelerationIncludingGravity: { x: 0.25, y: -0.5, z: 9.8 },
            rotationRate: { alpha: 180, beta: 0, gamma: 90 },
            interval: 16
          }));
          return document.querySelector("#imu").textContent;
        } catch (error) {
          return "ERR " + error.message;
        }
      })()`,
      returnByValue: true,
    });
    imu = injected.result.value || "";
    await send("Page.enable");
    const shot = await send("Page.captureScreenshot", { format: "png" });
    await writeFile(join(import.meta.dirname, "out", "imu-screen.png"), Buffer.from(shot.data, "base64"));
    if (!imu.includes("alpha 3.142") || !imu.includes("with gravity 0.250 -0.500 9.800")) {
      throw new Error(`synthetic motion text: ${imu}`);
    }
  }
  ws.close();
  await fetch(`http://127.0.0.1:${debugPort}/json/close/${target.id}`);
  if (!text.startsWith("Saved ")) throw new Error(`${mode}: ${text || "no status"}`);
  const saved = await fetch(`http://127.0.0.1:${pagePort}/out/${mode}-check.json`).then((response) => response.json());
  const scene = fakeScene(saved.width, saved.height);
  for (const point of scene.points) {
    const expected = projectPoint(scene.calibration, scene.pose, point);
    const actual = saved.pixels.find((item) => item.name === point.name);
    if (!expected.inFront) {
      if (actual.inFront) throw new Error(`${mode}: ${point.name} should be behind the camera`);
      continue;
    }
    if (Math.abs(actual.u - expected.u) > 0.01 || Math.abs(actual.v - expected.v) > 0.01) {
      throw new Error(
        `${mode}: ${point.name} pixel ${actual.u},${actual.v} expected ${expected.u},${expected.v}`,
      );
    }
  }
  const png = await fetch(`http://127.0.0.1:${pagePort}/out/${mode}-check.png`);
  const bytes = Buffer.from(await png.arrayBuffer());
  if (bytes[0] !== 0x89 || bytes[1] !== 0x50) throw new Error(`${mode}: saved file is not a png`);
  return { mode, text, width: saved.width, height: saved.height, bytes: bytes.length, imu };
}

async function runRecord() {
  const targetUrl = `http://127.0.0.1:${pagePort}/?mode=camera&recordms=1000`;
  const created = await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(targetUrl)}`, {
    method: "PUT",
  });
  const target = await created.json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });
  const send = cdp(ws);
  let text = "";
  const started = Date.now();
  while (Date.now() - started < 20000) {
    const result = await send("Runtime.evaluate", {
      expression: "document.querySelector('#clip').textContent",
      returnByValue: true,
    });
    text = result.result.value || "";
    if (text.includes("phase ready") || text.includes("phase failed")) break;
    await delay(100);
  }
  const size = await send("Runtime.evaluate", {
    expression:
      "({ width: document.querySelector('#video').videoWidth, height: document.querySelector('#video').videoHeight })",
    returnByValue: true,
  });
  ws.close();
  await fetch(`http://127.0.0.1:${debugPort}/json/close/${target.id}`);
  if (!text.includes("phase ready")) throw new Error(`record: ${text || "no clip"}`);
  const bytes = Number((text.match(/bytes (\d+)/) || [])[1]);
  if (!(bytes > 0)) throw new Error(`record bytes: ${text}`);
  if (!text.includes("settings held yes")) throw new Error(`record settings: ${text}`);
  const { width, height } = size.result.value;
  if (!text.includes(`${width}x${height}`)) throw new Error(`record size ${width}x${height}: ${text}`);
  return { text, bytes, width, height };
}

async function runRod() {
  const targetUrl = `http://127.0.0.1:${pagePort}/?mode=synthetic&rod=1`;
  const created = await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(targetUrl)}`, {
    method: "PUT",
  });
  const target = await created.json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });
  const send = cdp(ws);
  let text = "";
  const started = Date.now();
  while (Date.now() - started < 10000) {
    const result = await send("Runtime.evaluate", {
      expression: "document.querySelector('#rod').textContent",
      returnByValue: true,
    });
    text = result.result.value || "";
    if (text.includes("s 0 320.0 240.0")) break;
    await delay(100);
  }
  if (!text.includes("s 0 320.0 240.0")) throw new Error(`rod: ${text || "no rod"}`);
  const published = {
    version: 1,
    source: "check",
    stream: "rod/main",
    kind: "pose_field",
    frame: "camera",
    clock_id: "check",
    timestamp_ns: "1",
    sequence: 2,
    data: {
      s_m: [0],
      positions_m: [[0.1, 0, 1]],
      quaternions_xyzw: [[0, 0, 0, 1]],
    },
  };
  const publisher = new WebSocket(`ws://127.0.0.1:${pagePort}/v1/ingest`);
  await new Promise((resolve, reject) => {
    publisher.addEventListener("open", resolve, { once: true });
    publisher.addEventListener("error", reject, { once: true });
  });
  publisher.send(JSON.stringify(published));
  const pushed = Date.now();
  while (Date.now() - pushed < 5000) {
    const result = await send("Runtime.evaluate", {
      expression: "document.querySelector('#rod').textContent",
      returnByValue: true,
    });
    text = result.result.value || "";
    if (text.includes("s 0 384.0 240.0")) break;
    await delay(100);
  }
  publisher.close();
  ws.close();
  await fetch(`http://127.0.0.1:${debugPort}/json/close/${target.id}`);
  if (!text.includes("s 0 384.0 240.0")) throw new Error(`rod publish: ${text}`);
  return { text };
}

async function runOrigin() {
  const targetUrl = `http://127.0.0.1:${pagePort}/?mode=synthetic&origin=1`;
  const created = await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(targetUrl)}`, {
    method: "PUT",
  });
  const target = await created.json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });
  const send = cdp(ws);
  let text = "";
  const started = Date.now();
  while (Date.now() - started < 10000) {
    const result = await send("Runtime.evaluate", {
      expression: "document.querySelector('#rod').textContent",
      returnByValue: true,
    });
    text = result.result.value || "";
    if (text.includes("x 448.0 240.0") && text.includes("z 320.0 160.7")) break;
    await delay(100);
  }
  ws.close();
  await fetch(`http://127.0.0.1:${debugPort}/json/close/${target.id}`);
  if (!text.includes("x 448.0 240.0") || !text.includes("z 320.0 160.7")) {
    throw new Error(`origin: ${text || "no origin"}`);
  }
  return { text };
}

try {
  await waitFor(`http://127.0.0.1:${pagePort}/`);
  await waitFor(`http://127.0.0.1:${debugPort}/json/version`);
  const synthetic = await runMode("synthetic");
  const camera = await runMode("camera");
  const record = await runRecord();
  const rod = await runRod();
  const origin = await runOrigin();
  console.log(JSON.stringify({ synthetic, camera, record, rod, origin }));
} finally {
  stop();
}
