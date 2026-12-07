import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmdirSync, writeFileSync } from "node:fs";
import { request, type IncomingHttpHeaders } from "node:http";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import WebSocket from "ws";
import { afterAll, beforeAll, expect, it } from "vitest";

const webRoot = fileURLToPath(new URL("..", import.meta.url));
const require = createRequire(import.meta.url);
const viteBin = join(dirname(require.resolve("vite/package.json")), "bin/vite.js");

const wand = {
  version: 1,
  source: "vrpn",
  stream: "vrpn/Wand",
  kind: "pose",
  frame: "mocap_world",
  data: { position_m: [0.4, 0, 0], quaternion_xyzw: [0, 0, 0, 1] },
};

const markers = {
  kind: "markers",
  points: [{ id: "m1", position_m: [0.1, 0.2, 0.3] }],
};

let dataDir: string;
let child: ChildProcess | null = null;
let log = "";
let httpPort = 0;
let ingestPort = 0;

beforeAll(async () => {
  const http = await freePort();
  const tls = await freePort();
  const ingest = await freePort();
  httpPort = http;
  ingestPort = ingest;
  dataDir = mkdtempSync(join(tmpdir(), "xrk-relay-"));
  const env: NodeJS.ProcessEnv = { ...process.env, XRK_DATA_DIR: dataDir };
  // The dev server skips the relay when Vitest is the parent. This child is the server under test.
  delete env.VITEST;
  delete env.VITEST_WORKER_ID;
  delete env.VITEST_POOL_ID;
  child = spawn(process.execPath, [viteBin], {
    cwd: webRoot,
    env: {
      ...env,
      XRK_PORT: String(http),
      XRK_TLS_PORT: String(tls),
      XRK_INGEST_TOKEN: "relay-test-publisher",
      XRK_INGEST_PORT: String(ingest),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout?.setEncoding("utf8");
  child.stderr?.setEncoding("utf8");
  child.stdout?.on("data", (chunk: string) => {
    log += chunk;
  });
  child.stderr?.on("data", (chunk: string) => {
    log += chunk;
  });
  await waitForOk(`http://127.0.0.1:${http}/api/host`);
});

afterAll(async () => {
  if (!child || child.exitCode !== null) return;
  child.kill("SIGTERM");
  await Promise.race([once(child, "exit"), new Promise((resolve) => setTimeout(resolve, 3000))]);
  if (child.exitCode === null) child.kill("SIGKILL");
});

it("lists the host and the saved cameras", async () => {
  const host = await readJson(`http://127.0.0.1:${httpPort}/api/host`);
  expect(host.addresses).toEqual(expect.any(Array));
  expect(host.httpsPort).toEqual(expect.any(Number));
  const cameras = await readJson(`http://127.0.0.1:${httpPort}/api/cameras`);
  expect(Array.isArray(cameras.cameras)).toBe(true);
});

it("accepts a separate TLS publisher credential only on the measurement endpoint", async () => {
  const local = `http://127.0.0.1:${httpPort}`;
  const { httpsPort } = await readJson(local + "/api/host");
  const tls = `wss://127.0.0.1:${httpsPort}`;
  const ca = readFileSync(join(dataDir, "dev-cert", "cert.pem"));
  const publisher = { ca, headers: { authorization: "Bearer relay-test-publisher" } };
  await expect(openSocket(tls + "/v1/ingest", { ca })).rejects.toThrow();
  await expect(openSocket(tls + "/camera", publisher)).rejects.toThrow();
  await expect(openSocket(`ws://127.0.0.1:${httpPort}/camera`, { origin: "https://foreign.example" })).rejects.toThrow();
  const watcher = await openSocket(`ws://127.0.0.1:${ingestPort}/v1/ingest`);
  const sender = await openSocket(tls + "/v1/ingest", publisher);
  try {
    const inbox = textInbox(watcher);
    watcher.send(JSON.stringify({ role: "desktop" }));
    await inbox.next();
    sender.send(JSON.stringify(wand));
    expect(JSON.parse(await inbox.next()).samples).toContainEqual(expect.objectContaining({ stream: wand.stream }));
  } finally {
    sender.close();
    watcher.close();
  }
});

it("revalidates opencv.js and gzips it when the client accepts gzip", async () => {
  const url = `http://127.0.0.1:${httpPort}/opencv.js`;
  const identity = await httpGet(url, { "accept-encoding": "identity" });
  expect(identity.status).toBe(200);
  const etag = headerText(identity.headers.etag);
  expect(etag.length).toBeGreaterThan(0);
  expect(identity.body.length).toBeGreaterThan(1_000_000);

  const revalidated = await httpGet(url, { "accept-encoding": "identity", "if-none-match": etag });
  expect(revalidated.status).toBe(304);
  expect(revalidated.body.length).toBe(0);
  expect(revalidated.headers["content-encoding"]).toBeUndefined();

  const gzipped = await httpGet(url, { "accept-encoding": "gzip" });
  expect(gzipped.status).toBe(200);
  expect(headerText(gzipped.headers["content-encoding"])).toBe("gzip");
  expect(gunzipSync(gzipped.body).subarray(0, 32).equals(identity.body.subarray(0, 32))).toBe(true);
});

it("tells the desktop when a photo has no phone, then delivers the command", async () => {
  const desktop = await openSocket(`ws://127.0.0.1:${httpPort}/camera`);
  const desk = textInbox(desktop);
  desktop.send(JSON.stringify({ role: "desktop" }));
  desktop.send(JSON.stringify({ command: "photo" }));
  const missing = await readUntil(desk, (text) => jsonStatus(text) === "The phone is not connected.");
  expect(JSON.parse(missing).status).toBe("The phone is not connected.");

  const phone = await openSocket(`ws://127.0.0.1:${httpPort}/camera`);
  const phoneBox = textInbox(phone);
  phone.send(JSON.stringify({ role: "phone", camera: "lab-cam" }));
  const roster = await readUntil(desk, (text) => jsonHasCamera(text, "lab-cam"));
  expect(JSON.parse(roster).cameras).toEqual([{ id: "lab-cam", recording: false }]);

  desktop.send(JSON.stringify({ command: "photo", camera: "lab-cam" }));
  const command = await readUntil(phoneBox, (text) => jsonCommand(text) === "photo");
  expect(JSON.parse(command)).toEqual({ command: "photo" });
  phone.close();
  desktop.close();
});

it("starts and stops recording through the HTTP API", async () => {
  const missing = await fetch(`http://127.0.0.1:${httpPort}/api/recording/start?camera=lab-cam`, { method: "POST" });
  expect(missing.status).toBe(404);

  const phone = await openSocket(`ws://127.0.0.1:${httpPort}/camera`);
  const phoneBox = textInbox(phone);
  phone.send(JSON.stringify({ role: "phone", camera: "lab-cam" }));
  await waitForRecordingCamera("lab-cam");

  const started = await fetch(`http://127.0.0.1:${httpPort}/api/recording/start?camera=lab-cam`, { method: "POST" });
  expect(started.status).toBe(200);
  const startBody = (await started.json()) as { changed: boolean; command: string; camera: string; serverDate: number };
  expect(startBody).toMatchObject({ changed: true, command: "record_start", camera: "lab-cam" });
  expect(typeof startBody.serverDate).toBe("number");
  const startCommand = await readUntil(phoneBox, (text) => jsonCommand(text) === "record_start");
  expect(JSON.parse(startCommand)).toEqual({ command: "record_start" });

  phone.send(JSON.stringify({ recording: true, date: startBody.serverDate, takeId: "take-1" }));
  await waitForRecordingState("lab-cam", true);

  const again = await fetch(`http://127.0.0.1:${httpPort}/api/recording/start`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ camera: "lab-cam" }),
  });
  expect(again.status).toBe(200);
  expect(await again.json()).toMatchObject({ changed: false, recording: true, takeId: "take-1" });

  const status = await readJson(`http://127.0.0.1:${httpPort}/api/recording?camera=lab-cam`);
  expect(status).toMatchObject({ camera: "lab-cam", recording: true, takeId: "take-1" });

  const stopped = await fetch(`http://127.0.0.1:${httpPort}/api/recording/stop?camera=lab-cam`, { method: "POST" });
  expect(stopped.status).toBe(200);
  expect(await stopped.json()).toMatchObject({ changed: true, command: "record_stop", camera: "lab-cam" });
  const stopCommand = await readUntil(phoneBox, (text) => jsonCommand(text) === "record_stop");
  expect(JSON.parse(stopCommand)).toEqual({ command: "record_stop" });
  phone.close();
});

