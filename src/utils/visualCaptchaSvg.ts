// Pure anti-AI visual CAPTCHA SVG generator.
// Renders every digit, uppercase letter, and math symbol strictly as warped
// vector <path> strokes with ZERO <text> elements so automated DOM scrapers
// and copy-paste scripts cannot read or copy the challenge text.

export const CAPTCHA_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

type Point = [number, number];
type Stroke = Point[];

// Normalized 20x30 vector stroke glyphs (x in [0, 20], y in [0, 30])
const GLYPH_STROKES: Record<string, Stroke[]> = {
  '0': [
    [
      [10, 2],
      [16, 4],
      [18, 15],
      [16, 26],
      [10, 28],
      [4, 26],
      [2, 15],
      [4, 4],
      [10, 2],
    ],
    [
      [5, 22],
      [15, 8],
    ],
  ],
  '1': [
    [
      [6, 7],
      [11, 2],
      [11, 28],
    ],
    [
      [5, 28],
      [17, 28],
    ],
  ],
  '2': [
    [
      [3, 8],
      [6, 3],
      [13, 2],
      [17, 6],
      [17, 11],
      [11, 18],
      [3, 28],
      [18, 28],
    ],
  ],
  '3': [
    [
      [4, 6],
      [9, 2],
      [15, 3],
      [17, 8],
      [14, 13],
      [9, 14],
    ],
    [
      [9, 14],
      [15, 16],
      [18, 21],
      [15, 27],
      [8, 28],
      [3, 25],
    ],
  ],
  '4': [
    [
      [14, 28],
      [14, 2],
      [3, 19],
      [18, 19],
    ],
  ],
  '5': [
    [
      [17, 2],
      [5, 2],
      [4, 13],
      [12, 12],
      [17, 16],
      [17, 23],
      [12, 28],
      [5, 27],
      [3, 24],
    ],
  ],
  '6': [
    [
      [15, 4],
      [10, 2],
      [5, 6],
      [3, 15],
      [4, 24],
      [10, 28],
      [16, 25],
      [17, 19],
      [13, 14],
      [6, 15],
      [3, 19],
    ],
  ],
  '7': [
    [
      [3, 3],
      [18, 3],
      [9, 28],
    ],
    [
      [7, 15],
      [15, 15],
    ],
  ],
  '8': [
    [
      [10, 14],
      [5, 11],
      [4, 6],
      [10, 2],
      [16, 6],
      [15, 11],
      [10, 14],
      [4, 18],
      [3, 24],
      [10, 28],
      [17, 24],
      [16, 18],
      [10, 14],
    ],
  ],
  '9': [
    [
      [17, 11],
      [14, 15],
      [8, 16],
      [3, 12],
      [4, 5],
      [10, 2],
      [16, 5],
      [17, 14],
      [15, 24],
      [10, 28],
      [5, 26],
    ],
  ],
  '+': [
    [
      [10, 7],
      [10, 23],
    ],
    [
      [2, 15],
      [18, 15],
    ],
  ],
  '-': [
    [
      [3, 15],
      [17, 15],
    ],
  ],
  '=': [
    [
      [3, 11],
      [17, 11],
    ],
    [
      [3, 19],
      [17, 19],
    ],
  ],
  '?': [
    [
      [4, 8],
      [7, 3],
      [13, 2],
      [17, 6],
      [16, 12],
      [11, 15],
      [10, 20],
    ],
    [
      [10, 25],
      [10, 28],
    ],
  ],
  A: [
    [
      [2, 28],
      [10, 2],
      [18, 28],
    ],
    [
      [5, 19],
      [15, 19],
    ],
  ],
  B: [
    [
      [4, 28],
      [4, 2],
      [13, 2],
      [17, 6],
      [16, 12],
      [12, 14],
      [4, 14],
    ],
    [
      [12, 14],
      [17, 17],
      [18, 23],
      [13, 28],
      [4, 28],
    ],
  ],
  C: [
    [
      [17, 7],
      [12, 2],
      [6, 4],
      [3, 15],
      [6, 26],
      [12, 28],
      [17, 24],
    ],
  ],
  D: [
    [
      [4, 28],
      [4, 2],
      [12, 3],
      [17, 9],
      [17, 21],
      [12, 27],
      [4, 28],
    ],
  ],
  E: [
    [
      [17, 2],
      [4, 2],
      [4, 28],
      [17, 28],
    ],
    [
      [4, 15],
      [14, 15],
    ],
  ],
  F: [
    [
      [17, 2],
      [4, 2],
      [4, 28],
    ],
    [
      [4, 15],
      [14, 15],
    ],
  ],
  G: [
    [
      [17, 7],
      [12, 2],
      [5, 5],
      [3, 15],
      [5, 25],
      [12, 28],
      [17, 24],
      [17, 16],
      [11, 16],
    ],
  ],
  H: [
    [
      [4, 2],
      [4, 28],
    ],
    [
      [16, 2],
      [16, 28],
    ],
    [
      [4, 15],
      [16, 15],
    ],
  ],
  I: [
    [
      [6, 2],
      [14, 2],
    ],
    [
      [10, 2],
      [10, 28],
    ],
    [
      [6, 28],
      [14, 28],
    ],
  ],
  J: [
    [
      [6, 2],
      [17, 2],
    ],
    [
      [14, 2],
      [14, 22],
      [10, 28],
      [5, 27],
      [3, 22],
    ],
  ],
  K: [
    [
      [4, 2],
      [4, 28],
    ],
    [
      [17, 2],
      [4, 16],
      [17, 28],
    ],
  ],
  L: [
    [
      [4, 2],
      [4, 28],
      [17, 28],
    ],
  ],
  M: [
    [
      [2, 28],
      [4, 2],
      [10, 17],
      [16, 2],
      [18, 28],
    ],
  ],
  N: [
    [
      [4, 28],
      [4, 2],
      [16, 28],
      [16, 2],
    ],
  ],
  O: [
    [
      [10, 2],
      [16, 5],
      [18, 15],
      [16, 25],
      [10, 28],
      [4, 25],
      [2, 15],
      [4, 5],
      [10, 2],
    ],
  ],
  P: [
    [
      [4, 28],
      [4, 2],
      [13, 2],
      [17, 6],
      [17, 12],
      [13, 16],
      [4, 16],
    ],
  ],
  Q: [
    [
      [10, 2],
      [16, 5],
      [18, 15],
      [16, 25],
      [10, 28],
      [4, 25],
      [2, 15],
      [4, 5],
      [10, 2],
    ],
    [
      [12, 21],
      [19, 29],
    ],
  ],
  R: [
    [
      [4, 28],
      [4, 2],
      [13, 2],
      [17, 6],
      [17, 12],
      [12, 16],
      [4, 16],
    ],
    [
      [11, 16],
      [18, 28],
    ],
  ],
  S: [
    [
      [16, 6],
      [12, 2],
      [6, 3],
      [4, 8],
      [6, 13],
      [14, 16],
      [17, 21],
      [14, 27],
      [8, 28],
      [3, 24],
    ],
  ],
  T: [
    [
      [2, 2],
      [18, 2],
    ],
    [
      [10, 2],
      [10, 28],
    ],
  ],
  U: [
    [
      [4, 2],
      [4, 21],
      [7, 27],
      [13, 27],
      [16, 21],
      [16, 2],
    ],
  ],
  V: [
    [
      [3, 2],
      [10, 28],
      [17, 2],
    ],
  ],
  W: [
    [
      [2, 2],
      [6, 28],
      [10, 14],
      [14, 28],
      [18, 2],
    ],
  ],
  X: [
    [
      [3, 2],
      [17, 28],
    ],
    [
      [17, 2],
      [3, 28],
    ],
  ],
  Y: [
    [
      [3, 2],
      [10, 14],
      [17, 2],
    ],
    [
      [10, 14],
      [10, 28],
    ],
  ],
  Z: [
    [
      [3, 2],
      [17, 2],
      [3, 28],
      [17, 28],
    ],
  ],
};

