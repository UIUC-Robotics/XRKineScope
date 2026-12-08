import { buildDevicePages, deviceApi, devicePairing, loadDevicePairing, localController, refuseUnpaired, sameOrigin } from "./device-access";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { createReadStream, mkdirSync, readFileSync, renameSync, statSync } from "node:fs";
import { copyFile, mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { EventEmitter } from "node:events";
import { createServer as createHttp, type IncomingMessage, type ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import { createServer as createHttps } from "node:https";
import { networkInterfaces, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { createGzip } from "node:zlib";
import { fileURLToPath } from "node:url";
import { WebSocket, WebSocketServer, type RawData } from "ws";
import type { Plugin } from "vite";
import { scanPageHtml } from "./src/pair-scan";
import { parseCloud, parseExtrinsic, serializeExtrinsic, type ExtrinsicFile } from "./src/anchors";
import {
  bodyTaken,
  cameraSummaries,
  packFrame,
  parseCameraId,
  parseCameraStore,
  replaceCamera,
  serializeCameraStore,
  type StoredCamera,
} from "./src/cameras";
import { natNetFrame } from "./src/natnet";
import { forgetStream, rememberSample, sceneMessage, type SceneSample } from "./src/scene";
import { poseMoved, VrpnSession, type VrpnPose } from "./src/vrpn";
import { bakeFrames } from "./src/burn";
import { paintTakeFrame, takeNeedsBake, type TimedLook, type TimedScene } from "./src/compose";
import { textRoute, type CaptureCommand, type PictureLook } from "./src/control";
import { dateForMediaTime, mediaTimeAt, parseTake, type TakeRequest, type TimedMarkers } from "./src/overlay";
import { replacedPhoneCode } from "./src/link";
import { parseCalibrationCache, type CalibrationCache } from "./src/session";
import { iniValue, parseIni, type IniSections } from "./src/ini";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const opencvPath = fileURLToPath(new URL("../node_modules/@techstark/opencv-js/dist/opencv.js", import.meta.url));
const stateRoot = process.env.XRK_DATA_DIR?.trim() || repoRoot;
const cachePath = join(stateRoot, "calibration-cache.json");
const cacheTmpPath = join(stateRoot, "calibration-cache.json.tmp");
const extrinsicPath = join(stateRoot, "extrinsic.json");
const extrinsicTmpPath = join(stateRoot, "extrinsic.json.tmp");
const camerasPath = join(stateRoot, "cameras.json");
const camerasTmpPath = join(stateRoot, "cameras.json.tmp");
const capturesDir = join(stateRoot, "captures");
const rootConfigPath = join(repoRoot, "config.ini");

let rootConfig: IniSections | null = null;

function loadRootConfig(): IniSections {
  if (rootConfig) return rootConfig;
  try {
    rootConfig = parseIni(readFileSync(rootConfigPath, "utf8"));
  } catch {
    rootConfig = {};
  }
  return rootConfig;
}

function configString(section: string, key: string, fallback: string): string {
  const fromIni = iniValue(loadRootConfig(), section, key);
  return fromIni === undefined ? fallback : fromIni;
}

export function httpPort(): number {
  return Number(process.env.XRK_PORT || 8731);
}

export function tlsPort(): number {
  return Number(process.env.XRK_TLS_PORT || 8732);
}

export function ingestPort(): number {
  return Number(process.env.XRK_INGEST_PORT || 8733);
}

export function natnetGroup(): string {
  return process.env.XRK_NATNET_GROUP?.trim() || configString("natnet", "group", "239.255.42.99");
}

export function natnetPort(): number {
  return Number(process.env.XRK_NATNET_PORT || configString("natnet", "port", "1511"));
}

export function vrpnHost(): string {
  if (process.env.XRK_VRPN_HOST !== undefined) return process.env.XRK_VRPN_HOST.trim();
  return configString("vrpn", "host", "").trim();
}

export function vrpnPort(): string {
  return process.env.XRK_VRPN_PORT?.trim() || configString("vrpn", "port", "3883");
}

type TakeLog = {
  phoneDate: number;
  serverDate: number;
  markers: TimedMarkers[];
  looks: TimedLook[];
  scenes: TimedScene[];
};

type PhoneLink = {
  camera: string;
  recording: boolean;
  takeId: string | null;
};

type Relay = {
  frames: Map<string, Buffer>;
  desktops: Set<WebSocket>;
  phones: Map<WebSocket, PhoneLink>;
  markerText: string | null;
  markerDesktops: Set<WebSocket>;
  samples: Map<string, SceneSample>;
  ingestDesktops: Set<WebSocket>;
  takes: Map<string, TakeLog>;
  look: PictureLook | null;
};

type RouteContext = {
  tlsPort: number;
  hosts: string[];
  invite: string;
  relay: Relay;
};

export function xrkDev(): Plugin {
  const relay = createRelay();
  let booted = false;
  return {
    name: "xrk-pages",
    enforce: "pre",
    async configureServer(server) {
      const pairing = loadDevicePairing(devCertDirectory());
      const tls = tlsPort();
      const addresses = lanAddresses();
      const hosts = addresses.length > 0 ? addresses : ["127.0.0.1"];
      const context = { tlsPort: tls, hosts, relay, invite: pairing.invite };
      server.middlewares.use((req, res, next) => {
        if (!localController(req)) { res.writeHead(403).end(); return; }
        if (serveOpenCv(req, res)) return;
        route(req, res, next, context).catch((error: unknown) => {
          if (res.headersSent) return;
          const message = error instanceof Error ? error.message : "error";
          res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
          res.end(message);
        });
      });
      if (process.env.VITEST || booted || !server.httpServer) return;
      booted = true;
      const certificate = loadDevCertificate(devCertDirectory(), addresses);
      const pages = certificate ? await buildDevicePages(join(repoRoot, "web")) : null;
      attachRelay(server.httpServer, relay);
      server.httpServer.once("listening", () => {
        const bound = server.httpServer?.address();
        const port = typeof bound === "object" && bound ? bound.port : httpPort();
        console.log(`XRKineScope http://127.0.0.1:${port}`);
        let vrpn: ChildProcess | null = null;
        const configuredHost = vrpnHost();
        const natnet = listenNatNet(relay, (host) => {
          if (vrpn || configuredHost) return;
          vrpn = listenVrpn(relay, host);
        });
        if (configuredHost) vrpn = listenVrpn(relay, configuredHost);
        const ingestHttp = createHttp((_req, res) => {
          res.writeHead(404);
          res.end();
        });
        attachIngest(ingestHttp, relay);
        ingestHttp.on("error", (error) => {
          console.log(`XRKineScope ingest unavailable: ${error.message}`);
        });
        ingestHttp.listen(ingestPort(), "127.0.0.1", () => {
          console.log(`XRKineScope ingest ws://127.0.0.1:${ingestPort()}/v1/ingest`);
        });
        server.httpServer?.on("close", () => {
          natnet.kill();
          vrpn?.kill();
          ingestHttp.close();
        });
        if (!certificate) {
          console.log("xrkinescope https unavailable: openssl did not write a certificate");
          return;
        }
        const scanHtml = scanPageHtml();
        const httpsServer = createHttps(certificate, (req, res) => {
          if (pairing.redeem(req, res)) return;
          if (!pairing.paired(req) || !sameOrigin(req, "https")) {
            refuseUnpaired(req, res, scanHtml);
            return;
          }
          const path = pathname(req.url);
          if (deviceApi(req.method, path)) {
            void route(req, res, () => res.writeHead(404).end(), context).catch(() => res.writeHead(500).end());
            return;
          }
          if (serveOpenCv(req, res)) return;
          const file = pages?.get(path === "/" ? "/phone.html" : path);
          if (!file || (req.method !== "GET" && req.method !== "HEAD")) {
            res.writeHead(404).end();
            return;
          }
          res.writeHead(200, { "content-type": file.type, "cache-control": "no-store" });
          res.end(req.method === "HEAD" ? undefined : file.body);
        });
        attachRelay(httpsServer, relay, pairing);
        httpsServer.on("error", (error) => {
          console.log(`XRKineScope https unavailable: ${error.message}`);
        });
        httpsServer.listen(tls, "0.0.0.0", () => {
          for (const host of hosts) console.log(`XRKineScope https://${host}:${tls}`);
        });
        server.httpServer?.on("close", () => {
          httpsServer.close();
        });
      });
    },
  };
}

function serveOpenCv(req: IncomingMessage, res: ServerResponse): boolean {
  if (req.method !== "GET" && req.method !== "HEAD") return false;
  if (pathname(req.url) !== "/opencv.js") return false;
  const info = statSync(opencvPath);
  const token = `${info.size}-${info.mtimeMs}`;
  const gzip = headerValue(req.headers["accept-encoding"]).toLowerCase().includes("gzip");
  const etag = gzip ? `${token}-gzip` : token;
  res.setHeader("content-type", "text/javascript; charset=utf-8");
  res.setHeader("cache-control", "no-cache");
  res.setHeader("vary", "accept-encoding");
  res.setHeader("etag", `"${etag}"`);
  if (noneMatch(headerValue(req.headers["if-none-match"]), etag)) {
    res.statusCode = 304;
    res.end();
    return true;
  }
  if (gzip) res.setHeader("content-encoding", "gzip");
  if (req.method === "HEAD") {
    res.end();
    return true;
  }
  const file = createReadStream(opencvPath);
  if (gzip) file.pipe(createGzip()).pipe(res);
  else file.pipe(res);
  return true;
}

function noneMatch(header: string, etag: string): boolean {
  for (const part of header.split(",")) {
    let value = part.trim();
    if (value.startsWith("W/")) value = value.slice(2).trim();
    if (value.length >= 2 && value.startsWith("\"") && value.endsWith("\"")) value = value.slice(1, -1);
    if (value === etag) return true;
  }
  return false;
}

async function route(
  req: IncomingMessage,
  res: ServerResponse,
  next: (error?: unknown) => void,
  ctx: RouteContext,
): Promise<void> {
  const path = pathname(req.url);
  if (!path.startsWith("/api/")) {
    next();
    return;
  }
  if (path === "/api/host" && req.method === "GET") {
    sendJson(res, 200, { httpsPort: ctx.tlsPort, addresses: ctx.hosts, invite: ctx.invite });
    return;
  }
  if (path === "/api/cameras" && req.method === "GET") {
    const cameras = await withCameras(async (stored) => ({ cameras: null, result: cameraSummaries(stored) }));
    sendJson(res, 200, { cameras });
    return;
  }
  const camera = cameraParam(req.url);
  if (camera === false) {
    sendJson(res, 400, { error: "bad camera" });
    return;
  }
  if (path === "/api/calibration" && req.method === "GET") {
    const cache = camera ? await calibrationFor(camera) : await readCalibration();
    sendJson(res, 200, { cache });
    return;
  }
  if (path === "/api/calibration" && req.method === "PUT") {
    await putCalibration(req, res, camera);
    return;
  }
  if (path === "/api/extrinsic" && req.method === "GET") {
    const extrinsic = camera ? await extrinsicFor(camera) : await readExtrinsic();
    sendJson(res, 200, { extrinsic });
    return;
  }
  if (path === "/api/extrinsic" && req.method === "PUT") {
    await putExtrinsic(req, res, camera, ctx.relay);
    return;
  }
  if (path === "/api/extrinsic" && req.method === "DELETE") {
    await deleteExtrinsic(res, camera, ctx.relay);
    return;
  }
  if (path === "/api/photos" && req.method === "POST") {
    await writeCapture(req, res, "photo", camera);
    return;
  }
  if (path === "/api/clips" && req.method === "POST") {
    await writeCapture(req, res, "clip", camera);
    return;
  }
  if (path === "/api/takes" && req.method === "POST") {
    await putTake(req, res, ctx.relay);
    return;
  }
  if (path === "/api/recording" && req.method === "GET") {
    sendJson(res, 200, recordingStatus(ctx.relay, camera));
    return;
  }
  if (path === "/api/recording/start" && req.method === "POST") {
    await postRecording(req, res, ctx.relay, "record_start", camera);
    return;
  }
  if (path === "/api/recording/stop" && req.method === "POST") {
    await postRecording(req, res, ctx.relay, "record_stop", camera);
    return;
  }
  sendJson(res, 404, { error: "not found" });
}

async function readCalibration(): Promise<CalibrationCache | null> {
  let text: string;
  try {
    text = await readFile(cachePath, "utf8");
  } catch (error) {
    if (isEnoent(error)) return null;
    throw error;
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  return parseCalibrationCache(value);
}

async function putCalibration(req: IncomingMessage, res: ServerResponse, camera: string | null): Promise<void> {
  const body = await readBody(req);
  let value: unknown;
  try {
    value = JSON.parse(body.toString("utf8"));
  } catch {
    sendJson(res, 400, { error: "bad calibration" });
    return;
  }
  const cache = parseCalibrationCache(value);
  if (!cache) {
    sendJson(res, 400, { error: "bad calibration" });
    return;
  }
  if (!camera) {
    await writeFile(cacheTmpPath, `${JSON.stringify(cache, null, 2)}\n`);
    await rename(cacheTmpPath, cachePath);
    sendJson(res, 200, { cache });
    return;
  }
  await withCameras(async (stored) => {
    const prev = stored.find((item) => item.id === camera);
    return {
      cameras: replaceCamera(stored, { id: camera, cache, extrinsic: prev?.extrinsic ?? null }),
      result: null,
    };
  });
  sendJson(res, 200, { cache });
}

async function writeCapture(
  req: IncomingMessage,
  res: ServerResponse,
  kind: "photo" | "clip",
  camera: string | null,
): Promise<void> {
  const body = await readBody(req);
  if (!camera) {
    sendJson(res, 400, { error: "bad camera" });
    return;
  }
  if (body.length === 0) {
    sendJson(res, 400, { error: "empty body" });
    return;
  }
  const dir = join(capturesDir, camera);
  await mkdir(dir, { recursive: true });
  const name =
    kind === "photo"
      ? `photo-${Date.now()}.jpg`
      : `clip-${Date.now()}.${clipExtension(headerValue(req.headers["content-type"]))}`;
  await writeFile(join(dir, name), body);
  sendJson(res, 200, { file: `${camera}/${name}` });
}

async function putTake(req: IncomingMessage, res: ServerResponse, relay: Relay): Promise<void> {
  const body = await readBody(req);
  let value: unknown;
  try {
    value = JSON.parse(body.toString("utf8"));
  } catch {
    sendJson(res, 400, { error: "bad take" });
    return;
  }
  const take = parseTake(value);
  if (!take) {
    sendJson(res, 400, { error: "bad take" });
    return;
  }
  const key = jsonPathFor(join(capturesDir, take.file));
  const active = finalizing.get(key);
  if (active && (active.id !== take.takeId || active.file !== take.file)) {
    sendJson(res, 409, { error: "clip already claimed" });
    return;
  }
  const job = active?.job ?? finalizeTake(take, relay, key).finally(() => finalizing.delete(key));
  if (!active) finalizing.set(key, { id: take.takeId, file: take.file, job });
  const result = await job;
  if (result === "conflict") sendJson(res, 409, { error: "clip already claimed" });
  else sendJson(res, 200, { file: take.file, data: null, look: result });
}

type FinalizeResult = boolean | null | "conflict";
const finalizing = new Map<string, { id: string; file: string; job: Promise<FinalizeResult> }>();

async function finalizeTake(take: TakeRequest, relay: Relay, path: string): Promise<FinalizeResult> {
  const cameraPath = join(capturesDir, take.file);
  const log = relay.takes.get(take.takeId);
  let sidecar = {
    takeId: take.takeId,
    file: take.file,
    startedDate: take.startedDate,
    phoneDate: log?.phoneDate ?? take.startedDate,
    serverDate: log?.serverDate ?? take.startedDate,
    frameRate: take.frameRate,
    frames: take.frames,
    markers: log?.markers ?? [],
    looks: log?.looks ?? [],
    scenes: log?.scenes ?? [],
  };
  try {
    const saved = JSON.parse(await readFile(path, "utf8"));
    if (saved?.takeId !== take.takeId || saved.file !== take.file) return "conflict";
    if (saved.lookApplied === true || saved.lookApplied === null) return saved.lookApplied;
    sidecar = saved;
  } catch (error) {
    if (!isEnoent(error)) throw error;
    await stat(cameraPath);
    await writeSidecar(path, sidecar);
  }
  relay.takes.delete(take.takeId);
  for (const link of relay.phones.values()) {
    if (link.takeId === take.takeId) link.takeId = null;
  }
  const { markers, looks, scenes, phoneDate, serverDate } = sidecar;
  const cache = take.camera ? await calibrationFor(take.camera) : await readCalibration();
  const extrinsicFile = take.camera ? await extrinsicFor(take.camera) : await readExtrinsic();
  const extrinsic = extrinsicFile ? parseExtrinsic(extrinsicFile) : null;
  let lookApplied: boolean | null = null;
  if (!take.painted && takeNeedsBake(take.look, looks, markers, scenes, extrinsic)) {
    lookApplied = await bakeSavedTake(cameraPath, (frame, index, fps, width, height) => {
      const onPhone = dateForMediaTime(take.frames, mediaTimeAt(take.frames, index, fps), phoneDate);
      paintTakeFrame(
        frame,
        width,
        height,
        serverDate + (onPhone - phoneDate),
        cache,
        extrinsic,
        looks,
        markers,
        scenes,
        take.look,
        take.glyphPx,
      );
    });
  }
  if (lookApplied !== false) await writeSidecar(path, { ...sidecar, lookApplied });
  return lookApplied;
}

async function writeSidecar(path: string, value: object): Promise<void> {
  const temp = path + ".tmp";
  await writeFile(temp, JSON.stringify(value) + "\n");
  await rename(temp, path);
}

async function bakeSavedTake(
  cameraPath: string,
  paint: (frame: Uint8Array, index: number, fps: number, width: number, height: number) => void,
): Promise<boolean> {
  const raw = `${cameraPath}.raw`;
  try {
    await stat(raw);
  } catch (error) {
    if (!isEnoent(error)) throw error;
    await copyFile(cameraPath, raw + ".tmp");
    await rename(raw + ".tmp", raw);
  }
  const ext = cameraPath.slice(cameraPath.lastIndexOf("."));
  const file = basename(cameraPath);
  const temp = join(dirname(cameraPath), `.${file}.baking${ext}`);
  console.log(`XRKineScope bake ${file}`);
  let shown = 0;
  const baked = await bakeFrames(raw, temp, paint, (index, total) => {
    const now = Date.now();
    if (now < shown) return;
    shown = now + 1000;
    console.log(bakeProgress(file, index, total));
  });
  if (!baked) {
    console.log(`XRKineScope bake ${file} failed`);
    return false;
  }
  await rename(temp, cameraPath);
  console.log(`XRKineScope bake ${file} done`);
  return true;
}

function bakeProgress(file: string, index: number, total: number): string {
  const done = index + 1;
  if (!(total > 0)) return `XRKineScope bake ${file} ${done}`;
  const pct = Math.min(100, Math.round((done / total) * 100));
  const slots = 20;
  const filled = Math.min(slots, Math.round((pct / 100) * slots));
  return `XRKineScope bake ${file} [${"#".repeat(filled)}${"-".repeat(slots - filled)}] ${pct}% ${done}/${total}`;
}

function jsonPathFor(cameraPath: string): string {
  return cameraPath.replace(/\.[^.]+$/, ".json");
}

function parseJsonText(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function readExtrinsic(): Promise<ExtrinsicFile | null> {
  let text: string;
  try {
    text = await readFile(extrinsicPath, "utf8");
  } catch (error) {
    if (isEnoent(error)) return null;
    throw error;
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = parseExtrinsic(value);
  if (!parsed) return null;
  return serializeExtrinsic(
    parsed.pose,
    parsed.rms,
    parsed.width,
    parsed.height,
    parsed.savedAt,
    parsed.body,
    parsed.bodyAt,
    parsed.views,
  );
}

async function putExtrinsic(req: IncomingMessage, res: ServerResponse, camera: string | null, relay: Relay): Promise<void> {
  const body = await readBody(req);
  let value: unknown;
  try {
    value = JSON.parse(body.toString("utf8"));
  } catch {
    sendJson(res, 400, { error: "bad extrinsic" });
    return;
  }
  const parsed = parseExtrinsic(value);
  if (!parsed) {
    sendJson(res, 400, { error: "bad extrinsic" });
    return;
  }
  const saved = serializeExtrinsic(
    parsed.pose,
    parsed.rms,
    parsed.width,
    parsed.height,
    parsed.savedAt,
    parsed.body,
    parsed.bodyAt,
    parsed.views,
  );
  if (!camera) {
    await writeFile(extrinsicTmpPath, `${JSON.stringify(saved, null, 2)}\n`);
    await rename(extrinsicTmpPath, extrinsicPath);
    sendJson(res, 200, saved);
    return;
  }
  const taken = await withCameras(async (stored) => {
    if (bodyTaken(stored, camera, saved.body ?? null)) return { cameras: null, result: true };
    const prev = stored.find((item) => item.id === camera);
    return {
      cameras: replaceCamera(stored, { id: camera, cache: prev?.cache ?? null, extrinsic: saved }),
      result: false,
    };
  });
  if (taken) {
    sendJson(res, 409, { error: "That rigid body is already on another camera." });
    return;
  }
  sendExtrinsic(relay, camera, saved);
  sendJson(res, 200, saved);
}

async function deleteExtrinsic(res: ServerResponse, camera: string | null, relay: Relay): Promise<void> {
  if (!camera) {
    sendJson(res, 400, { error: "bad camera" });
    return;
  }
  const cleared = await withCameras(async (stored) => {
    const prev = stored.find((item) => item.id === camera);
    if (!prev) return { cameras: null, result: false };
    return { cameras: replaceCamera(stored, { id: camera, cache: prev.cache, extrinsic: null }), result: true };
  });
  if (!cleared) {
    sendJson(res, 404, { error: "no camera" });
    return;
  }
  sendExtrinsic(relay, camera, null);
  sendJson(res, 200, { extrinsic: null });
}

let storeTail: Promise<void> = Promise.resolve();

function withCameras<T>(
  job: (cameras: readonly StoredCamera[]) => Promise<{ cameras: readonly StoredCamera[] | null; result: T }>,
): Promise<T> {
  const run = storeTail.then(async () => {
    const cameras = await readCameraFile();
    const out = await job(cameras);
    if (out.cameras) await writeCameraFile(out.cameras);
    return out.result;
  });
  storeTail = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function readCameraFile(): Promise<StoredCamera[]> {
  let text: string;
  try {
    text = await readFile(camerasPath, "utf8");
  } catch (error) {
    if (isEnoent(error)) return [];
    throw error;
  }
  const parsed = parseCameraStore(parseJsonText(text));
  if (!parsed) throw new Error("bad cameras");
  return parsed;
}

async function writeCameraFile(cameras: readonly StoredCamera[]): Promise<void> {
  await writeFile(camerasTmpPath, `${JSON.stringify(serializeCameraStore(cameras), null, 2)}\n`);
  await rename(camerasTmpPath, camerasPath);
}

async function calibrationFor(id: string): Promise<ReturnType<typeof parseCalibrationCache>> {
  return withCameras(async (stored) => {
    const found = stored.find((item) => item.id === id);
    if (found) return { cameras: null, result: found.cache };
    if (stored.some((item) => item.cache)) return { cameras: null, result: null };
    const legacy = await readCalibration();
    if (!legacy) return { cameras: null, result: null };
    const pose = await readExtrinsic();
    return { cameras: replaceCamera(stored, { id, cache: legacy, extrinsic: pose }), result: legacy };
  });
}

async function extrinsicFor(id: string): Promise<ExtrinsicFile | null> {
  return withCameras(async (stored) => {
    const found = stored.find((item) => item.id === id);
    if (found) return { cameras: null, result: found.extrinsic };
    if (stored.some((item) => item.extrinsic)) return { cameras: null, result: null };
    const pose = await readExtrinsic();
    if (!pose) return { cameras: null, result: null };
    const legacy = await readCalibration();
    return { cameras: replaceCamera(stored, { id, cache: legacy, extrinsic: pose }), result: pose };
  });
}

function cameraParam(url: string | undefined): string | null | false {
  const raw = url ?? "";
  const queryAt = raw.indexOf("?");
  if (queryAt === -1) return null;
  const params = new URLSearchParams(raw.slice(queryAt + 1));
  if (!params.has("camera")) return null;
  return parseCameraId(params.get("camera")) ?? false;
}

function createRelay(): Relay {
  return {
    frames: new Map(),
    desktops: new Set(),
    phones: new Map(),
    markerText: null,
    markerDesktops: new Set(),
    samples: new Map(),
    ingestDesktops: new Set(),
    takes: new Map(),
    look: null,
  };
}

let looseCamera = 0;

function accept(relay: Relay, socket: WebSocket, phoneOnly: boolean) {
  let role: "phone" | "desktop" | null = null;
  socket.on("message", (data: RawData, isBinary: boolean) => {
    if (!isBinary) {
      const route = textRoute(role, toBuffer(data).toString("utf8"));
      if (route.kind === "join") {
        if (phoneOnly && route.role !== "phone") {
          socket.close(1008, "Phone role required");
          return;
        }
        role = route.role;
        if (route.role === "desktop") {
          relay.desktops.add(socket);
          sendRoster(relay);
          for (const [camera, jpeg] of relay.frames) {
            if (socket.readyState !== WebSocket.OPEN) return;
            socket.send(packFrame(camera, jpeg));
          }
        } else {
          looseCamera += 1;
          bindPhone(relay, socket, route.camera ?? `phone-${looseCamera}`);
          if (relay.markerText && socket.readyState === WebSocket.OPEN) socket.send(relay.markerText);
          if (socket.readyState === WebSocket.OPEN) socket.send(sceneMessage(relay.samples));
          if (relay.look && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(relay.look));
        }
        return;
      }
      if (route.kind === "command") {
        if (route.look) rememberLook(relay, route.look);
        const sent = sendPhoneCommand(relay, route.command, route.camera, route.look);
        if (!sent && socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ status: "The phone is not connected." }));
        }
        return;
      }
      if (route.kind === "look") {
        rememberLook(relay, route.look);
        const outbound = JSON.stringify(route.look);
        for (const phone of relay.phones.keys()) {
          if (phone.readyState !== WebSocket.OPEN) continue;
          phone.send(outbound);
        }
        return;
      }
      if (route.kind === "note") {
        const link = relay.phones.get(socket);
        if (link && typeof route.note.recording === "boolean") {
          link.recording = route.note.recording;
          if (route.note.recording === true && route.note.takeId) {
            // shortcut: server time minus this phone date includes one network delay, replace with a fitted clock if dots lag the motion.
            const phoneDate = route.note.date ?? Date.now();
            const serverDate = Date.now();
            relay.takes.set(route.note.takeId, {
              phoneDate,
              serverDate,
              markers: seedMarkers(relay, serverDate),
              looks: relay.look ? [{ date: serverDate, look: relay.look }] : [],
              scenes: relay.samples.size > 0 ? [{ date: serverDate, samples: [...relay.samples.values()] }] : [],
            });
            link.takeId = route.note.takeId;
            while (relay.takes.size > 8) {
              const oldest = relay.takes.keys().next().value;
              if (oldest === undefined || [...relay.phones.values()].some((item) => item.takeId === oldest)) break;
              relay.takes.delete(oldest);
            }
          }
          if (route.note.recording === false) link.takeId = null;
          sendRoster(relay);
        }
        const outbound = JSON.stringify(link ? { ...route.note, camera: link.camera } : route.note);
        for (const desktop of relay.desktops) {
          if (desktop.readyState !== WebSocket.OPEN) continue;
          desktop.send(outbound);
        }
      }
      return;
    }
    if (role !== "phone") return;
    const link = relay.phones.get(socket);
    if (!link) return;
    const jpeg = toBuffer(data);
    if (jpeg.length === 0) return;
    relay.frames.set(link.camera, jpeg);
    const packed = packFrame(link.camera, jpeg);
    for (const desktop of relay.desktops) {
      if (desktop.readyState !== WebSocket.OPEN) continue;
      desktop.send(packed);
    }
  });
  const drop = () => {
    const wasPhone = relay.phones.delete(socket);
    relay.desktops.delete(socket);
    if (wasPhone) sendRoster(relay);
  };
  socket.on("close", drop);
  socket.on("error", drop);
}

function bindPhone(relay: Relay, socket: WebSocket, camera: string) {
  for (const [other, link] of relay.phones) {
    if (other !== socket && link.camera === camera) {
      relay.phones.delete(other);
      other.close(replacedPhoneCode);
    }
  }
  relay.phones.set(socket, { camera, recording: false, takeId: null });
  sendRoster(relay);
  void extrinsicFor(camera).then((extrinsic) => {
    if (!extrinsic || socket.readyState !== WebSocket.OPEN) return;
    if (relay.phones.get(socket)?.camera !== camera) return;
    sendExtrinsic(relay, camera, extrinsic);
  });
}

function sendRoster(relay: Relay) {
  const text = JSON.stringify({ cameras: linkedCameras(relay).map(({ id, recording }) => ({ id, recording })) });
  for (const desktop of relay.desktops) {
    if (desktop.readyState !== WebSocket.OPEN) continue;
    desktop.send(text);
  }
}

function linkedCameras(relay: Relay): { id: string; recording: boolean; takeId: string | null }[] {
  const cameras: { id: string; recording: boolean; takeId: string | null }[] = [];
  const seen = new Set<string>();
  for (const link of relay.phones.values()) {
    if (seen.has(link.camera)) continue;
    seen.add(link.camera);
    cameras.push({ id: link.camera, recording: link.recording, takeId: link.takeId });
  }
  return cameras;
}

function recordingStatus(relay: Relay, camera: string | null): {
  serverDate: number;
  cameras: { id: string; recording: boolean; takeId: string | null }[];
  camera: string | null;
  recording: boolean | null;
  takeId: string | null;
} {
  const cameras = linkedCameras(relay);
  const picked = camera ? cameras.find((item) => item.id === camera) : cameras.length === 1 ? cameras[0] : undefined;
  return {
    serverDate: Date.now(),
    cameras,
    camera: picked?.id ?? camera,
    recording: picked ? picked.recording : null,
    takeId: picked?.takeId ?? null,
  };
}

async function postRecording(
  req: IncomingMessage,
  res: ServerResponse,
  relay: Relay,
  command: "record_start" | "record_stop",
  queryCamera: string | null,
): Promise<void> {
  const bodyCamera = await readRecordingCamera(req);
  if (bodyCamera === false) {
    sendJson(res, 400, { error: "bad camera" });
    return;
  }
  if (queryCamera && bodyCamera && queryCamera !== bodyCamera) {
    sendJson(res, 400, { error: "bad camera" });
    return;
  }
  const requested = queryCamera ?? bodyCamera;
  const linked = linkedCameras(relay);
  const target = requested
    ? linked.find((item) => item.id === requested)
    : linked.length === 1
      ? linked[0]
      : undefined;
  if (!target) {
    sendJson(res, requested ? 404 : 409, {
      error: requested ? "phone not connected" : linked.length === 0 ? "phone not connected" : "camera required",
      serverDate: Date.now(),
      cameras: linked,
    });
    return;
  }
  const wantRecord = command === "record_start";
  if (target.recording === wantRecord) {
    sendJson(res, 200, {
      ok: true,
      changed: false,
      command,
      camera: target.id,
      recording: target.recording,
      takeId: target.takeId,
      serverDate: Date.now(),
      cameras: linked,
    });
    return;
  }
  const serverDate = Date.now();
  const sent = sendPhoneCommand(relay, command, target.id, relay.look);
  if (!sent) {
    sendJson(res, 404, { error: "phone not connected", serverDate, cameras: linkedCameras(relay) });
    return;
  }
  sendJson(res, 200, {
    ok: true,
    changed: true,
    command,
    camera: target.id,
    recording: target.recording,
    takeId: target.takeId,
    serverDate,
    cameras: linkedCameras(relay),
  });
}

async function readRecordingCamera(req: IncomingMessage): Promise<string | null | false> {
  const length = Number(req.headers["content-length"] ?? 0);
  if (!Number.isFinite(length) || length <= 0) return null;
  const body = await readBody(req);
  if (body.length === 0) return null;
  let value: unknown;
  try {
    value = JSON.parse(body.toString("utf8"));
  } catch {
    return false;
  }
  if (!isRecord(value)) return false;
  if (value.camera === undefined) return null;
  return parseCameraId(value.camera) ?? false;
}

function sendPhoneCommand(relay: Relay, command: CaptureCommand, camera: string | null, look: PictureLook | null): boolean {
  const outbound = JSON.stringify(look ? { ...look, command } : { command });
  let sent = false;
  for (const [phone, link] of relay.phones) {
    if (camera && link.camera !== camera) continue;
    if (phone.readyState !== WebSocket.OPEN) continue;
    phone.send(outbound);
    sent = true;
  }
  return sent;
}

function acceptMarkers(relay: Relay, socket: WebSocket, readOnly: boolean) {
  socket.on("message", (data: RawData, isBinary: boolean) => {
    if (isBinary) return;
    const text = toBuffer(data).toString("utf8");
    if (isDesktopRole(text)) {
      relay.markerDesktops.add(socket);
      if (relay.markerText !== null && socket.readyState === WebSocket.OPEN) socket.send(relay.markerText);
      return;
    }
    if (!readOnly) publishMarkers(relay, text);
  });
  const drop = () => {
    relay.markerDesktops.delete(socket);
  };
  socket.on("close", drop);
  socket.on("error", drop);
}

// Node's own UDP socket is refused by macOS local-network privacy (EHOSTUNREACH). A python3 child is allowed and forwards one frame each 1/60 s.
const NATNET_LISTENER = `
import base64, socket, sys, time
group, port, ifaces = sys.argv[1], int(sys.argv[2]), sys.argv[3:] or ["0.0.0.0"]
sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
reuse = getattr(socket, "SO_REUSEPORT", None)
if reuse is not None:
    try:
        sock.setsockopt(socket.SOL_SOCKET, reuse, 1)
    except OSError:
        pass
sock.bind(("0.0.0.0", port))
for iface in ifaces:
    try:
        sock.setsockopt(socket.IPPROTO_IP, socket.IP_ADD_MEMBERSHIP, socket.inet_aton(group) + socket.inet_aton(iface))
    except OSError as error:
        print(f"join {iface}: {error}", file=sys.stderr, flush=True)
last = 0.0
while True:
    packet, addr = sock.recvfrom(65535)
    now = time.monotonic()
    if now - last < 1/60:
        continue
    last = now
    sys.stdout.write(addr[0] + " " + base64.b64encode(packet).decode() + "\\n")
    sys.stdout.flush()
`;

function listenNatNet(relay: Relay, onHost: (host: string) => void): ChildProcess {
  const group = natnetGroup();
  const port = natnetPort();
  const child = spawn("python3", ["-c", NATNET_LISTENER, group, String(port), ...lanAddresses()], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  let reported = false;
  let pending = "";
  const bodyNames = new Map<number, string>();
  const poseSeen = new Map<string, number>();
  child.stdout?.setEncoding("utf8");
  child.stdout?.on("data", (chunk: string) => {
    pending += chunk;
    const lines = pending.split("\n");
    pending = lines.pop() ?? "";
    for (const line of lines) {
      if (!line) continue;
      const parsed = natnetLine(line);
      if (parsed.host) onHost(parsed.host);
      const frame = natNetFrame(Buffer.from(parsed.packet, "base64"));
      if (!frame) continue;
      if (!reported) {
        reported = true;
        console.log(`XRKineScope natnet ${frame.points.length} markers`);
      }
      publishMarkers(relay, JSON.stringify({ kind: "markers", points: frame.points }));
      if (frame.sets.length === frame.bodies.length) {
        for (let index = 0; index < frame.bodies.length; index += 1) {
          const name = frame.sets[index];
          const body = frame.bodies[index];
          if (name && body && !name.includes("/")) bodyNames.set(body.id, name);
        }
      }
      const now = Date.now();
      const live = new Set<string>();
      let changed = false;
      for (const body of frame.bodies) {
        const name = bodyNames.get(body.id);
        if (!name) continue;
        live.add(name);
        poseSeen.set(name, now);
        changed =
          rememberSample(relay.samples, {
            version: 1,
            source: "natnet",
            stream: name,
            kind: "pose",
            frame: "mocap_world",
            data: { position_m: body.position_m, quaternion_xyzw: body.rotation },
          }) || changed;
      }
      for (const [stream, sample] of relay.samples) {
        if (sample.source !== "natnet" || live.has(stream)) continue;
        if (now - (poseSeen.get(stream) ?? 0) < VRPN_STALE_MS) continue;
        relay.samples.delete(stream);
        poseSeen.delete(stream);
        changed = true;
      }
      if (changed) broadcastScene(relay);
    }
  });
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (chunk: string) => {
    const text = chunk.trim();
    if (text) console.log(`XRKineScope natnet ${text}`);
  });
  child.on("error", (error) => {
    console.log(`XRKineScope natnet unavailable: ${error.message}`);
  });
  console.log(`XRKineScope natnet ${group}:${port}`);
  return child;
}

function natnetLine(line: string): { host: string | null; packet: string } {
  const space = line.indexOf(" ");
  if (space <= 0) return { host: null, packet: line };
  const host = line.slice(0, space);
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return { host: null, packet: line };
  return { host, packet: line.slice(space + 1) };
}

const vrpnScript = fileURLToPath(new URL("./vrpn-listen.py", import.meta.url));
// A body that has not reported for this long has left the stream, so the last pose does not stay up.
const VRPN_STALE_MS = 500;
// shortcut: one 60 fps frame. Lower it if the camera is faster and the take should follow.
const LIVE_POSE_MS = 16;

function listenVrpn(relay: Relay, host: string): ChildProcess {
  const port = vrpnPort();
  const child = spawn("python3", [vrpnScript, host, port], { stdio: ["ignore", "pipe", "pipe"] });
  const session = new VrpnSession();
  const seen = new Map<string, number>();
  const sent = new Map<string, VrpnPose>();
  const queued = new Map<string, VrpnPose>();
  let pending = "";
  let announced = false;
  let closed = false;
  let lastForward = 0;
  let forwardTimer: ReturnType<typeof setTimeout> | null = null;
  const flush = (now: number) => {
    if (forwardTimer !== null) {
      clearTimeout(forwardTimer);
      forwardTimer = null;
    }
    if (closed || queued.size === 0) return;
    lastForward = now;
    for (const [stream, pose] of queued) {
      sent.set(stream, pose);
      rememberSample(relay.samples, {
        version: 1,
        source: "vrpn",
        stream,
        kind: "pose",
        frame: "mocap_world",
        data: { position_m: pose.position, quaternion_xyzw: pose.rotation },
      });
    }
    queued.clear();
    broadcastScene(relay);
  };
  const notePose = (pose: VrpnPose) => {
    const stream = `vrpn/${pose.name}`;
    if (stream.length > 128) return;
    const now = Date.now();
    seen.set(stream, now);
    const held = queued.get(stream) ?? sent.get(stream);
    if (held && !poseMoved(held, pose)) return;
    if (!announced) {
      announced = true;
      console.log(`XRKineScope vrpn ${host} ${pose.name}`);
    }
    queued.set(stream, pose);
    if (forwardTimer !== null) return;
    const wait = Math.max(0, LIVE_POSE_MS - (now - lastForward));
    forwardTimer = setTimeout(() => flush(Date.now()), wait);
  };
  child.stdout?.setEncoding("utf8");
  child.stdout?.on("data", (chunk: string) => {
    pending += chunk;
    const lines = pending.split("\n");
    pending = lines.pop() ?? "";
    for (const line of lines) {
      if (!line) continue;
      const pose = session.note(Buffer.from(line, "base64"));
      if (pose) notePose(pose);
    }
  });
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (chunk: string) => {
    const text = chunk.trim();
    if (text) console.log(`XRKineScope vrpn ${text}`);
  });
  const stale = setInterval(() => {
    const now = Date.now();
    const gone: string[] = [];
    for (const [stream, at] of seen) {
      if (now - at < VRPN_STALE_MS) continue;
      gone.push(stream);
      seen.delete(stream);
      sent.delete(stream);
      queued.delete(stream);
    }
    if (gone.length > 0) dropStreams(relay, gone);
  }, 200);
  const stop = () => {
    closed = true;
    if (forwardTimer !== null) clearTimeout(forwardTimer);
    forwardTimer = null;
    clearInterval(stale);
    dropStreams(relay, [...seen.keys()]);
    seen.clear();
    sent.clear();
    queued.clear();
  };
  child.on("exit", stop);
  child.on("error", (error) => {
    console.log(`XRKineScope vrpn unavailable: ${error.message}`);
    stop();
  });
  console.log(`XRKineScope vrpn ${host}:${port}`);
  return child;
}

function dropStreams(relay: Relay, streams: readonly string[]) {
  let dropped = false;
  for (const stream of streams) {
    if (relay.samples.delete(stream)) dropped = true;
  }
  if (dropped) broadcastScene(relay);
}

function broadcastScene(relay: Relay) {
  noteScene(relay);
  const message = sceneMessage(relay.samples);
  for (const desktop of relay.ingestDesktops) {
    if (desktop.readyState !== WebSocket.OPEN) continue;
    desktop.send(message);
  }
  sendPhones(relay, message);
}

function sendExtrinsic(relay: Relay, camera: string, extrinsic: ExtrinsicFile | null) {
  const text = JSON.stringify({ kind: "extrinsic", camera, extrinsic });
  for (const [phone, link] of relay.phones) {
    if (link.camera !== camera || phone.readyState !== WebSocket.OPEN) continue;
    phone.send(text);
  }
}

function sendPhones(relay: Relay, text: string) {
  for (const phone of relay.phones.keys()) {
    if (phone.readyState !== WebSocket.OPEN) continue;
    phone.send(text);
  }
}

function rememberLook(relay: Relay, look: PictureLook) {
  relay.look = look;
  const date = Date.now();
  for (const link of relay.phones.values()) {
    if (!link.takeId) continue;
    const take = relay.takes.get(link.takeId);
    if (take && take.looks.length < 100_000) take.looks.push({ date, look });
  }
}

function noteScene(relay: Relay) {
  let active = false;
  for (const link of relay.phones.values()) {
    if (link.takeId) {
      active = true;
      break;
    }
  }
  if (!active) return;
  const samples = [...relay.samples.values()];
  const date = Date.now();
  for (const link of relay.phones.values()) {
    if (!link.takeId) continue;
    const take = relay.takes.get(link.takeId);
    if (take && take.scenes.length < 100_000) take.scenes.push({ date, samples });
  }
}

function seedMarkers(relay: Relay, date: number): TimedMarkers[] {
  const cloud = relay.markerText ? parseCloud(parseJsonText(relay.markerText)) : null;
  return cloud ? [{ date, markers: cloud }] : [];
}

function publishMarkers(relay: Relay, text: string) {
  relay.markerText = text;
  const cloud = parseCloud(parseJsonText(text));
  if (cloud) {
    const date = Date.now();
    for (const link of relay.phones.values()) {
      if (!link.takeId) continue;
      const take = relay.takes.get(link.takeId);
      // shortcut: a take keeps at most 100000 samples. At 60 Hz that is about half an hour, raise it if a long capture drops the early motion.
      if (take && take.markers.length < 100_000) take.markers.push({ date, markers: cloud });
    }
  }
  for (const desktop of relay.markerDesktops) {
    if (desktop.readyState !== WebSocket.OPEN) continue;
    desktop.send(text);
  }
  sendPhones(relay, text);
}

function isDesktopRole(text: string): boolean {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return false;
  }
  return isRecord(value) && value.role === "desktop";
}

function attachRelay(server: EventEmitter, relay: Relay, pairing?: ReturnType<typeof devicePairing>) {
  const cameras = new WebSocketServer({ noServer: true });
  const markers = new WebSocketServer({ noServer: true });
  const ingest = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const path = (req.url ?? "").split("?")[0];
    const token = process.env.XRK_INGEST_TOKEN;
    const publisher = !!pairing && path === "/v1/ingest" && !!token && req.headers.authorization === "Bearer " + token;
    if (pairing ? !sameOrigin(req, "https") || (!publisher && !pairing.paired(req)) : !localController(req)) {
      socket.destroy();
      return;
    }
    if (path === "/camera") {
      cameras.handleUpgrade(req, socket, head, (ws) => {
        accept(relay, ws, !!pairing);
      });
      return;
    }
    if (path === "/markers") {
      markers.handleUpgrade(req, socket, head, (ws) => {
        acceptMarkers(relay, ws, !!pairing);
      });
      return;
    }
    if (path === "/v1/ingest") {
      ingest.handleUpgrade(req, socket, head, (ws) => {
        acceptIngest(relay, ws, pairing && !publisher ? "reader" : publisher ? "publisher" : "local");
      });
      return;
    }
    if (pairing) socket.destroy();
  });
}