it("retains take history after a failed save and replays concurrent and later retries", async () => {
  const camera = "retry-cam";
  const takeId = "12345678-1234-4123-8123-123456789abc";
  const file = camera + "/clip-1.webm";
  const dir = join(dataDir, "captures", camera);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dataDir, "captures", file), "already painted");
  const sidecar = join(dir, "clip-1.json");
  const post = (id = takeId) => fetch(`http://127.0.0.1:${httpPort}/api/takes`, {
    method: "POST",
    body: JSON.stringify({ file, takeId: id, startedDate: 1, width: 4, height: 4, frames: [], painted: true }),
  });
  const phone = await openSocket(`ws://127.0.0.1:${httpPort}/camera`);
  try {
    phone.send(JSON.stringify({ role: "phone", camera }));
    phone.send(JSON.stringify({ recording: true, date: 42, takeId }));
    await waitForRecordingState(camera, true);
    mkdirSync(sidecar + ".tmp");
    expect((await post()).status).toBe(500);
    rmdirSync(sidecar + ".tmp");
    const replies = await Promise.all([post(), post()]);
    for (const reply of replies) {
      expect(reply.status).toBe(200);
      expect(await reply.json()).toEqual({ file, data: null, look: null });
    }
    const saved = readFileSync(sidecar, "utf8");
    expect(JSON.parse(saved)).toMatchObject({ phoneDate: 42, takeId });
    expect((await post()).status).toBe(200);
    expect((await post("22345678-1234-4123-8123-123456789abc")).status).toBe(409);
    expect(readFileSync(sidecar, "utf8")).toBe(saved);
  } finally {
    phone.close();
  }
});

