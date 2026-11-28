export type BotHealthStatus = 'online' | 'degraded' | 'maintenance' | 'offline';

export type GeminiModelChoice =
  | 'gemini-4-hydrogen'
  | 'gemini-4-neon'
  | 'gemini-4-carbon'
  | 'gemini-3.1-flash-lite';

export type RecordSuffixType = 'order' | 'log' | 'chat' | 'account';

export type CustomerIntentTag =
  | 'order-detail'
  | 'complaint'
  | 'payment-dispute'
  | 'tracking'
  | 'product-inquiry'
  | 'question'
  | 'account-profile';

export type DriveRootCategory = 'AppStorage' | 'Logs' | 'UserData' | 'Backups' | 'Accounts';

export interface ProductItem {
  id: string;
  name: string;
  price: number;
  description: string;
  imageUrl: string;
  stock: number;
  lowStockThreshold?: number;
  isDigitalOnly?: boolean;
}

export interface ProductCategory {
  id: string;
  name: string;
  items: ProductItem[];
}

export interface PaymentMethodConfig {
  id: string;
  label: string;
  providerType: 'qris' | 'bank' | 'ewallet' | 'card';
  accountHint: string;
  subtitle: string;
  enabled: boolean;
  order: number;
}

export interface DeliveryZone {
  id: string;
  label: string;
  distanceRange: string;
  fee: number;
  estimatedEta: string;
}

export interface MarketplaceChannel {
  id: string;
  name: string;
  type: 'whatsapp' | 'tokopedia' | 'shopee' | 'instagram' | 'website' | 'custom';
  value: string; // phone number or https URL
  logoBadge: string;
  accentHex: string;
}

export interface DiscordBotConfig {
  applicationId: string;
  publicKey: string;
  oauthClientId: string;
  botHandle: string;
  tokenConfigured: boolean;
  tokenFingerprint: string; // masked server fingerprint only
  intents: {
    messageContent: boolean;
    guildMembers: boolean;
    guildPresences: boolean;
  };
  installType: 'guild' | 'user' | 'both';
  selectedScopes: string[];
  selectedPermissions: string[];
}

export interface StoreBot {
  id: string; // e.g., 'bot1', 'bot2', 'bot3'
  storeName: string;
  businessType: string;
  ownerName: string;
  status: BotHealthStatus;
  operatingHours: string;
  greetingMessage: string;
  storeLocationEnabled: boolean;
  storeLocation: string;
  requiresShipping: boolean;
  lowStockThreshold?: number;
  deliveryZones: DeliveryZone[];
  categories: ProductCategory[];
  paymentMethods: PaymentMethodConfig[];
  channels: MarketplaceChannel[];
  supportContactLabel: string;
  supportContactUrl: string;
  discordConfig: DiscordBotConfig;
  stats: {
    activeChatsToday: number;
    ordersThisMonth: number;
    monthlyRevenueBase?: number;
    avgResponseMs: number;
    uptimePct: number;
  };
}

export interface ChatAttachment {
  name: string;
  mimeType: string;
  kind: 'image' | 'video';
  previewUrl: string;
  analysisSummary?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  authorName: string;
  content: string;
  timestamp: string;
  modelUsed?: GeminiModelChoice;
  thinkingUsed?: boolean;
  intentTag?: CustomerIntentTag;
  attachment?: ChatAttachment;
  embedType?: 'catalog' | 'order-receipt' | 'tracking' | 'error-recovery';
  relatedOrderId?: string;
}

export interface OrderLineItem {
  productId: string;
  productName: string;
  categoryName: string;
  unitPrice: number;
  quantity: number;
}

export interface OrderRecord {
  orderId: string; // YYYYMMDD_customerId_101
  purchaseCode: string; // e.g. TSN-TRX-884120
  transactionJournalId: string; // e.g. ITJ-20261127-90418
  storeId: string;
  storeName: string;
  customerId: string;
  customerName: string;
  items: OrderLineItem[];
  subtotal: number;
  deliveryFee: number;
  total: number;
  requiresShipping: boolean;
  shippingAddress?: string;
  deliveryZoneLabel?: string;
  courierCode?: string;
  waybillNumber?: string;
  paymentMethodLabel: string;
  status: 'paid' | 'error' | 'pending_verification' | 'disputed';
  createdAt: string;
  driveFileName: string;
}

export interface DriveArchiveFile {
  id: string;
  fileName: string;
  rootCategory: DriveRootCategory;
  folderPath: string; // e.g. UserData/bot1/
  storeId: string;
  storeName: string;
  customerId: string;
  customerName: string;
  intentTag: CustomerIntentTag;
  recordType: RecordSuffixType;
  recordId: string; // ends with 101, 102, or 103
  createdAt: string;
  syncStatus: 'synced_drive' | 'saved_local_mirror';
  driveFileId?: string;
  driveWebViewLink?: string;
  payload: Record<string, unknown>;
}

export interface TrackingCheckpoint {
  timestamp: string;
  location: string;
  description: string;
  status: 'picked_up' | 'in_transit' | 'out_for_delivery' | 'delivered';
}

