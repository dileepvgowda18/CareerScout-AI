export const PASSWORD_POLICY_MESSAGE = 'Password must be 8 to 128 characters, include an uppercase letter, a lowercase letter, a number, a punctuation or symbol character, and have no leading or trailing whitespace.';

function isAsciiPunctuation(character) {
  const code = character.codePointAt(0);
  return (code >= 33 && code <= 47)
    || (code >= 58 && code <= 64)
    || (code >= 91 && code <= 96)
    || (code >= 123 && code <= 126);
}

function isWhitespace(character) {
  const code = character.codePointAt(0);
  return (code >= 9 && code <= 13)
    || (code >= 28 && code <= 32)
    || code === 133
    || code === 160
    || code === 5760
    || (code >= 8192 && code <= 8202)
    || code === 8232
    || code === 8233
    || code === 8239
    || code === 8287
    || code === 12288;
}

export function isValidPassword(password) {
  if (typeof password !== 'string') return false;
  const characters = Array.from(password);
  return characters.length >= 8
    && characters.length <= 128
    && !isWhitespace(characters[0])
    && !isWhitespace(characters.at(-1))
    && /[A-Z]/.test(password)
    && /[a-z]/.test(password)
    && /[0-9]/.test(password)
    && characters.some(isAsciiPunctuation);
}
