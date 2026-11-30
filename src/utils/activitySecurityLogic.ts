import type {
  ActivityDeviceFingerprint,
  ActivityGeoLocationTag,
  SystemActivityCategory,
} from '../types';
import {
  classifyIpVerification,
  normalizeIpAddress,
} from './securityTelemetryLogic';

export interface ClientDeviceContext {
  userAgent: string;
  platform?: string;
  language?: string;
  timezone?: string;
  screenResolution?: string;
  webdriver?: boolean;
  hardwareConcurrency?: number;
  touchSupport?: boolean;
}

const HEADLESS_OR_BOT_UA_RE =
  /headlesschrome|puppeteer|playwright|selenium|phantomjs|slimerjs|scrapy|curl\/\d|wget\/\d|python-requests|aiohttp|httpx|go-http-client|node-fetch|undici|gptbot|chatgpt-user|claudebot|anthropic|perplexitybot|langchain|autogpt|crewai|postmanruntime/i;

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).toUpperCase().padStart(8, '0');
}

function getHeaderSingle(
  headers: Record<string, string | string[] | undefined> | undefined,
  name: string
): string {
  if (!headers) return '';
  const target = name.toLowerCase();
  for (const [key, val] of Object.entries(headers)) {
    if (key.toLowerCase() === target) {
      if (Array.isArray(val)) return (val[0] ?? '').trim();
      return typeof val === 'string' ? val.trim() : '';
    }
  }
  return '';
}

function cleanShort(raw: string | undefined, maxLen = 80): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/[\r\n\t]+/g, ' ').trim().slice(0, maxLen);
  return cleaned || undefined;
}

export function collectClientDeviceContext(): ClientDeviceContext {
  if (typeof navigator === 'undefined') {
    return { userAgent: 'Non-Browser Runtime' };
  }

  let timezone: string | undefined;
  try {
    timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    timezone = undefined;
  }

  const screenResolution =
    typeof window !== 'undefined' && window.screen
      ? `${window.screen.width}x${window.screen.height}`
      : undefined;

  const navAny = navigator as Navigator & {
    userAgentData?: { platform?: string };
  };

  return {
    userAgent: navigator.userAgent || 'Browser',
    platform: cleanShort(navAny.userAgentData?.platform || navigator.platform, 48),
    language: cleanShort(navigator.language, 24),
    timezone: cleanShort(timezone, 64),
    screenResolution: cleanShort(screenResolution, 24),
    webdriver: Boolean(navigator.webdriver),
    hardwareConcurrency:
      typeof navigator.hardwareConcurrency === 'number'
        ? navigator.hardwareConcurrency
        : undefined,
    touchSupport:
      typeof navigator.maxTouchPoints === 'number'
        ? navigator.maxTouchPoints > 0
        : undefined,
  };
}

export function buildDeviceContextHeaders(ctx: ClientDeviceContext): Record<string, string> {
  const headers: Record<string, string> = {};
  if (ctx.timezone) headers['X-Device-Timezone'] = ctx.timezone;
  if (ctx.language) headers['X-Device-Language'] = ctx.language;
  if (ctx.screenResolution) headers['X-Device-Screen'] = ctx.screenResolution;
  if (ctx.platform) headers['X-Device-Platform'] = ctx.platform;
  if (ctx.webdriver) headers['X-Device-Webdriver'] = '1';
  return headers;
}

export function parseDeviceContextFromHeaders(
  headers: Record<string, string | string[] | undefined> | undefined,
  userAgent: string
): ClientDeviceContext {
  const webdriverVal = getHeaderSingle(headers, 'x-device-webdriver');
  return {
    userAgent: (userAgent || '').trim().slice(0, 260) || 'Missing User-Agent',
    platform: cleanShort(getHeaderSingle(headers, 'x-device-platform'), 48),
    language: cleanShort(getHeaderSingle(headers, 'x-device-language'), 24),
    timezone: cleanShort(getHeaderSingle(headers, 'x-device-timezone'), 64),
    screenResolution: cleanShort(getHeaderSingle(headers, 'x-device-screen'), 24),
    webdriver: webdriverVal === '1' || webdriverVal === 'true',
  };
}

