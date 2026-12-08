import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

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
        let light = 0;
        for (let i = 0; i < data.length; i += 16) if (data[i]! > 200) light += 1;
        return light;
      }),
    ).toBeGreaterThan(20);
  }
  await expect(page.getByText("No camera connected.")).toBeVisible();
  await expect(page.getByText("Markers in millimeters")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Space sync" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Calibrate" })).toBeDisabled();
  await expect(page.getByRole("switch", { name: "Origin" })).toBeChecked();
  await expect(page.getByRole("switch", { name: "Rigid body markers" })).toBeChecked();
  await expect(page.getByRole("switch", { name: "Orientation axes" })).toBeChecked();
  await expect(page.getByRole("switch", { name: "Marker positions" })).toBeChecked();
  await expect(page.getByRole("switch", { name: "Stream" })).toBeChecked();
  const opacity = page.getByRole("slider", { name: /Data opacity/ });
  const contrast = page.getByRole("slider", { name: /Background contrast/ });
  await expect(opacity).toHaveValue("0.8");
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
  await expect(page.getByRole("status", { name: "Camera rigid body out of volume" })).toBeVisible();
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
  await expect(page.getByRole("status", { name: "Camera rigid body out of volume" })).toBeVisible();
  await page.getByRole("switch", { name: "Camera" }).uncheck();
  await expect(page.getByRole("switch", { name: "Camera" })).not.toBeChecked();
  await expect(page.getByRole("status", { name: "Camera rigid body out of volume" })).toHaveCount(0);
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
  await expect(page.getByRole("switch", { name: "Camera" })).not.toBeChecked();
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

