import { expect, test } from '@playwright/test';
import {
  createVerifiedAccount,
  installNetworkBoundary,
  signInThroughApp,
} from './support.js';

const API_ORIGIN = 'http://127.0.0.1:8000';
const GENERIC_RESPONSE = {
  message: 'If an account exists for that email, a password reset code will be sent.',
};

async function mockPasswordResetBackend(page, {
  completeStatus = 200,
  resend429First = false,
  verifyExpired = false,
} = {}) {
  await installNetworkBoundary(page);
  const requests = [];
  let resendCalls = 0;
  await page.route(`${API_ORIGIN}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const corsHeaders = {
      'Access-Control-Allow-Origin': 'http://127.0.0.1:4173',
      'Access-Control-Expose-Headers': 'Retry-After',
    };

    if (request.method() === 'OPTIONS') {
      await route.fulfill({
        status: 204,
        headers: {
          ...corsHeaders,
          'Access-Control-Allow-Methods': 'POST',
          'Access-Control-Allow-Headers': 'content-type',
        },
      });
      return;
    }
    if (url.pathname === '/api/health') {
      await route.fulfill({ json: { status: 'ok' }, headers: corsHeaders });
      return;
    }

    const action = url.pathname.split('/').pop();
    if (!['send', 'resend', 'verify', 'complete'].includes(action)) {
      await route.fulfill({ status: 503, json: { detail: 'Not configured in password-reset tests.' }, headers: corsHeaders });
      return;
    }
    expect(request.method()).toBe('POST');
    expect(request.headers().authorization).toBeUndefined();
    const body = request.postDataJSON();
    requests.push({ action, body });

    if (action === 'send' || action === 'resend') {
      if (action === 'resend') {
        resendCalls += 1;
        if (resend429First && resendCalls === 1) {
          await route.fulfill({
            status: 429,
            headers: { ...corsHeaders, 'Retry-After': '3' },
            json: { detail: 'Please wait before requesting another verification code.' },
          });
          return;
        }
      }
      await route.fulfill({ status: 202, headers: corsHeaders, json: GENERIC_RESPONSE });
      return;
    }
    if (action === 'verify') {
      if (verifyExpired || body.code !== '123456') {
        await route.fulfill({
          status: 400,
          headers: corsHeaders,
          json: { detail: 'The verification code is invalid or expired.' },
        });
        return;
      }
      await route.fulfill({
        status: 200,
        headers: corsHeaders,
        json: { resetGrant: 'opaque-password-reset-grant-for-test' },
      });
      return;
    }

    await route.fulfill({
      status: completeStatus,
      headers: corsHeaders,
      json: completeStatus === 200
        ? { message: 'Password reset successfully.' }
        : { detail: 'Password reset is temporarily unavailable.' },
    });
  });
  return requests;
}

async function startResetFromLogin(page) {
  await page.goto('/#sign-in');
  await page.getByRole('button', { name: 'Forgot Password?' }).click();
  await expect(page.getByRole('textbox', { name: 'Email address' })).toBeVisible();
}

async function requestAndVerifyCode(page, email = 'unknown@example.test') {
  await page.getByRole('textbox', { name: 'Email address' }).fill(email);
  await page.getByRole('button', { name: 'Send reset code' }).click();
  await expect(page.getByRole('textbox', { name: 'Six-digit verification code' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Six-digit verification code' }).fill('123456');
  await page.getByRole('button', { name: 'Verify code' }).click();
  await expect(page.getByLabel('New password', { exact: true })).toBeVisible();
}

test('signed-out reset sends a generic OTP, validates code and password, then completes with a grant', async ({ page }) => {
  const requests = await mockPasswordResetBackend(page);
  await startResetFromLogin(page);
  await page.getByRole('textbox', { name: 'Email address' }).fill('unknown@example.test');
  await page.getByRole('button', { name: 'Send reset code' }).click();

  const genericMessage = page.getByRole('status').filter({ hasText: 'If an account exists' });
  await expect(genericMessage).toBeVisible();
  await expect(genericMessage).not.toContainText('No account was found');
  await expect(genericMessage).not.toContainText('unknown@example.test');

  const codeInput = page.getByRole('textbox', { name: 'Six-digit verification code' });
  const verifyButton = page.getByRole('button', { name: 'Verify code' });
  await codeInput.fill('111111');
  await verifyButton.click();
  await expect(page.getByRole('alert')).toContainText('invalid or expired');
  await codeInput.fill('12ab56');
  await expect(verifyButton).toBeDisabled();
  await codeInput.fill('123456');
  await verifyButton.click();

  const newPassword = page.getByLabel('New password', { exact: true });
  const confirmation = page.getByLabel('Confirm new password', { exact: true });
  await newPassword.fill('short');
  await confirmation.fill('short');
  await page.getByRole('button', { name: 'Reset password' }).click();
  await expect(page.getByRole('alert')).toContainText('8 to 128 characters');

  await newPassword.fill('Reset-Password-123');
  await confirmation.fill('Reset-Password-456');
  await page.getByRole('button', { name: 'Reset password' }).click();
  await expect(page.getByRole('alert')).toContainText('do not match');

  await confirmation.fill('Reset-Password-123');
  await page.getByRole('button', { name: 'Reset password' }).click();
  await expect(page.getByRole('heading', { name: 'Password reset complete.' })).toBeVisible();
  await expect(page.getByRole('status')).toContainText('You can now sign in');
  await page.getByRole('button', { name: 'Back to sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome back.' })).toBeVisible();

  expect(requests.map(({ action }) => action)).toEqual(['send', 'verify', 'verify', 'complete']);
  expect(requests[0].body).toEqual({ email: 'unknown@example.test' });
  expect(requests[2].body).toEqual({ email: 'unknown@example.test', code: '123456' });
  expect(requests[3].body).toEqual({
    resetGrant: 'opaque-password-reset-grant-for-test',
    newPassword: 'Reset-Password-123',
  });
});

test('reset resend respects cooldown and reports backend rate limits', async ({ page }) => {
  await page.clock.install();
  const requests = await mockPasswordResetBackend(page, { resend429First: true });
  await startResetFromLogin(page);
  await page.getByRole('textbox', { name: 'Email address' }).fill('person@example.test');
  await page.getByRole('button', { name: 'Send reset code' }).click();

  const resendButton = page.getByRole('button', { name: /Resend code in/ });
  await expect(resendButton).toBeDisabled();
  expect(requests.filter(({ action }) => action === 'resend')).toHaveLength(0);

  await page.clock.runFor(60_000);
  const enabledResendButton = page.getByRole('button', { name: 'Resend code' });
  await expect(enabledResendButton).toBeEnabled();
  await enabledResendButton.click();
  await expect(page.getByRole('alert')).toContainText('Too many reset attempts');
  await expect(page.getByRole('button', { name: /Resend code in 3s/ })).toBeDisabled();

  await page.clock.runFor(3_000);
  await page.getByRole('button', { name: 'Resend code' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'If an account exists' })).toBeVisible();
  expect(requests.filter(({ action }) => action === 'resend')).toHaveLength(2);
});

test('cancelling reset clears OTP and grant state and does not persist credentials', async ({ page }) => {
  await mockPasswordResetBackend(page);
  await startResetFromLogin(page);
  await requestAndVerifyCode(page);

  await page.getByLabel('New password', { exact: true }).fill('Sensitive-Password-123');
  await page.getByLabel('Confirm new password', { exact: true }).fill('Sensitive-Password-123');
  await page.getByRole('button', { name: 'Back to sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome back.' })).toBeVisible();

  const persistedValues = await page.evaluate(() => [
    ...Object.values(localStorage),
    ...Object.values(sessionStorage),
  ].join('\n'));
  expect(persistedValues).not.toContain('opaque-password-reset-grant-for-test');
  expect(persistedValues).not.toContain('Sensitive-Password-123');

  await page.getByRole('button', { name: 'Forgot Password?' }).click();
  await expect(page.getByRole('textbox', { name: 'Email address' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Six-digit verification code' })).toHaveCount(0);
  await expect(page.getByLabel('New password', { exact: true })).toHaveCount(0);
});

test('a completion failure explains that a new code may be required and clears grant/password fields', async ({ page }) => {
  await mockPasswordResetBackend(page, { completeStatus: 503 });
  await startResetFromLogin(page);
  await requestAndVerifyCode(page);
  await page.getByLabel('New password', { exact: true }).fill('Reset-Password-123');
  await page.getByLabel('Confirm new password', { exact: true }).fill('Reset-Password-123');
  await page.getByRole('button', { name: 'Reset password' }).click();

  await expect(page.getByRole('textbox', { name: 'Email address' })).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('request a new code');
  await expect(page.getByLabel('New password', { exact: true })).toHaveCount(0);
});

test('expired OTP and reset grant are rejected without exposing account details', async ({ page }) => {
  await mockPasswordResetBackend(page, { verifyExpired: true });
  await startResetFromLogin(page);
  await page.getByRole('textbox', { name: 'Email address' }).fill('person@example.test');
  await page.getByRole('button', { name: 'Send reset code' }).click();
  await page.getByRole('textbox', { name: 'Six-digit verification code' }).fill('123456');
  await page.getByRole('button', { name: 'Verify code' }).click();
  await expect(page.getByRole('alert')).toContainText('invalid or expired');
  await expect(page.getByRole('alert')).not.toContainText('account');

  const requests = await mockPasswordResetBackend(page, { completeStatus: 400 });
  await page.reload();
  await startResetFromLogin(page);
  await requestAndVerifyCode(page, 'person@example.test');
  await page.getByLabel('New password', { exact: true }).fill('Reset-Password-123');
  await page.getByLabel('Confirm new password', { exact: true }).fill('Reset-Password-123');
  await page.getByRole('button', { name: 'Reset password' }).click();
  await expect(page.getByRole('alert')).toContainText('grant may have expired or been used');
  await expect(page.getByRole('textbox', { name: 'Email address' })).toBeVisible();
  expect(requests.some(({ action }) => action === 'complete')).toBe(true);
});

test('Settings exposes OTP reset without signing out and retains the current-password change flow', async ({ page }) => {
  await mockPasswordResetBackend(page);
  const account = await createVerifiedAccount();
  await signInThroughApp(page, account);
  await page.goto('/#settings');
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();

  await page.getByRole('button', { name: 'Forgot your current password? Reset with email code' }).click();
  await expect(page.getByRole('heading', { name: 'Reset your password.' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Email address' })).toHaveValue(account.email);
  await expect(page.getByRole('navigation', { name: 'Workspace' })).toBeVisible();
  await page.getByRole('button', { name: 'Back to password settings' }).click();

  await page.getByLabel('Current password').fill(account.password);
  await page.getByLabel('New password', { exact: true }).fill('Changed-Password-123');
  await page.getByLabel('Confirm new password', { exact: true }).fill('Changed-Password-123');
  await page.getByRole('button', { name: 'Change password' }).click();
  await expect(page.getByRole('status')).toContainText('Your password was changed.');
  await expect(page.getByRole('navigation', { name: 'Workspace' })).toBeVisible();
});
