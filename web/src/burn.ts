import { once } from "node:events";
import { rm } from "node:fs/promises";
import { spawn } from "node:child_process";
import type { Pixel } from "./anchors";
import { applyContrast } from "./tone";

const DOT_R = 236;
const DOT_G = 234;
const DOT_B = 228;

export function paintDots(rgb: Uint8Array, width: number, height: number, dots: readonly Pixel[]): void {
  const radius = Math.max(3, Math.round(Math.min(width, height) / 180));
  const r2 = radius * radius;
  for (const dot of dots) {
    const cx = Math.round(dot.u);
    const cy = Math.round(dot.v);
    const y0 = Math.max(0, cy - radius);
    const y1 = Math.min(height - 1, cy + radius);
    const x0 = Math.max(0, cx - radius);
    const x1 = Math.min(width - 1, cx + radius);
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        if ((x - cx) * (x - cx) + (y - cy) * (y - cy) > r2) continue;
        const index = (y * width + x) * 3;
        rgb[index] = DOT_R;
        rgb[index + 1] = DOT_G;
        rgb[index + 2] = DOT_B;
      }
    }
  }
}

type VideoInfo = { width: number; height: number; rate: string; fps: number; frames: number };

export async function burnDots(
  input: string,
  output: string,
  dotsAt: (frame: number, fps: number, width: number, height: number) => readonly Pixel[],
): Promise<boolean> {
  const info = await probeVideo(input);
  if (!info) return false;
  const frameBytes = info.width * info.height * 3;
  if (!Number.isSafeInteger(frameBytes) || frameBytes <= 0) return false;
  const ok = await transcode(input, output, info, frameBytes, (frame, index) => {
    paintDots(frame, info.width, info.height, dotsAt(index, info.fps, info.width, info.height));
  });
  if (!ok) await rm(output, { force: true });
  return ok;
}

function probeVideo(file: string): Promise<VideoInfo | null> {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(
        "ffprobe",
        [
          "-v",
          "error",
          "-select_streams",
          "v:0",
          "-show_entries",
          "stream=width,height,avg_frame_rate,duration:stream_side_data=rotation",
          "-of",
          "json",
          file,
        ],
        { stdio: ["ignore", "pipe", "ignore"] },
      );
    } catch {
      resolve(null);
      return;
    }
    const chunks: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.on("error", () => resolve(null));
    child.on("close", (code) => {
      if (code !== 0) {
        resolve(null);
        return;
      }
      resolve(readProbe(Buffer.concat(chunks).toString("utf8")));
    });
  });
}

function readProbe(text: string): VideoInfo | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null || !("streams" in value) || !Array.isArray(value.streams)) return null;
  const stream = value.streams[0];
  if (typeof stream !== "object" || stream === null) return null;
  const storedWidth = "width" in stream ? stream.width : 0;
  const storedHeight = "height" in stream ? stream.height : 0;
  const rate = "avg_frame_rate" in stream ? stream.avg_frame_rate : "";
  if (typeof storedWidth !== "number" || typeof storedHeight !== "number" || typeof rate !== "string") return null;
  const fps = frameRate(rate);
  const turned = quarterTurn(rotationOf(stream));
  const width = turned ? storedHeight : storedWidth;
  const height = turned ? storedWidth : storedHeight;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 2 || fps === null) return null;
  return { width, height, rate, fps, frames: frameCount(stream, fps) };
}

function frameCount(stream: object, fps: number): number {
  if (!("duration" in stream)) return 0;
  const duration = Number(stream.duration);
  if (!Number.isFinite(duration) || duration <= 0) return 0;
  const frames = Math.round(duration * fps);
  return Number.isSafeInteger(frames) && frames > 0 ? frames : 0;
}

function rotationOf(stream: object): number {
  if (!("side_data_list" in stream) || !Array.isArray(stream.side_data_list)) return 0;
  for (const item of stream.side_data_list) {
    if (typeof item === "object" && item !== null && "rotation" in item && typeof item.rotation === "number") {
      return item.rotation;
    }
  }
  return 0;
}

function quarterTurn(rotation: number): boolean {
  const turns = ((rotation % 360) + 360) % 360;
  return Math.abs(turns - 90) < 1 || Math.abs(turns - 270) < 1;
}

function frameRate(rate: string): number | null {
  const [numText, denText] = rate.split("/");
  const num = Number(numText);
  const den = denText === undefined ? 1 : Number(denText);
  if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0 || num <= 0) return null;
  return num / den;
}

export async function bakeFrames(
  input: string,
  output: string,
  paint: (frame: Uint8Array, index: number, fps: number, width: number, height: number) => void,
  onFrame?: (index: number, total: number) => void,
): Promise<boolean> {
  const info = await probeVideo(input);
  if (!info) return false;
  const frameBytes = info.width * info.height * 3;
  if (!Number.isSafeInteger(frameBytes) || frameBytes <= 0) return false;
  const ok = await transcode(input, output, info, frameBytes, (frame, index) => {
    paint(frame, index, info.fps, info.width, info.height);
    onFrame?.(index, info.frames);
  });
  if (!ok) await rm(output, { force: true });
  return ok;
}

export async function bakePicture(
  input: string,
  output: string,
  contrast: number,
  overlay: Uint8Array | null,
  overlayWidth: number,
  overlayHeight: number,
): Promise<boolean> {
  const info = await probeVideo(input);
  if (!info) return false;
  const frameBytes = info.width * info.height * 3;
  if (!Number.isSafeInteger(frameBytes) || frameBytes <= 0) return false;
  const fitted =
    overlay && overlayWidth > 0 && overlayHeight > 0
      ? fitOverlay(overlay, overlayWidth, overlayHeight, info.width, info.height)
      : null;
  const ok = await transcode(input, output, info, frameBytes, (frame) => {
    applyContrast(frame, contrast, 3);
    if (fitted) blendOverlay(frame, info.width, info.height, fitted);
  });
  if (!ok) await rm(output, { force: true });
  return ok;
}

