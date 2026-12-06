import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { expect, it } from "vitest";
import { bakePicture, blendOverlay, burnDots, paintDots } from "./burn";

it("paints a dot into a frame", () => {
  const rgb = new Uint8Array(8 * 8 * 3);
  paintDots(rgb, 8, 8, [{ u: 4, v: 4 }]);
  expect(rgb[(4 * 8 + 4) * 3]).toBe(236);
  expect(rgb[0]).toBe(0);
});

const ffmpeg = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" });

it.skipIf(ffmpeg.status !== 0)("bakes contrast under debug ink and keeps the frame rate", async () => {
  for (const ext of ["mp4", "webm"]) {
    await expect(bakedLook(ext)).resolves.toBe(true);
  }
});

async function bakedLook(ext: string): Promise<boolean> {
  const directory = mkdtempSync(join(tmpdir(), "xrk-bake-"));
  const input = join(directory, `in.${ext}`);
  const output = join(directory, `out.${ext}`);
  const made = spawnSync(
    "ffmpeg",
    ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=0x404040:s=32x32:r=20:d=0.2", "-frames:v", "4", input],
    { stdio: "ignore" },
  );
  expect(made.status).toBe(0);
  const overlay = new Uint8Array(32 * 32 * 4);
  for (let y = 14; y < 18; y += 1) {
    for (let x = 14; x < 18; x += 1) {
      const index = (y * 32 + x) * 4;
      overlay[index] = 255;
      overlay[index + 1] = 90;
      overlay[index + 2] = 90;
      overlay[index + 3] = 255;
    }
  }
  const baked = await bakePicture(input, output, 0, overlay, 32, 32);
  expect(baked).toBe(true);
  const probe = spawnSync(
    "ffprobe",
    ["-v", "error", "-count_frames", "-select_streams", "v:0", "-show_entries", "stream=avg_frame_rate,nb_read_frames", "-of", "json", output],
    { encoding: "utf8" },
  );
  expect(probe.status).toBe(0);
  expect(JSON.parse(probe.stdout)).toMatchObject({ streams: [{ avg_frame_rate: "20/1", nb_read_frames: "4" }] });
  const rgb = await frameRgb(output, 32, 32);
  expect(rgb[0]).toBeGreaterThan(110);
  expect(rgb[0]).toBeLessThan(146);
  const red = (16 * 32 + 16) * 3;
  expect(rgb[red]).toBeGreaterThan(200);
  expect(rgb[red + 1]).toBeLessThan(140);
  expect(rgb[red + 2]).toBeLessThan(140);
  return true;
}

it.skipIf(ffmpeg.status !== 0)("plays a quarter-turn phone clip in the upright frame", async () => {
  const directory = mkdtempSync(join(tmpdir(), "xrk-turn-"));
  const coded = join(directory, "coded.mp4");
  const input = join(directory, "in.mp4");
  const output = join(directory, "out.mp4");
  const made = spawnSync(
    "ffmpeg",
    [
      "-y",
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=c=black:s=48x32:r=10:d=0.2",
      "-vf",
      "drawbox=x=0:y=0:w=16:h=16:color=white:t=fill",
      "-frames:v",
      "2",
      coded,
    ],
    { stdio: "ignore" },
  );
  expect(made.status).toBe(0);
  tagQuarterTurn(coded, input);
  const baked = await bakePicture(input, output, 1, null, 0, 0);
  expect(baked).toBe(true);
  const source = await shownFrame(input, join(directory, "source.png"));
  const result = await shownFrame(output, join(directory, "result.png"));
  expect(result.width).toBe(source.width);
  expect(result.height).toBe(source.height);
  expect(channelDrift(source.rgb, result.rgb)).toBeLessThan(20);
});

it("keeps a clear overlay pixel off the picture", () => {
  const rgb = new Uint8Array([10, 20, 30]);
  blendOverlay(rgb, 1, 1, new Uint8Array([255, 0, 0, 0]));
  expect(Array.from(rgb)).toEqual([10, 20, 30]);
});