it("keeps the latest ingest sample and ignores a bad frame", async () => {
  const desktop = await openSocket(`ws://127.0.0.1:${ingestPort}/v1/ingest`);
  const inbox = textInbox(desktop);
  desktop.send(JSON.stringify({ role: "desktop" }));
  await readUntil(inbox, (text) => jsonKind(text) === "scene");

  desktop.send(JSON.stringify(wand));
  const first = await readUntil(inbox, (text) => jsonStreamPosition(text, "vrpn/Wand")?.[0] === 0.4);
  expect(jsonStreamPosition(first, "vrpn/Wand")).toEqual([0.4, 0, 0]);

  desktop.send(JSON.stringify({ ...wand, data: { position_m: [0.1, 0.2, 0.3], quaternion_xyzw: [0, 0, 0, 1] } }));
  const replaced = await readUntil(inbox, (text) => jsonStreamPosition(text, "vrpn/Wand")?.[1] === 0.2);
  const replacedBody = JSON.parse(replaced) as { samples: unknown[] };
  expect(replacedBody.samples).toHaveLength(1);
  expect(jsonStreamPosition(replaced, "vrpn/Wand")).toEqual([0.1, 0.2, 0.3]);

  desktop.send("not-json");
  desktop.send(JSON.stringify({
    version: 1,
    source: "lab-pc",
    stream: "points/tips",
    kind: "point_cloud",
    frame: "camera",
    data: { positions_m: [[0, 0, 1]] },
  }));
  const both = await readUntil(inbox, (text) => jsonStreamPosition(text, "points/tips") !== null);
  expect(jsonStreamPosition(both, "vrpn/Wand")).toEqual([0.1, 0.2, 0.3]);
  expect(JSON.parse(both).samples).toHaveLength(2);

  desktop.send(JSON.stringify({ version: 1, stream: "vrpn/Wand", forget: true }));
  const forgotten = await readUntil(inbox, (text) => jsonKind(text) === "scene" && jsonStreamPosition(text, "vrpn/Wand") === null);
  expect(jsonStreamPosition(forgotten, "points/tips")).toEqual([0, 0, 1]);
  desktop.close();
});

