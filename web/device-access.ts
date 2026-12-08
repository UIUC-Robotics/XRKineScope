import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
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

const UNPAIRED_SENTENCE = "Scan the pairing QR code on the controlling computer.";

// A document navigation has to be 200 or the phone will not run the scanner.
export function refuseUnpaired(req: IncomingMessage, res: ServerResponse, html: string) {
  if (isDocument(req)) {
    res.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
    });
    res.end(req.method === "HEAD" ? undefined : html);
    return;
  }
  res.writeHead(403, {
    "content-type": "text/plain; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(req.method === "HEAD" ? undefined : UNPAIRED_SENTENCE);
}

function isDocument(req: IncomingMessage): boolean {
  if (req.method !== "GET" && req.method !== "HEAD") return false;
  const dest = headerText(req.headers["sec-fetch-dest"]);
  if (dest === "document") return true;
  if (dest.length > 0) return false;
  return headerText(req.headers.accept).includes("text/html");
}

function headerText(value: string | string[] | undefined): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value[0] ?? "";
  return "";
}

const COOKIE_NAME = "__Host-xrk-device";
// Browsers cap a persistent cookie at 400 days. The pairing file is the real expiry.
const COOKIE_MAX_AGE = 400 * 24 * 60 * 60;

type SavedPairing = { invite: string; token: string };

export function devicePairing(saved?: SavedPairing) {
  const invite = saved?.invite ?? randomBytes(24).toString("base64url");
  const token = saved?.token ?? randomBytes(32).toString("base64url");
  const cookie = COOKIE_NAME + "=" + token;
  return {
    invite,
    token,
    paired(req: IncomingMessage) {
      return (req.headers.cookie ?? "").split(";").some(part => part.trim() === cookie);
    },
    redeem(req: IncomingMessage, res: ServerResponse) {
      if (req.method !== "GET" || req.url !== "/pair/" + invite) return false;
      res.writeHead(303, {
        location: "/phone.html",
        // A cookie with no Max-Age is a session cookie. iOS drops it when the screen locks or Safari reloads the page.
        "set-cookie": `${cookie}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${COOKIE_MAX_AGE}`,
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
      });
      res.end();
      return true;
    },
  };
}

// Keep the invite beside the dev certificate so a server restart does not mint a new QR code.
export function loadDevicePairing(directory: string) {
  mkdirSync(directory, { recursive: true });
  const path = join(directory, "pairing.json");
  const saved = readSavedPairing(path);
  if (saved) return devicePairing(saved);
  const created = devicePairing();
  const fresh = { invite: created.invite, token: created.token };
  try {
    writeFileSync(path, JSON.stringify(fresh), { mode: 0o600, flag: "wx" });
    return devicePairing(fresh);
  } catch (error) {
    if (!isEexist(error)) throw error;
    const existing = readSavedPairing(path);
    if (existing) return devicePairing(existing);
    writeFileSync(path, JSON.stringify(fresh), { mode: 0o600 });
    return devicePairing(fresh);
  }
}

function readSavedPairing(path: string): SavedPairing | null {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if (isEnoent(error)) return null;
    throw error;
  }
  return parsePairing(text);
}

function parsePairing(text: string): SavedPairing | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (!isPairingSecret(record.invite) || !isPairingSecret(record.token)) return null;
  return { invite: record.invite, token: record.token };
}

function isPairingSecret(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{22,128}$/.test(value);
}

function isEnoent(error: unknown): boolean {
  return isRecord(error) && error.code === "ENOENT";
}

function isEexist(error: unknown): boolean {
  return isRecord(error) && error.code === "EEXIST";
}

function isRecord(error: unknown): error is { code: string } {
  return typeof error === "object" && error !== null && "code" in error;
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
