import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import type {
  BusinessIdVerificationResult,
  BusinessIdVerificationStatus,
} from '../src/types';
import {
  OFFICIAL_GOV_REGISTRY_PORTALS,
  isOfficialGovernmentHost,
  isSafeHttpUrl,
  parseAndValidateBusinessRegistrationId,
  sanitizeBusinessIdText,
  type OfficialBusinessDocumentType,
} from '../src/utils/businessIdVerificationLogic';

interface GroundingWebChunk {
  web?: {
    uri?: string;
    title?: string;
  };
}

export interface SignedBusinessIdTokenPayload {
  normalizedId: string;
  documentType: OfficialBusinessDocumentType;
  status: BusinessIdVerificationStatus;
  summary: string;
  matchedGovernmentSourceCount: number;
  checkedAt: string;
  exp: number;
}

const VERIFICATION_TOKEN_TTL_MS = 15 * 60 * 1000; // 15 minutes
const EPHEMERAL_BIZ_VERIFY_SECRET = crypto.randomBytes(32).toString('hex');

function getVerificationSigningSecret(): string {
  const fromEnv = (process.env.AUTH_SESSION_SECRET ?? '').trim();
  return fromEnv.length >= 16 ? fromEnv : EPHEMERAL_BIZ_VERIFY_SECRET;
}

export function signBusinessIdVerificationToken(
  payload: Omit<SignedBusinessIdTokenPayload, 'exp'>
): string {
  const fullPayload: SignedBusinessIdTokenPayload = {
    ...payload,
    exp: Date.now() + VERIFICATION_TOKEN_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getVerificationSigningSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySignedBusinessIdToken(
  token: string | undefined,
  expectedNormalizedId: string
): SignedBusinessIdTokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getVerificationSigningSecret())
    .update(encoded)
    .digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as SignedBusinessIdTokenPayload;
    if (!parsed || typeof parsed.exp !== 'number' || Date.now() > parsed.exp) {
      return null;
    }
    const canonicalExpected =
      parseAndValidateBusinessRegistrationId(expectedNormalizedId).normalizedId ||
      expectedNormalizedId.trim();
    if (
      parsed.status === 'invalid_format' ||
      parsed.normalizedId.toUpperCase() !== canonicalExpected.toUpperCase()
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

// Strictly hardcoded official government portal URLs (zero user-controlled URLs -> prevents SSRF)
const OFFICIAL_OSS_PORTAL_URL = 'https://oss.go.id/';
const OFFICIAL_AHU_PORTAL_URL = 'https://ahu.go.id/';

async function probeFixedGovPortal(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, {
      method: 'HEAD',
      redirect: 'follow',
      signal: AbortSignal.timeout(3500),
    });
    return res.status >= 200 && res.status < 500;
  } catch {
    return false;
  }
}

function getServerGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY ?? '').trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export async function verifyBusinessIdAgainstOfficialSources(params: {
  businessRegistrationId: string;
  businessName?: string;
  businessType?: string;
}): Promise<BusinessIdVerificationResult> {
  const checkedAt = new Date().toISOString();
  const parsed = parseAndValidateBusinessRegistrationId(params.businessRegistrationId);

  if (!parsed.valid) {
    return {
      status: 'invalid_format',
      documentType: parsed.documentType,
      normalizedId: parsed.normalizedId,
      formatValid: false,
      summary:
        parsed.reason ??
        'Invalid Business Registration ID format. Enter a valid 13-digit OSS NIB, SIUP, NPWP, or AHU number.',
      matchedGovernmentSources: [],
      supportingSources: [],
      officialPortals: OFFICIAL_GOV_REGISTRY_PORTALS,
      checkedAt,
    };
  }

  // Probe live reachability of hardcoded official Indonesian government portals in parallel
  const [ossReachable, ahuReachable] = await Promise.all([
    probeFixedGovPortal(OFFICIAL_OSS_PORTAL_URL),
    probeFixedGovPortal(OFFICIAL_AHU_PORTAL_URL),
  ]);
  const portalStatus = { ossReachable, ahuReachable };

  const ai = getServerGeminiClient();
  if (!ai) {
    const summary = `${parsed.documentType} format (${parsed.normalizedId}) passed official Indonesian validation rules (oss.go.id ${ossReachable ? 'online' : 'unreachable'}, ahu.go.id ${ahuReachable ? 'online' : 'unreachable'}). Cross-check directly on the official government portals below.`;
    const verificationToken = signBusinessIdVerificationToken({
      normalizedId: parsed.normalizedId,
      documentType: parsed.documentType,
      status: 'format_valid_portal_check_required',
      summary,
      matchedGovernmentSourceCount: 0,
      checkedAt,
    });
    return {
      status: 'format_valid_portal_check_required',
      documentType: parsed.documentType,
      normalizedId: parsed.normalizedId,
      formatValid: true,
      summary,
      matchedGovernmentSources: [],
      supportingSources: [],
      officialPortals: OFFICIAL_GOV_REGISTRY_PORTALS,
      portalStatus,
      verificationToken,
      checkedAt,
    };
  }

  const cleanBizName = sanitizeBusinessIdText(params.businessName ?? '');
  const cleanBizType = sanitizeBusinessIdText(params.businessType ?? '');

  const prompt = [
    'You are an Indonesian official business registry verification assistant.',
    'Use Google Search ONLY to check whether the following business registration ID and/or business name appears in official Indonesian government public records (such as oss.go.id, ahu.go.id, pse.komdigi.go.id, insw.go.id, pajak.go.id, kemenkumham.go.id, kemenkopukm.go.id, e-katalog.lkpp.go.id, bpom.go.id, or other official .go.id domains).',
    `Document Type: ${parsed.documentType}`,
    `Registration ID: ${parsed.normalizedId} (digits: ${parsed.digitsOnly || 'none'})`,
    cleanBizName ? `Business Name / Store: ${cleanBizName}` : 'Business Name / Store: (not provided)',
    cleanBizType ? `Business Category: ${cleanBizType}` : '',
    '',
    'Strict truthfulness rules:',
    '1. NEVER invent, guess, or fabricate a company record or NIB match.',
    '2. Remember that private UMKM/SME 13-digit NIB records in OSS RBA (oss.go.id) are often behind login and not indexed in public web search.',
    '3. Start your response with EXACTLY one tag on line 1:',
    '   - VERIFIED_OFFICIAL_MATCH (ONLY if you found an actual official .go.id source explicitly matching this ID or exact legal business entity)',
    '   - NOT_PUBLICLY_INDEXED (if no official .go.id public page explicitly confirms this ID/entity)',
    '4. On line 2, write 1–2 concise plain sentences summarizing what official .go.id sources (if any) were found.',
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        tools: [{ googleSearch: {} }],
      },
    });

    const rawText = (response.text ?? '').trim();
    const lines = rawText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const verdictTag = (lines[0] ?? '').toUpperCase();
    const explanation =
      lines.slice(1).join(' ').slice(0, 420) ||
      'Live search completed across public Indonesian government registries.';

    const rawChunks = (response.candidates?.[0]?.groundingMetadata?.groundingChunks ??
      []) as GroundingWebChunk[];

    const seen = new Set<string>();
    const govSources: Array<{ title: string; url: string; domain: string }> = [];
    const otherSources: Array<{ title: string; url: string; domain: string }> = [];

    for (const chunk of rawChunks) {
      const uri = chunk.web?.uri?.trim();
      const title = (chunk.web?.title ?? '').trim() || 'Official Registry Result';
      if (!uri || !isSafeHttpUrl(uri) || seen.has(uri)) continue;
      seen.add(uri);
      let domain = '';
      try {
        domain = new URL(uri).hostname.toLowerCase();
      } catch {
        continue;
      }
      if (isOfficialGovernmentHost(uri) || /\.go\.id\b/i.test(title)) {
        govSources.push({ title, url: uri, domain });
      } else if (otherSources.length < 3) {
        otherSources.push({ title, url: uri, domain });
      }
    }

    const isVerified =
      verdictTag.includes('VERIFIED_OFFICIAL_MATCH') && govSources.length > 0;
    const finalStatus: BusinessIdVerificationStatus = isVerified
      ? 'verified_official_source'
      : 'format_valid_portal_check_required';
    const summary = isVerified
      ? explanation
      : `${parsed.documentType} format (${parsed.normalizedId}) passed official Indonesian structure checks, but no public .go.id listing was indexed in open web search. ${explanation} Cross-check directly on oss.go.id or ahu.go.id if needed.`;

    const verificationToken = signBusinessIdVerificationToken({
      normalizedId: parsed.normalizedId,
      documentType: parsed.documentType,
      status: finalStatus,
      summary,
      matchedGovernmentSourceCount: govSources.length,
      checkedAt,
    });

    return {
      status: finalStatus,
      documentType: parsed.documentType,
      normalizedId: parsed.normalizedId,
      formatValid: true,
      summary,
      matchedGovernmentSources: govSources.slice(0, 5),
      supportingSources: otherSources,
      officialPortals: OFFICIAL_GOV_REGISTRY_PORTALS,
      portalStatus,
      verificationToken,
      checkedAt,
    };
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : 'Upstream lookup error';
    console.warn('[BusinessRegistryVerifier] Live government lookup failed:', errMsg);
    const summary = `${parsed.documentType} format (${parsed.normalizedId}) passed official structural validation, but live government web search could not complete right now. Verify manually on oss.go.id or ahu.go.id.`;
    const verificationToken = signBusinessIdVerificationToken({
      normalizedId: parsed.normalizedId,
      documentType: parsed.documentType,
      status: 'live_lookup_unavailable',
      summary,
      matchedGovernmentSourceCount: 0,
      checkedAt,
    });
    return {
      status: 'live_lookup_unavailable',
      documentType: parsed.documentType,
      normalizedId: parsed.normalizedId,
      formatValid: true,
      summary,
      matchedGovernmentSources: [],
      supportingSources: [],
      officialPortals: OFFICIAL_GOV_REGISTRY_PORTALS,
      portalStatus,
      verificationToken,
      checkedAt,
    };
  }
}
