import type { ProductCategory, ProductItem, StoreBot } from '../types';
import { sanitizeSafeExternalUrl } from './posLogic';

export interface ParsedCsvProductRow {
  rowNumber: number;
  categoryName: string;
  name: string;
  price: number;
  description: string;
  stock: number;
  imageUrl: string;
  isDigitalOnly: boolean;
}

export interface CsvRowError {
  rowNumber: number;
  reason: string;
  rawLine: string;
}

export interface CsvImportPreview {
  headers: string[];
  validRows: ParsedCsvProductRow[];
  errors: CsvRowError[];
  totalDataRows: number;
}

export type CsvImportMode = 'append' | 'upsert';

export interface InlineProductDraft {
  name: string;
  price: string;
  description: string;
  stock: string;
}

const DEFAULT_FALLBACK_IMAGE = '/src/assets/images/product_galaxy_a56_1795789155222.jpg';

/**
 * RFC-4180 compliant single CSV line parser supporting quoted strings,
 * embedded commas, and escaped double quotes ("").
 */
export function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      fields.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }

  fields.push(current.trim());
  return fields;
}

/**
 * Splits raw CSV text into logical rows while preserving newlines inside quoted fields.
 */
export function splitCsvRecords(csvText: string): string[] {
  const cleaned = csvText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const records: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (ch === '"') {
      if (inQuotes && cleaned[i + 1] === '"') {
        current += '""';
        i++;
      } else {
        inQuotes = !inQuotes;
        current += ch;
      }
    } else if (ch === '\n' && !inQuotes) {
      if (current.trim().length > 0) {
        records.push(current);
      }
      current = '';
    } else {
      current += ch;
    }
  }

  if (current.trim().length > 0) {
    records.push(current);
  }
  return records;
}

/**
 * Parses an IDR price string such as "5999000", "Rp 5.999.000", or "5,999,000" into a positive integer.
 */
export function parsePriceIDR(rawValue: string | number): number {
  if (typeof rawValue === 'number') {
    return Number.isFinite(rawValue) && rawValue > 0 ? Math.round(rawValue) : Number.NaN;
  }
  const trimmed = rawValue.trim();
  if (!trimmed) return Number.NaN;
  // Reject negative numbers explicitly
  if (/^-/.test(trimmed) || /^rp\s*-/i.test(trimmed)) return Number.NaN;
  const digitsOnly = trimmed.replace(/[^0-9]/g, '');
  if (!digitsOnly) return Number.NaN;
  const num = Number.parseInt(digitsOnly, 10);
  return Number.isFinite(num) && num > 0 ? num : Number.NaN;
}

function sanitizeProductImageUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return DEFAULT_FALLBACK_IMAGE;
  if (trimmed.startsWith('/src/assets/')) return trimmed;
  const safeExternal = sanitizeSafeExternalUrl(trimmed);
  return safeExternal ?? DEFAULT_FALLBACK_IMAGE;
}

function normalizeHeaderKey(header: string): string {
  return header.toLowerCase().trim().replace(/[\s-]+/g, '_');
}

function findColumnIndex(normalizedHeaders: string[], aliases: string[]): number {
  return normalizedHeaders.findIndex((h) => aliases.includes(h));
}

