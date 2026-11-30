export type BotHealthStatus = 'online' | 'degraded' | 'maintenance' | 'offline';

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

export type MerchantCertificationMode =
  | 'qris_uploaded_image'
  | 'qris_emvco_payload'
  | 'bca_klikbca_va';

export interface MerchantPaymentCertification {
  mode: MerchantCertificationMode;
  acquirerName: string; // e.g., BCA, Bank Mandiri, BRI, BNI, GoPay, DANA
  merchantName: string;
  merchantCity: string;
  nmid?: string; // Bank Indonesia National Merchant ID (e.g., ID1020030040056)
  mpan?: string; // Merchant PAN
  bcaCorporateId?: string; // KlikBCA Bisnis Corporate ID / VA Company Code
  virtualAccountNumber?: string; // Registered static/customer VA prefix or number
  settlementAccountLast4: string;
  settlementHolderName: string;
  nibOrNpwp?: string; // NIB / NPWP business legality reference
  uploadedQrImageDataUrl?: string; // Official QRIS PNG/JPG uploaded by Business Owner
  customBrandLogoDataUrl?: string; // Custom store logo uploaded by Business Owner
  emvcoStaticPayload?: string; // Verified official EMVCo MPM QRIS string (starting 000201...)
  counterLabel?: string; // Custom cashier/counter label
  certifiedByUid: string;
  certifiedByName: string;
  certifiedAt: string;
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
  ownerUid: string; // Isolates store exclusively to its Business Owner tenant
  ownerEmail?: string;
  maxWorkers?: number; // Strictly capped at 3 workers per store
  storeName: string;
  businessType: string;
  ownerName: string;
  status: BotHealthStatus;
  operatingHours: string;
  greetingMessage: string;
  storeLocationEnabled: boolean;
  storeLocation: string;
  originDistrictId?: string;
  requiresShipping: boolean;
  lowStockThreshold?: number;
  merchantPaymentCertification?: MerchantPaymentCertification;
  deliveryZones: DeliveryZone[];
  categories: ProductCategory[];
  paymentMethods: PaymentMethodConfig[];
  channels: MarketplaceChannel[];
  supportContactLabel: string;
  supportContactUrl: string;
  discordConfig: DiscordBotConfig;
  isDemoStore?: boolean;
  demoExpiresAt?: string;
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
  | 'store_request_submitted'
  | 'store_request_approved'
  | 'store_request_rejected'
  | 'bot_status_changed'
  | 'webhook_registered'
  | 'webhook_toggled'
  | 'webhook_deleted'
  | 'webhook_tested'
  | 'webhook_retriggered'
  | 'pos_updated'
  | 'qr_merchant_certified'
  | 'account_registered'
  | 'account_updated'
  | 'account_deleted'
  | 'worker_bound'
  | 'worker_revoked'
  | 'low_stock_email_sent'
  | 'daily_backup_completed'
  | 'login_succeeded'
  | 'login_suspicious'
  | 'login_blocked';

export type SystemActivityFilterGroup = 'all' | 'stores' | 'status' | 'webhooks' | 'security';

export interface ActivityGeoLocationTag {
  country: string;
  countryCode: string;
  region: string;
  city: string;
  networkLabel: string;
  trustLevel: IpVerificationStatus;
  displayLabel: string;
}

export interface ActivityDeviceFingerprint {
  fingerprintId: string;
  browser: string;
  os: string;
  deviceType: 'desktop' | 'mobile' | 'tablet' | 'headless_bot';
  timezone?: string;
  language?: string;
  screenResolution?: string;
  userAgentSummary: string;
}

export interface SystemActivityLogEntry {
  id: string;
  category: SystemActivityCategory;
  actor: string;
  storeId?: string;
  storeName?: string;
  title: string;
  detail: string;
  timestamp: string;
  ipAddress?: string;
  geoLocation?: ActivityGeoLocationTag;
  deviceFingerprint?: ActivityDeviceFingerprint;
  suspiciousLogin?: boolean;
  riskScore?: number;
  riskReasons?: string[];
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

export type DiscordPresenceStatus = 'online' | 'idle' | 'dnd' | 'offline';

export interface DiscordGuildPresenceSummary {
  guildId: string;
  guildName: string;
  memberCount: number;
  onlinePresenceCount: number;
  recentMessagesSampled: number;
}

export interface DiscordActivitySyncBotEntry {
  storeId: string;
  storeName: string;
  botHandle: string;
  applicationId: string;
  connectionStatus: BotConnectivityState;
  presenceStatus: DiscordPresenceStatus;
  discordApiReachable: boolean;
  hasLiveBotToken: boolean;
  httpStatus: number;
  latencyMs: number;
  verifiedBotTag?: string;
  gatewayUrl?: string;
  shardsRecommended?: number;
  guildCount: number;
  totalMembersCount: number;
  onlinePresenceCount: number;
  guilds: DiscordGuildPresenceSummary[];
  liveDiscordMessageCount: number;
  workspaceMessageCount: number;
  totalMessageCount: number;
  messageSource: 'discord_api_live' | 'workspace_telemetry' | 'hybrid';
  syncedAt: string;
  note: string;
}

export interface DiscordActivitySyncSnapshot {
  syncedAt: string;
  discordGatewayReachable: boolean;
  totalActiveBots: number;
  connectedBots: number;
  totalGuildsConnected: number;
  totalServerPresenceOnline: number;
  totalServerMembers: number;
  totalMessagesCount: number;
  bots: DiscordActivitySyncBotEntry[];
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

export type AccountCategory = 'platform_owner' | 'business_owner' | 'worker';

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

export type SubmissionActorClassification =
  | 'human_verified'
  | 'suspicious_timing'
  | 'scripted_bot'
  | 'automated_ai_ua'
  | 'unverified_ip';

export type IpVerificationStatus = 'verified_public' | 'loopback_dev' | 'unverified_proxy' | 'unknown';

export interface FormSubmissionSecurityTelemetry {
  id: string;
  submittedAt: string;
  formType:
    | 'register_business_owner'
    | 'register_worker'
    | 'store_creation_request'
    | 'verification_code_request';
  actorEmail?: string;
  actorDisplayName?: string;
  targetStoreId?: string;
  ownerUidScope?: string;
  ipAddress: string;
  ipVerificationStatus: IpVerificationStatus;
  userAgent: string;
  captchaPassed: boolean;
  honeypotTriggered: boolean;
  formFillDurationMs: number;
  classification: SubmissionActorClassification;
  riskScore: number; // 0-100
  signals: string[];
  blocked: boolean;
}

export type BusinessIdVerificationStatus =
  | 'verified_official_source'
  | 'format_valid_portal_check_required'
  | 'invalid_format'
  | 'live_lookup_unavailable';

export interface BusinessIdVerificationResult {
  status: BusinessIdVerificationStatus;
  documentType: 'NIB' | 'SIUP' | 'NPWP' | 'AHU' | 'UNKNOWN';
  normalizedId: string;
  formatValid: boolean;
  summary: string;
  matchedGovernmentSources: Array<{
    title: string;
    url: string;
    domain: string;
  }>;
  supportingSources?: Array<{
    title: string;
    url: string;
    domain: string;
  }>;
  officialPortals: Array<{
    id: string;
    agency: string;
    label: string;
    url: string;
    purpose: string;
  }>;
  portalStatus?: {
    ossReachable: boolean;
    ahuReachable: boolean;
  };
  verificationToken?: string;
  checkedAt: string;
}

export interface SecurityChallengePrompt {
  challengeId: string;
  question: string;
  hint: string;
  imageDataUrl: string;
  challengeType?: 'math_image' | 'code_image';
  issuedAt: string;
  expiresAt: string;
  challengeToken: string;
}

export interface WorkerBindingRecord {
  id: string;
  storeId: string;
  storeName: string;
  ownerUid: string;
  ownerEmail: string;
  inviteCode: string;
  workerUid?: string;
  workerEmail: string;
  workerDisplayName?: string;
  jobRole: string;
  status: 'pending_registration' | 'active' | 'revoked';
  autoLoginEnabled: boolean;
  firstSignInCompleted: boolean;
  createdAt: string;
  updatedAt: string;
  boundAt?: string;
  lastAutoLoginAt?: string;
}

export type BusinessPresenceMode =
  | 'physical'
  | 'online_digital'
  | 'physical_and_digital'
  | 'freelance_student';

export type StarterOccupationType =
  | 'student'
  | 'freelancer'
  | 'early_startup'
  | 'creator_hobbyist';

export interface StoreCreationRequest {
  id: string;
  requesterUid: string;
  requesterEmail: string;
  requesterPhone: string;
  requesterName: string;
  proposedStoreName: string;
  businessType: string;
  businessDescription: string;
  hasPhysicalStore: boolean;
  businessPresenceMode?: BusinessPresenceMode;
  storeLocation?: string;
  onlineStoreUrl?: string;
  businessRegistrationId?: string;
  requiresShipping: boolean;
  emailVerifiedAt: string;
  phoneVerifiedAt: string;
  captchaPassed: boolean;
  approvalToken: string;
  approvalUrl: string;
  status: 'pending_owner_approval' | 'approved' | 'rejected';
  provisionedStoreId?: string;
  reviewedByEmail?: string;
  reviewedAt?: string;
  reviewNote?: string;
  createdAt: string;
  securityTelemetryId: string;
  securityClassification: SubmissionActorClassification;
  securityIpAddress: string;
  securityRiskScore: number;
}

export interface UserAccountProfile {
  uid: string;
  email: string;
  contactEmail?: string;
  displayName: string;
  role: AccountRole;
  accountCategory?: AccountCategory;
  status: AccountStatus;
  authProvider: AccountAuthProvider;
  hasPassword?: boolean;
  assignedStoreIds: string[];
  whatsapp?: string;
  businessNote?: string;
  // Shared Personal & Legitimacy KYC
  dateOfBirth?: string;
  nationality?: string;
  // Business Owner KYC
  businessType?: string;
  businessDescription?: string;
  hasPhysicalStore?: boolean;
  businessPresenceMode?: BusinessPresenceMode;
  storeLocation?: string;
  operatingHoursNote?: string;
  onlineStoreUrl?: string;
  businessRegistrationId?: string;
  businessIdVerification?: {
    status: BusinessIdVerificationStatus;
    documentType: 'NIB' | 'SIUP' | 'NPWP' | 'AHU' | 'UNKNOWN';
    normalizedId: string;
    summary: string;
    matchedGovernmentSourceCount: number;
    checkedAt: string;
  };
  supplierProof?: string;
  fulfillmentPlan?: string;
  // Freelance / Startup / Student Starter KYC
  starterOccupation?: StarterOccupationType;
  starterProductCategory?: string;
  expectedBusinessModel?: string;
  productOrServiceOrigin?: string;
  primarySalesChannel?: string;
  guardianOrSupervisorContact?: string;
  // Worker KYC & Store Binding
  targetStoreId?: string;
  jobRole?: string;
  boundInviteCode?: string;
  employerOwnerUid?: string;
  employerOwnerName?: string;
  emailVerified?: boolean;
  phoneVerified?: boolean;
  firstSignInCompleted?: boolean;
  autoLoginEnabled?: boolean;
  // Security audit metadata
  lastSubmissionClassification?: SubmissionActorClassification;
  lastKnownIp?: string;
  knownDeviceFingerprints?: string[];
  // Temporary Explore Demo metadata
  isDemoAccount?: boolean;
  demoExpiresAt?: string;
  // Google Drive sync metadata
  driveAccountFileId?: string;
  driveArchiveFileName?: string;
  driveSyncStatus?: 'synced_drive' | 'saved_local_mirror';
  createdAt: string;
  updatedAt: string;
  lastLoginAt?: string;
}

export interface ExploreDemoCredentials {
  storeId: string;
  storeName: string;
  expiresAt: string;
  businessOwner: {
    email: string;
    password: string;
    displayName: string;
    account: UserAccountProfile;
    token: string;
  };
  storeStaff: {
    email: string;
    password: string;
    displayName: string;
    jobRole: string;
    account: UserAccountProfile;
    token: string;
  };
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


