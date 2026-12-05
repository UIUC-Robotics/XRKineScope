import { once } from "node:events";
import { rm } from "node:fs/promises";
import { spawn } from "node:child_process";
import type { Pixel } from "./anchors";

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

type VideoInfo = { width: number; height: number; rate: string; fps: number };

export async function burnDots(
  input: string,
  output: string,
  dotsAt: (frame: number, fps: number, width: number, height: number) => readonly Pixel[],
): Promise<boolean> {
  const info = await probeVideo(input);
  if (!info) return false;
  const frameBytes = info.width * info.height * 3;
  if (!Number.isSafeInteger(frameBytes) || frameBytes <= 0) return false;
  const ok = await transcode(input, output, info, frameBytes, dotsAt);
  if (!ok) await rm(output, { force: true });
  return ok;
}

function probeVideo(file: string): Promise<VideoInfo | null> {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(
        "ffprobe",
        ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,avg_frame_rate", "-of", "json", file],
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
  const width = "width" in stream ? stream.width : 0;
  const height = "height" in stream ? stream.height : 0;
  const rate = "avg_frame_rate" in stream ? stream.avg_frame_rate : "";
  if (typeof width !== "number" || typeof height !== "number" || typeof rate !== "string") return null;
  const fps = frameRate(rate);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 2 || fps === null) return null;
  return { width, height, rate, fps };
}

function frameRate(rate: string): number | null {
  const [numText, denText] = rate.split("/");
  const num = Number(numText);
  const den = denText === undefined ? 1 : Number(denText);
  if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0 || num <= 0) return null;
  return num / den;
}

function transcode(
  input: string,
  output: string,
  info: VideoInfo,
  frameBytes: number,
  dotsAt: (frame: number, fps: number, width: number, height: number) => readonly Pixel[],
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
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-crf",
        "18",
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
            paintDots(frame, info.width, info.height, dotsAt(index, info.fps, info.width, info.height));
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
    decode.on("error", fail);
    encode.on("error", fail);
    encode.stdin.on("error", () => fail());
    encode.on("close", (code) => finish(code === 0));
    decode.on("close", (code) => {
      if (code !== 0 && code !== null) fail();
    });
  });
}
