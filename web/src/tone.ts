export function applyContrast(pixels: Uint8ClampedArray, contrast: number): void {
  if (contrast === 1) return;
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = (pixels[i]! - 127.5) * contrast + 127.5;
    pixels[i + 1] = (pixels[i + 1]! - 127.5) * contrast + 127.5;
    pixels[i + 2] = (pixels[i + 2]! - 127.5) * contrast + 127.5;
  }
}
