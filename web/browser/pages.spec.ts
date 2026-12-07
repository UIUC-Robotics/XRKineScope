import { expect, test, type Page } from "@playwright/test";

test("the desktop waits for a phone and refuses a shutter with none connected", async ({ page }) => {
  await page.goto("/");
  const phoneUrl = page.getByText(/^https:\/\//).first();
  const waiting = page.getByText("Waiting for the phone picture.");
  await expect(phoneUrl.or(waiting)).toBeVisible();
  if (await phoneUrl.isVisible()) {
    const url = (await phoneUrl.textContent()) ?? "";
    const addressCount = await page.getByText(/^https:\/\//).count();
    if (addressCount >= 2) {
      await expect(page.getByText("Top", { exact: true })).toBeVisible();
      await expect(page.getByText("Bottom", { exact: true })).toBeVisible();
    }
    const code = page.getByRole("img", { name: `QR code for ${url}` });
    await expect(code).toBeVisible();
    await expect.poll(() =>
      code.evaluate((node) => {
        const canvas = node as HTMLCanvasElement;
        const ctx = canvas.getContext("2d");
        if (!ctx || canvas.width < 21) return 0;
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        let dark = 0;
        for (let i = 0; i < data.length; i += 16) if (data[i]! < 40) dark += 1;
        return dark;
      }),
    ).toBeGreaterThan(20);
  }
  await expect(page.getByText("No camera connected.")).toBeVisible();
  await expect(page.getByText("Markers in millimeters")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Space sync" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Calibrate" })).toBeDisabled();
  await expect(page.getByRole("switch", { name: "Origin" })).toBeChecked();
  await expect(page.getByRole("switch", { name: "Rigid bodies" })).toBeChecked();
  await expect(page.getByRole("switch", { name: "Marker positions" })).toBeChecked();
  await expect(page.getByRole("switch", { name: "Stream" })).toBeChecked();
  const opacity = page.getByRole("slider", { name: /Data opacity/ });
  const contrast = page.getByRole("slider", { name: /Background contrast/ });
  await expect(opacity).toHaveValue("1");
  await expect(contrast).toHaveValue("1");
  await opacity.fill("0.5");
  await expect(page.getByRole("slider", { name: "Data opacity 50%" })).toHaveValue("0.5");
  await contrast.fill("1.5");
  await expect(page.getByRole("slider", { name: "Background contrast 150%" })).toHaveValue("1.5");
  await page.getByRole("switch", { name: "Marker positions" }).uncheck();
  await expect(page.getByRole("switch", { name: "Marker positions" })).not.toBeChecked();
  await page.getByRole("switch", { name: "Stream" }).uncheck();
  await expect(page.getByRole("switch", { name: "Stream" })).not.toBeChecked();
  await page.getByRole("button", { name: "Take image" }).click();
  await expect(page.getByText("The phone is not connected.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Show panel" })).toHaveCount(0);
  await page.getByRole("button", { name: "Hide panel" }).click();
  await expect(page.getByText("No camera connected.")).toBeHidden();
  await expect(page.getByRole("button", { name: "Hide panel" })).toHaveCount(0);
  await page.getByRole("button", { name: "Show panel" }).click();
  await expect(page.getByText("No camera connected.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Show panel" })).toHaveCount(0);
});

test("the phone keeps an id, opens the camera, and will not calibrate from zero views", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openPhone(page, "lab-cam");
  await page.getByRole("button", { name: "Take image" }).click();
  await expect(page.getByText("No calibration yet.")).toBeVisible();
  await page.getByRole("button", { name: "Calibration" }).click();
  await expect(page.getByText("Kept views 0")).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Reset" })).toBeDisabled();
  await page.getByRole("button", { name: "Complete" }).click();
  await expect(page.getByText("Need at least 4 different views. The saved calibration was kept.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Take image" })).toBeVisible();
});

test("camera off releases the camera", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openPhone(page, "lab-cam");
  await page.getByRole("button", { name: "Camera off" }).click();
  await expect(page.getByRole("button", { name: "Use camera" })).toBeVisible();
  await expect(page.getByText("Camera off.")).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const video = document.querySelector("video");
        const stream = video?.srcObject;
        if (!(stream instanceof MediaStream)) return "gone";
        const tracks = stream.getVideoTracks();
        if (tracks.length === 0) return "gone";
        return tracks.every((track) => track.readyState === "ended") ? "ended" : "live";
      }),
    )
    .toBe("gone");
});

test("leaving the phone page releases the camera", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openPhone(page, "lab-cam");
  await page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: false }));
  });
  await expect(page.getByRole("button", { name: "Use camera" })).toBeVisible();
  await expect(page.getByLabel("Phone ID")).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const video = document.querySelector("video");
        const stream = video?.srcObject;
        if (!(stream instanceof MediaStream)) return "gone";
        const tracks = stream.getVideoTracks();
        if (tracks.length === 0) return "gone";
        return tracks.every((track) => track.readyState === "ended") ? "ended" : "live";
      }),
    )
    .toBe("ended");
});

