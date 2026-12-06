const scratch = new Uint8ClampedArray(1);

export function applyContrast(pixels: Uint8Array | Uint8ClampedArray, contrast: number, step = 4): void {
  if (contrast === 1) return;
  for (let i = 0; i + 2 < pixels.length; i += step) {
    pixels[i] = toneByte((pixels[i]! - 127.5) * contrast + 127.5);
    pixels[i + 1] = toneByte((pixels[i + 1]! - 127.5) * contrast + 127.5);
    pixels[i + 2] = toneByte((pixels[i + 2]! - 127.5) * contrast + 127.5);
  }
}

function toneByte(value: number): number {
  scratch[0] = value;
  return scratch[0]!;
}
