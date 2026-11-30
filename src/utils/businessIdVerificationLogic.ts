// Pure Indonesian Official Business Registration ID (NIB / SIUP / NPWP / AHU)
// structural validator & official .go.id domain safety helper.

export type OfficialBusinessDocumentType = 'NIB' | 'SIUP' | 'NPWP' | 'AHU' | 'UNKNOWN';

export interface ParsedBusinessIdValidation {
  valid: boolean;
  documentType: OfficialBusinessDocumentType;
  normalizedId: string;
  digitsOnly: string;
  reason?: string;
}

export interface OfficialGovPortalLink {
  id: string;
  agency: string;
  label: string;
  url: string;
  purpose: string;
}

export const OFFICIAL_GOV_REGISTRY_PORTALS: OfficialGovPortalLink[] = [
  {
    id: 'oss-rba',
    agency: 'Kementerian Investasi / BKPM',
    label: 'OSS RBA (oss.go.id)',
    url: 'https://oss.go.id/',
    purpose: 'Official 13-digit NIB & Risk-Based Business Licensing registry',
  },
  {
    id: 'ahu-kemenkumham',
    agency: 'Ditjen AHU Kemenkumham',
    label: 'AHU Profil Perusahaan (ahu.go.id)',
    url: 'https://ahu.go.id/pencarian/profil-pt',
    purpose: 'Official PT / CV / Legal Entity deed & status verification',
  },
  {
    id: 'pse-komdigi',
    agency: 'Kementerian Komdigi',
    label: 'PSE Privat (pse.komdigi.go.id)',
    url: 'https://pse.komdigi.go.id/',
    purpose: 'Official Private Electronic System & Digital Merchant registry',
  },
  {
    id: 'insw-kemenkeu',
    agency: 'Kementerian Keuangan (INSW)',
    label: 'INSW Portal (insw.go.id)',
    url: 'https://www.insw.go.id/',
    purpose: 'NIB, NPWP, and customs / trade license alignment portal',
  },
];

const PLACEHOLDER_TOKENS = new Set([
  'test',
  'testing',
  'dummy',
  'sample',
  'example',
  'fake',
  'asdf',
  'qwerty',
  'none',
  'null',
  'undefined',
  'unknown',
  'na',
  'n/a',
  '12345',
  '123456',
  '1234567890123',
  '0123456789012',
  '9876543210987',
]);

function isTrivialDigitSequence(digits: string): boolean {
  if (!digits) return true;
  // All identical digits (e.g., 0000000000000 or 1111111111111)
  if (/^(\d)\1+$/.test(digits)) return true;
  // Repeating 2-digit pattern (e.g., 1212121212121)
  if (digits.length >= 8 && /^(\d\d)\1+\d?$/.test(digits)) return true;
  // Pure ascending or descending sequence across 8+ digits
  let asc = true;
  let desc = true;
  for (let i = 1; i < digits.length; i++) {
    const prev = digits.charCodeAt(i - 1) - 48;
    const curr = digits.charCodeAt(i) - 48;
    if ((prev + 1) % 10 !== curr) asc = false;
    if ((prev + 9) % 10 !== curr) desc = false;
  }
  if (digits.length >= 6 && (asc || desc)) return true;
  return false;
}

