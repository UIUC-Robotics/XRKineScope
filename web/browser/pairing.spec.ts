import { expect, test } from "@playwright/test";

test.use({ ignoreHTTPSErrors: true });

test("pair a phone with the local desktop and keep recording controls local", async ({ page, context, request }) => {
  const { httpsPort, invite } = await (await request.get("/api/host")).json();
  const host = `https://127.0.0.1:${httpsPort}`;
  await page.goto(host + "/phone.html");
  await expect(page.getByText(/Scan the pairing QR code/)).toBeVisible();
  await page.goto(host + "/pair/" + invite);
  await expect(page).toHaveURL(host + "/phone.html");
  await page.getByRole("switch", { name: "Camera" }).click();
  await page.getByLabel("Phone ID").fill("paired-phone");
  await page.getByRole("switch", { name: "Camera" }).click();
  const desktop = await context.newPage();
  await desktop.goto("/");
  await expect(desktop.getByLabel("Phone picture")).toBeVisible();
  await expect(desktop.getByRole("combobox", { name: "Cameras" })).toHaveValue("paired-phone");
  await expect(desktop.getByText("Pair another device")).toBeVisible();
  expect((await context.request.post(host + "/api/recording/start")).status()).toBe(404);
  expect((await context.request.get(host + "/api/host")).status()).toBe(404);
  const closeCode = await page.evaluate(() => new Promise<number>((resolve) => {
    const socket = new WebSocket("wss://" + location.host + "/camera");
    socket.onopen = () => socket.send(JSON.stringify({ role: "desktop" }));
    socket.onclose = event => resolve(event.code);
  }));
  expect(closeCode).toBe(1008);
});

test("an unpaired phone opens the camera on the pairing page", async ({ page, request }) => {
  const { httpsPort } = await (await request.get("/api/host")).json();
  const host = `https://127.0.0.1:${httpsPort}`;
  await page.goto(host + "/phone.html");
  await expect(page.getByText("Scan the pairing QR code on the controlling computer.")).toBeVisible();
  await expect.poll(() => page.evaluate(() => {
    const video = document.querySelector("video");
    const stream = video?.srcObject;
    return stream instanceof MediaStream && stream.getVideoTracks().some(track => track.readyState === "live");
  })).toBe(true);
});

test("scanning this computer's pairing QR opens the phone", async ({ page, request }) => {
  const { httpsPort, invite } = await (await request.get("/api/host")).json();
  const host = `https://127.0.0.1:${httpsPort}`;
  const inviteUrl = `${host}/pair/${invite}`;
  await page.addInitScript(detectorScript(inviteUrl));
  await page.goto(host + "/phone.html");
  await expect(page.getByRole("switch", { name: "Camera" })).toBeVisible();
  await expect(page).toHaveURL(host + "/phone.html");
});

test("a pairing QR from another computer stays on this page", async ({ page, request }) => {
  const { httpsPort } = await (await request.get("/api/host")).json();
  const host = `https://127.0.0.1:${httpsPort}`;
  const evil = `https://evil.example/pair/${"A".repeat(32)}`;
  await page.addInitScript(detectorScript(evil));
  await page.goto(host + "/phone.html");
  await expect(page.getByText("That code is not this computer's pairing link.")).toBeVisible();
  await expect(page).toHaveURL(host + "/phone.html");
});

test("a non-document request gets the plain pairing sentence", async ({ request }) => {
  const { httpsPort } = await (await request.get("/api/host")).json();
  const response = await request.get(`https://127.0.0.1:${httpsPort}/phone.html`);
  expect(response.status()).toBe(403);
  const body = await response.text();
  expect(body).toBe("Scan the pairing QR code on the controlling computer.");
  expect(body).not.toContain("<video");
});

function detectorScript(rawValue: string): string {
  return `Object.defineProperty(window, "BarcodeDetector", {
    configurable: true,
    writable: true,
    value: class {
      detect() {
        return Promise.resolve([{ rawValue: ${JSON.stringify(rawValue)} }]);
      }
    },
  });`;
}
