import type {
  FormSubmissionSecurityTelemetry,
  IpVerificationStatus,
  SubmissionActorClassification,
} from '../types';

const AI_OR_LLM_UA_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /gptbot|chatgpt-user|oai-searchbot|openai/i, label: 'OpenAI / ChatGPT crawler' },
  { pattern: /claudebot|anthropic/i, label: 'Anthropic Claude crawler' },
  { pattern: /perplexitybot/i, label: 'Perplexity AI crawler' },
  { pattern: /google-extended|gemini|bard/i, label: 'Automated AI agent UA' },
  { pattern: /langchain|autogpt|crewai|browser-use/i, label: 'Autonomous AI agent framework' },
];

const SCRIPTED_BOT_UA_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /curl\/\d|wget\/\d|httpie|postmanruntime/i, label: 'CLI / HTTP test client' },
  { pattern: /python-requests|aiohttp|httpx|urllib/i, label: 'Python HTTP automation' },
  { pattern: /go-http-client|java\/\d|okhttp|axios\/\d|node-fetch|undici/i, label: 'Headless HTTP script client' },
  { pattern: /phantomjs|slimerjs|scrapy|mechanize/i, label: 'Scraper / automation engine' },
];

export function normalizeIpAddress(rawIp?: string | null): string {
  const cleaned = (rawIp ?? '').trim();
  if (!cleaned) return 'unknown';
  if (cleaned.startsWith('::ffff:')) {
    return cleaned.slice(7);
  }
  return cleaned.slice(0, 64);
}

export function classifyIpVerification(rawIp?: string | null): IpVerificationStatus {
  const ip = normalizeIpAddress(rawIp);
  if (!ip || ip === 'unknown') return 'unknown';
  if (ip === '127.0.0.1' || ip === '::1' || ip === 'localhost') {
    return 'loopback_dev';
  }
  // Private RFC1918 / link-local / CGNAT / unroutable header without verified external edge
  if (
    /^10\./.test(ip) ||
    /^192\.168\./.test(ip) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(ip) ||
    /^169\.254\./.test(ip) ||
    /^100\.(6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])\./.test(ip) ||
    /^fc00:|^fd00:|^fe80:/i.test(ip)
  ) {
    return 'unverified_proxy';
  }
  const ipv4Ok = /^(\d{1,3}\.){3}\d{1,3}$/.test(ip);
  const ipv6Ok = ip.includes(':') && /^[0-9a-fA-F:]+$/.test(ip);
  if (ipv4Ok || ipv6Ok) {
    return 'verified_public';
  }
  return 'unknown';
}

export interface EvaluateSubmissionTelemetryInput {
  id: string;
  formType: FormSubmissionSecurityTelemetry['formType'];
  actorEmail?: string;
  actorDisplayName?: string;
  targetStoreId?: string;
  ownerUidScope?: string;
  ipAddress?: string;
  userAgent?: string;
  captchaPassed: boolean;
  honeypotValue?: string;
  formFillDurationMs?: number;
  nowIso?: string;
}

/**
 * Classifies incoming registration / OTP / store-request submissions to help the
 * Platform Owner & Business Owners spot scripted bots, autonomous AI tools,
 * ultra-fast auto-fill scripts, honeypot trips, or unverified proxy/unknown IPs.
 */
