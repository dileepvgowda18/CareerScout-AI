import React, { lazy, Suspense, useEffect, useState } from 'react';
import AppIcon from './AppIcon.jsx';
import {
  completePasswordReset,
  PasswordResetOtpApiError,
  resendPasswordResetOtp,
  sendPasswordResetOtp,
  verifyPasswordResetOtp,
} from './authApi.js';
import { getApiRequestErrorMessage } from './apiRequest.js';
import { isValidPassword, PASSWORD_POLICY_MESSAGE } from './passwordPolicy.js';

const OtpCodeInput = lazy(() => import('./OtpCodeInput.jsx'));

const GENERIC_RESET_MESSAGE = 'If an account exists for that email, a reset code may be sent. Check your inbox and spam folder.';

function emptyOtpCode() {
  return Array.from({ length: 6 }, () => '');
}

function getResetErrorMessage(error, action) {
  if (error instanceof PasswordResetOtpApiError) {
    if (error.status === 422) return PASSWORD_POLICY_MESSAGE;
    if (error.status === 400) {
      return action === 'verify'
        ? 'That code is invalid or expired. Check it and try again.'
        : 'The reset grant may have expired or been used. Request a new code and try again.';
    }
    if (error.status === 429) {
      return 'Too many reset attempts were made. Wait before trying again.';
    }
    if (error.status >= 500) {
      return action === 'complete'
        ? 'The password reset could not be confirmed. The grant may have been used; request a new code and try again.'
        : 'Password reset is temporarily unavailable. Please try again later.';
    }
    return 'Password reset could not be completed. Please try again.';
  }
  if (action === 'complete') {
    return 'The password reset could not be confirmed. The grant may have been used; request a new code and try again.';
  }
  return getApiRequestErrorMessage(error, {
    timeout: 'The reset request took too long. Please try again.',
    network: 'Could not connect to the reset service. Check your connection and try again.',
    malformed: 'The reset service returned an unreadable response. Please try again.',
  });
}

