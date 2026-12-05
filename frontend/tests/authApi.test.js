import assert from 'node:assert/strict';
import test from 'node:test';
import {
  changePasswordWithBackend,
  completePasswordReset,
  isValidResetPassword,
  PasswordMutationApiError,
  PasswordResetOtpApiError,
  RegistrationOtpApiError,
  registerPasswordAccount,
  isCurrentFirebaseUser,
  resendPasswordResetOtp,
  requestRegistrationOtp,
  requiresRegistrationOtp,
  sendPasswordResetOtp,
  verifyPasswordResetOtp,
} from '../src/authApi.js';

function response(status, body, retryAfter = null) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (name) => (name === 'Retry-After' ? retryAfter : null) },
    async json() { return body; },
  };
}

test('registration OTP eligibility excludes verified and Google-provider users', () => {
  assert.equal(requiresRegistrationOtp({
    emailVerified: false,
    providerData: [{ providerId: 'password' }],
  }), true);
  assert.equal(requiresRegistrationOtp({
    emailVerified: true,
    providerData: [{ providerId: 'password' }],
  }), false);
  assert.equal(requiresRegistrationOtp({
    emailVerified: false,
    providerData: [{ providerId: 'google.com' }],
  }), false);
  assert.equal(requiresRegistrationOtp({
    emailVerified: false,
    providerData: [{ providerId: 'password' }, { providerId: 'google.com' }],
  }), false);
});

test('registration OTP actions are tied to the currently signed-in Firebase user', () => {
  const user = { uid: 'user-1' };
  assert.equal(isCurrentFirebaseUser(user, user), true);
  assert.equal(isCurrentFirebaseUser(user, { uid: 'user-2' }), false);
  assert.equal(isCurrentFirebaseUser(null, user), false);
  assert.equal(isCurrentFirebaseUser(user, null), false);
});

test('registration OTP send and resend use the expected paths and bearer token', async () => {
  const requests = [];
  const user = { async getIdToken() { return 'firebase-id-token'; } };
  const fetchRequest = async (url, options) => {
    requests.push({ url, options });
    return response(200, { message: 'Verification code sent.' });
  };

  await requestRegistrationOtp('send', user, undefined, {
    apiBaseUrl: 'http://localhost:8000',
    fetchRequest,
  });
  await requestRegistrationOtp('resend', user, undefined, {
    apiBaseUrl: 'http://localhost:8000',
    fetchRequest,
  });

  assert.deepEqual(requests.map(({ url }) => url), [
    'http://localhost:8000/api/auth/registration/otp/send',
    'http://localhost:8000/api/auth/registration/otp/resend',
  ]);
  for (const { options } of requests) {
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.Authorization, 'Bearer firebase-id-token');
    assert.equal(options.body, undefined);
  }
});

test('registration OTP verification validates and sends the six-digit JSON code', async () => {
  let request;
  const user = { async getIdToken() { return 'firebase-id-token'; } };
  const fetchRequest = async (url, options) => {
    request = { url, options };
    return response(200, { verified: true });
  };

  await requestRegistrationOtp('verify', user, '123456', {
    apiBaseUrl: 'http://localhost:8000',
    fetchRequest,
  });

  assert.equal(request.url, 'http://localhost:8000/api/auth/registration/otp/verify');
  assert.equal(request.options.headers.Authorization, 'Bearer firebase-id-token');
  assert.equal(request.options.headers['Content-Type'], 'application/json');
  assert.equal(request.options.body, JSON.stringify({ code: '123456' }));
  await assert.rejects(
    requestRegistrationOtp('verify', user, '12ab56', {
      apiBaseUrl: 'http://localhost:8000',
      fetchRequest,
    }),
    /six-digit verification code/i,
  );
});

test('registration OTP errors preserve active-challenge and resend-cooldown details', async () => {
  const user = { async getIdToken() { return 'firebase-id-token'; } };
  await assert.rejects(
    requestRegistrationOtp('send', user, undefined, {
      apiBaseUrl: 'http://localhost:8000',
      fetchRequest: async () => response(409, { detail: 'A verification code is already active.' }),
    }),
    (error) => error instanceof RegistrationOtpApiError
      && error.status === 409
      && /already active/i.test(error.message),
  );
  await assert.rejects(
    requestRegistrationOtp('resend', user, undefined, {
      apiBaseUrl: 'http://localhost:8000',
      fetchRequest: async () => response(429, { detail: 'Please wait.' }, '17'),
    }),
    (error) => error instanceof RegistrationOtpApiError
      && error.status === 429
      && error.retryAfterSeconds === 17,
  );
});