export interface TrackingResult {
  courier: 'JNE' | 'JNT' | 'SICEPAT' | 'ANTERAJA';
  courierDisplayName: string;
  waybillNumber: string;
  currentStatus: string;
  origin: string;
  destination: string;
  estimatedDelivery: string;
  officialWebUrl: string;
  checkpoints: TrackingCheckpoint[];
}

export type WebhookEventType =
  | 'new_order'
  | 'low_stock'
  | 'bot_status'
  | 'payment_dispute'
  | 'test_ping';

export type WebhookDeliveryMode = 'live' | 'sandbox';

export interface DiscordWebhookEndpoint {
  id: string;
  storeId: string;
  storeName: string;
  label: string;
  webhookUrl: string;
  maskedUrl: string;
  events: WebhookEventType[];
  enabled: boolean;
  deliveryMode: WebhookDeliveryMode;
  createdAt: string;
  lastTriggeredAt?: string;
  lastStatus?: 'delivered' | 'failed';
}

export interface WebhookEventLogEntry {
  id: string;
  webhookId: string;
  webhookLabel: string;
  storeId: string;
  storeName: string;
  eventType: WebhookEventType;
  deliveryMode: WebhookDeliveryMode;
  status: 'delivered' | 'failed';
  httpStatus: number;
  latencyMs: number;
  summary: string;
  payloadPreview: Record<string, unknown>;
  triggeredAt: string;
  errorDetail?: string;
  targetUrlMasked?: string;
  requestMethod?: 'POST';
  requestHeaders?: Record<string, string>;
  responseHeaders?: Record<string, string>;
  responseBody?: unknown;
  retriggeredFromLogId?: string;
  attemptNumber?: number;
}

export type SystemActivityCategory =
  | 'store_created'
  | 'bot_status_changed'
  | 'webhook_registered'
  | 'webhook_toggled'
  | 'webhook_deleted'
  | 'webhook_tested'
  | 'webhook_retriggered'
  | 'pos_updated'
  | 'account_registered'
  | 'account_updated'
  | 'account_deleted'
  | 'low_stock_email_sent'
  | 'daily_backup_completed';

export type SystemActivityFilterGroup = 'all' | 'stores' | 'status' | 'webhooks';

export interface SystemActivityLogEntry {
  id: string;
  category: SystemActivityCategory;
  actor: string;
  storeId?: string;
  storeName?: string;
  title: string;
  detail: string;
  timestamp: string;
}

export type BotConnectivityState =
  | 'authenticated'
  | 'gateway_reachable'
  | 'token_missing'
  | 'token_invalid'
  | 'paused'
  | 'unreachable';

export interface BotPingResult {
  storeId: string;
  storeName: string;
  botHandle: string;
  connectivity: BotConnectivityState;
  discordApiReachable: boolean;
  httpStatus: number;
  latencyMs: number;
  uptimePct: number;
  gatewayUrl?: string;
  verifiedBotTag?: string;
  checkedAt: string;
  message: string;
}

export type CustomerSentimentBand = 'positive' | 'neutral' | 'attention';

export interface CustomerPurchaseRecord {
  id: string;
  orderId: string;
  purchaseCode?: string;
  storeId: string;
  storeName: string;
  totalIDR: number;
  paymentMethod: string;
  status: 'paid' | 'error' | 'pending_verification' | 'disputed';
  itemsSummary: string;
  createdAt: string;
  source: 'order_ledger' | 'drive_archive';
  driveFileName?: string;
}

export interface CustomerInteractionRecord {
  archiveId: string;
  fileName: string;
  folderPath: string;
  storeId: string;
  storeName: string;
  intentTag: CustomerIntentTag;
  recordType: RecordSuffixType;
  createdAt: string;
  snippet: string;
  sentimentScore: number;
  sentimentBand: CustomerSentimentBand;
}

export interface CustomerCrmProfile {
  customerId: string;
  customerName: string;
  discordHandle: string;
  whatsapp?: string;
  email?: string;
  shippingAddress?: string;
  storesVisited: Array<{ storeId: string; storeName: string }>;
  totalOrders: number;
  totalSpentIDR: number;
  interactionCount: number;
  sentimentScore: number; // 0-100
  sentimentBand: CustomerSentimentBand;
  sentimentReason: string;
  lastInteractionAt: string;
  purchases: CustomerPurchaseRecord[];
  interactions: CustomerInteractionRecord[];
}

export interface CustomerCrmSummary {
  uniqueCustomers: number;
  repeatCustomers: number;
  totalArchivedPurchases: number;
  cumulativeCustomerSpendIDR: number;
  avgSentimentScore: number;
  attentionCustomersCount: number;
}

export type AccountRole = 'owner' | 'user';

export type AccountStatus = 'active' | 'suspended';

export type AccountAuthProvider = 'google' | 'password';

export type WorkspaceNavTab =
  | 'station'
  | 'analytics'
  | 'pos'
  | 'simulator'
  | 'tracking'
  | 'drive'
  | 'architecture'
  | 'accounts'
  | 'settings';