function PasswordResetOtpFlow({
  initialEmail = '',
  embedded = false,
  onExit,
  exitLabel = 'Cancel',
  successExitLabel = 'Back to sign in',
}) {
  const [step, setStep] = useState('email');
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState(emptyOtpCode);
  const [resetGrant, setResetGrant] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [sendCooldown, setSendCooldown] = useState(0);
  const [sendCooldownTotal, setSendCooldownTotal] = useState(0);
  const [verifyCooldown, setVerifyCooldown] = useState(0);
  const [pendingAction, setPendingAction] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [statusMessage, setStatusMessage] = useState('');

  useEffect(() => {
    if (sendCooldown <= 0 && verifyCooldown <= 0) return undefined;
    const timer = window.setInterval(() => {
      setSendCooldown((remaining) => Math.max(0, remaining - 1));
      setVerifyCooldown((remaining) => Math.max(0, remaining - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [sendCooldown, verifyCooldown]);

  function clearSensitiveState() {
    setCode(emptyOtpCode());
    setResetGrant('');
    setNewPassword('');
    setConfirmPassword('');
    setSendCooldown(0);
    setSendCooldownTotal(0);
    setVerifyCooldown(0);
  }

  function exitFlow() {
    clearSensitiveState();
    setErrorMessage('');
    setStatusMessage('');
    setStep('email');
    onExit?.();
  }

  function startSendCooldown(seconds) {
    const duration = Math.max(0, Math.ceil(seconds));
    setSendCooldown(duration);
    setSendCooldownTotal(duration);
  }

  async function handleSend(event) {
    event.preventDefault();
    setErrorMessage('');
    setStatusMessage('');
    setPendingAction('send');
    try {
      const normalizedEmail = email.trim();
      await sendPasswordResetOtp(normalizedEmail);
      setEmail(normalizedEmail);
      setCode(emptyOtpCode());
      setResetGrant('');
      setStep('code');
      startSendCooldown(60);
      setStatusMessage(GENERIC_RESET_MESSAGE);
    } catch (error) {
      setErrorMessage(getResetErrorMessage(error, 'send'));
      if (error instanceof PasswordResetOtpApiError && error.status === 429) {
        startSendCooldown(error.retryAfterSeconds ?? 60);
      }
    } finally {
      setPendingAction('');
    }
  }

  async function handleResend() {
    if (sendCooldown > 0) return;
    setErrorMessage('');
    setStatusMessage('');
    setPendingAction('resend');
    try {
      await resendPasswordResetOtp(email);
      startSendCooldown(60);
      setStatusMessage(GENERIC_RESET_MESSAGE);
    } catch (error) {
      setErrorMessage(getResetErrorMessage(error, 'resend'));
      if (error instanceof PasswordResetOtpApiError && error.status === 429) {
        startSendCooldown(error.retryAfterSeconds ?? 60);
      }
    } finally {
      setPendingAction('');
    }
  }

  async function handleVerify(event) {
    event.preventDefault();
    setErrorMessage('');
    setStatusMessage('');
    const codeValue = code.join('');
    if (!/^\d{6}$/.test(codeValue)) {
      setErrorMessage('Enter the six-digit verification code.');
      return;
    }
    if (verifyCooldown > 0) return;

    setPendingAction('verify');
    try {
      const grant = await verifyPasswordResetOtp(email, codeValue);
      setResetGrant(grant);
      setCode(emptyOtpCode());
      setStep('password');
    } catch (error) {
      setErrorMessage(getResetErrorMessage(error, 'verify'));
      if (error instanceof PasswordResetOtpApiError && error.status === 429) {
        setVerifyCooldown(error.retryAfterSeconds ?? 60);
      }
    } finally {
      setPendingAction('');
    }
  }

  async function handleComplete(event) {
    event.preventDefault();
    setErrorMessage('');
    if (!isValidPassword(newPassword)) {
      setErrorMessage(PASSWORD_POLICY_MESSAGE);
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMessage('The new password and confirmation do not match.');
      return;
    }

    setPendingAction('complete');
    try {
      await completePasswordReset(resetGrant, newPassword);
      clearSensitiveState();
      setErrorMessage('');
      setStatusMessage('Your password has been reset. You can now sign in with your new password.');
      setStep('success');
    } catch (error) {
      if (error instanceof PasswordResetOtpApiError && error.status === 422) {
        setErrorMessage(PASSWORD_POLICY_MESSAGE);
        return;
      }
      const message = getResetErrorMessage(error, 'complete');
      clearSensitiveState();
      setStep('email');
      setStatusMessage('');
      setErrorMessage(message);
    } finally {
      setPendingAction('');
    }
  }

  const embeddedClass = embedded ? ' password-reset-flow--embedded' : '';
  const isPending = pendingAction !== '';

  return (
    <section className={`auth-page auth-feature-page password-reset-flow${embeddedClass}`} aria-labelledby="password-reset-title">
      <div className={`auth-panel${step === 'code' ? ' auth-panel--otp' : ''}`}>
        {step === 'code' && (
          <div className="otp-security-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none">
              <path d="M12 3.25 19 6v5.1c0 4.55-2.85 7.95-7 9.65-4.15-1.7-7-5.1-7-9.65V6l7-2.75Z" />
              <path d="m9 12.1 2 2 4-4.2" />
            </svg>
          </div>
        )}
        {step !== 'code' && (
          <div className="auth-feature-icon" aria-hidden="true">
            <AppIcon name="settings" size={23} />
          </div>
        )}
        <div className="auth-heading">
          <p className="eyebrow"><span className="eyebrow-dot" /> Your CareerScout account</p>
          <h1 id="password-reset-title">
            {step === 'success'
              ? 'Password reset complete.'
              : step === 'code'
                ? 'Check your inbox.'
                : 'Reset your password.'}
          </h1>
          <p>
            {step === 'email' && 'Enter the email address linked to your account.'}
            {step === 'code' && `Enter the six-digit code if one is sent to ${email}.`}
            {step === 'password' && 'Choose a new password to finish resetting your account.'}
            {step === 'success' && 'Your new password is ready to use.'}
          </p>
        </div>

        {step === 'email' && (
          <form className="auth-form" onSubmit={handleSend} noValidate>
            <label className="form-field" htmlFor="password-reset-email">
              <span>Email address</span>
              <input
                id="password-reset-email"
                name="email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  setErrorMessage('');
                }}
                required
              />
            </label>
            {errorMessage && <p className="auth-error" role="alert">{errorMessage}</p>}
            <button className="button button-primary auth-submit" type="submit" disabled={isPending}>
              {pendingAction === 'send' ? 'Requesting code...' : 'Send reset code'}
            </button>
            {onExit && (
              <button className="verification-check" type="button" onClick={exitFlow} disabled={isPending}>
                {exitLabel}
              </button>
            )}
          </form>
        )}

        {step === 'code' && (
          <form className="auth-form verification-form" onSubmit={handleVerify} noValidate>
            <Suspense fallback={null}>
              <OtpCodeInput
                id="password-reset-code"
                value={code}
                onChange={(digits) => {
                  setCode(digits);
                  setErrorMessage('');
                }}
                disabled={isPending}
                hasError={Boolean(errorMessage)}
                describedBy={errorMessage ? 'password-reset-code-error' : undefined}
              />
            </Suspense>
            {statusMessage && (
              <p className="otp-feedback otp-feedback--success" role="status">
                <span aria-hidden="true">✓</span>{statusMessage}
              </p>
            )}
            {errorMessage && (
              <p className="otp-feedback otp-feedback--error" id="password-reset-code-error" role="alert">
                <span aria-hidden="true">!</span>{errorMessage}
              </p>
            )}
            {verifyCooldown > 0 && (
              <p className="form-hint" role="status">Wait {verifyCooldown} seconds before trying another code.</p>
            )}
            <button className="button button-primary auth-submit" type="submit" disabled={isPending || code.join('').length !== 6 || verifyCooldown > 0}>
              {pendingAction === 'verify' ? 'Verifying code...' : 'Verify code'}
            </button>
            <div className="verification-actions">
              <button className="button button-secondary" type="button" onClick={handleResend} disabled={isPending || sendCooldown > 0}>
                {pendingAction === 'resend'
                  ? 'Requesting another code...'
                  : sendCooldown > 0
                    ? `Resend code in ${sendCooldown}s`
                    : 'Resend code'}
              </button>
              {sendCooldown > 0 && (
                <div className="otp-cooldown">
                  <p className="otp-cooldown-label" role="status">
                    Resend available in <strong>{sendCooldown}s</strong>
                  </p>
                  <div
                    className="otp-cooldown-track"
                    role="progressbar"
                    aria-label="Resend cooldown"
                    aria-valuemin={0}
                    aria-valuemax={sendCooldownTotal}
                    aria-valuenow={Math.max(0, sendCooldownTotal - sendCooldown)}
                  >
                    <span
                      style={{
                        width: `${sendCooldownTotal
                          ? ((sendCooldownTotal - sendCooldown) / sendCooldownTotal) * 100
                          : 0}%`,
                      }}
                    />
                  </div>
                </div>
              )}
              {onExit && (
                <button className="verification-check" type="button" onClick={exitFlow} disabled={isPending}>
                  {exitLabel}
                </button>
              )}
            </div>
          </form>
        )}

        {step === 'password' && (
          <form className="auth-form" onSubmit={handleComplete} noValidate>
            <label className="form-field" htmlFor="password-reset-new-password">
              <span>New password</span>
              <input
                id="password-reset-new-password"
                name="newPassword"
                type="password"
                autoComplete="new-password"
                minLength={8}
                maxLength={256}
                value={newPassword}
                onChange={(event) => {
                  setNewPassword(event.target.value);
                  setErrorMessage('');
                }}
                required
              />
            </label>
            <label className="form-field" htmlFor="password-reset-confirm-password">
              <span>Confirm new password</span>
              <input
                id="password-reset-confirm-password"
                name="confirmPassword"
                type="password"
                autoComplete="new-password"
                minLength={8}
                maxLength={256}
                value={confirmPassword}
                onChange={(event) => {
                  setConfirmPassword(event.target.value);
                  setErrorMessage('');
                }}
                required
              />
            </label>
            {errorMessage && <p className="auth-error" role="alert">{errorMessage}</p>}
            <button className="button button-primary auth-submit" type="submit" disabled={isPending}>
              {pendingAction === 'complete' ? 'Resetting password...' : 'Reset password'}
            </button>
            {onExit && (
              <button className="verification-check" type="button" onClick={exitFlow} disabled={isPending}>
                {exitLabel}
              </button>
            )}
          </form>
        )}

        {step === 'success' && (
          <div className="auth-form">
            <p className="auth-success" role="status">{statusMessage}</p>
            {onExit && (
              <button className="button button-primary auth-submit" type="button" onClick={exitFlow}>
                {successExitLabel}
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

export default PasswordResetOtpFlow;
