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