function attachIngest(server: EventEmitter, relay: Relay) {
  const ingest = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    if (!localController(req) || (req.url ?? "").split("?")[0] !== "/v1/ingest") {
      socket.destroy();
      return;
    }
    ingest.handleUpgrade(req, socket, head, (ws) => {
      acceptIngest(relay, ws);
    });
  });
}

function acceptIngest(relay: Relay, socket: WebSocket, access: "local" | "publisher" | "reader" = "local") {
  const published = new Set<string>();
  socket.on("message", (data: RawData, isBinary: boolean) => {
    if (isBinary) return;
    const text = toBuffer(data).toString("utf8");
    if (isDesktopRole(text)) {
      if (access === "publisher") return;
      relay.ingestDesktops.add(socket);
      if (socket.readyState === WebSocket.OPEN) socket.send(sceneMessage(relay.samples));
      return;
    }
    if (access === "reader") return;
    const value = parseJsonText(text);
    const forgotten = forgetStream(value);
    if (forgotten) {
      published.delete(forgotten);
      dropStreams(relay, [forgotten]);
      return;
    }
    if (!rememberSample(relay.samples, value)) return;
    if (isRecord(value) && typeof value.stream === "string") published.add(value.stream);
    broadcastScene(relay);
  });
  const drop = () => {
    relay.ingestDesktops.delete(socket);
    dropStreams(relay, [...published]);
    published.clear();
  };
  socket.on("close", drop);
  socket.on("error", drop);
}

