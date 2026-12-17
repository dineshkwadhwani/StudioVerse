import { expect, test } from "@playwright/test";

test.use({
  video: "off",
  launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
    : {},
});

test("a new user can verify their email, set a password, and select a studio role", async ({ page }) => {
  const user = {
    id: "00000000-0000-4000-8000-000000000001",
    email: "new-user@example.test",
    aud: "authenticated",
    role: "authenticated",
    user_metadata: {},
    app_metadata: {},
    created_at: "2026-01-01T00:00:00Z",
  };
  const tokenPayload = Buffer.from(JSON.stringify({
    sub: user.id,
    role: "authenticated",
    exp: Math.floor(Date.now() / 1000) + 3600,
  })).toString("base64url");
  const session = {
    access_token: `eyJhbGciOiJub25lIn0.${tokenPayload}.signature`,
    refresh_token: "test-refresh-token",
    token_type: "bearer",
    expires_in: 3600,
    user,
  };
  let registration: Record<string, unknown> | undefined;

  await page.route("**/auth/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.endsWith("/otp")) {
      await route.fulfill({ json: {} });
    } else if (path.endsWith("/verify")) {
      await route.fulfill({ json: session });
    } else if (path.endsWith("/user")) {
      await route.fulfill({ json: request.method() === "PUT" ? { ...user, user_metadata: { password_set: true } } : user });
    } else {
      await route.fulfill({ status: 400, json: { message: "Unexpected auth request" } });
    }
  });
  await page.route("**/rest/v1/**", (route) => route.fulfill({ status: 503, json: { message: "Not available in test" } }));
  await page.route("**/api/auth/session", (route) => route.fulfill({ json: { status: "no-profile" } }));
  await page.route("**/api/auth/register", async (route) => {
    registration = route.request().postDataJSON() as Record<string, unknown>;
    await route.fulfill({ status: 400, json: { error: "Test registration intercepted." } });
  });

  await page.goto("/coaching-studio/auth");
  await page.getByRole("button", { name: "New here? Register" }).click();
  await expect(page.getByRole("heading", { name: "Register", exact: true })).toBeVisible();
  await page.locator('input[type="email"]').fill(user.email);
  await page.getByRole("button", { name: "Send Code" }).click();
  await page.getByPlaceholder("Enter code").fill("12345678");
  await page.getByRole("button", { name: "Verify" }).click();
  await expect(page.getByRole("heading", { name: "Create Your Password" })).toBeVisible();
  await page.locator('input[autocomplete="new-password"]').nth(0).fill("a-strong-test-password");
  await page.locator('input[autocomplete="new-password"]').nth(1).fill("a-strong-test-password");
  await page.getByRole("button", { name: "Save Password" }).click();

  await expect(page.getByRole("heading", { name: "Select Your Role" })).toBeVisible();
  await expect(page.getByText("Coach", { exact: true })).toBeVisible();
  await page.getByText("Coachee", { exact: true }).click();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByPlaceholder("John Doe").fill("New User");
  await page.getByRole("button", { name: "Complete Registration" }).click();
  await expect(page.getByText("Test registration intercepted.")).toBeVisible();
  expect(registration).toMatchObject({
    tenantId: "coaching-studio",
    userType: "individual",
    fullName: "New User",
  });
});

test("an existing account without a studio membership can register after password sign-in", async ({ page }) => {
  const user = {
    id: "00000000-0000-4000-8000-000000000002",
    email: "existing-user@example.test",
    aud: "authenticated",
    role: "authenticated",
    user_metadata: { password_set: true },
    app_metadata: {},
    created_at: "2026-01-01T00:00:00Z",
  };
  const tokenPayload = Buffer.from(JSON.stringify({
    sub: user.id,
    role: "authenticated",
    exp: Math.floor(Date.now() / 1000) + 3600,
  })).toString("base64url");
  await page.route("**/auth/v1/**", (route) => route.fulfill({
    json: {
      access_token: `eyJhbGciOiJub25lIn0.${tokenPayload}.signature`,
      refresh_token: "test-refresh-token",
      token_type: "bearer",
      expires_in: 3600,
      user,
    },
  }));
  await page.route("**/rest/v1/**", (route) => route.fulfill({ status: 503, json: { message: "Not available in test" } }));
  await page.route("**/api/auth/session", (route) => route.fulfill({ json: { status: "no-profile" } }));

  await page.goto("/training-studio/auth");
  await page.locator('input[autocomplete="email"]').fill(user.email);
  await page.locator('input[autocomplete="current-password"]').fill("a-strong-test-password");
  await page.getByRole("button", { name: "Sign In", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Select Your Role" })).toBeVisible();
  await expect(page.getByText("Trainer", { exact: true })).toBeVisible();
  await expect(page.getByText("Learner", { exact: true })).toBeVisible();
});
