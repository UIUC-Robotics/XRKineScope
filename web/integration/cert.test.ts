import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { devCertDirectory, loadDevCertificate } from "../dev-server";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));

it("reuses the dev certificate for the same addresses", () => {
  const directory = mkdtempSync(join(tmpdir(), "xrk-cert-"));
  try {
    const first = loadDevCertificate(directory, ["192.0.2.8"]);
    const second = loadDevCertificate(directory, ["192.0.2.8"]);
    if (!first || !second) throw new Error("openssl did not write a certificate");
    expect(second.cert.equals(first.cert)).toBe(true);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

it("replaces the dev certificate when an address is added", () => {
  const directory = mkdtempSync(join(tmpdir(), "xrk-cert-"));
  try {
    const first = loadDevCertificate(directory, ["192.0.2.8"]);
    const second = loadDevCertificate(directory, ["192.0.2.8", "192.0.2.9"]);
    if (!first || !second) throw new Error("openssl did not write a certificate");
    expect(second.cert.equals(first.cert)).toBe(false);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

it("keeps the dev certificate directory outside the repo", () => {
  const previous = process.env.XRK_DATA_DIR;
  delete process.env.XRK_DATA_DIR;
  try {
    const directory = devCertDirectory();
    expect(directory.startsWith(tmpdir())).toBe(true);
    const rel = relative(resolve(repoRoot), resolve(directory));
    expect(rel === ".." || rel.startsWith(`..${sep}`)).toBe(true);
  } finally {
    if (previous === undefined) delete process.env.XRK_DATA_DIR;
    else process.env.XRK_DATA_DIR = previous;
  }
});