export function parseInventoryCsv(
  csvText: string,
  defaultRequiresShipping: boolean
): CsvImportPreview {
  const lines = splitCsvRecords(csvText);
  if (lines.length === 0) {
    return {
      headers: [],
      validRows: [],
      errors: [{ rowNumber: 1, reason: 'CSV content is empty.', rawLine: '' }],
      totalDataRows: 0,
    };
  }

  const rawHeaders = parseCsvLine(lines[0]);
  const normalizedHeaders = rawHeaders.map(normalizeHeaderKey);

  const nameIdx = findColumnIndex(normalizedHeaders, [
    'name',
    'product_name',
    'product',
    'title',
    'nama',
    'nama_produk',
  ]);
  const priceIdx = findColumnIndex(normalizedHeaders, [
    'price',
    'price_idr',
    'harga',
    'unit_price',
  ]);
  const categoryIdx = findColumnIndex(normalizedHeaders, [
    'category',
    'category_name',
    'kategori',
  ]);
  const descIdx = findColumnIndex(normalizedHeaders, [
    'description',
    'desc',
    'deskripsi',
    'details',
  ]);
  const stockIdx = findColumnIndex(normalizedHeaders, [
    'stock',
    'qty',
    'quantity',
    'stok',
  ]);
  const imageIdx = findColumnIndex(normalizedHeaders, [
    'image_url',
    'image',
    'imageurl',
    'photo',
    'foto',
  ]);
  const digitalIdx = findColumnIndex(normalizedHeaders, [
    'digital_only',
    'is_digital_only',
    'digital',
  ]);

  if (nameIdx === -1 || priceIdx === -1) {
    return {
      headers: rawHeaders,
      validRows: [],
      errors: [
        {
          rowNumber: 1,
          reason:
            'Missing required CSV header columns. Include at least "name" and "price" (optional: category, description, stock, image_url, digital_only).',
          rawLine: lines[0],
        },
      ],
      totalDataRows: Math.max(0, lines.length - 1),
    };
  }

  const validRows: ParsedCsvProductRow[] = [];
  const errors: CsvRowError[] = [];

  for (let i = 1; i < lines.length; i++) {
    const rowNumber = i + 1;
    const rawLine = lines[i];
    const cols = parseCsvLine(rawLine);

    const name = (cols[nameIdx] ?? '').trim();
    const rawPrice = cols[priceIdx] ?? '';
    const price = parsePriceIDR(rawPrice);

    if (!name) {
      errors.push({
        rowNumber,
        reason: 'Product name is required.',
        rawLine,
      });
      continue;
    }

    if (!Number.isFinite(price) || price <= 0) {
      errors.push({
        rowNumber,
        reason: `Invalid IDR price "${rawPrice || '(empty)'}" for "${name}".`,
        rawLine,
      });
      continue;
    }

    const categoryName =
      categoryIdx !== -1 && (cols[categoryIdx] ?? '').trim()
        ? cols[categoryIdx].trim()
        : 'General Catalog';

    const description =
      descIdx !== -1 && (cols[descIdx] ?? '').trim()
        ? cols[descIdx].trim()
        : 'Available via TSNChatbot Discord POS.';

    let stock = 10;
    if (stockIdx !== -1 && (cols[stockIdx] ?? '').trim() !== '') {
      const parsedStock = Number.parseInt(cols[stockIdx].replace(/[^0-9-]/g, ''), 10);
      if (!Number.isFinite(parsedStock) || parsedStock < 0) {
        errors.push({
          rowNumber,
          reason: `Invalid stock quantity "${cols[stockIdx]}" for "${name}". Must be 0 or higher.`,
          rawLine,
        });
        continue;
      }
      stock = parsedStock;
    }

    const imageUrl =
      imageIdx !== -1 ? sanitizeProductImageUrl(cols[imageIdx] ?? '') : DEFAULT_FALLBACK_IMAGE;

    let isDigitalOnly = !defaultRequiresShipping;
    if (digitalIdx !== -1 && (cols[digitalIdx] ?? '').trim() !== '') {
      const flag = cols[digitalIdx].trim().toLowerCase();
      isDigitalOnly = ['true', 'yes', '1', 'digital', 'y'].includes(flag);
    }

    validRows.push({
      rowNumber,
      categoryName,
      name,
      price,
      description,
      stock,
      imageUrl,
      isDigitalOnly,
    });
  }

  return {
    headers: rawHeaders,
    validRows,
    errors,
    totalDataRows: Math.max(0, lines.length - 1),
  };
}

export function mergeCsvProductsIntoCategories(
  existingCategories: ProductCategory[],
  rows: ParsedCsvProductRow[],
  mode: CsvImportMode = 'upsert',
  seedTimestamp: number = Date.now()
): {
  categories: ProductCategory[];
  addedCount: number;
  updatedCount: number;
  newCategoriesCount: number;
} {
  const nextCategories: ProductCategory[] = existingCategories.map((cat) => ({
    ...cat,
    items: cat.items.map((item) => ({ ...item })),
  }));

  let addedCount = 0;
  let updatedCount = 0;
  let newCategoriesCount = 0;

  rows.forEach((row, idx) => {
    const normalizedCatName = row.categoryName.trim().toLowerCase();
    let targetCat = nextCategories.find(
      (c) => c.name.trim().toLowerCase() === normalizedCatName
    );

    if (!targetCat) {
      targetCat = {
        id: `cat-csv-${seedTimestamp}-${idx}`,
        name: row.categoryName.trim(),
        items: [],
      };
      nextCategories.push(targetCat);
      newCategoriesCount++;
    }

    const normalizedProdName = row.name.trim().toLowerCase();
    const existingItemIdx =
      mode === 'upsert'
        ? targetCat.items.findIndex(
            (item) => item.name.trim().toLowerCase() === normalizedProdName
          )
        : -1;

    if (existingItemIdx !== -1) {
      const prev = targetCat.items[existingItemIdx];
      targetCat.items[existingItemIdx] = {
        ...prev,
        name: row.name,
        price: row.price,
        description: row.description,
        stock: row.stock,
        imageUrl: row.imageUrl || prev.imageUrl,
        isDigitalOnly: row.isDigitalOnly,
      };
      updatedCount++;
    } else {
      targetCat.items.push({
        id: `prod-csv-${seedTimestamp}-${idx}`,
        name: row.name,
        price: row.price,
        description: row.description,
        imageUrl: row.imageUrl,
        stock: row.stock,
        isDigitalOnly: row.isDigitalOnly,
      });
      addedCount++;
    }
  });

  return {
    categories: nextCategories,
    addedCount,
    updatedCount,
    newCategoriesCount,
  };
}

