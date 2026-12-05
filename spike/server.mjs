import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer as createHttp } from "node:http";
import { createServer as createHttps } from "node:https";
import { tmpdir, networkInterfaces } from "node:os";
import { extname, join } from "node:path";

const root = import.meta.dirname;
const port = Number(process.env.SPIKE_PORT || 8731);
const tlsPort = Number(process.env.SPIKE_TLS_PORT || 8732);
const types = {
  ".html": "text/html; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
};

function lanAddresses() {
  try {
    const addresses = [];
    for (const entries of Object.values(networkInterfaces())) {
      for (const entry of entries ?? []) {
        if (entry.family === "IPv4" && !entry.internal) addresses.push(entry.address);
      }
    }
    return addresses;
  } catch {
    return [];
  }
}

function localCertificate(addresses) {
  const directory = mkdtempSync(join(tmpdir(), "xrk-cert-"));
  const keyPath = join(directory, "key.pem");
  const certPath = join(directory, "cert.pem");
  const names = ["DNS:localhost", "IP:127.0.0.1", ...addresses.map((address) => `IP:${address}`)];
  const result = spawnSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-sha256",
      "-days",
      "14",
      "-nodes",
      "-keyout",
      keyPath,
      "-out",
      certPath,
      "-subj",
      "/CN=xrkinescope",
      "-addext",
      `subjectAltName=${names.join(",")}`,
    ],
    { stdio: "ignore" },
  );
  if (result.status !== 0) return null;
  return { key: readFileSync(keyPath), cert: readFileSync(certPath) };
}

const server = createHttp(async (req, res) => {
  try {
    if (req.method === "POST" && req.url === "/save") {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString());
      const name = String(body.name || "frame").replace(/[^a-z0-9_-]/gi, "");
      const png = Buffer.from(body.pngBase64, "base64");
      if (name.length === 0 || png.length < 8 || png[0] !== 0x89) {
        res.writeHead(400);
        res.end("expected a named png");
        return;
      }
      const out = join(root, "out");
      await mkdir(out, { recursive: true });
      await writeFile(join(out, `${name}.png`), png);
      await writeFile(
        join(out, `${name}.json`),
        JSON.stringify({ width: body.width, height: body.height, pixels: body.pixels }, null, 2),
      );
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ bytes: png.length }));
      return;
    }

    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    const fileName = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    if (fileName.includes("..")) {
      res.writeHead(404);
      res.end();
      return;
    }
    const file = await readFile(join(root, fileName));
    res.writeHead(200, { "content-type": types[extname(fileName)] || "application/octet-stream" });
    res.end(file);
  } catch (error) {
    res.writeHead(error.code === "ENOENT" ? 404 : 500);
    res.end(error.code === "ENOENT" ? "" : error.message);
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`spike http://127.0.0.1:${port}`);
});

const addresses = lanAddresses();
const certificate = localCertificate(addresses);
if (certificate) {
  const tls = createHttps(certificate, (req, res) => server.emit("request", req, res));
  tls.on("error", (error) => {
    console.log(`spike https unavailable: ${error.message}`);
  });
  tls.listen(tlsPort, "0.0.0.0", () => {
    const hosts = addresses.length > 0 ? addresses : ["127.0.0.1"];
    for (const host of hosts) console.log(`spike https://${host}:${tlsPort}`);
  });
} else {
  console.log("spike https unavailable: openssl did not write a certificate");
}