it("drops the samples a sender published when that sender disconnects", async () => {
  const watcher = await openSocket(`ws://127.0.0.1:${ingestPort}/v1/ingest`);
  const inbox = textInbox(watcher);
  watcher.send(JSON.stringify({ role: "desktop" }));
  await readUntil(inbox, (text) => jsonKind(text) === "scene");
  const sender = await openSocket(`ws://127.0.0.1:${ingestPort}/v1/ingest`);
  sender.send(JSON.stringify(wand));
  await readUntil(inbox, (text) => jsonStreamPosition(text, "vrpn/Wand")?.[0] === 0.4);
  sender.close();
  await readUntil(inbox, (text) => jsonKind(text) === "scene" && jsonStreamPosition(text, "vrpn/Wand") === null);
  watcher.close();
});

it("forwards a marker cloud to the desktop", async () => {
  const desktop = await openSocket(`ws://127.0.0.1:${httpPort}/markers`);
  const inbox = textInbox(desktop);
  desktop.send(JSON.stringify({ role: "desktop" }));
  const published = JSON.stringify(markers);
  desktop.send(published);
  const received = await readUntil(inbox, (text) => text.includes("\"m1\""));
  expect(JSON.parse(received)).toEqual(markers);
  desktop.close();
});

it("sends picture look changes to a connected phone and to one that joins later", async () => {
  const desktop = await openSocket(`ws://127.0.0.1:${httpPort}/camera`);
  const phone = await openSocket(`ws://127.0.0.1:${httpPort}/camera`);
  const sockets: WebSocket[] = [desktop, phone];
  try {
    const phoneBox = textInbox(phone);
    desktop.send(JSON.stringify({ role: "desktop" }));
    phone.send(JSON.stringify({ role: "phone", camera: "look-phone" }));
    const look = {
      contrast: 0,
      opacity: 0.25,
      debug: false,
      fixture: false,
      stream: true,
      origin: false,
      bodies: false,
      axes: false,
      markers: true,
      axisM: 0.2,
      finM: 0.04,
      markerPx: 9,
    };
    desktop.send(JSON.stringify(look));
    const live = await readUntil(phoneBox, (text) => parseObject(text)?.opacity === 0.25);
    expect(JSON.parse(live)).toMatchObject(look);

    const late = await openSocket(`ws://127.0.0.1:${httpPort}/camera`);
    sockets.push(late);
    const lateBox = textInbox(late);
    late.send(JSON.stringify({ role: "phone", camera: "look-phone-late" }));
    const caught = await readUntil(lateBox, (text) => parseObject(text)?.markerPx === 9);
    expect(JSON.parse(caught)).toMatchObject(look);
  } finally {
    for (const socket of sockets) {
      if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) socket.close();
    }
  }
});

it("drops the first phone when a second tab uses the same camera id", async () => {
  const desktop = await openSocket(`ws://127.0.0.1:${httpPort}/camera`);
  const desk = textInbox(desktop);
  const sockets: WebSocket[] = [desktop];
  try {
    desktop.send(JSON.stringify({ role: "desktop" }));
    const first = await openSocket(`ws://127.0.0.1:${httpPort}/camera`);
    sockets.push(first);
    first.send(JSON.stringify({ role: "phone", camera: "lab-cam" }));
    await readUntil(desk, (text) => jsonHasCamera(text, "lab-cam"));

    const closed = waitClose(first);
    const second = await openSocket(`ws://127.0.0.1:${httpPort}/camera`);
    sockets.push(second);
    const roster = readUntil(desk, (text) => {
      const value = parseObject(text);
      return value !== null && Array.isArray(value.cameras) && value.cameras.length === 1 && jsonHasCamera(text, "lab-cam");
    });
    second.send(JSON.stringify({ role: "phone", camera: "lab-cam" }));
    expect(await closed).toBe(4000);
    expect(JSON.parse(await roster).cameras).toEqual([{ id: "lab-cam", recording: false }]);
  } finally {
    for (const socket of sockets) {
      if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) socket.close();
    }
  }
});

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

async function waitForRecordingCamera(id: string): Promise<void> {
  const deadline = Date.now() + 8_000;
  while (Date.now() < deadline) {
    const status = await readJson(`http://127.0.0.1:${httpPort}/api/recording`);
    const cameras = Array.isArray(status.cameras) ? status.cameras : [];
    if (cameras.some((item) => isRecord(item) && item.id === id)) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`camera ${id} did not appear in /api/recording`);
}

