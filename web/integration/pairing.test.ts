import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { loadDevicePairing, refuseUnpaired } from "../device-access";
import { pairingPath, scanPageHtml } from "../src/pair-scan";

it("reuses the pairing link across restarts and keeps the phone cookie", () => {
  const directory = mkdtempSync(join(tmpdir(), "xrk-pair-"));
  try {
    const first = loadDevicePairing(directory);
    const second = loadDevicePairing(directory);
    expect(second.invite).toBe(first.invite);
    expect(second.token).toBe(first.token);

    const headers: Record<string, string> = {};
    const res = {
      writeHead(_status: number, value: Record<string, string>) {
        Object.assign(headers, value);
      },
      end() {},
    } as unknown as ServerResponse;
    const req = { method: "GET", url: "/pair/" + first.invite, headers: {} } as IncomingMessage;
    expect(first.redeem(req, res)).toBe(true);
    const setCookie = headers["set-cookie"] ?? "";
    expect(setCookie).toContain("Max-Age=");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("Secure");

    const cookie = setCookie.split(";")[0] ?? "";
    const paired = { headers: { cookie } } as IncomingMessage;
    expect(second.paired(paired)).toBe(true);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

it("replaces a pairing file that is not a saved link", () => {
  const directory = mkdtempSync(join(tmpdir(), "xrk-pair-"));
  try {
    writeFileSync(join(directory, "pairing.json"), "{");
    const pairing = loadDevicePairing(directory);
    const again = loadDevicePairing(directory);
    expect(again.invite).toBe(pairing.invite);
    expect(pairing.invite.length).toBeGreaterThan(20);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

const origin = "https://127.0.0.1:8443";
const secret = "A".repeat(30) + "-_";
const sentence = "Scan the pairing QR code on the controlling computer.";

it("returns the pairing pathname and drops the query and hash", () => {
  expect(pairingPath(`${origin}/pair/${secret}?room=1#desk`, origin)).toBe(`/pair/${secret}`);
});

it("rejects a link that is not a same-origin pairing path", () => {
  expect(pairingPath(`https://evil.example/pair/${secret}`, origin)).toBeNull();
  expect(pairingPath(`${origin}/pair/short`, origin)).toBeNull();
  expect(pairingPath(`${origin}/pair/${secret}/extra`, origin)).toBeNull();
  expect(pairingPath("not a url", origin)).toBeNull();
});

it("serves the scan page for a document navigation", () => {
  const response = respond({ "sec-fetch-dest": "document" });
  expect(response.status).toBe(200);
  expect(response.sent["content-type"]).toBe("text/html; charset=utf-8");
  expect(response.sent["cache-control"]).toBe("no-store");
  expect(response.sent["referrer-policy"]).toBe("no-referrer");
  expect(response.body).toContain(sentence);
  expect(response.body).toContain("<video");

  const head = respond({ "sec-fetch-dest": "document" }, "HEAD");
  expect(head.status).toBe(200);
  expect(head.sent["content-type"]).toBe("text/html; charset=utf-8");
  expect(head.body).toBeUndefined();
});

it("refuses a non-document request with the plain pairing sentence", () => {
  const response = respond({ accept: "*/*" });
  expect(response.status).toBe(403);
  expect(response.sent["content-type"]).toBe("text/plain; charset=utf-8");
  expect(response.sent["cache-control"]).toBe("no-store");
  expect(response.body).toBe(sentence);
  expect(response.body ?? "").not.toContain("<video");

  const script = respond({ "sec-fetch-dest": "script", accept: "text/html" });
  expect(script.status).toBe(403);
  expect(script.body).toBe(sentence);

  const head = respond({ accept: "*/*" }, "HEAD");
  expect(head.status).toBe(403);
  expect(head.body).toBeUndefined();
});

function respond(headers: IncomingMessage["headers"], method = "GET") {
  let status = 0;
  const sent: Record<string, string | number | readonly string[]> = {};
  let body: string | undefined;
  const req = { method, headers } as IncomingMessage;
  const res = {
    writeHead(code: number, value: Record<string, string>) {
      status = code;
      Object.assign(sent, value);
    },
    end(value?: string) {
      body = value;
    },
  } as unknown as ServerResponse;
  refuseUnpaired(req, res, scanPageHtml());
  return { status, sent, body };
}