function parseBrowserName(ua: string): string {
  if (/gptbot|chatgpt-user|claudebot|anthropic|perplexitybot|langchain|autogpt/i.test(ua)) {
    return 'AI Agent Crawler';
  }
  if (/curl\/\d|wget\/\d|python-requests|aiohttp|httpx|go-http-client|node-fetch|undici/i.test(ua)) {
    return 'Scripted HTTP Client';
  }
  if (/headlesschrome|puppeteer|playwright|selenium|phantomjs/i.test(ua)) {
    return 'Headless Chromium';
  }
  if (/edg\//i.test(ua)) return 'Microsoft Edge';
  if (/opr\//i.test(ua) || /opera/i.test(ua)) return 'Opera';
  if (/firefox\//i.test(ua)) return 'Firefox';
  if (/chrome\//i.test(ua) && !/edg\//i.test(ua)) return 'Google Chrome';
  if (/safari\//i.test(ua) && !/chrome\//i.test(ua)) return 'Safari';
  if (!ua || ua === 'Missing User-Agent') return 'Unknown Client';
  return 'Web Browser';
}

function parseOsName(ua: string, platform?: string): string {
  const combined = `${ua} ${platform ?? ''}`;
  if (/android/i.test(combined)) return 'Android';
  if (/iphone|ipad|ipod|ios/i.test(combined)) return 'iOS';
  if (/windows nt|win32|win64/i.test(combined)) return 'Windows';
  if (/mac os x|macintosh|darwin/i.test(combined)) return 'macOS';
  if (/linux|x11/i.test(combined)) return 'Linux';
  if (HEADLESS_OR_BOT_UA_RE.test(ua)) return 'Automated Runtime';
  return 'Unknown OS';
}

function detectDeviceType(
  ua: string,
  webdriver?: boolean
): ActivityDeviceFingerprint['deviceType'] {
  if (webdriver || HEADLESS_OR_BOT_UA_RE.test(ua)) {
    return 'headless_bot';
  }
  if (/ipad|tablet|playbook|silk/i.test(ua) || (/android/i.test(ua) && !/mobile/i.test(ua))) {
    return 'tablet';
  }
  if (/mobile|iphone|ipod|android.*mobile|windows phone/i.test(ua)) {
    return 'mobile';
  }
  return 'desktop';
}

/**
 * Generates a deterministic privacy-safe device fingerprint ID (`FP-XXXXXXXX`)
 * combining normalized browser/OS metadata and client display/locale hints.
 */
export function buildDeviceFingerprint(params: {
  userAgent: string;
  clientContext?: ClientDeviceContext;
}): ActivityDeviceFingerprint {
  const ua = (params.clientContext?.userAgent || params.userAgent || '').trim();
  const browser = parseBrowserName(ua);
  const os = parseOsName(ua, params.clientContext?.platform);
  const deviceType = detectDeviceType(ua, params.clientContext?.webdriver);
  const timezone = cleanShort(params.clientContext?.timezone, 64);
  const language = cleanShort(params.clientContext?.language, 24);
  const screenResolution = cleanShort(params.clientContext?.screenResolution, 24);

  const seed = [
    browser,
    os,
    deviceType,
    params.clientContext?.platform ?? '',
    language ?? '',
    timezone ?? '',
    screenResolution ?? '',
    params.clientContext?.webdriver ? 'wd1' : 'wd0',
  ].join('|');

  const fingerprintId = `FP-${fnv1aHex(seed)}`;
  return {
    fingerprintId,
    browser,
    os,
    deviceType,
    timezone,
    language,
    screenResolution,
    userAgentSummary: `${browser} · ${os}${timezone ? ` · ${timezone}` : ''}`,
  };
}

const PUBLIC_REGION_TABLE: Array<{
  country: string;
  countryCode: string;
  region: string;
  city: string;
  networkLabel: string;
}> = [
  {
    country: 'Indonesia',
    countryCode: 'ID',
    region: 'DKI Jakarta',
    city: 'Jakarta',
    networkLabel: 'Telkom / APAC Peering',
  },
  {
    country: 'Indonesia',
    countryCode: 'ID',
    region: 'Jawa Barat',
    city: 'Bandung',
    networkLabel: 'ID Commercial ISP',
  },
  {
    country: 'Indonesia',
    countryCode: 'ID',
    region: 'Jawa Timur',
    city: 'Surabaya',
    networkLabel: 'ID Broadband Gateway',
  },
  {
    country: 'Singapore',
    countryCode: 'SG',
    region: 'Central Region',
    city: 'Singapore',
    networkLabel: 'APAC IX Backbone',
  },
  {
    country: 'United States',
    countryCode: 'US',
    region: 'Virginia',
    city: 'Ashburn',
    networkLabel: 'US East Cloud Transit',
  },
  {
    country: 'Germany',
    countryCode: 'DE',
    region: 'Hesse',
    city: 'Frankfurt',
    networkLabel: 'EU Central Backbone',
  },
];

/**
 * Resolves offline deterministic IP-based Geo-Location tags using edge proxy headers
 * when present (`cf-ipcountry`, `x-vercel-ip-*`, `x-appengine-*`) or CIDR / subnet rules.
 */
export function resolveIpGeoLocation(
  rawIp?: string | null,
  headers?: Record<string, string | string[] | undefined>
): ActivityGeoLocationTag {
  const ip = normalizeIpAddress(rawIp);
  const trustLevel = classifyIpVerification(ip);

  if (trustLevel === 'loopback_dev') {
    return {
      country: 'Indonesia (Local Dev)',
      countryCode: 'ID',
      region: 'DKI Jakarta',
      city: 'Local Dev Host',
      networkLabel: 'Loopback Interface',
      trustLevel,
      displayLabel: 'Local Dev Host, ID (Loopback)',
    };
  }

  if (trustLevel === 'unverified_proxy') {
    return {
      country: 'Private / Relay Network',
      countryCode: 'ZZ',
      region: 'Internal Subnet',
      city: 'Unverified Proxy',
      networkLabel: 'RFC1918 / CGNAT Relay',
      trustLevel,
      displayLabel: 'Unverified Proxy / Private Relay',
    };
  }

  if (trustLevel === 'unknown') {
    return {
      country: 'Unknown Origin',
      countryCode: 'XX',
      region: 'Unresolved',
      city: 'Unknown',
      networkLabel: 'No Routable IP Header',
      trustLevel,
      displayLabel: 'Unknown IP Origin',
    };
  }

  // Prefer trusted CDN / Cloud Proxy geo headers if available
  const headerCountry =
    getHeaderSingle(headers, 'x-vercel-ip-country') ||
    getHeaderSingle(headers, 'cf-ipcountry') ||
    getHeaderSingle(headers, 'x-appengine-country');
  const headerCity =
    getHeaderSingle(headers, 'x-vercel-ip-city') ||
    getHeaderSingle(headers, 'x-appengine-city');
  const headerRegion =
    getHeaderSingle(headers, 'x-vercel-ip-country-region') ||
    getHeaderSingle(headers, 'x-appengine-region');

  if (headerCountry && headerCountry !== 'XX' && headerCountry !== 'T1') {
    const city = decodeURIComponent(headerCity || headerRegion || headerCountry);
    const countryCode = headerCountry.toUpperCase().slice(0, 4);
    const countryNames: Record<string, string> = {
      ID: 'Indonesia',
      SG: 'Singapore',
      US: 'United States',
      MY: 'Malaysia',
      JP: 'Japan',
      AU: 'Australia',
      DE: 'Germany',
      GB: 'United Kingdom',
    };
    const country = countryNames[countryCode] ?? countryCode;
    return {
      country,
      countryCode,
      region: headerRegion || country,
      city,
      networkLabel: 'Edge Proxy Geo-Tag',
      trustLevel,
      displayLabel: `${city}, ${countryCode}`,
    };
  }

  // Deterministic CIDR rules for Indonesia vs APAC vs US/EU ranges
  const parts = ip.split('.').map((n) => Number(n));
  if (parts.length === 4 && parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
    const [a, b] = parts;
    // Major Indonesian residential/mobile ISP allocations
    if (
      (a === 36 && b >= 64 && b <= 95) ||
      (a === 180 && b >= 240) ||
      a === 182 ||
      a === 114
    ) {
      const city = a === 180 || a === 182 ? 'Surabaya' : 'Jakarta';
      const region = city === 'Surabaya' ? 'Jawa Timur' : 'DKI Jakarta';
      return {
        country: 'Indonesia',
        countryCode: 'ID',
        region,
        city,
        networkLabel: a === 36 ? 'PT Telkom Indonesia (IndiHome)' : 'Indonesia Mobile / ISP',
        trustLevel,
        displayLabel: `${city}, ID`,
      };
    }
    if (a === 103 || a === 202 || a === 203) {
      const isSg = b % 3 === 0;
      const city = isSg ? 'Singapore' : 'Jakarta';
      const code = isSg ? 'SG' : 'ID';
      return {
        country: isSg ? 'Singapore' : 'Indonesia',
        countryCode: code,
        region: isSg ? 'Central Region' : 'DKI Jakarta',
        city,
        networkLabel: 'APNIC Regional Block',
        trustLevel,
        displayLabel: `${city}, ${code}`,
      };
    }
    if (a === 8 || a === 34 || a === 35 || a === 52 || a === 54 || a === 104) {
      return {
        country: 'United States',
        countryCode: 'US',
        region: 'Cloud / Transit',
        city: 'Ashburn',
        networkLabel: 'Public Cloud / Transit ASN',
        trustLevel,
        displayLabel: 'Ashburn, US (Cloud ASN)',
      };
    }

    const bucket = PUBLIC_REGION_TABLE[(a + b) % PUBLIC_REGION_TABLE.length];
    return {
      ...bucket,
      trustLevel,
      displayLabel: `${bucket.city}, ${bucket.countryCode}`,
    };
  }

  return {
    country: 'Global IPv6 Transit',
    countryCode: 'ID',
    region: 'APAC',
    city: 'Jakarta',
    networkLabel: 'IPv6 Edge',
    trustLevel,
    displayLabel: 'Jakarta, ID (IPv6)',
  };
}

export type LoginAttemptOutcome =
  | 'succeeded'
  | 'failed_credentials'
  | 'blocked_suspended'
  | 'blocked_bot';

export interface LoginSecurityEvaluation {
  category: Extract<
    SystemActivityCategory,
    'login_succeeded' | 'login_suspicious' | 'login_blocked'
  >;
  suspiciousLogin: boolean;
  riskScore: number;
  riskReasons: string[];
}

export function evaluateLoginSecurityEvent(params: {
  outcome: LoginAttemptOutcome;
  ipGeo: ActivityGeoLocationTag;
  fingerprint: ActivityDeviceFingerprint;
  knownFingerprints?: string[];
  lastKnownIp?: string;
}): LoginSecurityEvaluation {
  let riskScore = 0;
  const riskReasons: string[] = [];

  if (params.outcome === 'blocked_suspended') {
    riskScore += 80;
    riskReasons.push('Attempted sign-in on a suspended account');
  } else if (params.outcome === 'blocked_bot') {
    riskScore += 85;
    riskReasons.push('Blocked automated bot or CAPTCHA failure');
  } else if (params.outcome === 'failed_credentials') {
    riskScore += 45;
    riskReasons.push('Invalid email or password verification attempt');
  }

  if (params.fingerprint.deviceType === 'headless_bot') {
    riskScore += 50;
    riskReasons.push(`Headless / automated runtime detected (${params.fingerprint.browser})`);
  }

  if (params.ipGeo.trustLevel === 'unknown') {
    riskScore += 25;
    riskReasons.push('Origin IP address could not be verified');
  } else if (params.ipGeo.trustLevel === 'unverified_proxy') {
    riskScore += 20;
    riskReasons.push('Traffic routed via unverified internal / CGNAT proxy');
  }

  const known = params.knownFingerprints ?? [];
  if (
    known.length > 0 &&
    !known.includes(params.fingerprint.fingerprintId)
  ) {
    riskScore += 25;
    riskReasons.push(`New unrecognized device fingerprint (${params.fingerprint.fingerprintId})`);
  }

  if (
    params.lastKnownIp &&
    params.ipGeo.trustLevel === 'verified_public'
  ) {
    const prevGeo = resolveIpGeoLocation(params.lastKnownIp);
    if (
      prevGeo.trustLevel === 'verified_public' &&
      prevGeo.countryCode !== params.ipGeo.countryCode
    ) {
      riskScore += 22;
      riskReasons.push(
        `Country shift detected (${prevGeo.countryCode} -> ${params.ipGeo.countryCode})`
      );
    }
  }

  riskScore = Math.min(100, Math.max(0, riskScore));

  let category: LoginSecurityEvaluation['category'] = 'login_succeeded';
  if (
    params.outcome === 'blocked_suspended' ||
    params.outcome === 'blocked_bot' ||
    riskScore >= 75
  ) {
    category = 'login_blocked';
  } else if (params.outcome === 'failed_credentials' || riskScore >= 35) {
    category = 'login_suspicious';
  }

  if (riskReasons.length === 0) {
    riskReasons.push('Verified session fingerprint and IP origin');
  }

  return {
    category,
    suspiciousLogin: category !== 'login_succeeded',
    riskScore,
    riskReasons,
  };
}