function lanAddresses(): string[] {
  try {
    const addresses: string[] = [];
    for (const entries of Object.values(networkInterfaces())) {
      for (const entry of entries ?? []) {
        if (isIpv4(entry.family) && !entry.internal) addresses.push(entry.address);
      }
    }
    return addresses;
  } catch {
    return [];
  }
}

function isIpv4(family: string | number): boolean {
  return family === "IPv4" || family === 4;
}

export function devCertDirectory(): string {
  const dataDir = process.env.XRK_DATA_DIR?.trim() ?? "";
  if (dataDir.length > 0) return join(dataDir, "dev-cert");
  return join(tmpdir(), "xrk-dev-cert");
}

export function loadDevCertificate(directory: string, addresses: string[]): { key: Buffer; cert: Buffer } | null {
  const keyPath = join(directory, "key.pem");
  const certPath = join(directory, "cert.pem");
  const existing = readReusableCertificate(keyPath, certPath, addresses);
  if (existing) return existing;
  mkdirSync(directory, { recursive: true });
  const keyTmp = join(directory, "key.pem.tmp");
  const certTmp = join(directory, "cert.pem.tmp");
  const names = ["DNS:localhost", "IP:127.0.0.1", ...addresses.map((address) => `IP:${address}`)];
  const result = spawnSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-sha256",
      "-days",
      "14",
      "-nodes",
      "-keyout",
      keyTmp,
      "-out",
      certTmp,
      "-subj",
      "/CN=xrkinescope",
      "-addext",
      `subjectAltName=${names.join(",")}`,
    ],
    { stdio: "ignore" },
  );
  if (result.status !== 0) return null;
  renameSync(keyTmp, keyPath);
  renameSync(certTmp, certPath);
  return { key: readFileSync(keyPath), cert: readFileSync(certPath) };
}