export function sanitizeBusinessIdText(raw: string): string {
  return (raw ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

export function parseAndValidateBusinessRegistrationId(
  rawInput: string
): ParsedBusinessIdValidation {
  const cleaned = sanitizeBusinessIdText(rawInput);
  if (!cleaned) {
    return {
      valid: false,
      documentType: 'UNKNOWN',
      normalizedId: '',
      digitsOnly: '',
      reason: 'Enter an official NIB (13 digits), SIUP, NPWP (15–16 digits), or AHU registration ID.',
    };
  }

  const lower = cleaned.toLowerCase();
  const digitsOnly = cleaned.replace(/\D/g, '');
  if (
    PLACEHOLDER_TOKENS.has(lower) ||
    /\b(test|dummy|fake|sample|asdf|qwerty)\b/i.test(cleaned)
  ) {
    return {
      valid: false,
      documentType: 'UNKNOWN',
      normalizedId: cleaned.toUpperCase(),
      digitsOnly,
      reason: 'Placeholder or test values are not accepted. Enter your real official NIB, SIUP, NPWP, or AHU number.',
    };
  }

  // 1. Explicit NIB prefix or bare 13-digit OSS-RBA NIB
  const upper = cleaned.toUpperCase();
  if (/^NIB[\s\-:/#]*/.test(upper)) {
    const rest = upper.replace(/^NIB[\s\-:/#]*/, '').replace(/[\s\-]/g, '');
    if (!/^\d{13}$/.test(rest)) {
      return {
        valid: false,
        documentType: 'NIB',
        normalizedId: upper,
        digitsOnly: rest.replace(/\D/g, ''),
        reason: 'Official Indonesian OSS-RBA NIB must contain exactly 13 digits (e.g., NIB-9120301849102).',
      };
    }
    if (isTrivialDigitSequence(rest)) {
      return {
        valid: false,
        documentType: 'NIB',
        normalizedId: `NIB-${rest}`,
        digitsOnly: rest,
        reason: 'That 13-digit sequence looks like a placeholder. Enter your real OSS-RBA NIB issued by oss.go.id.',
      };
    }
    return {
      valid: true,
      documentType: 'NIB',
      normalizedId: `NIB-${rest}`,
      digitsOnly: rest,
    };
  }

  // Bare 13-digit numeric string -> OSS-RBA NIB
  if (/^[\d\s\-.]{13,18}$/.test(cleaned) && digitsOnly.length === 13) {
    if (isTrivialDigitSequence(digitsOnly)) {
      return {
        valid: false,
        documentType: 'NIB',
        normalizedId: `NIB-${digitsOnly}`,
        digitsOnly,
        reason: 'That 13-digit number appears to be a sequential or repeating placeholder, not a valid OSS-RBA NIB.',
      };
    }
    return {
      valid: true,
      documentType: 'NIB',
      normalizedId: `NIB-${digitsOnly}`,
      digitsOnly,
    };
  }

  // 2. NPWP (15-digit legacy or 16-digit NIK-integrated)
  if (
    /^NPWP[\s\-:/#]*/.test(upper) ||
    (/^\d{2}\.\d{3}\.\d{3}\.\d-\d{3}\.\d{3}$/.test(cleaned)) ||
    (/^[\d\s\-.]{15,22}$/.test(cleaned) && (digitsOnly.length === 15 || digitsOnly.length === 16))
  ) {
    if (digitsOnly.length !== 15 && digitsOnly.length !== 16) {
      return {
        valid: false,
        documentType: 'NPWP',
        normalizedId: upper,
        digitsOnly,
        reason: 'Official Indonesian NPWP must contain 15 digits (legacy) or 16 digits (NIK-integrated).',
      };
    }
    if (isTrivialDigitSequence(digitsOnly)) {
      return {
        valid: false,
        documentType: 'NPWP',
        normalizedId: `NPWP-${digitsOnly}`,
        digitsOnly,
        reason: 'That NPWP number looks like a repeating or sequential placeholder.',
      };
    }
    return {
      valid: true,
      documentType: 'NPWP',
      normalizedId: `NPWP-${digitsOnly}`,
      digitsOnly,
    };
  }

  // 3. AHU / SK Kemenkumham (e.g., AHU-0012345.AH.01.01.TAHUN 2024)
  if (/^AHU[\s\-:/#]+/.test(upper)) {
    if (digitsOnly.length < 5 || isTrivialDigitSequence(digitsOnly)) {
      return {
        valid: false,
        documentType: 'AHU',
        normalizedId: upper,
        digitsOnly,
        reason: 'Official AHU registration ID must include the valid Ditjen AHU numeric serial (e.g., AHU-0012345.AH.01.01).',
      };
    }
    return {
      valid: true,
      documentType: 'AHU',
      normalizedId: upper,
      digitsOnly,
    };
  }

  // 4. SIUP / Pemda DPMPTSP trade license (e.g., 503/0123/SIUP-K/2025 or SIUP-503/2026-BDG)
  if (
    upper.includes('SIUP') ||
    /^\d{3,4}\/[A-Z0-9.\-]{2,20}\/[A-Z0-9.\-\/]{2,30}$/.test(upper)
  ) {
    if (cleaned.length < 7 || digitsOnly.length < 4 || isTrivialDigitSequence(digitsOnly)) {
      return {
        valid: false,
        documentType: 'SIUP',
        normalizedId: upper,
        digitsOnly,
        reason: 'Official SIUP license number must include the full permit code and serial digits (e.g., 503/0123/SIUP-K/2025).',
      };
    }
    return {
      valid: true,
      documentType: 'SIUP',
      normalizedId: upper,
      digitsOnly,
    };
  }

  return {
    valid: false,
    documentType: 'UNKNOWN',
    normalizedId: upper,
    digitsOnly,
    reason:
      'Unrecognized Business ID format. Enter a 13-digit OSS-RBA NIB (e.g., 9120301849102), official SIUP permit (e.g., 503/0123/SIUP-K/2025), 15/16-digit NPWP, or AHU number.',
  };
}

export function isOfficialGovernmentHost(urlStr: string): boolean {
  try {
    const parsed = new URL(urlStr);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    // Strictly allow official Indonesian government (.go.id) domains
    return host === 'go.id' || host.endsWith('.go.id');
  } catch {
    return false;
  }
}

export function isSafeHttpUrl(urlStr: string): boolean {
  try {
    const parsed = new URL(urlStr);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}
