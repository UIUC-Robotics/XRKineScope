import { expect, test } from "@playwright/test";

test("the arena waits for a rigid body", async ({ page }) => {
  await page.goto("/vr.html");
  const enter = page.getByRole("button", { name: "Enter arena" });
  await expect(enter).toBeVisible();
  await expect(enter).toBeDisabled();
  await expect(page.getByText("No rigid body yet.")).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Origin" })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "Rigid bodies" })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "Marker positions" })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "Stream" })).toBeChecked();
});

test("the desktop links to the VR arena", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("link", { name: "VR arena" })).toBeVisible();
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
