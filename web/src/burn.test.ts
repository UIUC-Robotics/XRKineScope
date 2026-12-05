import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { expect, it } from "vitest";
import { burnDots, paintDots } from "./burn";

it("paints a dot into a frame", () => {
  const rgb = new Uint8Array(8 * 8 * 3);
  paintDots(rgb, 8, 8, [{ u: 4, v: 4 }]);
  expect(rgb[(4 * 8 + 4) * 3]).toBe(236);
  expect(rgb[0]).toBe(0);
});

const ffmpeg = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" });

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