test('password reset API helpers send the expected requests without Firebase bearer tokens', async () => {
  const requests = [];
  const options = {
    apiBaseUrl: 'http://localhost:8000',
    fetchRequest: async (url, requestOptions) => {
      requests.push({ url, options: requestOptions });
      if (url.endsWith('/verify')) return response(200, { resetGrant: 'opaque-reset-grant-12345' });
      return response(url.endsWith('/complete') ? 200 : 202, { message: 'accepted' });
    },
  };

  await sendPasswordResetOtp(' person@example.test ', options);
  await resendPasswordResetOtp('person@example.test', options);
  const resetGrant = await verifyPasswordResetOtp('person@example.test', '123456', options);
  await completePasswordReset(resetGrant, 'New-password-123!', options);

  assert.deepEqual(requests.map(({ url }) => url), [
    'http://localhost:8000/api/auth/password-reset/otp/send',
    'http://localhost:8000/api/auth/password-reset/otp/resend',
    'http://localhost:8000/api/auth/password-reset/otp/verify',
    'http://localhost:8000/api/auth/password-reset/complete',
  ]);
  assert.deepEqual(requests.map(({ options: requestOptions }) => JSON.parse(requestOptions.body)), [
    { email: 'person@example.test' },
    { email: 'person@example.test' },
    { email: 'person@example.test', code: '123456' },
    { resetGrant: 'opaque-reset-grant-12345', newPassword: 'New-password-123!' },
  ]);
  for (const { options: requestOptions } of requests) {
    assert.equal(requestOptions.method, 'POST');
    assert.equal(requestOptions.headers['Content-Type'], 'application/json');
    assert.equal(requestOptions.headers.Authorization, undefined);
  }
  assert.equal(resetGrant, 'opaque-reset-grant-12345');
});

test('password reset helpers validate email, OTP, grant, and password limits', async () => {
  const noRequest = async () => {
    throw new Error('fetch should not be called for invalid input');
  };
  const options = { fetchRequest: noRequest };

  await assert.rejects(async () => sendPasswordResetOtp('', options), /valid email/i);
  await assert.rejects(async () => verifyPasswordResetOtp('person@example.test', '12ab56', options), /six-digit/i);
  await assert.rejects(async () => completePasswordReset('short-grant', 'long-password', options), /new reset code/i);
  await assert.rejects(async () => completePasswordReset('opaque-reset-grant-12345', 'short', options), /8 to 128/i);
  assert.equal(isValidResetPassword('Aa1!bcde'), true);
  assert.equal(isValidResetPassword(`Aa1!${'b'.repeat(124)}`), true);
  assert.equal(isValidResetPassword(`Aa1!${'b'.repeat(125)}`), false);
  assert.equal(isValidResetPassword('Aa1!bcd'), false);
  assert.equal(isValidResetPassword('Aa1 bcde'), false);
  assert.equal(isValidResetPassword(' Aa1!bcde'), false);
});

test('password registration and change APIs submit only validated passwords', async () => {
  const requests = [];
  const options = {
    apiBaseUrl: 'http://localhost:8000',
    fetchRequest: async (url, requestOptions) => {
      requests.push({ url, options: requestOptions });
      return response(url.endsWith('/register') ? 201 : 200, { message: 'ok' });
    },
  };
  await registerPasswordAccount('person@example.test', 'New-password-123!', options);
  const user = { async getIdToken(forceRefresh) {
    assert.equal(forceRefresh, true);
    return 'fresh-id-token';
  } };
  await changePasswordWithBackend(user, 'Changed-password-123!', options);

  assert.equal(requests[0].url, 'http://localhost:8000/api/auth/register');
  assert.equal(requests[0].options.headers.Authorization, undefined);
  assert.deepEqual(JSON.parse(requests[0].options.body), {
    email: 'person@example.test',
    password: 'New-password-123!',
  });
  assert.equal(requests[1].url, 'http://localhost:8000/api/auth/password/change');
  assert.equal(requests[1].options.headers.Authorization, 'Bearer fresh-id-token');
  assert.deepEqual(JSON.parse(requests[1].options.body), {
    newPassword: 'Changed-password-123!',
  });
});

test('password mutation API errors do not expose backend details', async () => {
  await assert.rejects(
    registerPasswordAccount('person@example.test', 'New-password-123!', {
      fetchRequest: async () => response(409, {
        detail: { code: 'email-already-in-use', message: 'private detail' },
      }),
    }),
    (error) => error instanceof PasswordMutationApiError
      && error.status === 409
      && error.code === 'email-already-in-use'
      && !error.message.includes('private detail'),
  );
});

test('password reset API errors preserve status and retry cooldown without exposing server details', async () => {
  for (const [action, responseStatus, retryAfter] of [
    ['send', 429, '23'],
    ['verify', 400, null],
    ['complete', 503, null],
  ]) {
    const operation = action === 'send'
      ? () => sendPasswordResetOtp('person@example.test', {
        fetchRequest: async () => response(responseStatus, { detail: 'sensitive backend account information' }, retryAfter),
      })
      : action === 'verify'
        ? () => verifyPasswordResetOtp('person@example.test', '123456', {
          fetchRequest: async () => response(responseStatus, { detail: 'sensitive backend account information' }, retryAfter),
        })
        : () => completePasswordReset('opaque-reset-grant-12345', 'New-password-123!', {
          fetchRequest: async () => response(responseStatus, { detail: 'sensitive backend account information' }, retryAfter),
        });

    await assert.rejects(
      operation(),
      (error) => error instanceof PasswordResetOtpApiError
        && error.status === responseStatus
        && error.action === action
        && error.retryAfterSeconds === (retryAfter ? 23 : null)
        && !error.message.includes('sensitive backend account information'),
    );
  }
});
