import React, { useRef } from 'react';
import './OtpCodeInput.css';

const DIGIT_COUNT = 6;

function OtpCodeInput({
  id,
  label = 'Six-digit verification code',
  value,
  onChange,
  disabled = false,
  hasError = false,
  describedBy,
}) {
  const inputsRef = useRef([]);
  const digits = Array.isArray(value) && value.length === DIGIT_COUNT
    ? value
    : Array(DIGIT_COUNT).fill('');

  function focusInput(index) {
    inputsRef.current[index]?.focus();
  }

  function handleChange(index, event) {
    const enteredDigits = event.currentTarget.value.replace(/\D/g, '');
    const nextDigits = [...digits];

    if (enteredDigits.length > 1) {
      const startIndex = enteredDigits.length === DIGIT_COUNT ? 0 : index;
      const normalizedDigits = enteredDigits.slice(0, DIGIT_COUNT);
      normalizedDigits.split('').forEach((digit, offset) => {
        if (startIndex + offset < DIGIT_COUNT) {
          nextDigits[startIndex + offset] = digit;
        }
      });
      onChange(nextDigits);
      focusInput(Math.min(startIndex + normalizedDigits.length, DIGIT_COUNT - 1));
      return;
    }

    nextDigits[index] = enteredDigits;
    onChange(nextDigits);
    if (enteredDigits && index < DIGIT_COUNT - 1) focusInput(index + 1);
  }

  function handlePaste(index, event) {
    event.preventDefault();
    const clipboardText = event.clipboardData?.getData('text') || '';
    const pastedDigits = clipboardText.replace(/\D/g, '').slice(0, DIGIT_COUNT);
    if (!pastedDigits) return;

    const startIndex = pastedDigits.length === DIGIT_COUNT ? 0 : index;
    const nextDigits = [...digits];
    if (pastedDigits.length === DIGIT_COUNT) nextDigits.fill('');
    pastedDigits.split('').forEach((digit, offset) => {
      if (startIndex + offset < DIGIT_COUNT) {
        nextDigits[startIndex + offset] = digit;
      }
    });
    onChange(nextDigits);
    focusInput(Math.min(startIndex + pastedDigits.length, DIGIT_COUNT - 1));
  }

  function handleKeyDown(index, event) {
    if (event.key === 'Backspace' && !digits[index] && index > 0) {
      event.preventDefault();
      focusInput(index - 1);
      return;
    }
    if (event.key === 'ArrowLeft' && index > 0) {
      event.preventDefault();
      focusInput(index - 1);
      return;
    }
    if (event.key === 'ArrowRight' && index < DIGIT_COUNT - 1) {
      event.preventDefault();
      focusInput(index + 1);
      return;
    }
    if (
      event.key.length === 1
      && !event.ctrlKey
      && !event.metaKey
      && !event.altKey
      && !/^\d$/.test(event.key)
    ) {
      event.preventDefault();
    }
  }

  return (
    <fieldset className="otp-code-field" disabled={disabled}>
      <legend id={`${id}-label`}>{label}</legend>
      <div className="otp-digit-row">
        {digits.map((digit, index) => (
          <input
            aria-label={`${label}, digit ${index + 1} of ${DIGIT_COUNT}`}
            aria-invalid={hasError ? 'true' : undefined}
            aria-describedby={describedBy}
            autoFocus={index === 0}
            autoComplete={index === 0 ? 'one-time-code' : 'off'}
            className="otp-digit-input"
            id={`${id}-digit-${index + 1}`}
            inputMode="numeric"
            key={`${id}-${index}`}
            maxLength={1}
            onChange={(event) => handleChange(index, event)}
            onFocus={(event) => event.currentTarget.select()}
            onKeyDown={(event) => handleKeyDown(index, event)}
            onPaste={(event) => handlePaste(index, event)}
            pattern="[0-9]*"
            ref={(element) => {
              inputsRef.current[index] = element;
            }}
            type="text"
            value={digit}
          />
        ))}
      </div>
      <span className="otp-code-hint">Enter one digit in each box.</span>
    </fieldset>
  );
}

export default OtpCodeInput;
