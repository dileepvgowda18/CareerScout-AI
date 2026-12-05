import assert from 'node:assert/strict';
import test from 'node:test';
import { isValidPassword } from '../src/passwordPolicy.js';

test('password policy accepts minimum and maximum valid lengths', () => {
  assert.equal(isValidPassword('Aa1!bcde'), true);
  assert.equal(isValidPassword(`Aa1!${'b'.repeat(124)}`), true);
});

test('password policy rejects lengths outside 8 to 128 code points', () => {
  assert.equal(isValidPassword('Aa1!bcd'), false);
  assert.equal(isValidPassword(`Aa1!${'b'.repeat(125)}`), false);
  assert.equal(isValidPassword(`Aa1!${'💥'.repeat(124)}`), true);
});

test('password policy requires every ASCII character class', () => {
  for (const password of ['aa1!bcde', 'AA1!BCDE', 'Aa!!bcde', 'Aa12bcde']) {
    assert.equal(isValidPassword(password), false);
  }
});

test('password policy only accepts ASCII punctuation as the special character', () => {
  assert.equal(isValidPassword('Aa1 bcde'), false);
  assert.equal(isValidPassword('Aa1💥bcde'), false);
  assert.equal(isValidPassword('Aa1!bcde'), true);
});

test('password policy rejects leading and trailing whitespace', () => {
  for (const password of [' Aa1!bcde', 'Aa1!bcde ', '\tAa1!bcde', 'Aa1!bcde\n', '\u0085Aa1!bcde']) {
    assert.equal(isValidPassword(password), false);
  }
});

test('an internal space is allowed when punctuation is also present', () => {
  assert.equal(isValidPassword('Aa1! bcde'), true);
});
