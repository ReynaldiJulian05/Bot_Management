import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyIpVerification,
  evaluateSubmissionTelemetry,
  normalizeIpAddress,
} from './securityTelemetryLogic';

test('normalizeIpAddress and classifyIpVerification distinguish public, loopback, proxy, and unknown IPs', () => {
  assert.equal(normalizeIpAddress('::ffff:203.0.113.45'), '203.0.113.45');
  assert.equal(classifyIpVerification('203.0.113.45'), 'verified_public');
  assert.equal(classifyIpVerification('127.0.0.1'), 'loopback_dev');
  assert.equal(classifyIpVerification('10.24.8.12'), 'unverified_proxy');
  assert.equal(classifyIpVerification(''), 'unknown');
});

test('evaluateSubmissionTelemetry approves verified human submissions and blocks AI/scripted bots or honeypot triggers', () => {
  const human = evaluateSubmissionTelemetry({
    id: 'tel-1',
    formType: 'register_business_owner',
    actorEmail: 'owner@store.id',
    ipAddress: '114.124.205.88',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0',
    captchaPassed: true,
    honeypotValue: '',
    formFillDurationMs: 14500,
  });
  assert.equal(human.classification, 'human_verified');
  assert.equal(human.blocked, false);
  assert.equal(human.riskScore, 0);

  const aiBot = evaluateSubmissionTelemetry({
    id: 'tel-2',
    formType: 'register_worker',
    ipAddress: '203.0.113.10',
    userAgent: 'GPTBot/1.2 (+https://openai.com/gptbot)',
    captchaPassed: true,
    honeypotValue: '',
    formFillDurationMs: 900,
  });
  assert.equal(aiBot.classification, 'automated_ai_ua');
  assert.equal(aiBot.blocked, true);

  const honeypotScript = evaluateSubmissionTelemetry({
    id: 'tel-3',
    formType: 'store_creation_request',
    ipAddress: '198.51.100.22',
    userAgent: 'python-requests/2.31.0',
    captchaPassed: false,
    honeypotValue: 'http://spam.invalid',
    formFillDurationMs: 300,
  });
  assert.equal(honeypotScript.honeypotTriggered, true);
  assert.equal(honeypotScript.blocked, true);
  assert.ok(honeypotScript.riskScore >= 85);

  const proxyUser = evaluateSubmissionTelemetry({
    id: 'tel-4',
    formType: 'register_business_owner',
    ipAddress: '10.0.0.15',
    userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/130.0.0.0',
    captchaPassed: true,
    honeypotValue: '',
    formFillDurationMs: 8200,
  });
  assert.equal(proxyUser.classification, 'unverified_ip');
  assert.equal(proxyUser.blocked, false);
});
