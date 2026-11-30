import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CAPTCHA_CODE_ALPHABET,
  generateCaptchaCode,
  renderObfuscatedCaptchaSvg,
} from './visualCaptchaSvg.ts';

test('renderObfuscatedCaptchaSvg emits pure vector paths with zero <text> tags and never leaks plaintext secret', () => {
  const mathResult = renderObfuscatedCaptchaSvg('14 + 7 = ?', 'a1b2c3d4e5f6');
  assert.ok(mathResult.dataUrl.startsWith('data:image/svg+xml;base64,'));
  const decodedMath = Buffer.from(
    mathResult.dataUrl.replace('data:image/svg+xml;base64,', ''),
    'base64'
  ).toString('utf8');

  assert.ok(decodedMath.startsWith('<svg '));
  assert.ok(decodedMath.endsWith('</svg>'));
  assert.equal(/<text\b/i.test(decodedMath), false);
  assert.equal(/<tspan\b/i.test(decodedMath), false);
  assert.equal(/<title\b/i.test(decodedMath), false);
  assert.equal(/<desc\b/i.test(decodedMath), false);
  assert.equal(decodedMath.includes('14 + 7'), false);
  assert.ok((decodedMath.match(/<path d="/g) ?? []).length >= 8);

  const codeResult = renderObfuscatedCaptchaSvg('K7M4XP', '001122334455');
  const decodedCode = Buffer.from(
    codeResult.dataUrl.replace('data:image/svg+xml;base64,', ''),
    'base64'
  ).toString('utf8');
  assert.equal(/<text\b/i.test(decodedCode), false);
  assert.equal(decodedCode.includes('K7M4XP'), false);
  assert.ok((decodedCode.match(/<path d="/g) ?? []).length >= 10);
});

test('renderObfuscatedCaptchaSvg produces distinct warped path coordinates across seeds', () => {
  const first = renderObfuscatedCaptchaSvg('K7M4XP', 'seed-alpha-111');
  const second = renderObfuscatedCaptchaSvg('K7M4XP', 'seed-beta-222');
  assert.notEqual(first.svg, second.svg);
  assert.notEqual(first.dataUrl, second.dataUrl);
});

test('generateCaptchaCode produces unambiguous uppercase characters of requested length', () => {
  const code = generateCaptchaCode(6, 'deadbeef998877');
  assert.equal(code.length, 6);
  for (const ch of code) {
    assert.ok(CAPTCHA_CODE_ALPHABET.includes(ch));
  }
  assert.equal(/[01IOL]/.test(code), false);
});