export interface UserAccountProfile {
  uid: string;
  email: string;
  contactEmail?: string;
  displayName: string;
  role: AccountRole;
  status: AccountStatus;
  authProvider: AccountAuthProvider;
  hasPassword?: boolean;
  assignedStoreIds: string[];
  whatsapp?: string;
  businessNote?: string;
  driveAccountFileId?: string;
  driveArchiveFileName?: string;
  driveSyncStatus?: 'synced_drive' | 'saved_local_mirror';
  createdAt: string;
  updatedAt: string;
  lastLoginAt?: string;
}

export type LowStockDigestCadence = 'immediate' | 'hourly' | 'daily';

export type LowStockDigestTriggerSource = 'auto_stock_drop' | 'manual_owner';

export type LowStockDigestDeliveryMode = 'live_resend' | 'sandbox_outbox';

export interface LowStockEmailDigestConfig {
  autoSendEnabled: boolean;
  recipientEmail: string;
  cadence: LowStockDigestCadence;
  storeFilterId: string; // 'all' or specific storeId
  includeOutOfStockOnly: boolean;
}

export interface LowStockDigestItemSummary {
  storeId: string;
  storeName: string;
  categoryName: string;
  productId: string;
  productName: string;
  currentStock: number;
  threshold: number;
  severity: 'out_of_stock' | 'critical' | 'low';
}

export interface LowStockDigestDeliveryLog {
  id: string;
  sentAt: string;
  recipientEmail: string;
  subject: string;
  triggerSource: LowStockDigestTriggerSource;
  deliveryMode: LowStockDigestDeliveryMode;
  status: 'sent' | 'failed';
  alertCount: number;
  outOfStockCount: number;
  criticalCount: number;
  affectedStores: string[];
  items: LowStockDigestItemSummary[];
  textPreview: string;
  providerMessageId?: string;
  errorDetail?: string;
}

export type GeminiUsageEndpointKind = 'chat' | 'media' | 'advisor';

export type GeminiQuotaHealthStatus = 'healthy' | 'warning' | 'exceeded';

export interface GeminiTokenUsageMetrics {
  promptTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimated?: boolean;
}

export interface GeminiUsageQuotaConfig {
  dailyTokenLimitPerStore: number;
  dailyRequestLimitPerStore: number;
  warningThresholdPct: number; // e.g., 75
}

export interface GeminiStoreDailyUsage {
  storeId: string;
  storeName: string;
  requestCount: number;
  promptTokens: number;
  outputTokens: number;
  totalTokens: number;
  byModel: Record<string, { requests: number; tokens: number }>;
  byEndpoint: Record<GeminiUsageEndpointKind, number>;
  lastModelUsed?: GeminiModelChoice;
  lastRequestAt?: string;
}

export interface GeminiDailyUsageSnapshot {
  dateKey: string; // YYYY-MM-DD (UTC)
  updatedAt: string;
  quotaConfig: GeminiUsageQuotaConfig;
  stores: Record<string, GeminiStoreDailyUsage>;
}

export type DailyBackupTriggerSource = 'scheduled_daily' | 'manual_owner';

export type DailyBackupRunState = 'idle' | 'running' | 'succeeded' | 'partial' | 'failed';

export interface DailyBackupScheduleConfig {
  enabled: boolean;
  scheduleHourUtc: number; // 0-23
  scheduleMinuteUtc: number; // 0-59
  retentionLabel: string;
}

export interface DailyBackupBotResult {
  storeId: string;
  storeName: string;
  folderPath: string; // e.g., Backups/bot1/
  fileName: string;
  syncStatus: 'synced_drive' | 'saved_local_mirror' | 'failed';
  driveFileId?: string;
  driveWebViewLink?: string;
  localRelativePath?: string;
  counts: {
    logs: number;
    transactions: number;
    userData: number;
  };
  sizeBytes: number;
  error?: string;
}

export interface DailyBackupRunRecord {
  runId: string;
  dateKey: string; // YYYY-MM-DD (UTC)
  startedAt: string;
  completedAt: string;
  triggerSource: DailyBackupTriggerSource;
  status: Exclude<DailyBackupRunState, 'idle' | 'running'>;
  totalStores: number;
  syncedDriveCount: number;
  localMirrorCount: number;
  failedCount: number;
  totalLogsArchived: number;
  totalTransactionsArchived: number;
  totalUserRecordsArchived: number;
  bots: DailyBackupBotResult[];
  summaryNote: string;
}

export interface DailyBackupStatusSnapshot {
  schedulerRunning: boolean;
  currentState: DailyBackupRunState;
  schedule: DailyBackupScheduleConfig;
  driveDeliveryMode: 'google_drive_live' | 'local_mirror_ready';
  driveDeliveryLabel: string;
  nextScheduledRunAt: string | null;
  lastRunDateKey: string | null;
  lastRun: DailyBackupRunRecord | null;
  recentRuns: DailyBackupRunRecord[];
}