export function validateAndApplyProductInlineUpdate(
  categories: ProductCategory[],
  categoryId: string,
  productId: string,
  draft: InlineProductDraft
):
  | { ok: true; categories: ProductCategory[]; updatedItem: ProductItem }
  | { ok: false; error: string } {
  const trimmedName = draft.name.trim();
  if (!trimmedName) {
    return { ok: false, error: 'Product name cannot be empty.' };
  }

  const parsedPrice = parsePriceIDR(draft.price);
  if (!Number.isFinite(parsedPrice) || parsedPrice <= 0) {
    return { ok: false, error: 'Enter a valid positive IDR price (e.g., 5500000).' };
  }

  const trimmedDescription = draft.description.trim();
  if (!trimmedDescription) {
    return { ok: false, error: 'Product description cannot be empty.' };
  }

  const trimmedStock = draft.stock.trim();
  const parsedStock =
    trimmedStock === '' ? Number.NaN : Number.parseInt(trimmedStock, 10);
  if (!Number.isFinite(parsedStock) || parsedStock < 0 || !/^\d+$/.test(trimmedStock)) {
    return { ok: false, error: 'Stock must be a whole number of 0 or greater.' };
  }

  let updatedItem: ProductItem | null = null;
  const nextCategories = categories.map((cat) => {
    if (cat.id !== categoryId) return cat;
    return {
      ...cat,
      items: cat.items.map((item) => {
        if (item.id !== productId) return item;
        updatedItem = {
          ...item,
          name: trimmedName,
          price: parsedPrice,
          description: trimmedDescription,
          stock: parsedStock,
        };
        return updatedItem;
      }),
    };
  });

  if (!updatedItem) {
    return { ok: false, error: 'Product could not be found in this category.' };
  }

  return { ok: true, categories: nextCategories, updatedItem };
}

function escapeCsvCell(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function generateSampleInventoryCsv(store: StoreBot): string {
  const header = 'category,name,price,description,stock,digital_only';
  if (!store.requiresShipping) {
    const sampleRows = [
      [
        store.categories[0]?.name || 'Digital Vouchers',
        'Token Listrik PLN 200.000',
        '202500',
        '20-digit prepaid PLN voucher sent automatically via Discord DM in under 15 seconds.',
        '250',
        'true',
      ],
      [
        store.categories[0]?.name || 'Digital Vouchers',
        'Pulsa Telkomsel 100.000',
        '101500',
        'Instant Telkomsel top-up with active period extension, 24/7 automated dispatch.',
        '300',
        'true',
      ],
      [
        'E-Wallet & Data Bundles',
        'Paket Data XL 45GB 30 Hari',
        '89000',
        'All-network 4G/5G quota bundle with zero app restrictions, instant activation.',
        '120',
        'true',
      ],
    ];
    return [header, ...sampleRows.map((r) => r.map(escapeCsvCell).join(','))].join('\n');
  }

  const sampleRows = [
    [
      store.categories[0]?.name || 'Smartphones',
      'Xiaomi 14T Pro 5G (512GB)',
      '8499000',
      'Leica Summilux optics, 144Hz AMOLED display, 120W HyperCharge, official Indonesian warranty.',
      '12',
      'false',
    ],
    [
      store.categories[0]?.name || 'Smartphones',
      'Redmi Note 14 Pro 5G (256GB)',
      '4299000',
      '200MP OIS main camera, IP68 dust/water resistance, 5110mAh battery.',
      '24',
      'false',
    ],
    [
      'Audio & Wearables',
      'Galaxy Buds3 Pro ANC',
      '2799000',
      '24-bit Hi-Fi dual-amplifier earbuds with adaptive noise cancellation and 30h case battery.',
      '18',
      'false',
    ],
  ];
  return [header, ...sampleRows.map((r) => r.map(escapeCsvCell).join(','))].join('\n');
}