export function evaluateSubmissionTelemetry(
  input: EvaluateSubmissionTelemetryInput
): FormSubmissionSecurityTelemetry {
  const ipAddress = normalizeIpAddress(input.ipAddress);
  const ipVerificationStatus = classifyIpVerification(ipAddress);
  const userAgent = (input.userAgent ?? '').trim().slice(0, 240) || 'Missing User-Agent';
  const honeypotTriggered = Boolean((input.honeypotValue ?? '').trim().length > 0);
  const fillMs =
    typeof input.formFillDurationMs === 'number' && Number.isFinite(input.formFillDurationMs)
      ? Math.max(0, Math.round(input.formFillDurationMs))
      : 0;

  let riskScore = 0;
  const signals: string[] = [];
  let aiUaMatched = false;
  let scriptUaMatched = false;

  for (const rule of AI_OR_LLM_UA_PATTERNS) {
    if (rule.pattern.test(userAgent)) {
      aiUaMatched = true;
      riskScore += 55;
      signals.push(`Automated AI user-agent signature (${rule.label})`);
      break;
    }
  }

  for (const rule of SCRIPTED_BOT_UA_PATTERNS) {
    if (rule.pattern.test(userAgent)) {
      scriptUaMatched = true;
      riskScore += 50;
      signals.push(`Scripted HTTP client (${rule.label})`);
      break;
    }
  }

  if (userAgent === 'Missing User-Agent' || userAgent.length < 12) {
    scriptUaMatched = true;
    riskScore += 30;
    signals.push('Absent or unusually short User-Agent header');
  }

  if (honeypotTriggered) {
    riskScore += 60;
    signals.push('Hidden anti-bot trap field was populated');
  }

  if (!input.captchaPassed) {
    riskScore += 45;
    signals.push('Failed or skipped interactive human CAPTCHA challenge');
  }

  if (fillMs > 0 && fillMs < 1800) {
    riskScore += 25;
    signals.push(`Unusually rapid form completion (${fillMs}ms)`);
  }

  if (ipVerificationStatus === 'unknown') {
    riskScore += 25;
    signals.push('Origin IP address could not be verified');
  } else if (ipVerificationStatus === 'unverified_proxy') {
    riskScore += 18;
    signals.push('Origin IP routed through unverified internal/CGNAT network');
  }

  riskScore = Math.min(100, Math.max(0, riskScore));

  let classification: SubmissionActorClassification = 'human_verified';
  if (honeypotTriggered || aiUaMatched) {
    classification = aiUaMatched ? 'automated_ai_ua' : 'scripted_bot';
  } else if (scriptUaMatched || !input.captchaPassed) {
    classification = 'scripted_bot';
  } else if (ipVerificationStatus === 'unknown' || ipVerificationStatus === 'unverified_proxy') {
    classification = 'unverified_ip';
  } else if (fillMs > 0 && fillMs < 1800) {
    classification = 'suspicious_timing';
  }

  if (signals.length === 0) {
    signals.push(
      ipVerificationStatus === 'loopback_dev'
        ? 'Human CAPTCHA passed on local verified browser session'
        : 'Human CAPTCHA passed with verified public IP and browser signature'
    );
  }

  const blocked =
    honeypotTriggered ||
    !input.captchaPassed ||
    classification === 'automated_ai_ua' ||
    (classification === 'scripted_bot' && riskScore >= 65);

  return {
    id: input.id,
    submittedAt: input.nowIso ?? new Date().toISOString(),
    formType: input.formType,
    actorEmail: input.actorEmail,
    actorDisplayName: input.actorDisplayName,
    targetStoreId: input.targetStoreId,
    ownerUidScope: input.ownerUidScope,
    ipAddress,
    ipVerificationStatus,
    userAgent,
    captchaPassed: input.captchaPassed,
    honeypotTriggered,
    formFillDurationMs: fillMs,
    classification,
    riskScore,
    signals,
    blocked,
  };
}

export function getClassificationMeta(classification: SubmissionActorClassification): {
  label: string;
  badgeClass: string;
} {
  switch (classification) {
    case 'human_verified':
      return {
        label: 'Human Verified',
        badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      };
    case 'suspicious_timing':
      return {
        label: 'Rapid Timing',
        badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
      };
    case 'unverified_ip':
      return {
        label: 'Unverified IP',
        badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
      };
    case 'scripted_bot':
      return {
        label: 'Scripted Bot',
        badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
      };
    case 'automated_ai_ua':
      return {
        label: 'Automated AI / Agent',
        badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
      };
  }
}
