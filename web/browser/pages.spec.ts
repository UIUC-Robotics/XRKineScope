import { expect, test, type Page } from "@playwright/test";

test("the desktop waits for a phone and refuses a shutter with none connected", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Waiting for the phone picture.").or(page.getByText(/^https:\/\//).first())).toBeVisible();
  await expect(page.getByText("No camera connected.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Space sync" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Calibrate" })).toBeDisabled();
  await expect(page.getByRole("checkbox", { name: "Origin" })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "Rigid bodies" })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "Sent data" })).toBeChecked();
  await page.getByRole("checkbox", { name: "Sent data" }).uncheck();
  await expect(page.getByRole("checkbox", { name: "Sent data" })).not.toBeChecked();
  await page.getByRole("button", { name: "Take image" }).click();
  await expect(page.getByText("The phone is not connected.")).toBeVisible();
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

test("a connected phone shows on the desktop and takes the shutter from there", async ({ page, context }) => {
  const phone = await context.newPage();
  await phone.setViewportSize({ width: 390, height: 844 });
  await openPhone(phone, "lab-cam");
  await page.goto("/");
  await expect(page.getByRole("button", { name: "lab-cam" })).toBeVisible();
  await expect(page.getByText("No camera connected.")).toHaveCount(0);
  await expect(page.getByLabel("Phone picture")).toBeVisible();
  await page.getByRole("button", { name: "Take image" }).click();
  await expect(phone.getByText("No calibration yet.")).toBeVisible();
  await phone.close();
});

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
}
