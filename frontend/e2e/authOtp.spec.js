import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import {
  createUnverifiedAccount,
  createUnverifiedAccountWithCredentials,
  createVerifiedAccount,
  installNetworkBoundary,
  markEmulatorAccountVerified,
  signInThroughApp,
} from './support.js';

async function mockAuthOtpBackend(page, { activeChallenge = false, resend429First = false } = {}) {
  await installNetworkBoundary(page);
  const requests = { register: 0, send: 0, resend: 0, verify: 0 };
  await page.route('http://127.0.0.1:8000/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'OPTIONS') {
      await route.fulfill({
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': 'http://127.0.0.1:4173',
          'Access-Control-Allow-Methods': 'POST',
          'Access-Control-Allow-Headers': 'authorization,content-type',
        },
      });
      return;
    }
    if (url.pathname === '/api/health') {
      await route.fulfill({ json: { status: 'ok' } });
      return;
    }

    if (url.pathname === '/api/auth/register') {
      const { email, password } = request.postDataJSON();
      requests.register += 1;
      await createUnverifiedAccountWithCredentials(email, password);
      await route.fulfill({
        status: 201,
        json: { message: 'Account created. Sign in to verify your email.' },
      });
      return;
    }

    const action = url.pathname.split('/').pop();
    if (!['send', 'resend', 'verify'].includes(action)) {
      await route.fulfill({ status: 503, json: { detail: 'Not configured in OTP tests.' } });
      return;
    }
    expect(request.method()).toBe('POST');
    const idToken = request.headers().authorization?.replace(/^Bearer /, '');
    expect(idToken).toBeTruthy();
    requests[action] += 1;

    if (action === 'send' && activeChallenge) {
      await route.fulfill({
        status: 409,
        json: { detail: 'A verification code is already active. Use the resend endpoint after the cooldown.' },
      });
      return;
    }
    if (action === 'resend' && resend429First && requests.resend === 1) {
      await route.fulfill({
        status: 429,
        headers: { 'Retry-After': '1' },
        json: { detail: 'Please wait before requesting another verification code.' },
      });
      return;
    }
    if (action === 'verify') {
      const { code } = request.postDataJSON();
      if (code !== '123456') {
        await route.fulfill({
          status: 400,
          json: { detail: 'The verification code is invalid or expired.' },
        });
        return;
      }
      await markEmulatorAccountVerified(idToken);
      await route.fulfill({ json: { verified: true } });
      return;
    }
    await route.fulfill({ json: { message: 'Verification code sent.' } });
  });
  return requests;
}

