import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import {
  GoogleAuthProvider,
  reload,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import { auth } from './firebase.js';
import AppIcon from './AppIcon.jsx';
import {
  PasswordMutationApiError,
  RegistrationOtpApiError,
  isCurrentFirebaseUser,
  registerPasswordAccount,
  requestRegistrationOtp,
  requiresRegistrationOtp,
} from './authApi.js';
import { getApiRequestErrorMessage } from './apiRequest.js';
import { isValidPassword, PASSWORD_POLICY_MESSAGE } from './passwordPolicy.js';
import PasswordResetOtpFlow from './PasswordResetOtpFlow.jsx';

const OtpCodeInput = lazy(() => import('./OtpCodeInput.jsx'));

function emptyOtpCode() {
  return Array.from({ length: 6 }, () => '');
}

function getAuthErrorMessage(error) {
  if (error instanceof PasswordMutationApiError) {
    if (error.status === 422) return PASSWORD_POLICY_MESSAGE;
    if (error.status === 429) {
      return 'Too many attempts were made. Wait a while and try again.';
    }
    return 'Account creation is temporarily unavailable. Please try again later.';
  }
  switch (error?.code) {
    case 'auth/invalid-email':
      return 'Enter a valid email address.';
    case 'auth/email-already-in-use':
      return 'An account already exists for this email. Sign in instead.';
    case 'auth/weak-password':
      return PASSWORD_POLICY_MESSAGE;
    case 'auth/invalid-credential':
    case 'auth/user-not-found':
    case 'auth/wrong-password':
      return 'The email or password is incorrect.';
    case 'auth/user-disabled':
      return 'This account is disabled. Contact the project administrator.';
    case 'auth/operation-not-allowed':
      return 'This sign-in method is not enabled for the Firebase project.';
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'Google sign-in was canceled. You can try again when ready.';
    case 'auth/popup-blocked':
      return 'Your browser blocked the sign-in window. Allow popups and try again.';
    case 'auth/unauthorized-domain':
      return 'This website is not authorized for Firebase sign-in. Add its hostname in Firebase Authentication settings.';
    case 'auth/account-exists-with-different-credential':
      return 'An account already exists with this email. Sign in using its original method.';
    case 'auth/network-request-failed':
      return 'A network error interrupted sign-in. Check your connection and try again.';
    case 'auth/too-many-requests':
      return 'Too many attempts were made. Wait a little while and try again.';
    default:
      return 'Sign-in could not be completed. Please try again.';
  }
}

function AuthPanel({ user, onAuthenticated, initialMode = 'login', onModeChange }) {
  const [mode, setMode] = useState(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [verificationCode, setVerificationCode] = useState(emptyOtpCode);
  const [verificationCooldown, setVerificationCooldown] = useState(0);
  const [verificationCooldownTotal, setVerificationCooldownTotal] = useState(0);
  const [hasActiveVerificationChallenge, setHasActiveVerificationChallenge] = useState(false);
  const [pendingAction, setPendingAction] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [verificationUser, setVerificationUser] = useState(() => (
    requiresRegistrationOtp(auth?.currentUser)
      ? auth.currentUser
      : null
  ));
  const verificationUserUidRef = useRef(verificationUser?.uid ?? null);
  const [verificationMessage, setVerificationMessage] = useState('');
  const verificationRequired = mode !== 'forgot' && requiresRegistrationOtp(verificationUser);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    const nextVerificationUser = requiresRegistrationOtp(user) ? user : null;
    const nextUid = nextVerificationUser?.uid ?? null;
    if (verificationUserUidRef.current !== nextUid) {
      verificationUserUidRef.current = nextUid;
      setVerificationCode(emptyOtpCode());
      setVerificationCooldown(0);
      setVerificationCooldownTotal(0);
      setHasActiveVerificationChallenge(false);
      setPendingAction('');
      setErrorMessage('');
      setVerificationMessage('');
    }
    setVerificationUser(nextVerificationUser);
  }, [user]);

  useEffect(() => {
    if (verificationCooldown <= 0) return undefined;
    const timer = window.setInterval(() => {
      setVerificationCooldown((remaining) => Math.max(0, remaining - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [verificationCooldown]);

  function getOtpErrorMessage(error) {
    if (error instanceof RegistrationOtpApiError) {
      if (error.status === 400) {
        return 'That code is incorrect or expired. Check it and try again.';
      }
      if (error.status === 401) {
        return 'Your sign-in could not be verified. Sign in again, then retry.';
      }
      if (error.status === 429) {
        return 'Please wait before requesting another verification code.';
      }
      if (error.status >= 500) {
        return 'Email verification is temporarily unavailable. Please try again later.';
      }
      return error.message;
    }
    if (error?.code?.startsWith('auth/')) return getAuthErrorMessage(error);
    return getApiRequestErrorMessage(error, {
      timeout: 'The verification request took too long. Please try again.',
      network: 'Could not connect to the verification service. Check your connection and try again.',
      malformed: 'The verification service returned an unreadable response. Please try again.',
    });
  }

  async function completeEmailVerification(targetUser) {
    if (!isCurrentVerificationUser(targetUser)) return;
    await reload(targetUser);
    if (!isCurrentVerificationUser(targetUser)) return;
    if (!targetUser.emailVerified) {
      throw new Error('Your email verification has not updated yet. Please try again.');
    }
    await targetUser.getIdToken(true);
    if (!isCurrentVerificationUser(targetUser)) return;
    setVerificationUser(null);
    setVerificationCode(emptyOtpCode());
    setVerificationCooldown(0);
    setVerificationCooldownTotal(0);
    setHasActiveVerificationChallenge(false);
    setVerificationMessage('Email verified. Choose your username to continue.');
    onAuthenticated(targetUser);
  }

  function isCurrentVerificationUser(targetUser) {
    return isCurrentFirebaseUser(auth?.currentUser, targetUser);
  }

  function startVerificationCooldown(seconds) {
    const duration = Math.max(0, Math.ceil(seconds));
    setVerificationCooldown(duration);
    setVerificationCooldownTotal(duration);
  }

  async function sendInitialVerificationCode(targetUser) {
    if (!isCurrentVerificationUser(targetUser) || verificationCooldown > 0) return;
    setErrorMessage('');
    setPendingAction('send');
    try {
      const result = await requestRegistrationOtp('send', targetUser);
      if (!isCurrentVerificationUser(targetUser)) return;
      if (result?.verified === true) {
        await completeEmailVerification(targetUser);
        return;
      }
      setHasActiveVerificationChallenge(true);
      startVerificationCooldown(60);
      setVerificationMessage(`A six-digit verification code was sent to ${targetUser.email}.`);
    } catch (error) {
      if (!isCurrentVerificationUser(targetUser)) return;
      if (error instanceof RegistrationOtpApiError
        && error.status === 409
        && /already active/i.test(error.message)) {
        setHasActiveVerificationChallenge(true);
        setVerificationMessage('A verification code is already active. Enter it below, or use resend when available.');
      } else if (error instanceof RegistrationOtpApiError && error.status === 429) {
        const cooldown = error.retryAfterSeconds ?? 60;
        setHasActiveVerificationChallenge(false);
        startVerificationCooldown(cooldown);
        setVerificationMessage(`Please wait ${cooldown} second${cooldown === 1 ? '' : 's'} before requesting a code.`);
      } else {
        setHasActiveVerificationChallenge(false);
        setErrorMessage(getOtpErrorMessage(error));
      }
    } finally {
      if (isCurrentVerificationUser(targetUser)) setPendingAction('');
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setErrorMessage('');
    setVerificationMessage('');

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setErrorMessage('Enter a valid email address.');
      return;
    }

    if (mode === 'register' && !isValidPassword(password)) {
      setErrorMessage(PASSWORD_POLICY_MESSAGE);
      return;
    }

    if (!auth) {
      setErrorMessage('Firebase is not configured. Add your Firebase web app settings and restart the frontend.');
      return;
    }

    setPendingAction(mode);
    try {
      if (mode === 'register') {
        await registerPasswordAccount(email.trim(), password);
        const result = await signInWithEmailAndPassword(auth, email.trim(), password);
        setVerificationUser(result.user);
        setVerificationCode(emptyOtpCode());
        setHasActiveVerificationChallenge(false);
        onAuthenticated(result.user);
        await sendInitialVerificationCode(result.user);
      } else {
        const result = await signInWithEmailAndPassword(auth, email.trim(), password);
        if (requiresRegistrationOtp(result.user)) {
          setVerificationUser(result.user);
          setVerificationCode(emptyOtpCode());
          setHasActiveVerificationChallenge(false);
          onAuthenticated(result.user);
          await sendInitialVerificationCode(result.user);
          return;
        }
        setVerificationUser(null);
        onAuthenticated(result.user);
      }
    } catch (error) {
      setErrorMessage(error instanceof PasswordMutationApiError
        ? getAuthErrorMessage(error)
        : error?.code?.startsWith('auth/')
          ? getAuthErrorMessage(error)
          : getApiRequestErrorMessage(error, {
            timeout: 'Account creation took too long. Please try again.',
            network: 'Could not connect to the account service. Check your connection and try again.',
            malformed: 'The account service returned an unreadable response. Please try again.',
          }));
    } finally {
      setPendingAction('');
    }
  }

  function showLogin() {
    setMode('login');
    onModeChange?.('login');
    setErrorMessage('');
    setVerificationMessage('');
  }

  async function handleVerifyCode(event) {
    event.preventDefault();
    setErrorMessage('');
    setVerificationMessage('');
    const code = verificationCode.join('');
    if (!/^\d{6}$/.test(code)) {
      setErrorMessage('Enter the six-digit verification code.');
      return;
    }
    if (!isCurrentVerificationUser(verificationUser)) return;

    setPendingAction('verify');
    try {
      const result = await requestRegistrationOtp('verify', verificationUser, code);
      if (!isCurrentVerificationUser(verificationUser)) return;
      if (result?.verified !== true) {
        throw new Error('The verification service did not confirm your email.');
      }
      await completeEmailVerification(verificationUser);
    } catch (error) {
      if (isCurrentVerificationUser(verificationUser)) {
        setErrorMessage(getOtpErrorMessage(error));
      }
    } finally {
      if (isCurrentVerificationUser(verificationUser)) setPendingAction('');
    }
  }

  async function handleResendVerification() {
    if (!isCurrentVerificationUser(verificationUser)
      || verificationCooldown > 0
      || !hasActiveVerificationChallenge) return;

    setErrorMessage('');
    setVerificationMessage('');
    setPendingAction('resend');
    try {
      const result = await requestRegistrationOtp('resend', verificationUser);
      if (!isCurrentVerificationUser(verificationUser)) return;
      if (result?.verified === true) {
        await completeEmailVerification(verificationUser);
        return;
      }
      startVerificationCooldown(60);
      setVerificationMessage(`A new verification code was sent to ${verificationUser.email}.`);
    } catch (error) {
      if (!isCurrentVerificationUser(verificationUser)) return;
      if (error instanceof RegistrationOtpApiError && error.status === 429) {
        const cooldown = error.retryAfterSeconds ?? 60;
        startVerificationCooldown(cooldown);
        setVerificationMessage(`Please wait ${cooldown} second${cooldown === 1 ? '' : 's'} before requesting another code.`);
      } else if (error instanceof RegistrationOtpApiError
        && error.status === 409
        && /request a verification code first/i.test(error.message)) {
        setHasActiveVerificationChallenge(false);
        setErrorMessage('There is no active code to resend. Send a verification code first.');
      } else {
        setErrorMessage(getOtpErrorMessage(error));
      }
    } finally {
      if (isCurrentVerificationUser(verificationUser)) setPendingAction('');
    }
  }

  async function handleUseDifferentAccount() {
    setErrorMessage('');
    setPendingAction('switch');
    try {
      await signOut(auth);
      setVerificationUser(null);
      setVerificationCode(emptyOtpCode());
      setVerificationCooldown(0);
      setVerificationCooldownTotal(0);
      setHasActiveVerificationChallenge(false);
      setVerificationMessage('');
      setMode('login');
      onModeChange?.('login');
    } catch (error) {
      setErrorMessage(getAuthErrorMessage(error));
    } finally {
      setPendingAction('');
    }
  }

  async function handleGoogleSignIn() {
    setErrorMessage('');
    if (!auth) {
      setErrorMessage('Firebase is not configured. Add your Firebase web app settings and restart the frontend.');
      return;
    }

    setPendingAction('google');
    try {
      const result = await signInWithPopup(auth, new GoogleAuthProvider());
      setVerificationUser(null);
      onAuthenticated(result.user);
    } catch (error) {
      setErrorMessage(getAuthErrorMessage(error));
    } finally {
      setPendingAction('');
    }
  }

  const isPending = pendingAction !== '';

  if (mode === 'forgot') {
    return (
      <PasswordResetOtpFlow
        initialEmail={email}
        onExit={showLogin}
        exitLabel="Back to sign in"
        successExitLabel="Back to sign in"
      />
    );
  }

  return (
    <section className="auth-page auth-feature-page" aria-labelledby="auth-title">
      <div className={`auth-panel${verificationRequired ? ' auth-panel--otp' : ''}`}>
        {verificationRequired && (
          <div className="otp-security-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none">
              <path d="M12 3.25 19 6v5.1c0 4.55-2.85 7.95-7 9.65-4.15-1.7-7-5.1-7-9.65V6l7-2.75Z" />
              <path d="m9 12.1 2 2 4-4.2" />
            </svg>
          </div>
        )}
        {!verificationRequired && (
          <div className="auth-feature-icon" aria-hidden="true">
            <AppIcon name={mode === 'register' ? 'sparkles' : 'user'} size={23} />
          </div>
        )}
        <div className="auth-heading">
          <p className="eyebrow"><span className="eyebrow-dot" /> Your CareerScout account</p>
          <h1 id="auth-title">
            {verificationRequired
              ? 'Verify your email.'
              : mode === 'register'
                ? 'Create your account.'
                : 'Welcome back.'}
          </h1>
          <p>
            {verificationRequired
              ? `A six-digit code was sent to ${verificationUser.email}. Enter it below to confirm your email.`
              : mode === 'register'
                ? 'Start building a clearer picture of your next step.'
                : 'Sign in to continue to CareerScout.'}
          </p>
        </div>

        {!verificationRequired ? (
          <form className="auth-form" onSubmit={handleSubmit}>
            <label className="form-field">
              <span>Email address</span>
              <input
                type="email"
                name="email"
                autoComplete="email"
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  setErrorMessage('');
                }}
                required
              />
            </label>
            {mode !== 'forgot' && (
              <label className="form-field">
                <span>Password</span>
                <input
                  type="password"
                  name="password"
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  value={password}
                  minLength={mode === 'register' ? 8 : undefined}
                  maxLength={mode === 'register' ? 256 : undefined}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                />
              </label>
            )}

            {mode === 'login' && (
              <button
                className="verification-check"
                type="button"
                onClick={() => {
                  setMode('forgot');
                  setErrorMessage('');
                  setVerificationMessage('');
                }}
                disabled={isPending}
              >
                Forgot Password?
              </button>
            )}

            {errorMessage && <p className="auth-error" role="alert">{errorMessage}</p>}

            <button className="button button-primary auth-submit" type="submit" disabled={isPending}>
              {pendingAction === 'register'
                ? 'Creating account...'
                : pendingAction === 'login'
                  ? 'Signing in...'
                  : mode === 'register' ? 'Create Account' : 'Sign In'}
            </button>
          </form>
        ) : (
          <form className="auth-form verification-form" onSubmit={handleVerifyCode}>
            <Suspense fallback={null}>
              <OtpCodeInput
                id="registration-verification-code"
                value={verificationCode}
                onChange={(digits) => {
                  setVerificationCode(digits);
                  setErrorMessage('');
                }}
                disabled={isPending}
                hasError={Boolean(errorMessage)}
                describedBy={errorMessage ? 'verification-code-error' : undefined}
              />
            </Suspense>
            {verificationMessage && (
              <p className="otp-feedback otp-feedback--success" role="status">
                <span aria-hidden="true">✓</span>{verificationMessage}
              </p>
            )}
            {errorMessage && (
              <p className="otp-feedback otp-feedback--error" id="verification-code-error" role="alert">
                <span aria-hidden="true">!</span>{errorMessage}
              </p>
            )}
            <button
              className="button button-primary auth-submit"
              type="submit"
              disabled={isPending || verificationCode.join('').length !== 6}
            >
              {pendingAction === 'verify' ? 'Verifying code...' : 'Verify email'}
            </button>
            <div className="verification-actions">
              {!hasActiveVerificationChallenge ? (
                <button
                  className="button button-secondary"
                  type="button"
                  onClick={() => sendInitialVerificationCode(verificationUser)}
                  disabled={isPending || verificationCooldown > 0}
                >
                  {pendingAction === 'send'
                    ? 'Sending code...'
                    : verificationCooldown > 0
                      ? `Send code in ${verificationCooldown}s`
                      : 'Send verification code'}
                </button>
              ) : (
                <button
                  className="button button-secondary"
                  type="button"
                  onClick={handleResendVerification}
                  disabled={isPending || verificationCooldown > 0}
                >
                  {pendingAction === 'resend'
                    ? 'Resending code...'
                    : verificationCooldown > 0
                      ? `Resend code in ${verificationCooldown}s`
                      : 'Resend code'}
                </button>
              )}
              {verificationCooldown > 0 && (
                <div className="otp-cooldown">
                  <p className="otp-cooldown-label" role="status">
                    Resend available in <strong>{verificationCooldown}s</strong>
                  </p>
                  <div
                    className="otp-cooldown-track"
                    role="progressbar"
                    aria-label="Resend cooldown"
                    aria-valuemin={0}
                    aria-valuemax={verificationCooldownTotal}
                    aria-valuenow={Math.max(0, verificationCooldownTotal - verificationCooldown)}
                  >
                    <span
                      style={{
                        width: `${verificationCooldownTotal
                          ? ((verificationCooldownTotal - verificationCooldown) / verificationCooldownTotal) * 100
                          : 0}%`,
                      }}
                    />
                  </div>
                </div>
              )}
              <button
                className="verification-check"
                type="button"
                onClick={handleUseDifferentAccount}
                disabled={isPending}
              >
                {pendingAction === 'switch' ? 'Switching account...' : 'Use a different account'}
              </button>
            </div>
          </form>
        )}

        <>
          <div className="auth-divider"><span>or</span></div>
          <button className="google-signin" type="button" onClick={handleGoogleSignIn} disabled={isPending}>
            <span className="google-mark" aria-hidden="true">G</span>
            {pendingAction === 'google' ? 'Connecting to Google...' : 'Continue with Google'}
          </button>
        </>

        {!verificationRequired && (
          <p className="auth-switch">
            {mode === 'register' ? 'Already have an account?' : 'New to CareerScout?'}{' '}
            <button
              type="button"
              onClick={() => {
                const nextMode = mode === 'register' ? 'login' : 'register';
                setMode(nextMode);
                onModeChange?.(nextMode);
                setErrorMessage('');
              }}
              disabled={isPending}
            >
              {mode === 'register' ? 'Sign in' : 'Create an account'}
            </button>
          </p>
        )}
      </div>
    </section>
  );
}

export default AuthPanel;