function readReusableCertificate(
  keyPath: string,
  certPath: string,
  addresses: string[],
): { key: Buffer; cert: Buffer } | null {
  let key: Buffer;
  let cert: Buffer;
  try {
    key = readFileSync(keyPath);
    cert = readFileSync(certPath);
  } catch (error) {
    if (isEnoent(error)) return null;
    throw error;
  }
  let parsed: X509Certificate;
  try {
    parsed = new X509Certificate(cert);
  } catch {
    return null;
  }
  const day = 24 * 60 * 60 * 1000;
  if (!(parsed.validToDate.getTime() - Date.now() > day)) return null;
  if (!parsed.checkHost("localhost") || !parsed.checkIP("127.0.0.1")) return null;
  for (const address of addresses) {
    if (!parsed.checkIP(address)) return null;
  }
  return { key, cert };
}

function toBuffer(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  return Buffer.concat(data);
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer | string) => {
      chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(text);
}

function pathname(url: string | undefined): string {
  const raw = url ?? "/";
  const queryAt = raw.indexOf("?");
  return queryAt === -1 ? raw : raw.slice(0, queryAt);
}

function headerValue(value: string | string[] | undefined): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value[0] ?? "";
  return "";
}

function clipExtension(contentType: string): string {
  const base = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (base === "video/webm") return "webm";
  if (base === "video/mp4") return "mp4";
  if (base === "video/quicktime") return "mov";
  if (base === "video/ogg") return "ogv";
  return "bin";
}

function isEnoent(error: unknown): boolean {
  return isRecord(error) && error.code === "ENOENT";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
