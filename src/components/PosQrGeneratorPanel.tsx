import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  Check,
  Copy,
  CreditCard,
  Download,
  Image as ImageIcon,
  Link2,
  QrCode,
} from 'lucide-react';
import type { StoreBot } from '../types';
import { formatIDR, getActivePaymentMethods, getSortedPaymentMethods } from '../utils/posLogic';
import {
  buildProductLinkQrPayload,
  buildQrDownloadFilename,
  buildQuickPayQrPayload,
  flattenStoreProducts,
  type PosQrMode,
  type ProductLinkDestination,
  type QuickPayFormat,
} from '../utils/posQrLogic';

interface PosQrGeneratorPanelProps {
  activeStore: StoreBot;
  initialMode?: PosQrMode;
  initialProductId?: string | null;
}

type QrErrorCorrection = 'M' | 'Q' | 'H';

const QR_INK_OPTIONS = [
  { id: 'slate', label: 'Executive Slate', hex: '#0F172A' },
  { id: 'indigo', label: 'Deep Indigo', hex: '#312E81' },
  { id: 'emerald', label: 'Forest Emerald', hex: '#065F46' },
] as const;

function triggerDataUrlDownload(dataUrl: string, filename: string): void {
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export function PosQrGeneratorPanel({
  activeStore,
  initialMode = 'quick_pay',
  initialProductId = null,
}: PosQrGeneratorPanelProps) {
  const allProducts = useMemo(() => flattenStoreProducts(activeStore), [activeStore]);
  const enabledPayments = useMemo(
    () => getActivePaymentMethods(activeStore.paymentMethods),
    [activeStore.paymentMethods]
  );
  const allPayments = useMemo(
    () => getSortedPaymentMethods(activeStore.paymentMethods),
    [activeStore.paymentMethods]
  );
  const availablePayments = enabledPayments.length > 0 ? enabledPayments : allPayments;
  const webChannels = useMemo(
    () => activeStore.channels.filter((c) => c.type !== 'whatsapp'),
    [activeStore.channels]
  );
  const hasWhatsApp = activeStore.channels.some((c) => c.type === 'whatsapp');

  const [mode, setMode] = useState<PosQrMode>(initialMode);
  const [selectedProductId, setSelectedProductId] = useState<string>(
    initialProductId ?? allProducts[0]?.item.id ?? ''
  );

  // Quick-Pay state
  const [selectedPaymentId, setSelectedPaymentId] = useState<string>(
    availablePayments[0]?.id ?? ''
  );
  const [quickPayProductId, setQuickPayProductId] = useState<string>(
    initialProductId ?? ''
  );
  const [amountInput, setAmountInput] = useState<string>(() => {
    const matched = allProducts.find((p) => p.item.id === initialProductId)?.item;
    return String(matched?.price ?? allProducts[0]?.item.price ?? 150000);
  });
  const [referenceCode, setReferenceCode] = useState<string>(
    `INV-${activeStore.id.toUpperCase()}-001`
  );
  const [customerNote, setCustomerNote] = useState<string>('');
  const [quickPayFormat, setQuickPayFormat] = useState<QuickPayFormat>('pos_payload');

  // Product-Link state
  const [linkDestination, setLinkDestination] = useState<ProductLinkDestination>(
    hasWhatsApp ? 'whatsapp_order' : webChannels.length > 0 ? 'marketplace' : 'custom_url'
  );
  const [selectedChannelId, setSelectedChannelId] = useState<string>(
    webChannels[0]?.id ?? ''
  );
  const [customUrl, setCustomUrl] = useState<string>('https://');

  // Visual QR options
  const [errorCorrection, setErrorCorrection] = useState<QrErrorCorrection>('Q');
  const [inkHex, setInkHex] = useState<string>(QR_INK_OPTIONS[0].hex);

  // Rendered QR output state
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [qrRenderError, setQrRenderError] = useState<string>('');
  const [copiedPayload, setCopiedPayload] = useState(false);
  const [downloadFeedback, setDownloadFeedback] = useState<string>('');

  // Sync when triggered from a specific product row
  useEffect(() => {
    if (initialProductId) {
      setSelectedProductId(initialProductId);
      setQuickPayProductId(initialProductId);
      const found = allProducts.find((p) => p.item.id === initialProductId)?.item;
      if (found) {
        setAmountInput(String(found.price));
      }
      setMode(initialMode);
    }
  }, [initialProductId, initialMode, allProducts]);

  // Reset store-bound selections when activeStore switches
  useEffect(() => {
    if (!allProducts.some((p) => p.item.id === selectedProductId)) {
      setSelectedProductId(allProducts[0]?.item.id ?? '');
    }
    if (!availablePayments.some((m) => m.id === selectedPaymentId)) {
      setSelectedPaymentId(availablePayments[0]?.id ?? '');
    }
    if (webChannels.length > 0 && !webChannels.some((c) => c.id === selectedChannelId)) {
      setSelectedChannelId(webChannels[0].id);
    }
    setReferenceCode(`INV-${activeStore.id.toUpperCase()}-001`);
    setDownloadFeedback('');
  }, [activeStore.id, allProducts, availablePayments, webChannels, selectedProductId, selectedPaymentId, selectedChannelId]);

  const effectivePayment =
    availablePayments.find((m) => m.id === selectedPaymentId) ?? availablePayments[0];
  const linkedQuickPayProduct =
    allProducts.find((p) => p.item.id === quickPayProductId)?.item ?? null;
  const activeCatalogProduct =
    allProducts.find((p) => p.item.id === selectedProductId)?.item ??
    allProducts[0]?.item ??
    null;

  const descriptor = useMemo(() => {
    if (mode === 'quick_pay') {
      const parsedAmount = Number(amountInput.replace(/[^0-9]/g, ''));
      return buildQuickPayQrPayload({
        store: activeStore,
        paymentMethod: effectivePayment,
        amountIDR: parsedAmount,
        referenceCode,
        customerNote,
        linkedProduct: linkedQuickPayProduct,
        format: quickPayFormat,
      });
    }
    return buildProductLinkQrPayload({
      store: activeStore,
      product: activeCatalogProduct,
      destination: linkDestination,
      customUrl,
      selectedChannelId,
    });
  }, [
    mode,
    activeStore,
    effectivePayment,
    amountInput,
    referenceCode,
    customerNote,
    linkedQuickPayProduct,
    quickPayFormat,
    activeCatalogProduct,
    linkDestination,
    customUrl,
    selectedChannelId,
  ]);

  // Generate crisp high-DPI PNG data URL whenever payload/styling changes
  useEffect(() => {
    let cancelled = false;
    if (!descriptor.ok) {
      setQrDataUrl('');
      setQrRenderError('');
      return;
    }

    QRCode.toDataURL(descriptor.payload, {
      width: 600,
      margin: 2,
      errorCorrectionLevel: errorCorrection,
      color: {
        dark: inkHex,
        light: '#FFFFFF',
      },
    })
      .then((url) => {
        if (!cancelled) {
          setQrDataUrl(url);
          setQrRenderError('');
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setQrDataUrl('');
          setQrRenderError(
            err instanceof Error ? err.message : 'Unable to encode QR code image.'
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [descriptor, errorCorrection, inkHex]);

  const handleDownloadPureQr = () => {
    if (!descriptor.ok || !qrDataUrl) return;
    const filename = buildQrDownloadFilename(
      activeStore.id,
      descriptor.mode,
      descriptor.downloadBaseName,
      'qr'
    );
    triggerDataUrlDownload(qrDataUrl, filename);
    setDownloadFeedback(`Downloaded QR image: ${filename}`);
  };

  const handleDownloadCounterCard = async () => {
    if (!descriptor.ok || !qrDataUrl) return;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 720;
      canvas.height = 920;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        handleDownloadPureQr();
        return;
      }

      // Clean Swiss white card canvas with hairline border
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      // Top indigo bar
      ctx.fillStyle = '#4F46E5';
      ctx.fillRect(0, 0, canvas.width, 16);

      // Border frame
      ctx.strokeStyle = '#E2E8F0';
      ctx.lineWidth = 2;
      ctx.strokeRect(20, 32, canvas.width - 40, canvas.height - 52);

      // Store & mode header
      ctx.fillStyle = '#64748B';
      ctx.font = '600 18px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(
        `${activeStore.storeName.toUpperCase()}  ·  ${
          descriptor.mode === 'quick_pay' ? 'QUICK-PAY QR' : 'PRODUCT LINK QR'
        }`,
        canvas.width / 2,
        82
      );

      // Main title
      ctx.fillStyle = '#0F172A';
      ctx.font = '700 28px sans-serif';
      const titleText =
        descriptor.title.length > 34
          ? `${descriptor.title.slice(0, 31)}...`
          : descriptor.title;
      ctx.fillText(titleText, canvas.width / 2, 128);

      // Price / amount line
      ctx.fillStyle = '#4F46E5';
      ctx.font = '700 32px monospace';
      ctx.fillText(descriptor.priceLabel, canvas.width / 2, 174);

      // Draw crisp QR bitmap centered
      const qrImg = new window.Image();
      await new Promise<void>((resolve, reject) => {
        qrImg.onload = () => resolve();
        qrImg.onerror = () => reject(new Error('Failed to load QR bitmap'));
        qrImg.src = qrDataUrl;
      });
      const qrSize = 460;
      const qrX = (canvas.width - qrSize) / 2;
      const qrY = 212;
      ctx.strokeStyle = '#E2E8F0';
      ctx.lineWidth = 2;
      ctx.strokeRect(qrX - 16, qrY - 16, qrSize + 32, qrSize + 32);
      ctx.drawImage(qrImg, qrX, qrY, qrSize, qrSize);

      // Subtitle & scan caption
      ctx.fillStyle = '#334155';
      ctx.font = '600 19px sans-serif';
      const subText =
        descriptor.subtitle.length > 48
          ? `${descriptor.subtitle.slice(0, 45)}...`
          : descriptor.subtitle;
      ctx.fillText(subText, canvas.width / 2, 742);

      ctx.fillStyle = '#64748B';
      ctx.font = '400 16px sans-serif';
      const captionText =
        descriptor.caption.length > 56
          ? `${descriptor.caption.slice(0, 53)}...`
          : descriptor.caption;
      ctx.fillText(captionText, canvas.width / 2, 780);

      // Footer
      ctx.strokeStyle = '#E2E8F0';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(64, 822);
      ctx.lineTo(canvas.width - 64, 822);
      ctx.stroke();

      ctx.fillStyle = '#94A3B8';
      ctx.font = '500 14px monospace';
      ctx.fillText(
        `TSNChatbot POS · ${activeStore.id} · Scan with Smartphone Camera`,
        canvas.width / 2,
        858
      );

      const cardDataUrl = canvas.toDataURL('image/png');
      const filename = buildQrDownloadFilename(
        activeStore.id,
        descriptor.mode,
        descriptor.downloadBaseName,
        'card'
      );
      triggerDataUrlDownload(cardDataUrl, filename);
      setDownloadFeedback(`Downloaded printable counter card: ${filename}`);
    } catch {
      handleDownloadPureQr();
    }
  };

  const handleCopyPayload = async () => {
    if (!descriptor.ok) return;
    try {
      await navigator.clipboard.writeText(descriptor.payload);
      setCopiedPayload(true);
      setTimeout(() => setCopiedPayload(false), 2000);
    } catch {
      setCopiedPayload(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left: Configuration Controls */}
      <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200">
          <div>
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <QrCode className="w-4 h-4 text-indigo-600 shrink-0" aria-hidden="true" />
              POS QR Code Generator
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Create scannable Quick-Pay checkout codes or direct Product-Link QR codes for counter display and social chat.
            </p>
          </div>

          <div
            role="group"
            aria-label="QR code mode"
            className="inline-flex items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg self-start shrink-0"
          >
            <button
              type="button"
              onClick={() => {
                setMode('quick_pay');
                setDownloadFeedback('');
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                mode === 'quick_pay'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <CreditCard className="w-3.5 h-3.5" aria-hidden="true" />
              Quick-Pay QR
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('product_link');
                setDownloadFeedback('');
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                mode === 'product_link'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
              Product-Link QR
            </button>
          </div>
        </div>

        {/* MODE 1: QUICK-PAY QR */}
        {mode === 'quick_pay' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="qr-payment-method"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Payment Method
                </label>
                <select
                  id="qr-payment-method"
                  value={effectivePayment?.id ?? ''}
                  onChange={(e) => setSelectedPaymentId(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-500"
                >
                  {availablePayments.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label} ({m.accountHint})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="qr-prefill-product"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Link Catalog Product (Optional)
                </label>
                <select
                  id="qr-prefill-product"
                  value={quickPayProductId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setQuickPayProductId(nextId);
                    const matched = allProducts.find((p) => p.item.id === nextId)?.item;
                    if (matched) {
                      setAmountInput(String(matched.price));
                    }
                  }}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-500"
                >
                  <option value="">Custom Checkout Amount</option>
                  {allProducts.map(({ categoryName, item }) => (
                    <option key={item.id} value={item.id}>
                      {item.name} — {formatIDR(item.price)} ({categoryName})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="qr-amount-idr"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Payment Amount (IDR)
                </label>
                <input
                  id="qr-amount-idr"
                  type="number"
                  min="100"
                  step="1000"
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  placeholder="250000"
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label
                  htmlFor="qr-reference-code"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Invoice / Reference Code
                </label>
                <input
                  id="qr-reference-code"
                  type="text"
                  maxLength={36}
                  value={referenceCode}
                  onChange={(e) => setReferenceCode(e.target.value)}
                  placeholder="INV-BOT1-001"
                  className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="qr-quickpay-format"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Scan Action Format
                </label>
                <select
                  id="qr-quickpay-format"
                  value={quickPayFormat}
                  onChange={(e) => setQuickPayFormat(e.target.value as QuickPayFormat)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-500"
                >
                  <option value="pos_payload">POS Quick-Pay URI (Structured Checkout)</option>
                  {hasWhatsApp && (
                    <option value="whatsapp_pay_link">
                      WhatsApp Instant Payment Confirmation Link
                    </option>
                  )}
                </select>
              </div>

              <div>
                <label
                  htmlFor="qr-customer-note"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Payment Note (Optional)
                </label>
                <input
                  id="qr-customer-note"
                  type="text"
                  maxLength={100}
                  value={customerNote}
                  onChange={(e) => setCustomerNote(e.target.value)}
                  placeholder="e.g. Counter 1 · Walk-in customer"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>
          </div>
        )}

        {/* MODE 2: PRODUCT-LINK QR */}
        {mode === 'product_link' && (
          <div className="space-y-4">
            <div>
              <label
                htmlFor="qr-catalog-product"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                Catalog Product
              </label>
              <select
                id="qr-catalog-product"
                value={activeCatalogProduct?.id ?? ''}
                onChange={(e) => setSelectedProductId(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-500"
              >
                {allProducts.map(({ categoryName, item }) => (
                  <option key={item.id} value={item.id}>
                    {item.name} — {formatIDR(item.price)} · Stock {item.stock} ({categoryName})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="qr-link-destination"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                QR Link Destination
              </label>
              <select
                id="qr-link-destination"
                value={linkDestination}
                onChange={(e) => setLinkDestination(e.target.value as ProductLinkDestination)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-500"
              >
                {hasWhatsApp && (
                  <option value="whatsapp_order">
                    WhatsApp Instant Order Chat (Pre-filled Product &amp; Price)
                  </option>
                )}
                {webChannels.length > 0 && (
                  <option value="marketplace">
                    Official Store Marketplace / Website Channel
                  </option>
                )}
                <option value="custom_url">Custom HTTPS Product Page URL</option>
              </select>
            </div>

            {linkDestination === 'marketplace' && webChannels.length > 0 && (
              <div>
                <label
                  htmlFor="qr-marketplace-channel"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Target Marketplace Channel
                </label>
                <select
                  id="qr-marketplace-channel"
                  value={selectedChannelId}
                  onChange={(e) => setSelectedChannelId(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-500"
                >
                  {webChannels.map((ch) => (
                    <option key={ch.id} value={ch.id}>
                      {ch.name} — {ch.value}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {linkDestination === 'custom_url' && (
              <div>
                <label
                  htmlFor="qr-custom-url"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  HTTPS Product URL
                </label>
                <input
                  id="qr-custom-url"
                  type="url"
                  value={customUrl}
                  onChange={(e) => setCustomUrl(e.target.value)}
                  placeholder="https://store.example.com/products/galaxy-a56"
                  className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-500"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  Only verified <span className="font-mono">https://</span> or{' '}
                  <span className="font-mono">http://</span> links are allowed.
                </p>
              </div>
            )}
          </div>
        )}

        {/* QR Print / Contrast Controls */}
        <div className="pt-4 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <span className="block text-xs font-medium text-slate-700 mb-1.5">
              QR Ink Color (High-Contrast Print)
            </span>
            <div className="flex items-center gap-2">
              {QR_INK_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setInkHex(opt.hex)}
                  aria-pressed={inkHex === opt.hex}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap ${
                    inkHex === opt.hex
                      ? 'border-indigo-600 bg-indigo-50 text-indigo-800'
                      : 'border-slate-200 bg-white text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <span
                    className="w-2.5 h-2.5 rounded-xs shrink-0"
                    style={{ backgroundColor: opt.hex }}
                    aria-hidden="true"
                  />
                  {opt.label.split(' ')[1]}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label
              htmlFor="qr-ecc-level"
              className="block text-xs font-medium text-slate-700 mb-1.5"
            >
              Error Correction Level
            </label>
            <select
              id="qr-ecc-level"
              value={errorCorrection}
              onChange={(e) => setErrorCorrection(e.target.value as QrErrorCorrection)}
              className="w-full px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-500"
            >
              <option value="M">Medium (15% recovery — fastest scan)</option>
              <option value="Q">Quartile (25% recovery — balanced)</option>
              <option value="H">High (30% recovery — best for printed stickers)</option>
            </select>
          </div>
        </div>

        {/* Encoded Payload Inspection */}
        {descriptor.ok && (
          <div className="pt-3 border-t border-slate-200 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-600">
                Encoded QR Payload / Link
              </span>
              <button
                type="button"
                onClick={() => void handleCopyPayload()}
                className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-700 cursor-pointer whitespace-nowrap"
              >
                {copiedPayload ? (
                  <>
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    Copy Payload
                  </>
                )}
              </button>
            </div>
            <p
              data-testid="qr-encoded-payload"
              className="text-xs font-mono text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 break-all"
            >
              {descriptor.payload}
            </p>
          </div>
        )}
      </section>

      {/* Right: Live Scannable QR Preview & Image Downloads */}
      <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200">
          <div>
            <p className="text-xs font-medium text-slate-500">
              {activeStore.storeName} ·{' '}
              {mode === 'quick_pay' ? 'Quick-Pay Checkout' : 'Product Link'}
            </p>
            <h3 className="text-sm font-semibold text-slate-900 mt-0.5">
              Scannable Customer QR Preview
            </h3>
          </div>
          {descriptor.ok && (
            <span className="text-sm font-mono font-semibold text-indigo-700 tabular-nums shrink-0">
              {descriptor.priceLabel}
            </span>
          )}
        </div>

        {!descriptor.ok ? (
          <div
            role="alert"
            className="p-5 rounded-lg bg-rose-50 border border-rose-200 text-xs font-medium text-rose-700"
          >
            {descriptor.error}
          </div>
        ) : qrRenderError ? (
          <div
            role="alert"
            className="p-5 rounded-lg bg-rose-50 border border-rose-200 text-xs font-medium text-rose-700"
          >
            {qrRenderError}
          </div>
        ) : (
          <div className="flex flex-col items-center text-center space-y-3">
            <div className="p-4 bg-white border border-slate-200 rounded-xl">
              {qrDataUrl ? (
                <img
                  src={qrDataUrl}
                  alt={`QR code for ${descriptor.title}`}
                  data-testid="pos-qr-image"
                  className="w-56 h-56 object-contain"
                />
              ) : (
                <div className="w-56 h-56 flex items-center justify-center text-xs text-slate-400">
                  Rendering QR...
                </div>
              )}
            </div>

            <div className="space-y-0.5 max-w-xs">
              <p className="text-sm font-semibold text-slate-900">{descriptor.title}</p>
              <p className="text-xs text-slate-600">{descriptor.subtitle}</p>
              <p className="text-[11px] text-slate-500">{descriptor.caption}</p>
            </div>
          </div>
        )}

        {downloadFeedback && (
          <div
            role="status"
            className="px-3.5 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg font-mono break-all"
          >
            {downloadFeedback}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
          <button
            type="button"
            disabled={!descriptor.ok || !qrDataUrl}
            onClick={handleDownloadPureQr}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-45 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            Download QR PNG
          </button>
          <button
            type="button"
            disabled={!descriptor.ok || !qrDataUrl}
            onClick={() => void handleDownloadCounterCard()}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 disabled:opacity-45 border border-slate-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
          >
            <ImageIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            Download Counter Card
          </button>
        </div>
      </section>
    </div>
  );
}
