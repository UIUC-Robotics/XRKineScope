import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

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
  const photoSpread = rgbSpread(readFileSync(photoPath), "jpg");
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

function captureDir(): string {
  return join(process.cwd(), "test-results", "xrk-data", "captures", "look-cam");
}

function isCapture(name: string, prefix: string): boolean {
  if (!name.startsWith(prefix)) return false;
  return prefix === "photo-" ? name.endsWith(".jpg") : /\.(mp4|webm|mov|ogv)$/.test(name);
}

function captureNames(prefix: string): Set<string> {
  try {
    return new Set(readdirSync(captureDir()).filter((name) => isCapture(name, prefix)));
  } catch {
    return new Set();
  }
}

function newestCapture(prefix: string, before: Set<string>): string {
  let found = "";
  try {
    for (const name of readdirSync(captureDir())) {
      if (!isCapture(name, prefix) || before.has(name)) continue;
      found = join(captureDir(), name);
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

function rgbSpread(bytes: Buffer, ext: string): number {
  const frame = rgbFrame(bytes, ext);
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

function rgbFrame(bytes: Buffer, ext: string): Buffer {
  const directory = mkdtempSync(join(tmpdir(), "xrk-look-"));
  const file = join(directory, `frame.${ext}`);
  writeFileSync(file, bytes);
  return execFileSync("ffmpeg", ["-v", "error", "-i", file, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"], {
    maxBuffer: 32 * 1024 * 1024,
  });
}
