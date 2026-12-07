import { expect, test } from "@playwright/test";

test("the arena waits for a rigid body", async ({ page }) => {
  await page.goto("/vr.html");
  const enter = page.getByRole("button", { name: "Enter arena" });
  await expect(enter).toBeVisible();
  await expect(enter).toBeDisabled();
  await expect(page.getByText("No rigid body yet.")).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Origin" })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "Rigid body markers" })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "Orientation axes" })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "Marker positions" })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "Stream" })).toBeChecked();
});

test("sliders and scroll set the arrow length and the marker size", async ({ page }) => {
  await page.goto("/vr.html");
  const arrows = page.getByRole("slider", { name: /Arrows/ });
  const markers = page.getByRole("slider", { name: /Markers/ });
  await expect(arrows).toHaveValue("0.05");
  await expect(markers).toHaveValue("8");
  await arrows.fill("0.6");
  await expect(page.getByText("60 cm")).toBeVisible();
  await markers.fill("16");
  await expect(page.getByText("16 px")).toBeVisible();
  await page.mouse.move(40, 40);
  await page.mouse.wheel(0, -800);
  await expect(page.getByText("60 cm")).toHaveCount(0);
});

test("the desktop VR arena control is disabled", async ({ page }) => {
  await page.goto("/");
  const arena = page.getByRole("button", { name: "VR arena (WIP)" });
  await expect(arena).toBeVisible();
  await expect(arena).toBeDisabled();
});

test("a headset browser opens the arena from the phone page", async ({ page }) => {
  await page.addInitScript(() => {
    const xr = {
      isSessionSupported(mode: string) {
        return Promise.resolve(mode === "immersive-vr");
      },
    };
    Object.defineProperty(navigator, "xr", { configurable: true, value: xr });
  });
  await page.goto("/phone.html");
  await expect(page).toHaveURL(/vr\.html/);
  await expect(page.getByRole("button", { name: "Enter arena" })).toBeVisible();
});