function fitOverlay(
  overlay: Uint8Array,
  overlayWidth: number,
  overlayHeight: number,
  width: number,
  height: number,
): Uint8Array {
  if (overlayWidth === width && overlayHeight === height) return overlay;
  const fitted = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const srcY = Math.min(overlayHeight - 1, Math.floor((y * overlayHeight) / height));
    for (let x = 0; x < width; x += 1) {
      const srcX = Math.min(overlayWidth - 1, Math.floor((x * overlayWidth) / width));
      const from = (srcY * overlayWidth + srcX) * 4;
      const to = (y * width + x) * 4;
      fitted[to] = overlay[from]!;
      fitted[to + 1] = overlay[from + 1]!;
      fitted[to + 2] = overlay[from + 2]!;
      fitted[to + 3] = overlay[from + 3]!;
    }
  }
  return fitted;
}

export function blendOverlay(rgb: Uint8Array, width: number, height: number, rgba: Uint8Array): void {
  const count = width * height;
  for (let pixel = 0; pixel < count; pixel += 1) {
    const alpha = rgba[pixel * 4 + 3]! / 255;
    if (alpha <= 0) continue;
    const keep = 1 - alpha;
    const base = pixel * 3;
    const over = pixel * 4;
    rgb[base] = toneMix(rgb[base]!, rgba[over]!, keep, alpha);
    rgb[base + 1] = toneMix(rgb[base + 1]!, rgba[over + 1]!, keep, alpha);
    rgb[base + 2] = toneMix(rgb[base + 2]!, rgba[over + 2]!, keep, alpha);
  }
}

function toneMix(base: number, over: number, keep: number, alpha: number): number {
  scratchTone[0] = base * keep + over * alpha;
  return scratchTone[0]!;
}

const scratchTone = new Uint8ClampedArray(1);

export function readRgba(file: string, width: number, height: number): Promise<Uint8Array | null> {
  const bytes = width * height * 4;
  if (!Number.isSafeInteger(bytes) || bytes <= 0) return Promise.resolve(null);
  return new Promise((resolve) => {
    const child = spawn(
      "ffmpeg",
      ["-v", "error", "-i", file, "-vf", `scale=${width}:${height}:flags=neighbor`, "-f", "rawvideo", "-pix_fmt", "rgba", "pipe:1"],
      { stdio: ["ignore", "pipe", "ignore"] },
    );
    const chunks: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.on("error", () => resolve(null));
    child.on("close", (code) => {
      if (code !== 0) {
        resolve(null);
        return;
      }
      const rgba = Buffer.concat(chunks);
      resolve(rgba.length === bytes ? new Uint8Array(rgba) : null);
    });
  });
}

function videoCodec(output: string): string[] {
  if (output.endsWith(".webm") || output.endsWith(".ogv")) {
    return ["-c:v", "libvpx-vp9", "-pix_fmt", "yuv420p", "-deadline", "realtime", "-cpu-used", "8", "-crf", "18", "-b:v", "0"];
  }
  return ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "veryfast", "-crf", "18"];
}

function transcode(
  input: string,
  output: string,
  info: VideoInfo,
  frameBytes: number,
  paint: (frame: Uint8Array, index: number) => void,
): Promise<boolean> {
  return new Promise((resolve) => {
    const decode = spawn("ffmpeg", ["-v", "error", "-i", input, "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    const encode = spawn(
      "ffmpeg",
      [
        "-y",
        "-v",
        "error",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-s",
        `${info.width}x${info.height}`,
        "-r",
        info.rate,
        "-i",
        "pipe:0",
        "-an",
        ...videoCodec(output),
        output,
      ],
      { stdio: ["pipe", "ignore", "pipe"] },
    );
    let pending = Buffer.alloc(0);
    let index = 0;
    let ended = false;
    let busy = false;
    let failed = false;
    let settled = false;
    let closed = false;
    if (!decode.stdout || !encode.stdin) {
      decode.kill();
      encode.kill();
      resolve(false);
      return;
    }
    const fail = () => {
      if (failed) return;
      failed = true;
      decode.kill();
      encode.kill();
    };
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok && !failed);
    };
    const pump = () => {
      if (busy || failed || !decode.stdout || !encode.stdin) return;
      busy = true;
      const stdin = encode.stdin;
      const stdout = decode.stdout;
      void (async () => {
        try {
          while (pending.length >= frameBytes) {
            const frame = new Uint8Array(frameBytes);
            frame.set(pending.subarray(0, frameBytes));
            pending = Buffer.from(pending.subarray(frameBytes));
            paint(frame, index);
            index += 1;
            if (!stdin.write(frame)) await once(stdin, "drain");
          }
          if (!ended) stdout.resume();
        } catch {
          fail();
        } finally {
          busy = false;
          if (failed) return;
          if (pending.length >= frameBytes) pump();
          else if (ended && !closed) {
            closed = true;
            stdin.end();
          }
        }
      })();
    };
    decode.stdout.on("data", (chunk: Buffer) => {
      pending = Buffer.concat([pending, chunk]);
      decode.stdout.pause();
      pump();
    });
    decode.stdout.on("end", () => {
      ended = true;
      pump();
    });
    decode.stderr.on("data", () => undefined);
    encode.stderr.on("data", () => undefined);
    decode.on("error", fail);
    encode.on("error", fail);
    encode.stdin.on("error", () => fail());
    encode.on("close", (code) => finish(code === 0));
    decode.on("close", (code) => {
      if (code !== 0 && code !== null) fail();
    });
  });
}