async function waitForRecordingState(id: string, recording: boolean): Promise<void> {
  const deadline = Date.now() + 8_000;
  while (Date.now() < deadline) {
    const status = await readJson(`http://127.0.0.1:${httpPort}/api/recording?camera=${encodeURIComponent(id)}`);
    if (status.camera === id && status.recording === recording) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`camera ${id} did not report recording=${recording}`);
}

async function waitForOk(url: string): Promise<void> {
  const deadline = Date.now() + 60_000;
  let last = "";
  while (Date.now() < deadline) {
    if (child?.exitCode !== null) break;
    try {
      const res = await fetch(url);
      if (res.ok) return;
      last = `status ${res.status}`;
    } catch (error) {
      last = error instanceof Error ? error.message : "fetch failed";
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`server did not start (${last})\n${log}`);
}

async function readJson(url: string): Promise<Record<string, unknown>> {
  const res = await fetch(url);
  expect(res.status).toBe(200);
  const body: unknown = await res.json();
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw new Error("body is not an object");
  return body as Record<string, unknown>;
}

function httpGet(url: string, headers: Record<string, string>): Promise<{ status: number; headers: IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = request(url, { headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => {
        chunks.push(chunk);
      });
      res.on("end", () => {
        resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) });
      });
    });
    req.setTimeout(15_000, () => {
      req.destroy(new Error(`request timed out ${url}`));
    });
    req.on("error", reject);
    req.end();
  });
}

function headerText(value: string | string[] | undefined): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value[0] ?? "";
  return "";
}

function waitClose(socket: WebSocket): Promise<number> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("socket did not close")), 8_000);
    socket.once("close", (code: number) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
}

function openSocket(url: string, options: WebSocket.ClientOptions = {}): Promise<WebSocket> {
  const socket = new WebSocket(url, options);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.terminate();
      reject(new Error(`socket did not open ${url}`));
    }, 5000);
    socket.once("open", () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

function textInbox(socket: WebSocket): { next: () => Promise<string> } {
  const pending: string[] = [];
  const waiters: Array<(value: string) => void> = [];
  socket.on("message", (data: WebSocket.RawData, isBinary: boolean) => {
    if (isBinary) return;
    const text = data.toString();
    const waiter = waiters.shift();
    if (waiter) waiter(text);
    else pending.push(text);
  });
  return {
    next: () => {
      const queued = pending.shift();
      if (queued !== undefined) return Promise.resolve(queued);
      return new Promise((resolve) => waiters.push(resolve));
    },
  };
}

async function readUntil(inbox: { next: () => Promise<string> }, pred: (text: string) => boolean): Promise<string> {
  const deadline = Date.now() + 8_000;
  while (Date.now() < deadline) {
    const remaining = deadline - Date.now();
    const text = await Promise.race([
      inbox.next(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("no socket message")), remaining)),
    ]);
    if (pred(text)) return text;
  }
  throw new Error("expected socket message did not arrive");
}

function jsonStatus(text: string): string | null {
  const value = parseObject(text);
  return value && typeof value.status === "string" ? value.status : null;
}

function jsonCommand(text: string): string | null {
  const value = parseObject(text);
  return value && typeof value.command === "string" ? value.command : null;
}

function jsonKind(text: string): string | null {
  const value = parseObject(text);
  return value && typeof value.kind === "string" ? value.kind : null;
}

function jsonHasCamera(text: string, id: string): boolean {
  const value = parseObject(text);
  if (!value || !Array.isArray(value.cameras)) return false;
  return value.cameras.some((item) => isRecord(item) && item.id === id);
}

function jsonStreamPosition(text: string, stream: string): number[] | null {
  const value = parseObject(text);
  if (!value || !Array.isArray(value.samples)) return null;
  for (const item of value.samples) {
    if (!isRecord(item) || item.stream !== stream || !isRecord(item.data)) continue;
    const position = item.data.position_m ?? item.data.positions_m;
    if (Array.isArray(position) && position.every((entry) => typeof entry === "number")) return position as number[];
    if (Array.isArray(position) && Array.isArray(position[0]) && position[0].every((entry) => typeof entry === "number")) {
      return position[0] as number[];
    }
  }
  return null;
}

function parseObject(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