async function registerThroughApp(page) {
  await page.goto('/#get-started');
  await page.getByRole('textbox', { name: 'Email address' }).fill(`otp-${randomUUID()}@example.test`);
  await page.getByLabel('Password').fill('E2e-Registration-Pass9');
  await page.locator('.auth-page').getByRole('button', { name: 'Create Account', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Six-digit verification code' })).toBeVisible();
}

function getOtpInputs(page) {
  return page.getByRole('group', { name: 'Six-digit verification code' }).locator('input');
}

async function fillOtpCode(page, code) {
  const inputs = getOtpInputs(page);
  for (const [index, digit] of Array.from(code).entries()) {
    await inputs.nth(index).fill(digit);
  }
}

async function pasteOtpCode(page, code) {
  const firstInput = getOtpInputs(page).first();
  await firstInput.evaluate((input, pastedCode) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', pastedCode);
    input.dispatchEvent(new ClipboardEvent('paste', {
      bubbles: true,
      cancelable: true,
      clipboardData,
    }));
  }, code);
}

test('registration sends a six-digit OTP, rejects invalid codes, and proceeds after valid verification', async ({ page }) => {
  const requests = await mockAuthOtpBackend(page);
  await registerThroughApp(page);
  expect(requests.register).toBe(1);
  await expect(page.getByRole('status').filter({ hasText: 'six-digit verification code was sent' })).toBeVisible();
  expect(requests.send).toBe(1);

  const verifyButton = page.locator('.verification-form').getByRole('button', { name: 'Verify email' });
  await fillOtpCode(page, '12345');
  await expect(verifyButton).toBeDisabled();
  await fillOtpCode(page, '111111');
  await verifyButton.click();
  await expect(page.locator('.otp-feedback--error')).toContainText('incorrect or expired');

  await fillOtpCode(page, '123456');
  await verifyButton.click();
  await expect(page.getByRole('heading', { name: 'Choose your username' })).toBeVisible();
  expect(requests.verify).toBe(2);
});

test('registration rejects passwords outside the shared policy before contacting the backend', async ({ page }) => {
  const requests = await mockAuthOtpBackend(page);
  await page.goto('/#get-started');
  await page.getByRole('textbox', { name: 'Email address' }).fill(`policy-${randomUUID()}@example.test`);
  await page.getByLabel('Password').fill('weak-password-123!');
  await page.locator('.auth-page').getByRole('button', { name: 'Create Account', exact: true }).click();

  await expect(page.getByRole('alert')).toContainText('uppercase');
  expect(requests.register).toBe(0);
});

test('registration OTP boxes support typing, backspace, full-code paste, and mobile widths', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await mockAuthOtpBackend(page);
  await registerThroughApp(page);

  const inputs = getOtpInputs(page);
  await expect(inputs).toHaveCount(6);
  await inputs.nth(0).fill('1');
  await inputs.nth(1).fill('2');
  await expect(inputs.nth(2)).toBeFocused();
  await inputs.nth(2).press('Backspace');
  await expect(inputs.nth(1)).toBeFocused();

  await pasteOtpCode(page, '123456');
  for (const [index, digit] of Array.from('123456').entries()) {
    await expect(inputs.nth(index)).toHaveValue(digit);
  }
  await expect(page.locator('.verification-form').getByRole('button', { name: 'Verify email' })).toBeEnabled();

  const card = page.locator('.auth-panel--otp');
  const cardBounds = await card.boundingBox();
  expect(cardBounds.x + cardBounds.width).toBeLessThanOrEqual(360);
});

test('an active challenge is reused and successful resend starts a cooldown', async ({ page }) => {
  const requests = await mockAuthOtpBackend(page, { activeChallenge: true });
  await registerThroughApp(page);
  await expect(page.getByRole('status').filter({ hasText: 'already active' })).toBeVisible();

  const resendButton = page.locator('.verification-actions .button-secondary');
  await resendButton.click();
  await expect(page.getByRole('status').filter({ hasText: 'A new verification code was sent' })).toBeVisible();
  await expect(resendButton).toBeDisabled();
  await expect(resendButton).toContainText('Resend code in');
  expect(requests).toMatchObject({ send: 1, resend: 1, verify: 0 });
});

test('a resend rate-limit response disables resend for a safe cooldown period', async ({ page }) => {
  const requests = await mockAuthOtpBackend(page, {
    activeChallenge: true,
    resend429First: true,
  });
  await registerThroughApp(page);
  const resendButton = page.locator('.verification-actions .button-secondary');
  await resendButton.click();

  await expect(page.getByRole('status').filter({ hasText: 'Please wait 60 seconds' })).toBeVisible();
  await expect(resendButton).toBeDisabled();
  expect(requests).toMatchObject({ send: 1, resend: 1, verify: 0 });
});

test('existing unverified password users are prompted to verify and remain outside protected pages', async ({ page }) => {
  const requests = await mockAuthOtpBackend(page);
  const account = await createUnverifiedAccount();
  await page.goto('/#student-dashboard');
  await expect(page.getByRole('heading', { name: 'Welcome back.' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Email address' }).fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.locator('.auth-page').getByRole('button', { name: 'Sign In', exact: true }).click();

  await expect(page.getByRole('group', { name: 'Six-digit verification code' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Verify your email.' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Workspace' })).toHaveCount(0);
  expect(requests.send).toBe(1);
});

test('verified password users proceed normally without requesting an OTP', async ({ page }) => {
  const requests = await mockAuthOtpBackend(page);
  await signInThroughApp(page, await createVerifiedAccount());
  expect(requests).toMatchObject({ send: 0, resend: 0, verify: 0 });
});

test('unauthenticated protected routes still redirect to sign-in', async ({ page }) => {
  await mockAuthOtpBackend(page);
  await page.goto('/#student-dashboard');
  await expect(page.getByRole('heading', { name: 'Welcome back.' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Email address' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Workspace' })).toHaveCount(0);
});