it.skipIf(ffmpeg.status !== 0)("draws on a clip without changing its frame rate", async () => {
  const directory = mkdtempSync(join(tmpdir(), "xrk-burn-"));
  const input = join(directory, "in.mp4");
  const output = join(directory, "out.mp4");
  const made = spawnSync(
    "ffmpeg",
    ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=black:s=32x32:r=20:d=0.2", "-frames:v", "4", input],
    { stdio: "ignore" },
  );
  expect(made.status).toBe(0);
  const drawn = await burnDots(input, output, () => [{ u: 16, v: 16 }]);
  expect(drawn).toBe(true);
  const probe = spawnSync(
    "ffprobe",
    ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=avg_frame_rate,nb_frames", "-of", "json", output],
    { encoding: "utf8" },
  );
  expect(probe.status).toBe(0);
  const parsed: unknown = JSON.parse(probe.stdout);
  expect(parsed).toMatchObject({ streams: [{ avg_frame_rate: "20/1", nb_frames: "4" }] });
  const center = await centerPixel(output);
  expect(center[0]).toBeGreaterThan(180);
  expect(center[1]).toBeGreaterThan(180);
  expect(center[2]).toBeGreaterThan(180);
});

function tagQuarterTurn(from: string, to: string): void {
  const copy = Buffer.from(readFileSync(from));
  const typeAt = copy.indexOf(Buffer.from("tkhd"));
  if (typeAt < 0) throw new Error("The coded clip has no track header.");
  const version = copy[typeAt + 4];
  const matrixAt = typeAt + (version === 0 ? 44 : 56);
  const turned = Buffer.from([
    0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xff, 0xff, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x40, 0x00, 0x00, 0x00,
  ]);
  copy.set(turned, matrixAt);
  writeFileSync(to, copy);
}

function shownFrame(file: string, png: string): Promise<{ width: number; height: number; rgb: Uint8Array }> {
  const made = spawnSync("ffmpeg", ["-y", "-v", "error", "-i", file, "-frames:v", "1", png], { stdio: "ignore" });
  if (made.status !== 0) return Promise.reject(new Error("Could not show the frame."));
  const probe = spawnSync(
    "ffprobe",
    ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", png],
    { encoding: "utf8" },
  );
  if (probe.status !== 0) return Promise.reject(new Error("Could not measure the shown frame."));
  const [widthText, heightText] = probe.stdout.trim().split(",");
  const width = Number(widthText);
  const height = Number(heightText);
  return frameRgb(png, width, height).then((rgb) => ({ width, height, rgb }));
}

function channelDrift(left: Uint8Array, right: Uint8Array): number {
  const count = Math.min(left.length, right.length);
  let drift = 0;
  for (let index = 0; index < count; index += 1) drift += Math.abs(left[index]! - right[index]!);
  return count === 0 ? 255 : drift / count;
}

function frameRgb(file: string, width: number, height: number): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const child = spawn("ffmpeg", ["-v", "error", "-i", file, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"], {
      stdio: ["ignore", "pipe", "ignore"],
    });
    const chunks: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error("Could not read the baked frame."));
        return;
      }
      const rgb = new Uint8Array(Buffer.concat(chunks));
      if (rgb.length !== width * height * 3) {
        reject(new Error("The baked frame has the wrong size."));
        return;
      }
      resolve(rgb);
    });
  });
}

function centerPixel(file: string): Promise<number[]> {
  return new Promise((resolve, reject) => {
    const child = spawn("ffmpeg", ["-v", "error", "-i", file, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"], {
      stdio: ["ignore", "pipe", "ignore"],
    });
    const chunks: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error("Could not read the burned frame."));
        return;
      }
      const rgb = Buffer.concat(chunks);
      const index = (16 * 32 + 16) * 3;
      resolve([rgb[index] ?? 0, rgb[index + 1] ?? 0, rgb[index + 2] ?? 0]);
    });
  });
}