test("typing a phone id waits until the id is finished", async ({ page }) => {
  const hits: string[] = [];
  page.on("request", (req) => {
    const url = new URL(req.url());
    if (url.pathname === "/api/calibration") hits.push(url.searchParams.get("camera") ?? "");
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/phone.html");
  await page.getByLabel("Phone ID").pressSequentially("test");
  await expect(page.getByLabel("Phone ID")).toHaveValue("test");
  expect(hits).toEqual([]);
  await page.getByLabel("Phone ID").blur();
  await expect.poll(() => hits).toEqual(["test"]);
});

test.describe("phone motion", () => {
  test.use({ permissions: ["camera", "accelerometer", "gyroscope"] });

  test("double-tapping the phone picture shows the motion lines", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openPhone(page, "lab-cam");
    const picture = page.locator("video.fill");
    const spot = { x: 40, y: 500 };
    await picture.click({ position: spot });
    await expect(page.getByText("with gravity")).toHaveCount(0);
    await page.waitForTimeout(450);
    await picture.dblclick({ position: spot });
    await expect.poll(async () => {
      await sendMotion(page);
      return (await page.locator("pre.motion").textContent()) ?? "";
    }).toContain("with gravity 0.250 -0.500 9.800");
    const lines = page.locator("pre.motion");
    await expect(lines).toContainText("interval 16.000 ms");
    await expect(lines).toContainText("linear absent");
    await expect(lines).toContainText("alpha 3.142 beta 0.000 gamma 1.571 rad/s");
    await page.waitForTimeout(450);
    await picture.dblclick({ position: spot });
    await expect(lines).toHaveCount(0);
    const figures = page.getByRole("img", { name: "Debug figures" });
    await expect(figures).toBeVisible();
    await expect(figures).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect.poll(() =>
      figures.evaluate((node) => {
        const canvas = node as HTMLCanvasElement;
        const ctx = canvas.getContext("2d");
        if (!ctx || canvas.width < 2) return 0;
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        let ink = 0;
        for (let index = 3; index < data.length; index += 16) if (data[index]! > 20) ink += 1;
        return ink;
      }),
    ).toBeGreaterThan(10);
    await page.waitForTimeout(450);
    await picture.dblclick({ position: spot });
    await expect(figures).toHaveCount(0);
  });
});

test("the phone can pick a saved camera id", async ({ page, request }) => {
  const saved = await request.put("/api/calibration?camera=saved-cam", {
    data: {
      fx: 1,
      fy: 1,
      cx: 1,
      cy: 1,
      k1: 0,
      k2: 0,
      p1: 0,
      p2: 0,
      k3: 0,
      width: 2,
      height: 2,
      rms: 0.1,
      board: { innerCols: 9, innerRows: 6, squareSizeM: 0.025 },
      viewCount: 4,
      savedAt: "2020-01-01T00:00:00.000Z",
    },
  });
  expect(saved.ok()).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/phone.html");
  await page.getByLabel("Existing IDs").selectOption("saved-cam");
  await expect(page.getByLabel("Phone ID")).toHaveValue("saved-cam");
});

test("a connected phone shows on the desktop and takes the shutter from there", async ({ page, context }) => {
  const phone = await context.newPage();
  await phone.setViewportSize({ width: 390, height: 844 });
  await openPhone(phone, "lab-cam");
  await page.goto("/");
  await expect(page.getByRole("combobox", { name: "Cameras" })).toHaveValue("lab-cam");
  await expect(page.getByText("No camera connected.")).toHaveCount(0);
  await expect(page.getByLabel("Phone picture")).toBeVisible();
  await expect(page.getByText("Markers in millimeters")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Space sync" })).toBeEnabled();
  await page.getByRole("button", { name: "Space sync" }).click();
  await expect(page.getByText("Markers in millimeters")).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByText("Markers in millimeters")).toHaveCount(0);
  await page.getByRole("button", { name: "Take image" }).click();
  await expect(phone.getByText("No calibration yet.")).toBeVisible();
  await phone.close();
});

test("double-tapping the desktop picture cycles motion, figures, then clear", async ({ page, context }) => {
  const phone = await context.newPage();
  await phone.setViewportSize({ width: 390, height: 844 });
  await openPhone(phone, "lab-cam");
  await page.goto("/");
  const picture = page.getByLabel("Phone picture");
  await expect(picture).toBeVisible();
  const spot = { x: 80, y: 200 };
  await picture.click({ position: spot });
  await page.waitForTimeout(450);
  await picture.dblclick({ position: spot });
  await expect(page.getByText("No motion from the phone.")).toBeVisible();
  await expect(page.getByText("Phone motion")).toBeVisible();
  await page.waitForTimeout(450);
  await picture.dblclick({ position: spot });
  await expect(page.getByText("Debug figures")).toBeVisible();
  await expect(page.getByText("No motion from the phone.")).toHaveCount(0);
  await page.waitForTimeout(450);
  await picture.dblclick({ position: spot });
  await expect(page.getByText("Debug figures")).toHaveCount(0);
  await expect(page.getByText("Phone motion")).toHaveCount(0);
  await phone.close();
});

async function sendMotion(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.dispatchEvent(
      new DeviceMotionEvent("devicemotion", {
        acceleration: null,
        accelerationIncludingGravity: { x: 0.25, y: -0.5, z: 9.8 },
        rotationRate: { alpha: 180, beta: 0, gamma: 90 },
        interval: 16,
      }),
    );
  });
}

async function openPhone(page: Page, id: string): Promise<void> {
  await page.goto("/phone.html");
  await page.getByRole("button", { name: "Use camera" }).click();
  await expect(page.getByText("Enter an ID before calibration.")).toBeVisible();
  await page.getByLabel("Phone ID").fill("bad id");
  await expect(page.getByText("Use letters, numbers, - and _.")).toBeVisible();
  await page.getByLabel("Phone ID").fill(id);
  await expect(page.getByText("Use letters, numbers, - and _.")).toHaveCount(0);
  await page.getByRole("button", { name: "Use camera" }).click();
  await expect(page.getByRole("button", { name: "Take image" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Record" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Calibration" })).toBeEnabled();
  await expect(page.getByText(/\d+×\d+/)).toBeVisible();
  await expect(page.getByLabel("Phone ID")).toHaveCount(0);
  await expect(page.getByLabel("Existing IDs")).toHaveCount(0);
  await expect(page.locator("p.camera")).toHaveText(id);
}