test("the phone camera still fills the stage after the page wakes", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openPhone(page, "lab-cam");
  expect(await page.evaluate(() => document.visibilityState)).toBe("visible");
  await page.evaluate(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.waitForTimeout(250);
  const fit = await page.evaluate(() => {
    const video = document.querySelector("video");
    const stage = document.querySelector(".stage");
    if (!(video instanceof HTMLVideoElement) || !(stage instanceof HTMLElement)) return null;
    const picture = video.getBoundingClientRect();
    const frame = stage.getBoundingClientRect();
    const stream = video.srcObject;
    const live =
      stream instanceof MediaStream && stream.getVideoTracks().some((track) => track.readyState === "live");
    return {
      dx: Math.abs(picture.x - frame.x),
      dy: Math.abs(picture.y - frame.y),
      dw: Math.abs(picture.width - frame.width),
      dh: Math.abs(picture.height - frame.height),
      live,
      videoWidth: video.videoWidth,
    };
  });
  expect(fit).not.toBeNull();
  expect(fit?.dx).toBeLessThanOrEqual(1);
  expect(fit?.dy).toBeLessThanOrEqual(1);
  expect(fit?.dw).toBeLessThanOrEqual(1);
  expect(fit?.dh).toBeLessThanOrEqual(1);
  expect(fit?.live).toBe(true);
  expect(fit?.videoWidth).toBeGreaterThan(0);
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

  test("double-tapping the phone picture shows the motion lines", async ({ page, context }) => {
    const desktop = await context.newPage();
    await desktop.goto("/");
    await expect(desktop.getByRole("switch", { name: "Stream" })).toBeChecked();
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

test("the phone draws measured data on the camera", async ({ page, context, request }) => {
  const phone = await context.newPage();
  await phone.setViewportSize({ width: 390, height: 844 });
  await openPhone(phone, "data-cam");
  const size = await frameSize(phone);
  await seedLens(request, "data-cam", size.width, size.height);
  await seedPose(request, "data-cam", size.width, size.height);
  await phone.goto("/phone.html");
  await phone.getByRole("switch", { name: "Camera" }).click();
  await expect(phone.getByRole("button", { name: "Record" })).toBeVisible();
  await page.goto("/");
  await expect(page.getByRole("combobox", { name: "Cameras" })).toHaveValue("data-cam");
  await publishMarker(page);
  const layer = phone.getByRole("img", { name: "Measured data" });
  await expect.poll(() => layer.evaluate(ink)).toBeGreaterThan(5);
  await page.getByRole("slider", { name: /Data opacity/ }).fill("0.2");
  await expect(layer).toHaveCSS("opacity", "0.2");
  await page.getByRole("slider", { name: /Background contrast/ }).fill("0");
  await expect(phone.locator("video")).toHaveCSS("filter", /contrast\(0\)/);
  await page.getByRole("slider", { name: /Markers/ }).fill("20");
  await expect.poll(() => layer.evaluate(widestMark)).toBeGreaterThan(10);
  await page.getByRole("switch", { name: "Origin" }).uncheck();
  await page.getByRole("switch", { name: "Rigid body markers" }).uncheck();
  await page.getByRole("switch", { name: "Orientation axes" }).uncheck();
  await page.getByRole("switch", { name: "Marker positions" }).uncheck();
  await page.getByRole("switch", { name: "Stream" }).uncheck();
  await expect.poll(() => layer.evaluate(ink)).toBe(0);
  await phone.close();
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

test("double-tapping the desktop picture cycles motion, figures, fixtures, then clear", async ({ page, context }) => {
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
  await expect(page.getByText("World fixtures")).toBeVisible();
  await expect(page.getByText("Debug figures")).toHaveCount(0);
  await page.waitForTimeout(450);
  await picture.dblclick({ position: spot });
  await expect(page.getByText("World fixtures")).toHaveCount(0);
  await expect(page.getByText("Debug figures")).toHaveCount(0);
  await expect(page.getByText("Phone motion")).toHaveCount(0);
  await phone.close();
});

function ink(node: Element): number {
  const canvas = node as HTMLCanvasElement;
  const ctx = canvas.getContext("2d");
  if (!ctx || canvas.width < 2) return 0;
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  let count = 0;
  for (let index = 3; index < data.length; index += 4) if (data[index]! > 20) count += 1;
  return count;
}

function widestMark(node: Element): number {
  const canvas = node as HTMLCanvasElement;
  const ctx = canvas.getContext("2d");
  if (!ctx || canvas.width < 2) return 0;
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const width = canvas.width;
  let best = 0;
  for (let y = 0; y < canvas.height; y += 1) {
    let run = 0;
    for (let x = 0; x < width; x += 1) {
      const alpha = data[(y * width + x) * 4 + 3] ?? 0;
      if (alpha > 20) {
        run += 1;
        if (run > best) best = run;
      } else {
        run = 0;
      }
    }
  }
  return best;
}

async function frameSize(page: Page): Promise<{ width: number; height: number }> {
  const text = (await page.getByText(/\d+×\d+/).textContent()) ?? "";
  const match = /(\d+)×(\d+)/.exec(text);
  if (!match) throw new Error("No camera size.");
  return { width: Number(match[1]), height: Number(match[2]) };
}

async function publishMarker(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const protocol = location.protocol === "https:" ? "wss:" : "ws:";
        const markers = new WebSocket(`${protocol}//${location.host}/markers`);
        const timer = window.setTimeout(() => reject(new Error("marker socket")), 5000);
        markers.onopen = () => {
          window.clearTimeout(timer);
          markers.send(JSON.stringify({ role: "desktop" }));
          markers.send(JSON.stringify({ kind: "markers", points: [{ id: "tip", position_m: [0, 0, 1] }] }));
          resolve();
        };
        markers.onerror = () => reject(new Error("marker socket"));
      }),
  );
}

async function seedPose(request: APIRequestContext, camera: string, width: number, height: number): Promise<void> {
  const saved = await request.put(`/api/extrinsic?camera=${camera}`, {
    data: {
      rotation: [0, 0, 0, 1],
      translation_m: [0, 0, 0],
      rms: 0.1,
      width,
      height,
      savedAt: "2020-01-01T00:00:00.000Z",
    },
  });
  expect(saved.ok()).toBeTruthy();
}

async function seedLens(request: APIRequestContext, camera: string, width: number, height: number): Promise<void> {
  const saved = await request.put(`/api/calibration?camera=${camera}`, {
    data: {
      fx: width,
      fy: height,
      cx: width / 2,
      cy: height / 2,
      k1: 0,
      k2: 0,
      p1: 0,
      p2: 0,
      k3: 0,
      width,
      height,
      rms: 0.1,
      board: { innerCols: 9, innerRows: 6, squareSizeM: 0.025 },
      viewCount: 4,
      savedAt: "2020-01-01T00:00:00.000Z",
    },
  });
  expect(saved.ok()).toBeTruthy();
}

async function sendMotion(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.dispatchEvent(
      new DeviceMotionEvent("devicemotion", {
        accelerationIncludingGravity: { x: 0.25, y: -0.5, z: 9.8 },
        rotationRate: { alpha: 180, beta: 0, gamma: 90 },
        interval: 16,
      }),
    );
  });
}

async function openPhone(page: Page, id: string): Promise<void> {
  await page.goto("/phone.html");
  await page.getByRole("switch", { name: "Camera" }).click();
  await expect(page.getByText("Enter an ID before calibration.")).toBeVisible();
  await page.getByLabel("Phone ID").fill("bad id");
  await expect(page.getByText("Use letters, numbers, - and _.")).toBeVisible();
  await page.getByLabel("Phone ID").fill(id);
  await expect(page.getByText("Use letters, numbers, - and _.")).toHaveCount(0);
  await page.getByRole("switch", { name: "Camera" }).click();
  await expect(page.getByRole("button", { name: "Take image" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Record" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Calibration" })).toBeEnabled();
  await expect(page.getByText(/\d+×\d+/)).toBeVisible();
  await expect(page.getByLabel("Phone ID")).toHaveCount(0);
  await expect(page.getByLabel("Existing IDs")).toHaveCount(0);
  await expect(page.locator("p.camera")).toHaveText(id);
}
