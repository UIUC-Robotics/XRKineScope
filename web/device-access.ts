import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { build } from "vite";

export function localController(req: IncomingMessage): boolean {
  const peer = req.socket.remoteAddress;
  return (peer === "127.0.0.1" || peer === "::1" || peer === "::ffff:127.0.0.1")
    && /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.headers.host ?? "")
    && sameOrigin(req, "http");
}

export function sameOrigin(req: IncomingMessage, scheme: "http" | "https"): boolean {
  return req.headers["sec-fetch-site"] !== "cross-site"
    && (req.headers.origin === undefined || req.headers.origin === scheme + "://" + req.headers.host);
}

export function devicePairing() {
  const invite = randomBytes(24).toString("base64url");
  const cookie = "__Host-xrk-device=" + randomBytes(32).toString("base64url");
  return {
    invite,
    paired(req: IncomingMessage) {
      return (req.headers.cookie ?? "").split(";").some(part => part.trim() === cookie);
    },
    redeem(req: IncomingMessage, res: ServerResponse) {
      if (req.method !== "GET" || req.url !== "/pair/" + invite) return false;
      res.writeHead(303, {
        location: "/phone.html",
        "set-cookie": cookie + "; Path=/; HttpOnly; Secure; SameSite=Strict",
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
      });
      res.end();
      return true;
    },
  };
}

export function deviceApi(method: string | undefined, path: string): boolean {
  switch (method) {
    case "GET": return ["/api/cameras", "/api/calibration", "/api/extrinsic"].includes(path);
    case "PUT": return path === "/api/calibration";
    case "POST": return ["/api/photos", "/api/clips", "/api/takes"].includes(path);
    default: return false;
  }
}

// Serve paired devices only the compiled phone and headset assets. Vite's development routes stay local.
export async function buildDevicePages(root: string) {
  const result = await build({
    configFile: false, root, publicDir: false, logLevel: "error",
    build: { write: false, rollupOptions: { input: [join(root, "phone.html"), join(root, "vr.html")] } },
  });
  const files = new Map<string, { type: string; body: string | Uint8Array }>();
  for (const bundle of Array.isArray(result) ? result : [result]) {
    if (!("output" in bundle)) throw new Error("Expected device page build output");
    for (const file of bundle.output) {
      const type = file.fileName.endsWith(".html") ? "text/html" : file.fileName.endsWith(".css") ? "text/css" : "text/javascript";
      files.set("/" + file.fileName, { type, body: file.type === "chunk" ? file.code : file.source });
    }
  }
  return files;
}
