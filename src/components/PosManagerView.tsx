import { useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CreditCard,
  ExternalLink,
  FileSpreadsheet,
  FolderPlus,
  ImagePlus,
  MapPin,
  Pencil,
  Plus,
  SlidersHorizontal,
  Trash2,
  Truck,
} from 'lucide-react';
import type {
  DeliveryZone,
  MarketplaceChannel,
  MerchantPaymentCertification,
  PaymentMethodConfig,
  ProductItem,
  StoreBot,
  UserAccountProfile,
} from '../types';
import {
  validateAndApplyProductInlineUpdate,
  type InlineProductDraft,
} from '../utils/csvInventory';
import {
  evaluateStoreLowStockAlerts,
  getEffectiveProductThreshold,
  getStoreLowStockThreshold,
} from '../utils/lowStockLogic';
import {
  formatDistrictLabel,
  INDONESIAN_DISTRICTS,
  type OngkirServiceQuote,
} from '../utils/ongkirLogic';
import {
  buildWhatsAppUrl,
  formatIDR,
  getActivePaymentMethods,
  getSortedPaymentMethods,
  reorderPaymentMethod,
  sanitizeSafeExternalUrl,
} from '../utils/posLogic';
import { CatalogProductRow } from './CatalogProductRow';
import { CekOngkirCalculator } from './CekOngkirCalculator';
import { CsvBulkUploadPanel } from './CsvBulkUploadPanel';
import { PaymentMethodConfigModal } from './PaymentMethodConfigModal';
import { PosQrGeneratorPanel } from './PosQrGeneratorPanel';
import { ProductImage } from './ProductImage';
import type { PosQrMode } from '../utils/posQrLogic';
import { canEditStorePaymentCertification } from '../utils/rbacLogic';

interface PosManagerViewProps {
  stores: StoreBot[];
  activeStore: StoreBot;
  currentAccount?: UserAccountProfile;
  sessionToken?: string | null;
  onSelectStore: (storeId: string) => void;
  onUpdateStore: (updated: StoreBot) => void;
  onMerchantCertificationSaved?: (
    storeId: string,
    certification: MerchantPaymentCertification
  ) => void;
}

type PosTab = 'catalog' | 'payments' | 'delivery' | 'channels' | 'qrcode';

