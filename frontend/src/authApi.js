import { DEFAULT_AUTH_API_TIMEOUT_MS, getApiBaseUrl } from './environmentConfig.js';
import { fetchJsonWithTimeout } from './apiRequest.js';
import { isValidPassword, PASSWORD_POLICY_MESSAGE } from './passwordPolicy.js';

const environment = import.meta.env ?? {};
const API_BASE_URL = getApiBaseUrl(environment, {
  isProduction: environment.PROD === true,
});
const REGISTRATION_OTP_ACTIONS = new Set(['send', 'resend', 'verify']);
const PASSWORD_RESET_OTP_ACTIONS = new Set(['send', 'resend', 'verify', 'complete']);

export class RegistrationOtpApiError extends Error {
  constructor(status, message, retryAfterSeconds = null) {
    super(message);
    this.name = 'RegistrationOtpApiError';
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export class PasswordResetOtpApiError extends Error {
  constructor(status, action, retryAfterSeconds = null) {
    super('Password reset could not be completed. Please try again.');
    this.name = 'PasswordResetOtpApiError';
    this.status = status;
    this.action = action;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export class PasswordMutationApiError extends Error {
  constructor(status, action, code = '') {
    super('The password request could not be completed. Please try again.');
    this.name = 'PasswordMutationApiError';
    this.status = status;
    this.action = action;
    this.code = code;
  }
}

export { isValidPassword };
export const isValidResetPassword = isValidPassword;

export function requiresRegistrationOtp(user) {
  const providers = user?.providerData ?? [];
  return Boolean(
    user
    && !user.emailVerified
    && providers.some((provider) => provider.providerId === 'password')
    && !providers.some((provider) => provider.providerId === 'google.com'),
  );
}

export function isCurrentFirebaseUser(currentUser, candidateUser) {
  return Boolean(currentUser?.uid && currentUser.uid === candidateUser?.uid);
}

function getRetryAfterSeconds(response) {
  const value = Number(response.headers?.get?.('Retry-After'));
  return Number.isFinite(value) && value > 0 ? Math.ceil(value) : null;
}

export async function requestRegistrationOtp(
  action,
  user,
  code,
  {
    apiBaseUrl = API_BASE_URL,
    fetchRequest = globalThis.fetch,
    timeoutMs = DEFAULT_AUTH_API_TIMEOUT_MS,
  } = {},
) {
  if (!REGISTRATION_OTP_ACTIONS.has(action)) {
    throw new Error('The registration verification action is not supported.');
  }
  if (!user || typeof user.getIdToken !== 'function') {
    throw new Error('Your sign-in could not be verified. Sign in again, then retry.');
  }
  if (action === 'verify' && !/^\d{6}$/.test(code ?? '')) {
    throw new Error('Enter the six-digit verification code.');
  }

  let idToken;
  try {
    idToken = await user.getIdToken();
  } catch {
    throw new Error('Your sign-in could not be verified. Sign in again, then retry.');
  }
  if (typeof idToken !== 'string' || !idToken.trim()) {
    throw new Error('Your sign-in could not be verified. Sign in again, then retry.');
  }

  const options = {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
  };
  if (action === 'verify') {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify({ code });
  }

  const { response, result } = await fetchJsonWithTimeout(
    `${apiBaseUrl}/api/auth/registration/otp/${action}`,
    options,
    timeoutMs,
    fetchRequest,
  );
  if (!response.ok) {
    const message = typeof result?.detail === 'string'
      ? result.detail
      : 'Email verification could not be completed. Please try again.';
    throw new RegistrationOtpApiError(
      response.status,
      message,
      getRetryAfterSeconds(response),
    );
  }
  return result;
}

async function requestPasswordMutation(
  action,
  path,
  payload,
  {
    user,
    apiBaseUrl = API_BASE_URL,
    fetchRequest = globalThis.fetch,
    timeoutMs = DEFAULT_AUTH_API_TIMEOUT_MS,
  } = {},
) {
  const headers = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
  if (user) {
    if (typeof user.getIdToken !== 'function') {
      throw new Error('Your sign-in could not be verified. Sign in again, then retry.');
    }
    let idToken;
    try {
      idToken = await user.getIdToken(true);
    } catch {
      throw new Error('Your sign-in could not be verified. Sign in again, then retry.');
    }
    if (typeof idToken !== 'string' || !idToken.trim()) {
      throw new Error('Your sign-in could not be verified. Sign in again, then retry.');
    }
    headers.Authorization = `Bearer ${idToken}`;
  }

  const { response, result } = await fetchJsonWithTimeout(
    `${apiBaseUrl}${path}`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    },
    timeoutMs,
    fetchRequest,
  );
  if (!response.ok) {
    const detail = result?.detail;
    throw new PasswordMutationApiError(
      response.status,
      action,
      typeof detail?.code === 'string' ? detail.code : '',
    );
  }
  return result;
}

export function registerPasswordAccount(email, password, options) {
  if (!isValidPassword(password)) throw new Error(PASSWORD_POLICY_MESSAGE);
  return requestPasswordMutation(
    'register',
    '/api/auth/register',
    { email: normalizeResetEmail(email), password },
    options,
  );
}

export function changePasswordWithBackend(user, newPassword, options) {
  if (!isValidPassword(newPassword)) throw new Error(PASSWORD_POLICY_MESSAGE);
  return requestPasswordMutation(
    'change',
    '/api/auth/password/change',
    { newPassword },
    { ...options, user },
  );
}

async function requestPasswordResetOtp(
  action,
  payload,
  {
    apiBaseUrl = API_BASE_URL,
    fetchRequest = globalThis.fetch,
    timeoutMs = DEFAULT_AUTH_API_TIMEOUT_MS,
  } = {},
) {
  if (!PASSWORD_RESET_OTP_ACTIONS.has(action)) {
    throw new Error('The password reset action is not supported.');
  }

  const { response, result } = await fetchJsonWithTimeout(
    `${apiBaseUrl}/api/auth/password-reset/${action === 'complete' ? 'complete' : `otp/${action}`}`,
    {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    },
    timeoutMs,
    fetchRequest,
  );
  if (!response.ok) {
    throw new PasswordResetOtpApiError(
      response.status,
      action,
      getRetryAfterSeconds(response),
    );
  }
  return result;
}

function normalizeResetEmail(email) {
  if (
    typeof email !== 'string'
    || email.trim().length > 254
    || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
  ) {
    throw new Error('Enter a valid email address.');
  }
  return email.trim();
}

export function sendPasswordResetOtp(email, options) {
  return requestPasswordResetOtp('send', { email: normalizeResetEmail(email) }, options);
}

export function resendPasswordResetOtp(email, options) {
  return requestPasswordResetOtp('resend', { email: normalizeResetEmail(email) }, options);
}

export async function verifyPasswordResetOtp(email, code, options) {
  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) {
    throw new Error('Enter the six-digit verification code.');
  }
  const result = await requestPasswordResetOtp(
    'verify',
    { email: normalizeResetEmail(email), code },
    options,
  );
  if (
    typeof result?.resetGrant !== 'string'
    || result.resetGrant.length < 16
    || result.resetGrant.length > 128
  ) {
    throw new Error('The reset code could not be verified. Please try again.');
  }
  return result.resetGrant;
}

export function completePasswordReset(resetGrant, newPassword, options) {
  if (typeof resetGrant !== 'string' || resetGrant.length < 16 || resetGrant.length > 128) {
    throw new Error('Request a new reset code before choosing a password.');
  }
  if (!isValidResetPassword(newPassword)) {
    throw new Error(PASSWORD_POLICY_MESSAGE);
  }
  return requestPasswordResetOtp(
    'complete',
    { resetGrant, newPassword },
    options,
  );
}
