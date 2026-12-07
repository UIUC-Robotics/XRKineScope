import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

test("saved photo and clip keep contrast and the marker overlay", async ({ page, context, request }) => {
  test.setTimeout(150_000);
  const camera = "overlay-cam";
  const phone = await context.newPage();
  await phone.setViewportSize({ width: 390, height: 844 });
  await openPhone(phone, camera);
  const size = await frameSize(phone);
  await seedLens(request, camera, size.width, size.height);
  await seedPose(request, camera, size.width, size.height);
  await openPhone(phone, camera);
  await expect(phone.getByText("No calibration yet.")).toHaveCount(0);

  await page.goto("/");
  const picture = page.getByLabel("Phone picture");
  await expect(picture).toBeVisible();
  await page.getByRole("switch", { name: "Origin" }).uncheck();
  await page.getByRole("switch", { name: "Rigid body markers" }).uncheck();
  await page.getByRole("switch", { name: "Marker positions" }).uncheck();
  await page.getByRole("slider", { name: /Background contrast/ }).fill("0");
  await expect.poll(() => picture.evaluate(graySpread)).toBeLessThan(8);
  await publishOverlay(page);
  await expect.poll(() => picture.evaluate(chromaInk)).toBeGreaterThan(20);

  const photosBefore = captureNames("photo-", camera);
  await page.getByRole("button", { name: "Take image" }).click();
  await expect(phone.getByText("Saved.")).toBeVisible();
  let photoPath = "";
  await expect.poll(() => {
    photoPath = newestCapture("photo-", photosBefore, camera);
    return photoPath;
  }).not.toBe("");
  const photo = rgbFrame(readFileSync(photoPath), "jpg");
  expect(grayFraction(photo)).toBeGreaterThan(0.85);
  expect(chromaCount(photo)).toBeGreaterThan(20);

  const clipsBefore = captureNames("clip-", camera);
  await page.getByRole("button", { name: "Record" }).click();
  await expect(phone.getByRole("button", { name: "Stop" })).toBeVisible();
  await page.waitForTimeout(600);
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(phone.getByText(/Saved the camera clip|Saved clip with data/)).toBeVisible({ timeout: 45_000 });
  const clipPath = newestCapture("clip-", clipsBefore, camera);
  expect(clipPath).not.toBe("");
  const frame = rgbFrame(readFileSync(clipPath), clipPath.endsWith(".mp4") ? "mp4" : "webm");
  expect(grayFraction(frame)).toBeGreaterThan(0.85);
  expect(chromaCount(frame)).toBeGreaterThan(20);
  const noted = JSON.parse(readFileSync(clipPath.replace(/\.(mp4|webm|mov|ogv)$/, ".json"), "utf8")) as { frameRate?: number };
  const cameraRate = typeof noted.frameRate === "number" ? noted.frameRate : 0;
  expect(mediaRate(clipPath)).toBeGreaterThan(cameraRate * 0.7);
  await phone.close();
});

test("saved photo and clip keep desktop contrast and debug figures", async ({ page, context, request }) => {
  test.setTimeout(150_000);
  const phone = await context.newPage();
  await phone.setViewportSize({ width: 390, height: 844 });
  await openPhone(phone, "look-cam");
  const size = await frameSize(phone);
  await seedLens(request, "look-cam", size.width, size.height);
  await openPhone(phone, "look-cam");
  await expect(phone.getByText("No calibration yet.")).toHaveCount(0);

  await page.goto("/");
  const picture = page.getByLabel("Phone picture");
  await expect(picture).toBeVisible();
  await page.getByRole("slider", { name: /Background contrast/ }).fill("0");
  await expect.poll(() => picture.evaluate(graySpread)).toBeLessThan(8);

  const photosBefore = captureNames("photo-");
  await page.getByRole("button", { name: "Take image" }).click();
  await expect(phone.getByText("Saved.")).toBeVisible();
  let photoPath = "";
  await expect.poll(() => {
    photoPath = newestCapture("photo-", photosBefore);
    return photoPath;
  }).not.toBe("");
  const photoSpread = rgbSpread(rgbFrame(readFileSync(photoPath), "jpg"));
  expect(photoSpread).toBeLessThan(12);

  const spot = { x: 80, y: 200 };
  await picture.click({ position: spot });
  await page.waitForTimeout(450);
  await picture.dblclick({ position: spot });
  await page.waitForTimeout(450);
  await picture.dblclick({ position: spot });
  await expect(page.getByText("Debug figures")).toBeVisible();

  const clipsBefore = captureNames("clip-");
  await page.getByRole("button", { name: "Record" }).click();
  await expect(phone.getByRole("button", { name: "Stop" })).toBeVisible();
  await page.waitForTimeout(600);
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(phone.getByText(/Saved the camera clip|Saved clip with data/)).toBeVisible({ timeout: 45_000 });
  const clipPath = newestCapture("clip-", clipsBefore);
  expect(clipPath).not.toBe("");
  const frame = rgbFrame(readFileSync(clipPath), clipPath.endsWith(".mp4") ? "mp4" : "webm");
  expect(grayFraction(frame)).toBeGreaterThan(0.85);
  expect(debugRedCount(frame)).toBeGreaterThan(20);

  await page.getByRole("switch", { name: "Origin" }).uncheck();
  await page.getByRole("switch", { name: "Rigid body markers" }).uncheck();
  await page.getByRole("switch", { name: "Marker positions" }).uncheck();
  await page.getByRole("switch", { name: "Stream" }).uncheck();
  await expect.poll(() => picture.evaluate(redInk)).toBe(0);
  const quietBefore = captureNames("clip-");
  await page.getByRole("button", { name: "Record" }).click();
  await expect(phone.getByRole("button", { name: "Stop" })).toBeVisible();
  await page.waitForTimeout(600);
  await page.getByRole("button", { name: "Stop" }).click();
  let quietPath = "";
  await expect.poll(() => {
    quietPath = newestCapture("clip-", quietBefore);
    if (!quietPath) return 0;
    try {
      return grayFraction(rgbFrame(readFileSync(quietPath), quietPath.endsWith(".mp4") ? "mp4" : "webm"));
    } catch {
      return 0;
    }
  }, { timeout: 45_000 }).toBeGreaterThan(0.85);
  const quiet = rgbFrame(readFileSync(quietPath), quietPath.endsWith(".mp4") ? "mp4" : "webm");
  expect(debugRedCount(quiet)).toBe(0);
  await phone.close();
});