export function PosManagerView({
  stores,
  activeStore,
  currentAccount,
  sessionToken,
  onSelectStore,
  onUpdateStore,
  onMerchantCertificationSaved,
}: PosManagerViewProps) {
  const [subTab, setSubTab] = useState<PosTab>('catalog');
  const [qrSeed, setQrSeed] = useState<{ mode: PosQrMode; productId: string | null }>({
    mode: 'quick_pay',
    productId: null,
  });

  // Category & product add form state
  const [newCategoryName, setNewCategoryName] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState(
    activeStore.categories[0]?.id ?? ''
  );
  const [prodName, setProdName] = useState('');
  const [prodPrice, setProdPrice] = useState('');
  const [prodStock, setProdStock] = useState('10');
  const [prodDesc, setProdDesc] = useState('');
  const [prodImageUrl, setProdImageUrl] = useState(
    '/src/assets/images/product_galaxy_a56_1795789155222.jpg'
  );
  const [imageAnalysisNote, setImageAnalysisNote] = useState('');
  const [catalogFeedback, setCatalogFeedback] = useState('');
  const [editingProductId, setEditingProductId] = useState<string | null>(null);
  const [rapidEditMode, setRapidEditMode] = useState(false);
  const [showCsvModal, setShowCsvModal] = useState(false);
  const [configPaymentMethodId, setConfigPaymentMethodId] = useState<string | null>(null);

  // Delivery zone form
  const [zoneLabel, setZoneLabel] = useState('');
  const [zoneRange, setZoneRange] = useState('');
  const [zoneFee, setZoneFee] = useState('');
  const [zoneEta, setZoneEta] = useState('');

  // Marketplace channel form
  const [channelName, setChannelName] = useState('');
  const [channelType, setChannelType] = useState<MarketplaceChannel['type']>('custom');
  const [channelValue, setChannelValue] = useState('');
  const [channelBadge, setChannelBadge] = useState('MK');
  const [channelColor, setChannelColor] = useState('#4F46E5');

  const currentCatId = activeStore.categories.some((c) => c.id === selectedCategoryId)
    ? selectedCategoryId
    : activeStore.categories[0]?.id ?? '';

  const sortedPayments = getSortedPaymentMethods(activeStore.paymentMethods);
  const activePayments = getActivePaymentMethods(activeStore.paymentMethods);
  const canCertifyMerchant = currentAccount
    ? canEditStorePaymentCertification(currentAccount, activeStore)
    : false;
  const modalTargetPayment: PaymentMethodConfig | undefined = configPaymentMethodId
    ? sortedPayments.find((m) => m.id === configPaymentMethodId) ?? sortedPayments[0]
    : undefined;

  const handleAddCategory = (e: FormEvent) => {
    e.preventDefault();
    if (!newCategoryName.trim()) return;
    const createdId = `cat-${Date.now()}`;
    onUpdateStore({
      ...activeStore,
      categories: [
        ...activeStore.categories,
        { id: createdId, name: newCategoryName.trim(), items: [] },
      ],
    });
    setSelectedCategoryId(createdId);
    setNewCategoryName('');
    setCatalogFeedback(`Category "${newCategoryName.trim()}" added.`);
  };

  const handleAddProduct = (e: FormEvent) => {
    e.preventDefault();
    const numericPrice = Number(prodPrice.replace(/[^0-9]/g, ''));
    if (!currentCatId || !prodName.trim() || !Number.isFinite(numericPrice) || numericPrice <= 0) {
      setCatalogFeedback('Enter a valid product name and positive IDR price.');
      return;
    }

    const newItem: ProductItem = {
      id: `prod-${Date.now()}`,
      name: prodName.trim(),
      price: numericPrice,
      description: prodDesc.trim() || 'Available via TSNChatbot Discord POS.',
      imageUrl: prodImageUrl,
      stock: Math.max(0, Number(prodStock) || 10),
      isDigitalOnly: !activeStore.requiresShipping,
    };

    onUpdateStore({
      ...activeStore,
      categories: activeStore.categories.map((cat) =>
        cat.id === currentCatId ? { ...cat, items: [...cat.items, newItem] } : cat
      ),
    });

    setProdName('');
    setProdPrice('');
    setProdDesc('');
    setImageAnalysisNote('');
    setCatalogFeedback(`Product "${newItem.name}" published to Discord catalog.`);
  };

  const handleDeleteProduct = (categoryId: string, productId: string) => {
    if (editingProductId === productId) {
      setEditingProductId(null);
    }
    onUpdateStore({
      ...activeStore,
      categories: activeStore.categories.map((cat) =>
        cat.id === categoryId
          ? { ...cat, items: cat.items.filter((item) => item.id !== productId) }
          : cat
      ),
    });
  };

  const handleSaveInlineProduct = (
    categoryId: string,
    productId: string,
    draft: InlineProductDraft
  ): { ok: true } | { ok: false; error: string } => {
    const result = validateAndApplyProductInlineUpdate(
      activeStore.categories,
      categoryId,
      productId,
      draft
    );
    if (!result.ok) {
      return { ok: false, error: result.error };
    }
    onUpdateStore({
      ...activeStore,
      categories: result.categories,
    });
    setEditingProductId(null);
    setCatalogFeedback(
      `Updated "${result.updatedItem.name}" (${formatIDR(result.updatedItem.price)}).`
    );
    return { ok: true };
  };

  const totalCatalogProducts = activeStore.categories.reduce(
    (sum, c) => sum + c.items.length,
    0
  );
  const storeLowStockThreshold = getStoreLowStockThreshold(activeStore);
  const storeLowStockAlerts = evaluateStoreLowStockAlerts(activeStore);

  const handleLowStockThresholdChange = (rawValue: string) => {
    const cleaned = rawValue.replace(/[^0-9]/g, '');
    const nextThreshold = cleaned === '' ? 0 : Math.min(9999, Number.parseInt(cleaned, 10));
    onUpdateStore({
      ...activeStore,
      lowStockThreshold: nextThreshold,
    });
  };

  const handleUploadProductImage = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result ?? '');
      if (!dataUrl) return;
      setProdImageUrl(dataUrl);
      setImageAnalysisNote('Product photo loaded locally for catalog preview.');
    };
    reader.readAsDataURL(file);
  };

  const handleTogglePayment = (methodId: string) => {
    onUpdateStore({
      ...activeStore,
      paymentMethods: activeStore.paymentMethods.map((m) =>
        m.id === methodId ? { ...m, enabled: !m.enabled } : m
      ),
    });
  };

  const handleMovePayment = (methodId: string, direction: 'up' | 'down') => {
    onUpdateStore({
      ...activeStore,
      paymentMethods: reorderPaymentMethod(activeStore.paymentMethods, methodId, direction),
    });
  };

  const handleAddDeliveryZone = (e: FormEvent) => {
    e.preventDefault();
    const numericFee = Number(zoneFee.replace(/[^0-9]/g, ''));
    if (!zoneLabel.trim() || !zoneRange.trim() || !Number.isFinite(numericFee)) return;

    const newZone: DeliveryZone = {
      id: `zone-${Date.now()}`,
      label: zoneLabel.trim(),
      distanceRange: zoneRange.trim(),
      fee: Math.max(0, numericFee),
      estimatedEta: zoneEta.trim() || '1–2 business days',
    };

    onUpdateStore({
      ...activeStore,
      deliveryZones: [...activeStore.deliveryZones, newZone],
    });
    setZoneLabel('');
    setZoneRange('');
    setZoneFee('');
    setZoneEta('');
  };

  const handleDeleteZone = (zoneId: string) => {
    onUpdateStore({
      ...activeStore,
      deliveryZones: activeStore.deliveryZones.filter((z) => z.id !== zoneId),
    });
  };

  const handleAddChannel = (e: FormEvent) => {
    e.preventDefault();
    if (!channelName.trim() || !channelValue.trim()) return;
    const newCh: MarketplaceChannel = {
      id: `ch-${Date.now()}`,
      name: channelName.trim(),
      type: channelType,
      value: channelValue.trim(),
      logoBadge: (channelBadge.trim() || channelName.trim().slice(0, 2)).toUpperCase().slice(0, 3),
      accentHex: channelColor,
    };
    onUpdateStore({
      ...activeStore,
      channels: [...activeStore.channels, newCh],
    });
    setChannelName('');
    setChannelValue('');
  };

  const handleRemoveChannel = (channelId: string) => {
    onUpdateStore({
      ...activeStore,
      channels: activeStore.channels.filter((c) => c.id !== channelId),
    });
  };

  return (
    <div className="space-y-6">
      {/* Header & Store Selector */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900">
            Store Retail POS &amp; Catalog
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Configure categorized products, Play Store-style payment priorities, optional delivery zones, and embedded marketplace links for each bot.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <label htmlFor="pos-store-select" className="text-xs font-medium text-slate-600 whitespace-nowrap">
            Active Store:
          </label>
          <select
            id="pos-store-select"
            value={activeStore.id}
            onChange={(e) => {
              setEditingProductId(null);
              setCatalogFeedback('');
              onSelectStore(e.target.value);
            }}
            className="px-3 py-2 text-sm font-medium bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500"
          >
            {stores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.id} — {s.storeName}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Store Identity Quick Editor */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 md:grid-cols-3 gap-4">
        <div>
          <label htmlFor="store-hours-input" className="block text-xs font-medium text-slate-600 mb-1">
            Operating Hours (Bot FAQ Answer)
          </label>
          <input
            id="store-hours-input"
            type="text"
            value={activeStore.operatingHours}
            onChange={(e) =>
              onUpdateStore({ ...activeStore, operatingHours: e.target.value })
            }
            className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
          />
        </div>
        <div className="md:col-span-2">
          <label htmlFor="store-greeting-input" className="block text-xs font-medium text-slate-600 mb-1">
            Bot Welcome Greeting
          </label>
          <input
            id="store-greeting-input"
            type="text"
            value={activeStore.greetingMessage}
            onChange={(e) =>
              onUpdateStore({ ...activeStore, greetingMessage: e.target.value })
            }
            className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
          />
        </div>
      </section>

      {/* Sub-navigation Segmented Tabs */}
      <div
        role="tablist"
        aria-label="POS configuration sections"
        className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg w-fit"
      >
        {(
          [
            { id: 'catalog', label: 'Catalog & Products' },
            { id: 'payments', label: 'Payment Methods (Play Store Style)' },
            { id: 'delivery', label: 'Location & Delivery Fees' },
            { id: 'channels', label: 'WhatsApp & Marketplaces' },
            { id: 'qrcode', label: 'QR Code Generator' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            role="tab"
            type="button"
            aria-selected={subTab === tab.id}
            onClick={() => setSubTab(tab.id)}
            className={`px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === tab.id
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* TAB 1: CATALOG & PRODUCTS */}
      {subTab === 'catalog' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Left: Categorized Product Listing + Inline Edit / CSV Bulk Upload / Low-Stock Threshold */}
          <div className="xl:col-span-7 space-y-5">
            <div className="bg-white border border-slate-200 rounded-xl px-5 py-4 space-y-3.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-slate-900">
                    Product Inventory ({activeStore.storeName})
                  </p>
                  <p className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                    {totalCatalogProducts} products · {activeStore.categories.length} categories
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    aria-pressed={rapidEditMode}
                    onClick={() => {
                      setRapidEditMode((prev) => !prev);
                      setEditingProductId(null);
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      rapidEditMode
                        ? 'bg-indigo-600 text-white border-indigo-600 hover:bg-indigo-700'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                    {rapidEditMode ? 'Exit Inline Edit' : 'Inline Edit Mode'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowCsvModal(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
                    Bulk Import CSV
                  </button>
                </div>
              </div>

              {/* Low-Stock Alert Threshold Control */}
              <div className="pt-3 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs text-slate-600">
                  <AlertTriangle
                    className={`w-3.5 h-3.5 shrink-0 ${
                      storeLowStockAlerts.length > 0 ? 'text-amber-600' : 'text-slate-400'
                    }`}
                    aria-hidden="true"
                  />
                  <span>
                    Auto-trigger low-stock alerts to <strong>Main Station</strong> when stock drops below:
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <label
                    htmlFor="low-stock-threshold-input"
                    className="sr-only"
                  >
                    Low-stock alert threshold for {activeStore.storeName}
                  </label>
                  <input
                    id="low-stock-threshold-input"
                    type="number"
                    min="0"
                    max="9999"
                    value={storeLowStockThreshold}
                    onChange={(e) => handleLowStockThresholdChange(e.target.value)}
                    className="w-20 px-2.5 py-1.5 text-xs font-mono tabular-nums text-right bg-white border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:border-indigo-500"
                  />
                  <span className="text-xs text-slate-500 whitespace-nowrap">units</span>
                </div>
              </div>
            </div>

            {storeLowStockAlerts.length > 0 && (
              <section
                aria-label="Active low-stock alerts for this store"
                data-testid="pos-low-stock-panel"
                className="bg-amber-50/70 border border-amber-200 rounded-xl px-5 py-3.5 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-amber-900 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" aria-hidden="true" />
                    <span>
                      {storeLowStockAlerts.length}{' '}
                      {storeLowStockAlerts.length === 1 ? 'product' : 'products'} below threshold (
                      {storeLowStockThreshold} units) — synced to Main Station
                    </span>
                  </p>
                </div>
                <div className="divide-y divide-amber-200/70">
                  {storeLowStockAlerts.map((alert) => (
                    <div
                      key={alert.id}
                      className="py-2 first:pt-0 last:pb-0 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <span className="font-medium text-slate-900">{alert.productName}</span>
                        <span className="text-slate-500 ml-2 font-mono tabular-nums">
                          {alert.currentStock <= 0
                            ? '0 left (Out of Stock)'
                            : `${alert.currentStock} left · min ${alert.threshold}`}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setRapidEditMode(false);
                          setEditingProductId(alert.productId);
                        }}
                        className="text-xs font-medium text-amber-900 hover:text-indigo-700 underline whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Restock Inline
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {catalogFeedback && (
              <div
                role="status"
                className="flex items-center justify-between gap-3 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-2.5"
              >
                <span>{catalogFeedback}</span>
                <button
                  type="button"
                  onClick={() => setCatalogFeedback('')}
                  className="text-emerald-700 hover:text-emerald-900 underline cursor-pointer shrink-0"
                >
                  Dismiss
                </button>
              </div>
            )}

            {activeStore.categories.map((category) => (
              <section
                key={category.id}
                className="bg-white border border-slate-200 rounded-xl overflow-hidden"
              >
                <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50/70">
                  <h2 className="text-sm font-semibold text-slate-900">{category.name}</h2>
                  <span className="text-xs font-mono tabular-nums text-slate-500">
                    {category.items.length} items
                  </span>
                </div>

                {category.items.length === 0 ? (
                  <p className="p-5 text-xs text-slate-500">
                    No products in this category yet. Use the form on the right or Bulk Import CSV to add items.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-200">
                    {category.items.map((item) => (
                      <CatalogProductRow
                        key={item.id}
                        item={item}
                        storeRequiresShipping={activeStore.requiresShipping}
                        lowStockThreshold={getEffectiveProductThreshold(item, activeStore)}
                        isEditing={editingProductId === item.id}
                        rapidEditMode={rapidEditMode}
                        onStartEdit={() => setEditingProductId(item.id)}
                        onCancelEdit={() => setEditingProductId(null)}
                        onSaveEdit={(draft) =>
                          handleSaveInlineProduct(category.id, item.id, draft)
                        }
                        onDelete={() => handleDeleteProduct(category.id, item.id)}
                        onGenerateQr={() => {
                          setQrSeed({ mode: 'product_link', productId: item.id });
                          setSubTab('qrcode');
                        }}
                      />
                    ))}
                  </div>
                )}
              </section>
            ))}
          </div>

          {/* Right: Add Category + Add Product Forms */}
          <div className="xl:col-span-5 space-y-6">
            <section className="bg-white border border-slate-200 rounded-xl p-5">
              <h2 className="text-sm font-semibold text-slate-900 mb-3 flex items-center gap-2">
                <FolderPlus className="w-4 h-4 text-indigo-600" aria-hidden="true" />
                Add Product Category
              </h2>
              <form onSubmit={handleAddCategory} className="flex gap-2">
                <input
                  type="text"
                  value={newCategoryName}
                  onChange={(e) => setNewCategoryName(e.target.value)}
                  placeholder="e.g., Tablets, Game Vouchers..."
                  aria-label="New category name"
                  className="flex-1 px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                />
                <button
                  type="submit"
                  className="px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Add Category
                </button>
              </form>
            </section>

            <section className="bg-white border border-slate-200 rounded-xl p-5">
              <h2 className="text-sm font-semibold text-slate-900 mb-1">
                Add Product to Catalog
              </h2>
              <p className="text-xs text-slate-500 mb-4">
                Every item immediately becomes selectable by tap, item number, or dropdown inside Discord.
              </p>

              <form onSubmit={handleAddProduct} className="space-y-3.5">
                <div>
                  <label htmlFor="prod-cat" className="block text-xs font-medium text-slate-700 mb-1">
                    Category
                  </label>
                  <select
                    id="prod-cat"
                    value={currentCatId}
                    onChange={(e) => setSelectedCategoryId(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                  >
                    {activeStore.categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="prod-name" className="block text-xs font-medium text-slate-700 mb-1">
                    Product Name
                  </label>
                  <input
                    id="prod-name"
                    type="text"
                    required
                    value={prodName}
                    onChange={(e) => setProdName(e.target.value)}
                    placeholder="e.g., Samsung Galaxy Tab S10+"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="prod-price" className="block text-xs font-medium text-slate-700 mb-1">
                      Price (IDR)
                    </label>
                    <input
                      id="prod-price"
                      type="number"
                      min="100"
                      required
                      value={prodPrice}
                      onChange={(e) => setProdPrice(e.target.value)}
                      placeholder="350000"
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                  <div>
                    <label htmlFor="prod-stock" className="block text-xs font-medium text-slate-700 mb-1">
                      Stock Qty
                    </label>
                    <input
                      id="prod-stock"
                      type="number"
                      min="0"
                      value={prodStock}
                      onChange={(e) => setProdStock(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Product Image
                  </label>
                  <div className="flex items-center gap-3">
                    <ProductImage
                      src={prodImageUrl}
                      alt="Product preview"
                      className="w-16 h-12 rounded-md object-cover border border-slate-200 shrink-0"
                    />
                    <label className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg cursor-pointer transition-colors">
                      <ImagePlus className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Upload Product Photo</span>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handleUploadProductImage}
                        className="sr-only"
                      />
                    </label>
                  </div>
                  {imageAnalysisNote && (
                    <p className="mt-1.5 text-xs text-slate-600">{imageAnalysisNote}</p>
                  )}
                </div>

                <div>
                  <label htmlFor="prod-desc" className="block text-xs font-medium text-slate-700 mb-1">
                    Product Description
                  </label>
                  <textarea
                    id="prod-desc"
                    rows={3}
                    value={prodDesc}
                    onChange={(e) => setProdDesc(e.target.value)}
                    placeholder="Key features, warranty, or instant fulfillment notes..."
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <button
                  type="submit"
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors cursor-pointer"
                >
                  <Plus className="w-4 h-4" aria-hidden="true" />
                  Save Product to Store POS
                </button>
              </form>
            </section>
          </div>
        </div>
      )}

      {/* TAB 2: PLAY STORE-STYLE PAYMENT METHOD REORDERER */}
      {subTab === 'payments' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Optional Payment Methods &amp; Manual Priority Order
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Enable only the methods {activeStore.storeName} accepts (e.g., QRIS, BCA, DANA) and certify banking credentials against KlikBCA Bisnis / ASPI standards.
                </p>
                <p className="text-[11px] font-mono mt-1.5 text-slate-600">
                  Merchant Status:{' '}
                  {activeStore.merchantPaymentCertification?.certifiedAt ? (
                    <span className="text-emerald-700 font-semibold">
                      Certified · {activeStore.merchantPaymentCertification.acquirerName} ·{' '}
                      {activeStore.merchantPaymentCertification.merchantName} (**
                      {activeStore.merchantPaymentCertification.settlementAccountLast4})
                    </span>
                  ) : (
                    <span className="text-amber-700 font-semibold">
                      Not Certified Yet — Configure KlikBCA Bisnis or QRIS Checklist
                    </span>
                  )}
                </p>
              </div>
              <button
                type="button"
                data-testid="open-payment-config-modal-btn"
                onClick={() =>
                  setConfigPaymentMethodId(
                    activePayments[0]?.id ?? sortedPayments[0]?.id ?? 'qris'
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                Configure Payment Method &amp; Checklist
              </button>
            </div>
            <div className="divide-y divide-slate-200">
              {sortedPayments.map((method, idx) => (
                <div
                  key={method.id}
                  className={`px-6 py-3.5 flex items-center justify-between gap-4 ${
                    method.enabled ? 'bg-white' : 'bg-slate-50/60 opacity-75'
                  }`}
                >
                  <label className="flex items-start gap-3 cursor-pointer flex-1 min-w-0">
                    <input
                      type="checkbox"
                      checked={method.enabled}
                      onChange={() => handleTogglePayment(method.id)}
                      className="mt-1 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900">{method.label}</p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {method.accountHint} · {method.subtitle}
                      </p>
                    </div>
                  </label>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      data-testid={`configure-payment-${method.id}`}
                      onClick={() => setConfigPaymentMethodId(method.id)}
                      className="px-2.5 py-1 text-[11px] font-medium text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-md whitespace-nowrap cursor-pointer"
                    >
                      Configure
                    </button>
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => handleMovePayment(method.id, 'up')}
                      aria-label={`Move ${method.label} up`}
                      className="p-1.5 text-slate-600 hover:text-slate-900 border border-slate-200 rounded-md hover:bg-slate-100 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === sortedPayments.length - 1}
                      onClick={() => handleMovePayment(method.id, 'down')}
                      aria-label={`Move ${method.label} down`}
                      className="p-1.5 text-slate-600 hover:text-slate-900 border border-slate-200 rounded-md hover:bg-slate-100 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Live Play Store Checkout Sheet Preview */}
          <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6">
            <div className="flex items-center gap-2 mb-1">
              <CreditCard className="w-4 h-4 text-indigo-600" aria-hidden="true" />
              <h2 className="text-base font-semibold text-slate-900">
                Play Store Checkout Sheet Preview
              </h2>
            </div>
            <p className="text-xs text-slate-500 mb-5">
              Exact sheet shown to Discord customers — only {activePayments.length} enabled methods appear, in your arranged order.
            </p>

            <div className="border border-slate-200 rounded-xl overflow-hidden bg-slate-50">
              <div className="px-4 py-3 bg-white border-b border-slate-200 flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-900">
                  TSN Pay · {activeStore.storeName}
                </span>
                <span className="text-xs font-mono text-slate-500">
                  {activePayments.length} active
                </span>
              </div>
              {activePayments.length === 0 ? (
                <p className="p-5 text-xs text-amber-700">
                  Enable at least one payment method on the left so customers can complete orders.
                </p>
              ) : (
                <ol className="divide-y divide-slate-200 bg-white">
                  {activePayments.map((m, idx) => (
                    <li key={m.id} className="px-4 py-3 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="w-7 h-7 rounded-md bg-slate-100 border border-slate-200 flex items-center justify-center text-xs font-mono font-semibold text-slate-700 shrink-0">
                          {idx + 1}
                        </span>
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-900 truncate">{m.label}</p>
                          <p className="text-xs text-slate-500 truncate">{m.subtitle}</p>
                        </div>
                      </div>
                      <span className="text-xs font-mono text-indigo-600 shrink-0">
                        {idx === 0 ? 'Default' : 'Optional'}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </section>
        </div>
      )}

      {/* TAB 3: OPTIONAL LOCATION & DELIVERY FEE ZONES */}
      {subTab === 'delivery' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <section className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div className="flex items-center gap-2">
              <MapPin className="w-4 h-4 text-indigo-600" aria-hidden="true" />
              <h2 className="text-base font-semibold text-slate-900">
                Store Location &amp; Shipping Requirement
              </h2>
            </div>

            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={activeStore.storeLocationEnabled}
                onChange={(e) =>
                  onUpdateStore({ ...activeStore, storeLocationEnabled: e.target.checked })
                }
                className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              <div>
                <p className="text-sm font-medium text-slate-900">
                  Show Physical Store Location (Optional)
                </p>
                <p className="text-xs text-slate-500">
                  Display pickup/storefront address inside bot responses and invoices.
                </p>
              </div>
            </label>

            {activeStore.storeLocationEnabled && (
              <div>
                <label htmlFor="store-address-input" className="block text-xs font-medium text-slate-700 mb-1">
                  Storefront Address
                </label>
                <input
                  id="store-address-input"
                  type="text"
                  value={activeStore.storeLocation}
                  onChange={(e) =>
                    onUpdateStore({ ...activeStore, storeLocation: e.target.value })
                  }
                  placeholder="Enter full storefront address..."
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                />
              </div>
            )}

            <hr className="border-slate-200" />

            <div>
              <label htmlFor="store-origin-district" className="block text-xs font-medium text-slate-700 mb-1">
                Origin Kecamatan (Used for Multi-Courier Cek Ongkir)
              </label>
              <select
                id="store-origin-district"
                value={activeStore.originDistrictId ?? 'jkt-sawah-besar'}
                onChange={(e) =>
                  onUpdateStore({ ...activeStore, originDistrictId: e.target.value })
                }
                className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
              >
                {INDONESIAN_DISTRICTS.map((d) => (
                  <option key={d.id} value={d.id}>
                    {formatDistrictLabel(d)}
                  </option>
                ))}
              </select>
            </div>

            <hr className="border-slate-200" />

            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={activeStore.requiresShipping}
                onChange={(e) =>
                  onUpdateStore({ ...activeStore, requiresShipping: e.target.checked })
                }
                className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              <div>
                <p className="text-sm font-medium text-slate-900">
                  Require Customer Shipping Address &amp; Delivery Fee
                </p>
                <p className="text-xs text-slate-500">
                  Disable for digital goods (PLN tokens, pulsa) or game account boosting — checkout automatically hides shipping address &amp; fee.
                </p>
              </div>
            </label>
          </section>

          <section className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div className="flex items-center gap-2">
              <Truck className="w-4 h-4 text-indigo-600" aria-hidden="true" />
              <h2 className="text-base font-semibold text-slate-900">
                Range-Based Delivery Fee Tiers
              </h2>
            </div>

            {!activeStore.requiresShipping ? (
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-600">
                Physical shipping is currently disabled for <strong>{activeStore.storeName}</strong>. Customers checkout with Rp 0 delivery fee and no address prompt.
              </div>
            ) : (
              <>
                <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg overflow-hidden">
                  {activeStore.deliveryZones.map((zone) => (
                    <div key={zone.id} className="p-3.5 flex items-center justify-between gap-3 bg-white">
                      <div>
                        <p className="text-sm font-medium text-slate-900">{zone.label}</p>
                        <p className="text-xs text-slate-500">
                          {zone.distanceRange} · ETA: {zone.estimatedEta}
                        </p>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <span className="text-sm font-mono font-semibold text-slate-900 tabular-nums">
                          {formatIDR(zone.fee)}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleDeleteZone(zone.id)}
                          aria-label={`Delete zone ${zone.label}`}
                          className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                <form onSubmit={handleAddDeliveryZone} className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                  <input
                    type="text"
                    required
                    value={zoneLabel}
                    onChange={(e) => setZoneLabel(e.target.value)}
                    placeholder="Zone label (e.g., Inter-Island)"
                    aria-label="Delivery zone label"
                    className="px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                  />
                  <input
                    type="text"
                    required
                    value={zoneRange}
                    onChange={(e) => setZoneRange(e.target.value)}
                    placeholder="Distance range (e.g., 25-60 km)"
                    aria-label="Delivery distance range"
                    className="px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                  />
                  <input
                    type="number"
                    min="0"
                    required
                    value={zoneFee}
                    onChange={(e) => setZoneFee(e.target.value)}
                    placeholder="Delivery fee (IDR)"
                    aria-label="Delivery fee IDR"
                    className="px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                  />
                  <input
                    type="text"
                    value={zoneEta}
                    onChange={(e) => setZoneEta(e.target.value)}
                    placeholder="ETA (e.g., 1-2 days)"
                    aria-label="Estimated delivery time"
                    className="px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                  />
                  <button
                    type="submit"
                    className="sm:col-span-2 px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
                  >
                    Add Distance Fee Zone
                  </button>
                </form>
              </>
            )}
          </section>

          {activeStore.requiresShipping && (
            <div className="lg:col-span-12">
              <CekOngkirCalculator
                defaultOriginDistrictId={activeStore.originDistrictId ?? 'jkt-sawah-besar'}
                actionButtonLabel="Add as Delivery Zone"
                onSelectQuoteForStore={(quote: OngkirServiceQuote, routeLabel: string) => {
                  const newZone: DeliveryZone = {
                    id: `zone-${quote.id}-${Date.now()}`,
                    label: `${quote.serviceName} (${quote.chargeableWeightKg} kg)`,
                    distanceRange: routeLabel,
                    fee: quote.totalFeeIDR,
                    estimatedEta: quote.estimatedEtaLabel,
                  };
                  onUpdateStore({
                    ...activeStore,
                    deliveryZones: [...activeStore.deliveryZones, newZone],
                  });
                }}
              />
            </div>
          )}
        </div>
      )}

      {/* TAB 4: EMBEDDED WHATSAPP & OFFICIAL MARKETPLACES */}
      {subTab === 'channels' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200">
              <h2 className="text-base font-semibold text-slate-900">
                Embedded Store Channels &amp; Official Marketplaces
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Embedded automatically inside Discord bot replies and transaction dispute escalations.
              </p>
            </div>
            <div className="divide-y divide-slate-200">
              {activeStore.channels.map((ch) => {
                const safeHref =
                  ch.type === 'whatsapp'
                    ? buildWhatsAppUrl(ch.value)
                    : sanitizeSafeExternalUrl(ch.value);

                return (
                  <div key={ch.id} className="px-6 py-4 flex items-center justify-between gap-4">
                    <div className="flex items-center gap-3.5 min-w-0">
                      <span
                        className="w-9 h-9 rounded-lg flex items-center justify-center text-xs font-bold text-white shrink-0 font-mono"
                        style={{ backgroundColor: ch.accentHex }}
                      >
                        {ch.logoBadge}
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 truncate">{ch.name}</p>
                        <p className="text-xs text-slate-500 font-mono truncate">{ch.value}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {safeHref && (
                        <a
                          href={safeHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap"
                        >
                          Open
                          <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => handleRemoveChannel(ch.id)}
                        aria-label={`Remove ${ch.name}`}
                        className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6">
            <h2 className="text-base font-semibold text-slate-900 mb-1">
              Add WhatsApp or Custom Marketplace
            </h2>
            <p className="text-xs text-slate-500 mb-4">
              Include Tokopedia, Shopee, Blibli, TikTok Shop, or your own brand store with custom logo initials.
            </p>
            <form onSubmit={handleAddChannel} className="space-y-3.5">
              <div>
                <label htmlFor="ch-type" className="block text-xs font-medium text-slate-700 mb-1">
                  Platform Type
                </label>
                <select
                  id="ch-type"
                  value={channelType}
                  onChange={(e) => {
                    const val = e.target.value as MarketplaceChannel['type'];
                    setChannelType(val);
                    if (val === 'whatsapp') {
                      setChannelBadge('WA');
                      setChannelColor('#16A34A');
                    } else if (val === 'tokopedia') {
                      setChannelBadge('TP');
                      setChannelColor('#059669');
                    } else if (val === 'shopee') {
                      setChannelBadge('SP');
                      setChannelColor('#EA580C');
                    } else if (val === 'instagram') {
                      setChannelBadge('IG');
                      setChannelColor('#DB2777');
                    }
                  }}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                >
                  <option value="whatsapp">WhatsApp Number</option>
                  <option value="tokopedia">Tokopedia Store</option>
                  <option value="shopee">Shopee Store</option>
                  <option value="instagram">Instagram</option>
                  <option value="website">Official Website</option>
                  <option value="custom">Custom Marketplace</option>
                </select>
              </div>
              <div>
                <label htmlFor="ch-name" className="block text-xs font-medium text-slate-700 mb-1">
                  Display Label
                </label>
                <input
                  id="ch-name"
                  type="text"
                  required
                  value={channelName}
                  onChange={(e) => setChannelName(e.target.value)}
                  placeholder="e.g., Blibli Official Store"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div>
                <label htmlFor="ch-val" className="block text-xs font-medium text-slate-700 mb-1">
                  {channelType === 'whatsapp' ? 'WhatsApp Phone Number' : 'Official HTTPS URL'}
                </label>
                <input
                  id="ch-val"
                  type="text"
                  required
                  value={channelValue}
                  onChange={(e) => setChannelValue(e.target.value)}
                  placeholder={
                    channelType === 'whatsapp'
                      ? '6281234567890'
                      : 'https://www.blibli.com/merchant/your-store'
                  }
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="ch-badge" className="block text-xs font-medium text-slate-700 mb-1">
                    Logo Letters (2-3 chars)
                  </label>
                  <input
                    id="ch-badge"
                    type="text"
                    maxLength={3}
                    value={channelBadge}
                    onChange={(e) => setChannelBadge(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono uppercase border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label htmlFor="ch-color" className="block text-xs font-medium text-slate-700 mb-1">
                    Logo Accent Color
                  </label>
                  <input
                    id="ch-color"
                    type="color"
                    value={channelColor}
                    onChange={(e) => setChannelColor(e.target.value)}
                    className="w-full h-[38px] p-1 border border-slate-200 rounded-lg cursor-pointer"
                  />
                </div>
              </div>
              <button
                type="submit"
                className="w-full px-4 py-2.5 text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer"
              >
                Add Embedded Channel
              </button>
            </form>
          </section>
        </div>
      )}

      {/* TAB 5: QUICK-PAY & PRODUCT-LINK QR CODE GENERATOR */}
      {subTab === 'qrcode' && (
        <PosQrGeneratorPanel
          activeStore={activeStore}
          currentAccount={currentAccount}
          sessionToken={sessionToken}
          initialMode={qrSeed.mode}
          initialProductId={qrSeed.productId}
          onMerchantCertificationSaved={onMerchantCertificationSaved}
        />
      )}

      {showCsvModal && (
        <CsvBulkUploadPanel
          activeStore={activeStore}
          onImportComplete={(updatedStore, summaryMessage) => {
            onUpdateStore(updatedStore);
            setCatalogFeedback(summaryMessage);
            setShowCsvModal(false);
          }}
          onClose={() => setShowCsvModal(false)}
        />
      )}

      {modalTargetPayment && (
        <PaymentMethodConfigModal
          activeStore={activeStore}
          targetMethod={modalTargetPayment}
          canCertify={canCertifyMerchant}
          sessionToken={sessionToken}
          onUpdateStore={onUpdateStore}
          onMerchantCertificationSaved={onMerchantCertificationSaved}
          onClose={() => setConfigPaymentMethodId(null)}
        />
      )}
    </div>
  );
}
