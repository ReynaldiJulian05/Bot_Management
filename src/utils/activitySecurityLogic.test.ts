import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDeviceContextHeaders,
  buildDeviceFingerprint,
  evaluateLoginSecurityEvent,
  parseDeviceContextFromHeaders,
  resolveIpGeoLocation,
} from './activitySecurityLogic';

test('resolveIpGeoLocation classifies loopback, proxy relays, cloud headers, and Indonesian ISPs deterministically', () => {
  const local = resolveIpGeoLocation('127.0.0.1');
  assert.equal(local.trustLevel, 'loopback_dev');
  assert.equal(local.countryCode, 'ID');
  assert.match(local.displayLabel, /Loopback/i);

  const proxy = resolveIpGeoLocation('10.24.0.9');
  assert.equal(proxy.trustLevel, 'unverified_proxy');
  assert.match(proxy.displayLabel, /Unverified Proxy/i);

  const indihome = resolveIpGeoLocation('36.74.12.88');
  assert.equal(indihome.trustLevel, 'verified_public');
  assert.equal(indihome.countryCode, 'ID');
  assert.equal(indihome.city, 'Jakarta');

  const edgeHeaderGeo = resolveIpGeoLocation('104.21.4.8', {
    'cf-ipcountry': 'SG',
    'x-vercel-ip-city': 'Singapore',
  });
  assert.equal(edgeHeaderGeo.countryCode, 'SG');
  assert.equal(edgeHeaderGeo.displayLabel, 'Singapore, SG');
});

test('buildDeviceFingerprint produces deterministic FP IDs and detects headless bots', () => {
  const ctx = parseDeviceContextFromHeaders(
    buildDeviceContextHeaders({
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36',
      platform: 'Win32',
      language: 'id-ID',
      timezone: 'Asia/Jakarta',
      screenResolution: '1920x1080',
      webdriver: false,
    }),
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36'
  );

  const fpA = buildDeviceFingerprint({ userAgent: ctx.userAgent, clientContext: ctx });
  const fpB = buildDeviceFingerprint({ userAgent: ctx.userAgent, clientContext: ctx });
  assert.match(fpA.fingerprintId, /^FP-[0-9A-F]{8}$/);
  assert.equal(fpA.fingerprintId, fpB.fingerprintId);
  assert.equal(fpA.browser, 'Google Chrome');
  assert.equal(fpA.os, 'Windows');
  assert.equal(fpA.deviceType, 'desktop');

  const botFp = buildDeviceFingerprint({
    userAgent: 'python-requests/2.31.0',
  });
  assert.equal(botFp.deviceType, 'headless_bot');
});

test('evaluateLoginSecurityEvent flags failed logins, unknown devices, country hops, and suspended blocks', () => {
  const ipGeo = resolveIpGeoLocation('36.74.12.88');
  const trustedFp = buildDeviceFingerprint({
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X) Chrome/130.0.0.0 Safari/537.36',
    clientContext: { userAgent: 'Chrome', timezone: 'Asia/Jakarta', screenResolution: '1440x900' },
  });

  const clean = evaluateLoginSecurityEvent({
    outcome: 'succeeded',
    ipGeo,
    fingerprint: trustedFp,
    knownFingerprints: [trustedFp.fingerprintId],
    lastKnownIp: '36.74.12.10',
  });
  assert.equal(clean.category, 'login_succeeded');
  assert.equal(clean.suspiciousLogin, false);

  const badPasswordFromUnknownDevice = evaluateLoginSecurityEvent({
    outcome: 'failed_credentials',
    ipGeo: resolveIpGeoLocation('35.190.12.4'),
    fingerprint: { ...trustedFp, fingerprintId: 'FP-DEADBEEF' },
    knownFingerprints: [trustedFp.fingerprintId],
    lastKnownIp: '36.74.12.10',
  });
  assert.equal(badPasswordFromUnknownDevice.suspiciousLogin, true);
  assert.ok(
    badPasswordFromUnknownDevice.category === 'login_suspicious' ||
      badPasswordFromUnknownDevice.category === 'login_blocked'
  );
  assert.ok(badPasswordFromUnknownDevice.riskReasons.length >= 2);
});