function captureDir(camera = "look-cam"): string {
  return join(process.cwd(), "test-results", "xrk-data", "captures", camera);
}

function isCapture(name: string, prefix: string): boolean {
  if (!name.startsWith(prefix)) return false;
  return prefix === "photo-" ? name.endsWith(".jpg") : /\.(mp4|webm|mov|ogv)$/.test(name);
}

function captureNames(prefix: string, camera = "look-cam"): Set<string> {
  try {
    return new Set(readdirSync(captureDir(camera)).filter((name) => isCapture(name, prefix)));
  } catch {
    return new Set();
  }
}

function newestCapture(prefix: string, before: Set<string>, camera = "look-cam"): string {
  let found = "";
  try {
    for (const name of readdirSync(captureDir(camera))) {
      if (!isCapture(name, prefix) || before.has(name)) continue;
      found = join(captureDir(camera), name);
    }
  } catch {
    return "";
  }
  return found;
}

async function openPhone(page: Page, id: string): Promise<void> {
  await page.goto("/phone.html");
  await page.getByLabel("Phone ID").fill(id);
  await page.getByRole("button", { name: "Use camera" }).click();
  await expect(page.getByRole("button", { name: "Record" })).toBeVisible();
  await expect(page.getByText(/\d+×\d+/)).toBeVisible();
}

async function frameSize(page: Page): Promise<{ width: number; height: number }> {
  const text = (await page.getByText(/\d+×\d+/).textContent()) ?? "";
  const match = /(\d+)×(\d+)/.exec(text);
  if (!match) throw new Error("No camera size.");
  return { width: Number(match[1]), height: Number(match[2]) };
}

async function publishOverlay(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const protocol = location.protocol === "https:" ? "wss:" : "ws:";
        const markers = new WebSocket(`${protocol}//${location.host}/markers`);
        const ingest = new WebSocket(`${protocol}//${location.host}/v1/ingest`);
        const timer = window.setTimeout(() => reject(new Error("overlay socket")), 5000);
        let open = 0;
        const note = () => {
          open += 1;
          if (open < 2) return;
          window.clearTimeout(timer);
          resolve();
        };
        markers.onopen = () => {
          markers.send(JSON.stringify({ role: "desktop" }));
          markers.send(JSON.stringify({ kind: "markers", points: [{ id: "tip", position_m: [0, 0, 1] }] }));
          note();
        };
        ingest.onopen = () => {
          ingest.send(
            JSON.stringify({
              version: 1,
              source: "lab",
              stream: "pose/tip",
              kind: "pose",
              frame: "camera",
              data: { position_m: [0, 0, 1], quaternion_xyzw: [0, 0, 0, 1] },
            }),
          );
          note();
        };
        markers.onerror = () => reject(new Error("marker socket"));
        ingest.onerror = () => reject(new Error("ingest socket"));
      }),
  );
}

async function seedPose(request: APIRequestContext, camera: string, width: number, height: number): Promise<void> {
  const saved = await request.put(`/api/extrinsic?camera=${camera}`, {
    data: {
      rotation: [0, 0, 0, 1],
      translation_m: [0, 0, 0],
      rms: 0.1,
      width,
      height,
      savedAt: "2020-01-01T00:00:00.000Z",
    },
  });
  expect(saved.ok()).toBeTruthy();
}

