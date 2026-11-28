import type {
  CustomerIntentTag,
  DriveRootCategory,
  RecordSuffixType,
} from '../types';

export const RECORD_TYPE_SUFFIX: Record<RecordSuffixType, string> = {
  order: '101',
  log: '102',
  chat: '103',
  account: '104',
};

export function formatDateStamp(date: Date = new Date()): string {
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(date.getUTCDate()).padStart(2, '0');
  return `${yyyy}${mm}${dd}`;
}

export function sanitizeSegment(raw: string, fallback = 'unknown'): string {
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9-]+/g, '')
    .slice(0, 40);
  return cleaned.length > 0 ? cleaned : fallback;
}

/**
 * Formats record ID according to TSNChatbot specification:
 * {date}_{customer-id}_{101|102|103}
 * - order-id ends in 101
 * - log-id   ends in 102
 * - chat-id  ends in 103
 */
export function buildRecordId(
  dateStamp: string,
  customerId: string,
  recordType: RecordSuffixType
): string {
  const safeDate = sanitizeSegment(dateStamp, formatDateStamp());
  const safeCustomer = sanitizeSegment(customerId, 'CUST0000');
  const suffix = RECORD_TYPE_SUFFIX[recordType];
  return `${safeDate}_${safeCustomer}_${suffix}`;
}

export function classifyCustomerIntent(message: string): CustomerIntentTag {
  const text = message.toLowerCase();
  if (
    /(already paid|sudah bayar|error|failed|gagal|refund|double charge|dispute|journal)/i.test(
      text
    )
  ) {
    return 'payment-dispute';
  }
  if (
    /(complain|komplain|broken|rusak|damaged|wrong item|salah kirim|terlambat|bad service)/i.test(
      text
    )
  ) {
    return 'complaint';
  }
  if (/(track|resi|jne|jnt|sicepat|package|paket|delivery status|lokasi paket)/i.test(text)) {
    return 'tracking';
  }
  if (
    /(order|checkout|buy|beli|purchase|pesan|invoice|pay|bayar|qris|bca|dana)/i.test(
      text
    )
  ) {
    return 'order-detail';
  }
  if (
    /(product|produk|sell|jual|price|harga|catalog|katalog|samsung|token|pulsa|boost|stock|stok)/i.test(
      text
    )
  ) {
    return 'product-inquiry';
  }
  return 'question';
}

export interface BuildDriveFileNameParams {
  storeName: string;
  dateStamp: string;
  customerId: string;
  customerName: string;
  specificIntent: CustomerIntentTag;
  recordType: RecordSuffixType;
}

/**
 * Produces exact required filename format:
 * Storename_date_customer-id_customer_name_specific_order-id/log-id/chat-id.json
 */
export function buildDriveFileName(params: BuildDriveFileNameParams): {
  fileName: string;
  recordId: string;
} {
  const storeSegment = sanitizeSegment(params.storeName, 'Store');
  const dateSegment = sanitizeSegment(params.dateStamp, formatDateStamp());
  const customerIdSegment = sanitizeSegment(params.customerId, 'CUST0000');
  const customerNameSegment = sanitizeSegment(params.customerName, 'Customer');
  const intentSegment = sanitizeSegment(params.specificIntent, 'question');
  const recordId = buildRecordId(dateSegment, customerIdSegment, params.recordType);

  const fileName = `${storeSegment}_${dateSegment}_${customerIdSegment}_${customerNameSegment}_${intentSegment}_${recordId}.json`;
  return { fileName, recordId };
}

export function resolveRootCategoryForRecord(
  recordType: RecordSuffixType
): DriveRootCategory {
  if (recordType === 'order') {
    return 'UserData';
  }
  if (recordType === 'account') {
    return 'Accounts';
  }
  return 'Logs';
}

export function buildBotFolderPaths(botId: string): Record<DriveRootCategory, string> {
  const safeBot = sanitizeSegment(botId, 'bot1').toLowerCase();
  return {
    AppStorage: `AppStorage/${safeBot}/`,
    UserData: `UserData/${safeBot}/`,
    Logs: `Logs/${safeBot}/`,
    Backups: `Backups/${safeBot}/`,
    Accounts: `Accounts/${safeBot}/`,
  };
}

export function buildAccountArchiveFileName(params: {
  uid: string;
  displayName: string;
  role: 'owner' | 'user';
  dateStamp?: string;
}): { fileName: string; recordId: string; folderPath: string } {
  const dateSegment = sanitizeSegment(params.dateStamp ?? formatDateStamp(), formatDateStamp());
  const uidSegment = sanitizeSegment(params.uid, 'ACC0001');
  const nameSegment = sanitizeSegment(params.displayName, 'User');
  const roleFolder = params.role === 'owner' ? 'owner' : 'users';
  const recordId = buildRecordId(dateSegment, uidSegment, 'account');
  const fileName = `Accounts_${dateSegment}_${uidSegment}_${nameSegment}_account-profile_${recordId}.json`;
  return {
    fileName,
    recordId,
    folderPath: `Accounts/${roleFolder}/`,
  };
}

