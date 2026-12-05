import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import { httpPort, xrkDev } from "./dev-server";

const root = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  plugins: [react(), xrkDev()],
  clearScreen: false,
  optimizeDeps: {
    exclude: ["@techstark/opencv-js"],
  },
  server: {
    host: "127.0.0.1",
    port: httpPort(),
    strictPort: true,
    allowedHosts: true,
    watch: {
      ignored: [
        "**/calibration-cache.json",
        "**/calibration-cache.json.tmp",
        "**/extrinsic.json",
        "**/extrinsic.json.tmp",
        "**/cameras.json",
        "**/cameras.json.tmp",
        "**/captures/**",
      ],
    },
  },
  build: {
    rollupOptions: {
      input: {
        desktop: resolve(root, "index.html"),
        phone: resolve(root, "phone.html"),
        vr: resolve(root, "vr.html"),
      },
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