async function seedLens(request: APIRequestContext, camera: string, width: number, height: number): Promise<void> {
  const saved = await request.put(`/api/calibration?camera=${camera}`, {
    data: {
      fx: width,
      fy: height,
      cx: width / 2,
      cy: height / 2,
      k1: 0,
      k2: 0,
      p1: 0,
      p2: 0,
      k3: 0,
      width,
      height,
      rms: 0.1,
      board: { innerCols: 9, innerRows: 6, squareSizeM: 0.025 },
      viewCount: 4,
      savedAt: "2020-01-01T00:00:00.000Z",
    },
  });
  expect(saved.ok()).toBeTruthy();
}

function redInk(node: Element): number {
  const canvas = node as HTMLCanvasElement;
  const ctx = canvas.getContext("2d");
  if (!ctx || canvas.width < 2) return 0;
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  let reds = 0;
  for (let index = 0; index < data.length; index += 16) {
    const red = data[index]!;
    const green = data[index + 1]!;
    const blue = data[index + 2]!;
    if (red > 180 && red > green + 40 && red > blue + 40) reds += 1;
  }
  return reds;
}

function graySpread(node: Element): number {
  const canvas = node as HTMLCanvasElement;
  const ctx = canvas.getContext("2d");
  if (!ctx || canvas.width < 2) return 255;
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  let min = 255;
  let max = 0;
  for (let index = 0; index < data.length; index += 16) {
    const luma = (data[index]! + data[index + 1]! + data[index + 2]!) / 3;
    if (luma < min) min = luma;
    if (luma > max) max = luma;
  }
  return max - min;
}

function chromaInk(node: Element): number {
  const canvas = node as HTMLCanvasElement;
  const ctx = canvas.getContext("2d");
  if (!ctx || canvas.width < 2) return 0;
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  let ink = 0;
  for (let index = 0; index < data.length; index += 4) {
    const red = data[index]!;
    const green = data[index + 1]!;
    const blue = data[index + 2]!;
    const luma = (red + green + blue) / 3;
    const chroma = Math.abs(red - luma) + Math.abs(green - luma) + Math.abs(blue - luma);
    if (chroma > 40) ink += 1;
  }
  return ink;
}

function chromaCount(frame: Buffer): number {
  let ink = 0;
  for (let index = 0; index < frame.length; index += 3) {
    if (chromaOf(frame[index]!, frame[index + 1]!, frame[index + 2]!)) ink += 1;
  }
  return ink;
}

function chromaOf(red: number, green: number, blue: number): boolean {
  const luma = (red + green + blue) / 3;
  const chroma = Math.abs(red - luma) + Math.abs(green - luma) + Math.abs(blue - luma);
  return chroma > 40;
}

function rgbSpread(frame: Buffer): number {
  let min = 255;
  let max = 0;
  for (let index = 0; index < frame.length; index += 3) {
    const luma = (frame[index]! + frame[index + 1]! + frame[index + 2]!) / 3;
    if (luma < min) min = luma;
    if (luma > max) max = luma;
  }
  return max - min;
}

function grayFraction(frame: Buffer): number {
  let gray = 0;
  let count = 0;
  for (let index = 0; index < frame.length; index += 3) {
    count += 1;
    const luma = (frame[index]! + frame[index + 1]! + frame[index + 2]!) / 3;
    const chroma =
      Math.abs(frame[index]! - luma) + Math.abs(frame[index + 1]! - luma) + Math.abs(frame[index + 2]! - luma);
    if (Math.abs(luma - 128) < 14 && chroma < 18) gray += 1;
  }
  return count === 0 ? 0 : gray / count;
}

function debugRedCount(frame: Buffer): number {
  let reds = 0;
  for (let index = 0; index < frame.length; index += 3) {
    const red = frame[index]!;
    const green = frame[index + 1]!;
    const blue = frame[index + 2]!;
    if (red > 180 && red > green + 40 && red > blue + 40) reds += 1;
  }
  return reds;
}

function mediaRate(file: string): number {
  const text = execFileSync(
    "ffprobe",
    ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=avg_frame_rate", "-of", "csv=p=0", file],
    { encoding: "utf8" },
  ).trim();
  const [numText, denText] = text.split("/");
  const num = Number(numText);
  const den = denText === undefined ? 1 : Number(denText);
  if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0) return 0;
  return num / den;
}

function rgbFrame(bytes: Buffer, ext: string): Buffer {
  const directory = mkdtempSync(join(tmpdir(), "xrk-look-"));
  const file = join(directory, `frame.${ext}`);
  writeFileSync(file, bytes);
  return execFileSync("ffmpeg", ["-v", "error", "-i", file, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"], {
    maxBuffer: 32 * 1024 * 1024,
  });
}