function createSeededRng(seedHex: string): () => number {
  let state = 0x811c9dc5;
  const input = seedHex || 'tsn-captcha-seed';
  for (let i = 0; i < input.length; i++) {
    state ^= input.charCodeAt(i);
    state = Math.imul(state, 0x01000193) >>> 0;
  }
  if (state === 0) state = 0x6d2b79f5;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function encodeBase64Utf8(str: string): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(str, 'utf8').toString('base64');
  }
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function round1(n: number): string {
  return (Math.round(n * 10) / 10).toString();
}

export function generateCaptchaCode(length: number, randomSeedHex: string): string {
  const rng = createSeededRng(randomSeedHex);
  const count = Math.max(4, Math.min(10, Math.floor(length)));
  let code = '';
  for (let i = 0; i < count; i++) {
    const idx = Math.floor(rng() * CAPTCHA_CODE_ALPHABET.length);
    code += CAPTCHA_CODE_ALPHABET[idx];
  }
  return code;
}

export function renderObfuscatedCaptchaSvg(
  secretText: string,
  seedHex = '9f4a21c8e7b3'
): {
  svg: string;
  dataUrl: string;
  width: number;
  height: number;
} {
  const rng = createSeededRng(`${seedHex}:${secretText.length}`);
  const chars = secretText.toUpperCase().split('');
  const charStep = 26;
  const paddingX = 20;
  const width = Math.max(220, paddingX * 2 + chars.length * charStep);
  const height = 74;

  const inkPalette = ['#0f172a', '#1e293b', '#1e1b4b', '#312e81', '#1e3a8a'];
  const bgLines: string[] = [];
  const fgLines: string[] = [];
  const speckles: string[] = [];
  const glyphPaths: string[] = [];

  // Subtle geometric background mesh lines (makes edge-segmentation harder)
  for (let x = 14; x < width; x += 22) {
    const jitter = (rng() - 0.5) * 10;
    bgLines.push(
      `<path d="M ${round1(x)} 0 Q ${round1(x + jitter)} ${round1(height / 2)} ${round1(x - jitter)} ${height}" fill="none" stroke="#cbd5e1" stroke-width="0.9" opacity="0.55"/>`
    );
  }
  for (let y = 14; y < height; y += 18) {
    const jitter = (rng() - 0.5) * 8;
    bgLines.push(
      `<path d="M 0 ${round1(y)} Q ${round1(width / 2)} ${round1(y + jitter)} ${width} ${round1(y - jitter)}" fill="none" stroke="#cbd5e1" stroke-width="0.8" opacity="0.5"/>`
    );
  }

  // Render every character strictly as warped SVG <path> vectors (NO <text> tags)
  chars.forEach((ch, idx) => {
    const strokes = GLYPH_STROKES[ch];
    if (!strokes) return;

    const cx = paddingX + idx * charStep + charStep * 0.45 + (rng() - 0.5) * 3.2;
    const cy = height * 0.52 + (rng() - 0.5) * 8;
    const angleRad = ((rng() - 0.5) * 30 * Math.PI) / 180; // ±15°
    const scaleX = 0.92 + rng() * 0.22;
    const scaleY = 0.94 + rng() * 0.22;
    const skewX = (rng() - 0.5) * 0.16;
    const cosA = Math.cos(angleRad);
    const sinA = Math.sin(angleRad);
    const ink = inkPalette[Math.floor(rng() * inkPalette.length)];
    const strokeWidth = 3.1 + rng() * 1.1;

    const transformPoint = (px: number, py: number): [number, number] => {
      const lx = (px - 10) * scaleX + (py - 15) * skewX;
      const ly = (py - 15) * scaleY;
      const rx = lx * cosA - ly * sinA + cx + (rng() - 0.5) * 1.15;
      const ry = lx * sinA + ly * cosA + cy + (rng() - 0.5) * 1.15;
      return [rx, ry];
    };

    for (const stroke of strokes) {
      if (stroke.length < 2) continue;
      const pts = stroke.map(([px, py]) => transformPoint(px, py));
      let d = `M ${round1(pts[0][0])} ${round1(pts[0][1])}`;
      if (pts.length === 2) {
        const mx = (pts[0][0] + pts[1][0]) / 2 + (rng() - 0.5) * 2.1;
        const my = (pts[0][1] + pts[1][1]) / 2 + (rng() - 0.5) * 2.1;
        d += ` Q ${round1(mx)} ${round1(my)} ${round1(pts[1][0])} ${round1(pts[1][1])}`;
      } else {
        for (let i = 1; i < pts.length; i++) {
          const prev = pts[i - 1];
          const curr = pts[i];
          const mx = (prev[0] + curr[0]) / 2 + (rng() - 0.5) * 1.4;
          const my = (prev[1] + curr[1]) / 2 + (rng() - 0.5) * 1.4;
          d += ` Q ${round1(mx)} ${round1(my)} ${round1(curr[0])} ${round1(curr[1])}`;
        }
      }
      glyphPaths.push(
        `<path d="${d}" fill="none" stroke="${ink}" stroke-width="${round1(strokeWidth)}" stroke-linecap="round" stroke-linejoin="round"/>`
      );
    }
  });

  // Crossing anti-OCR distractor arcs across characters
  const curveCount = 4;
  for (let i = 0; i < curveCount; i++) {
    const y1 = 10 + rng() * (height - 20);
    const y2 = 10 + rng() * (height - 20);
    const cy1 = 4 + rng() * (height - 8);
    const cy2 = 4 + rng() * (height - 8);
    const cx1 = width * (0.25 + rng() * 0.2);
    const cx2 = width * (0.58 + rng() * 0.2);
    const strokeCol = i % 2 === 0 ? '#6366f1' : '#64748b';
    fgLines.push(
      `<path d="M 4 ${round1(y1)} C ${round1(cx1)} ${round1(cy1)} ${round1(cx2)} ${round1(cy2)} ${width - 4} ${round1(y2)}" fill="none" stroke="${strokeCol}" stroke-width="${round1(1.1 + rng() * 0.7)}" opacity="0.45"/>`
    );
  }

  // Random speckle dots
  for (let i = 0; i < 38; i++) {
    const x = 6 + rng() * (width - 12);
    const y = 6 + rng() * (height - 12);
    const r = 0.8 + rng() * 1.3;
    const fill = i % 3 === 0 ? '#4f46e5' : '#475569';
    speckles.push(
      `<circle cx="${round1(x)}" cy="${round1(y)}" r="${round1(r)}" fill="${fill}" opacity="0.38"/>`
    );
  }

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img">`,
    `<defs><linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#f8fafc"/><stop offset="50%" stop-color="#eef2ff"/><stop offset="100%" stop-color="#f1f5f9"/></linearGradient></defs>`,
    `<rect width="${width}" height="${height}" rx="8" fill="url(#bg)"/>`,
    ...bgLines,
    ...glyphPaths,
    ...fgLines,
    ...speckles,
    `</svg>`,
  ].join('');

  return {
    svg,
    dataUrl: `data:image/svg+xml;base64,${encodeBase64Utf8(svg)}`,
    width,
    height,
  };
}
