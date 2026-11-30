import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  Award,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  Download,
  Image as ImageIcon,
  Link2,
  Lock,
  QrCode,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import type {
  MerchantCertificationMode,
  MerchantPaymentCertification,
  StoreBot,
  UserAccountProfile,
} from '../types';
import { saveMerchantPaymentCertificationApi } from '../services/accountService';
import { formatIDR, getActivePaymentMethods, getSortedPaymentMethods } from '../utils/posLogic';
import { canEditStorePaymentCertification } from '../utils/rbacLogic';
import {
  buildProductLinkQrPayload,
  buildQrDownloadFilename,
  buildQuickPayQrPayload,
  createSampleCertifiedEmvCoQris,
  flattenStoreProducts,
  isStoreMerchantCertified,
  validateEmvCoQrisPayload,
  validateMerchantPaymentCertificationInput,
  type PosQrMode,
  type ProductLinkDestination,
  type QuickPayFormat,
} from '../utils/posQrLogic';

interface PosQrGeneratorPanelProps {
  activeStore: StoreBot;
  currentAccount?: UserAccountProfile;
  sessionToken?: string | null;
  initialMode?: PosQrMode;
  initialProductId?: string | null;
  onMerchantCertificationSaved?: (
    storeId: string,
    certification: MerchantPaymentCertification
  ) => void;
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

function readFileAsDataUrl(file: File, maxBytes: number): Promise<string> {
  return new Promise((resolve, reject) => {
    if (file.size > maxBytes) {
      reject(new Error(`File is too large (${Math.round(file.size / 1024)} KB). Max ${Math.round(maxBytes / 1024)} KB.`));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Failed to read selected image file.'));
    reader.readAsDataURL(file);
  });
}

export function PosQrGeneratorPanel({
  activeStore,
  currentAccount,
  sessionToken,
  initialMode = 'quick_pay',
  initialProductId = null,
  onMerchantCertificationSaved,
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

  const canEditCertification = currentAccount
    ? canEditStorePaymentCertification(currentAccount, activeStore)
    : false;
  const isCertified = isStoreMerchantCertified(activeStore);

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
  const [quickPayFormat, setQuickPayFormat] = useState<QuickPayFormat>('certified_merchant_qr');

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

  // Business Owner Merchant Certification editor state
  const existingCert = activeStore.merchantPaymentCertification;
  const [showCertEditor, setShowCertEditor] = useState<boolean>(!isCertified);
  const [certMode, setCertMode] = useState<MerchantCertificationMode>(
    existingCert?.mode ?? 'qris_uploaded_image'
  );
  const [acquirerName, setAcquirerName] = useState(
    existingCert?.acquirerName ?? 'BCA Merchant QRIS / KlikBCA Bisnis'
  );
  const [merchantName, setMerchantName] = useState(
    existingCert?.merchantName ?? activeStore.storeName.toUpperCase()
  );
  const [merchantCity, setMerchantCity] = useState(existingCert?.merchantCity ?? 'JAKARTA PUSAT');
  const [nmid, setNmid] = useState(existingCert?.nmid ?? '');
  const [bcaCorporateId, setBcaCorporateId] = useState(existingCert?.bcaCorporateId ?? '');
  const [virtualAccountNumber, setVirtualAccountNumber] = useState(
    existingCert?.virtualAccountNumber ?? ''
  );
  const [settlementAccountLast4, setSettlementAccountLast4] = useState(
    existingCert?.settlementAccountLast4 ?? ''
  );
  const [settlementHolderName, setSettlementHolderName] = useState(
    existingCert?.settlementHolderName ?? activeStore.ownerName
  );
  const [nibOrNpwp, setNibOrNpwp] = useState(existingCert?.nibOrNpwp ?? '');
  const [counterLabel, setCounterLabel] = useState(
    existingCert?.counterLabel ?? 'Counter 1'
  );
  const [uploadedQrImageDataUrl, setUploadedQrImageDataUrl] = useState(
    existingCert?.uploadedQrImageDataUrl ?? ''
  );
  const [customBrandLogoDataUrl, setCustomBrandLogoDataUrl] = useState(
    existingCert?.customBrandLogoDataUrl ?? ''
  );
  const [emvcoStaticPayload, setEmvcoStaticPayload] = useState(
    existingCert?.emvcoStaticPayload ?? ''
  );
  const [savingCert, setSavingCert] = useState(false);
  const [certError, setCertError] = useState('');
  const [certSuccess, setCertSuccess] = useState('');

  // Re-sync certification form when switching stores
  useEffect(() => {
    const c = activeStore.merchantPaymentCertification;
    setCertMode(c?.mode ?? 'qris_uploaded_image');
    setAcquirerName(c?.acquirerName ?? 'BCA Merchant QRIS / KlikBCA Bisnis');
    setMerchantName(c?.merchantName ?? activeStore.storeName.toUpperCase());
    setMerchantCity(c?.merchantCity ?? 'JAKARTA PUSAT');
    setNmid(c?.nmid ?? '');
    setBcaCorporateId(c?.bcaCorporateId ?? '');
    setVirtualAccountNumber(c?.virtualAccountNumber ?? '');
    setSettlementAccountLast4(c?.settlementAccountLast4 ?? '');
    setSettlementHolderName(c?.settlementHolderName ?? activeStore.ownerName);
    setNibOrNpwp(c?.nibOrNpwp ?? '');
    setCounterLabel(c?.counterLabel ?? 'Counter 1');
    setUploadedQrImageDataUrl(c?.uploadedQrImageDataUrl ?? '');
    setCustomBrandLogoDataUrl(c?.customBrandLogoDataUrl ?? '');
    setEmvcoStaticPayload(c?.emvcoStaticPayload ?? '');
    setShowCertEditor(!isStoreMerchantCertified(activeStore));
    setCertError('');
    setCertSuccess('');
  }, [activeStore]);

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
  }, [
    activeStore.id,
    allProducts,
    availablePayments,
    webChannels,
    selectedProductId,
    selectedPaymentId,
    selectedChannelId,
  ]);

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

  const emvcoLiveCheck = useMemo(() => {
    if (certMode !== 'qris_emvco_payload' || !emvcoStaticPayload.trim()) return null;
    return validateEmvCoQrisPayload(emvcoStaticPayload);
  }, [certMode, emvcoStaticPayload]);

  // Render QR bitmap OR use Business Owner's official uploaded QRIS image directly
  useEffect(() => {
    let cancelled = false;
    if (!descriptor.ok) {
      setQrDataUrl('');
      setQrRenderError('');
      return;
    }

    if (
      descriptor.qrSource === 'uploaded_merchant_image' &&
      descriptor.uploadedQrImageDataUrl
    ) {
      setQrDataUrl(descriptor.uploadedQrImageDataUrl);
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

  const handleUploadOfficialQrImage = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCertError('');
    try {
      const dataUrl = await readFileAsDataUrl(file, 1_500_000);
      setUploadedQrImageDataUrl(dataUrl);
    } catch (err) {
      setCertError(err instanceof Error ? err.message : 'Failed to upload QRIS image.');
    }
  };

  const handleUploadBrandLogo = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCertError('');
    try {
      const dataUrl = await readFileAsDataUrl(file, 750_000);
      setCustomBrandLogoDataUrl(dataUrl);
    } catch (err) {
      setCertError(err instanceof Error ? err.message : 'Failed to upload brand logo.');
    }
  };

  const handleSaveMerchantCertification = async (e: FormEvent) => {
    e.preventDefault();
    setCertError('');
    setCertSuccess('');

    const payloadInput = {
      mode: certMode,
      acquirerName: acquirerName.trim(),
      merchantName: merchantName.trim(),
      merchantCity: merchantCity.trim(),
      nmid: nmid.trim() || undefined,
      bcaCorporateId: bcaCorporateId.trim() || undefined,
      virtualAccountNumber: virtualAccountNumber.replace(/\s+/g, '') || undefined,
      settlementAccountLast4: settlementAccountLast4.trim(),
      settlementHolderName: settlementHolderName.trim(),
      nibOrNpwp: nibOrNpwp.trim() || undefined,
      uploadedQrImageDataUrl:
        certMode === 'qris_uploaded_image' ? uploadedQrImageDataUrl : undefined,
      customBrandLogoDataUrl: customBrandLogoDataUrl || undefined,
      emvcoStaticPayload:
        certMode === 'qris_emvco_payload' ? emvcoStaticPayload.trim() : undefined,
      counterLabel: counterLabel.trim() || undefined,
    };

    const clientCheck = validateMerchantPaymentCertificationInput(payloadInput);
    if (!clientCheck.valid) {
      setCertError(clientCheck.error || 'Review your merchant payment credentials.');
      return;
    }
    if (!sessionToken) {
      setCertError('Sign in again to save certified merchant payment credentials.');
      return;
    }

    setSavingCert(true);
    try {
      const saved = await saveMerchantPaymentCertificationApi({
        sessionToken,
        storeId: activeStore.id,
        certification: payloadInput,
      });
      onMerchantCertificationSaved?.(activeStore.id, saved);
      setCertSuccess(
        `Certified ${saved.acquirerName} credentials saved for ${activeStore.storeName}. Quick-Pay QR generation is now unlocked.`
      );
      setShowCertEditor(false);
    } catch (err) {
      setCertError(
        err instanceof Error ? err.message : 'Unable to save merchant payment certification.'
      );
    } finally {
      setSavingCert(false);
    }
  };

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
      canvas.height = 940;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        handleDownloadPureQr();
        return;
      }

      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      ctx.fillStyle = '#4F46E5';
      ctx.fillRect(0, 0, canvas.width, 16);

      ctx.strokeStyle = '#E2E8F0';
      ctx.lineWidth = 2;
      ctx.strokeRect(20, 32, canvas.width - 40, canvas.height - 52);

      // Optional Custom Store Brand Logo at card header
      let headerOffsetY = 82;
      if (descriptor.customBrandLogoDataUrl) {
        try {
          const logoImg = new window.Image();
          await new Promise<void>((resolve, reject) => {
            logoImg.onload = () => resolve();
            logoImg.onerror = () => reject(new Error('Logo decode failed'));
            logoImg.src = descriptor.customBrandLogoDataUrl!;
          });
          const logoSize = 56;
          ctx.drawImage(logoImg, (canvas.width - logoSize) / 2, 46, logoSize, logoSize);
          headerOffsetY = 122;
        } catch {
          headerOffsetY = 82;
        }
      }

      ctx.fillStyle = '#64748B';
      ctx.font = '600 17px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(
        `${activeStore.storeName.toUpperCase()}  ·  ${
          descriptor.mode === 'quick_pay' ? 'CERTIFIED QUICK-PAY QR' : 'PRODUCT LINK QR'
        }`,
        canvas.width / 2,
        headerOffsetY
      );

      ctx.fillStyle = '#0F172A';
      ctx.font = '700 27px sans-serif';
      const titleText =
        descriptor.title.length > 34
          ? `${descriptor.title.slice(0, 31)}...`
          : descriptor.title;
      ctx.fillText(titleText, canvas.width / 2, headerOffsetY + 42);

      ctx.fillStyle = '#4F46E5';
      ctx.font = '700 32px monospace';
      ctx.fillText(descriptor.priceLabel, canvas.width / 2, headerOffsetY + 86);

      const qrImg = new window.Image();
      await new Promise<void>((resolve, reject) => {
        qrImg.onload = () => resolve();
        qrImg.onerror = () => reject(new Error('Failed to load QR bitmap'));
        qrImg.src = qrDataUrl;
      });
      const qrSize = 440;
      const qrX = (canvas.width - qrSize) / 2;
      const qrY = headerOffsetY + 120;
      ctx.strokeStyle = '#E2E8F0';
      ctx.lineWidth = 2;
      ctx.strokeRect(qrX - 16, qrY - 16, qrSize + 32, qrSize + 32);
      ctx.drawImage(qrImg, qrX, qrY, qrSize, qrSize);

      ctx.fillStyle = '#334155';
      ctx.font = '600 18px sans-serif';
      const subText =
        descriptor.subtitle.length > 50
          ? `${descriptor.subtitle.slice(0, 47)}...`
          : descriptor.subtitle;
      ctx.fillText(subText, canvas.width / 2, qrY + qrSize + 52);

      ctx.fillStyle = '#64748B';
      ctx.font = '400 15px sans-serif';
      const captionText =
        descriptor.caption.length > 58
          ? `${descriptor.caption.slice(0, 55)}...`
          : descriptor.caption;
      ctx.fillText(captionText, canvas.width / 2, qrY + qrSize + 84);

      ctx.strokeStyle = '#E2E8F0';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(64, 848);
      ctx.lineTo(canvas.width - 64, 848);
      ctx.stroke();

      ctx.fillStyle = '#64748B';
      ctx.font = '600 14px monospace';
      ctx.fillText(
        `TSNChatbot POS · ${activeStore.id} · ${descriptor.certificationBadge ?? 'Verified Merchant'}`,
        canvas.width / 2,
        884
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
    <div className="space-y-6">
      {/* MERCHANT PAYMENT CERTIFICATION STATUS & OWNER SETUP */}
      <section
        data-testid="merchant-certification-panel"
        className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
      >
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            {isCertified ? (
              <ShieldCheck className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
            ) : (
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
            )}
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-slate-900">
                  Certified Merchant Payment QR Credentials ({activeStore.storeName})
                </h2>
                <span
                  data-testid="merchant-certification-badge"
                  className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${
                    isCertified
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : 'bg-amber-50 text-amber-900 border-amber-200'
                  }`}
                >
                  {isCertified ? 'Certified Active' : 'Uncertified — Quick-Pay QR Blocked'}
                </span>
              </div>
              <p className="text-xs text-slate-600 mt-1">
                {isCertified && existingCert ? (
                  <>
                    <strong>{existingCert.merchantName}</strong> · {existingCert.acquirerName} ·{' '}
                    {existingCert.nmid
                      ? `NMID ${existingCert.nmid}`
                      : `KlikBCA Corp ${existingCert.bcaCorporateId} / VA ${existingCert.virtualAccountNumber}`}{' '}
                    · Settlement **{existingCert.settlementAccountLast4} (
                    {existingCert.settlementHolderName})
                  </>
                ) : (
                  'Quick-Pay QR generation is strictly blocked until the Business Owner uploads an official QRIS image, enters an ASPI EMVCo payload, or certifies a KlikBCA Bisnis Virtual Account.'
                )}
              </p>
            </div>
          </div>

          {canEditCertification ? (
            <button
              type="button"
              data-testid="toggle-merchant-cert-editor"
              onClick={() => setShowCertEditor((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Award className="w-3.5 h-3.5" aria-hidden="true" />
              {showCertEditor
                ? 'Hide Certification Form'
                : isCertified
                  ? 'Edit Certified Credentials / Logo'
                  : 'Certify Business Payment QR'}
            </button>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 bg-slate-100 border border-slate-200 rounded-lg whitespace-nowrap shrink-0">
              <Lock className="w-3.5 h-3.5" aria-hidden="true" />
              Owner-Only Certification (Read-Only for Workers)
            </span>
          )}
        </div>

        {certSuccess && (
          <div
            role="status"
            className="text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-2.5 flex items-center gap-2"
          >
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
            <span>{certSuccess}</span>
          </div>
        )}

        {canEditCertification && showCertEditor && (
          <form
            onSubmit={handleSaveMerchantCertification}
            className="pt-4 border-t border-slate-200 space-y-4"
          >
            {certError && (
              <div
                role="alert"
                className="text-xs font-medium text-rose-800 bg-rose-50 border border-rose-200 rounded-lg px-3.5 py-2.5"
              >
                {certError}
              </div>
            )}

            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-[11px] text-slate-600 leading-relaxed">
              <strong>Bank Indonesia ASPI &amp; BCA Merchant Compliance:</strong> Official QRIS MPM payloads follow EMVCo TLV tags (Tag 00=&quot;01&quot;, Tag 53=&quot;360&quot; IDR, Tag 58=&quot;ID&quot;, Tag 59/60 Merchant &amp; City, Tag 63 CRC-16/CCITT-FALSE). KlikBCA Bisnis Virtual Accounts require your official Corporate ID and 8–20 digit numeric VA from <span className="font-mono">bca.co.id / KlikBCA Bisnis</span>. Placeholders like <span className="font-mono">XXXX</span> or fake URLs are blocked.
            </div>

            {/* Certification Method Tabs */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {(
                [
                  {
                    id: 'qris_uploaded_image',
                    title: 'Upload Official QRIS Image',
                    desc: 'Upload verified PNG/JPG from BCA Merchant / QRMS + NMID',
                  },
                  {
                    id: 'qris_emvco_payload',
                    title: 'EMVCo MPM QRIS Payload',
                    desc: 'ASPI / BCA QRIS string with CRC-16 checksum & Dynamic amount',
                  },
                  {
                    id: 'bca_klikbca_va',
                    title: 'BCA / KlikBCA Bisnis VA',
                    desc: 'Corporate ID + 8-20 digit Virtual Account settlement',
                  },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={`cert-mode-${opt.id}`}
                  onClick={() => setCertMode(opt.id)}
                  className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                    certMode === opt.id
                      ? 'border-indigo-600 bg-indigo-50/70'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <p className="text-xs font-semibold text-slate-900">{opt.title}</p>
                  <p className="text-[11px] text-slate-500 mt-0.5">{opt.desc}</p>
                </button>
              ))}
            </div>

            {/* Shared Merchant & Settlement Verification Fields */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label
                  htmlFor="cert-acquirer-name"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Acquirer / Bank Name *
                </label>
                <input
                  id="cert-acquirer-name"
                  type="text"
                  required
                  value={acquirerName}
                  onChange={(e) => setAcquirerName(e.target.value)}
                  placeholder="e.g., Bank Central Asia (BCA)"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div>
                <label
                  htmlFor="cert-merchant-name"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Registered Merchant Name *
                </label>
                <input
                  id="cert-merchant-name"
                  type="text"
                  required
                  value={merchantName}
                  onChange={(e) => setMerchantName(e.target.value)}
                  placeholder="e.g., TOKO NUSANTARA JKT"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div>
                <label
                  htmlFor="cert-merchant-city"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Merchant City *
                </label>
                <input
                  id="cert-merchant-city"
                  type="text"
                  required
                  value={merchantCity}
                  onChange={(e) => setMerchantCity(e.target.value)}
                  placeholder="e.g., JAKARTA PUSAT"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label
                  htmlFor="cert-settlement-last4"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Settlement Account Last 4 Digits *
                </label>
                <input
                  id="cert-settlement-last4"
                  type="text"
                  required
                  maxLength={4}
                  value={settlementAccountLast4}
                  onChange={(e) => setSettlementAccountLast4(e.target.value.replace(/[^0-9]/g, ''))}
                  placeholder="e.g., 4412"
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div>
                <label
                  htmlFor="cert-settlement-holder"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Settlement Holder Name *
                </label>
                <input
                  id="cert-settlement-holder"
                  type="text"
                  required
                  value={settlementHolderName}
                  onChange={(e) => setSettlementHolderName(e.target.value)}
                  placeholder="e.g., PT Nusantara Niaga"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div>
                <label
                  htmlFor="cert-nib-npwp"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  NIB / NPWP ID (Optional)
                </label>
                <input
                  id="cert-nib-npwp"
                  type="text"
                  value={nibOrNpwp}
                  onChange={(e) => setNibOrNpwp(e.target.value)}
                  placeholder="e.g., NIB-9120301849102"
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>

            {/* Mode-Specific Credential Inputs */}
            {certMode === 'qris_uploaded_image' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 bg-slate-50 border border-slate-200 rounded-lg">
                <div>
                  <label
                    htmlFor="cert-nmid-upload"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Official QRIS NMID / Merchant ID *
                  </label>
                  <input
                    id="cert-nmid-upload"
                    type="text"
                    required
                    value={nmid}
                    onChange={(e) => setNmid(e.target.value)}
                    placeholder="e.g., ID1020030040056"
                    className="w-full px-3 py-2 text-xs font-mono uppercase bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                  />
                  <label
                    htmlFor="cert-counter-label"
                    className="block text-xs font-medium text-slate-700 mt-3 mb-1"
                  >
                    Counter / Terminal Label
                  </label>
                  <input
                    id="cert-counter-label"
                    type="text"
                    value={counterLabel}
                    onChange={(e) => setCounterLabel(e.target.value)}
                    placeholder="e.g., Main Cashier 01"
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div className="space-y-2">
                  <span className="block text-xs font-medium text-slate-700">
                    Upload Official QRIS Image (PNG / JPG / WEBP) *
                  </span>
                  <div className="flex items-center gap-3">
                    {uploadedQrImageDataUrl ? (
                      <img
                        src={uploadedQrImageDataUrl}
                        alt="Uploaded merchant QRIS preview"
                        className="w-20 h-20 rounded-lg object-contain border border-slate-200 bg-white p-1 shrink-0"
                      />
                    ) : (
                      <div className="w-20 h-20 rounded-lg border border-dashed border-slate-300 bg-white flex items-center justify-center text-[10px] text-slate-400 text-center p-1 shrink-0">
                        No QRIS Uploaded
                      </div>
                    )}
                    <label className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-indigo-700 bg-white hover:bg-indigo-50 border border-indigo-200 rounded-lg cursor-pointer">
                      <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Choose QRIS PNG/JPG</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={(e) => void handleUploadOfficialQrImage(e)}
                        className="sr-only"
                      />
                    </label>
                  </div>
                </div>
              </div>
            )}

            {certMode === 'qris_emvco_payload' && (
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
                  <div className="flex-1">
                    <label
                      htmlFor="cert-nmid-emvco"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Registered NMID (ASPI QRIS Merchant ID) *
                    </label>
                    <input
                      id="cert-nmid-emvco"
                      type="text"
                      value={nmid}
                      onChange={(e) => setNmid(e.target.value)}
                      placeholder="e.g., ID1020030040056"
                      className="w-full px-3 py-2 text-xs font-mono uppercase bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                  <button
                    type="button"
                    data-testid="build-valid-emvco-sample"
                    onClick={() => {
                      const cleanNmid = nmid.trim() || 'ID1020030040099';
                      if (!nmid.trim()) setNmid(cleanNmid);
                      setEmvcoStaticPayload(
                        createSampleCertifiedEmvCoQris({
                          nmid: cleanNmid,
                          merchantName: merchantName || activeStore.storeName,
                          merchantCity: merchantCity || 'JAKARTA',
                        })
                      );
                    }}
                    className="px-3 py-2 text-xs font-medium text-indigo-700 bg-white hover:bg-indigo-50 border border-indigo-200 rounded-lg cursor-pointer whitespace-nowrap"
                  >
                    Generate Valid EMVCo Static String (CRC-16)
                  </button>
                </div>

                <div>
                  <label
                    htmlFor="cert-emvco-payload"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Static EMVCo MPM QRIS TLV String (Verified Tag 63 CRC-16) *
                  </label>
                  <textarea
                    id="cert-emvco-payload"
                    rows={3}
                    required
                    value={emvcoStaticPayload}
                    onChange={(e) => setEmvcoStaticPayload(e.target.value)}
                    placeholder="00020101021126...53033605802ID59...60...6304XXXX"
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                  />
                  {emvcoLiveCheck && (
                    <p
                      className={`text-[11px] mt-1 font-medium ${
                        emvcoLiveCheck.valid ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {emvcoLiveCheck.valid
                        ? `Valid ASPI EMVCo QRIS verified for ${emvcoLiveCheck.merchantName} (${emvcoLiveCheck.merchantCity}). Dynamic transaction amounts will recalculate Tag 54 & Tag 63 CRC-16 automatically.`
                        : emvcoLiveCheck.error}
                    </p>
                  )}
                </div>
              </div>
            )}

            {certMode === 'bca_klikbca_va' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 bg-slate-50 border border-slate-200 rounded-lg">
                <div>
                  <label
                    htmlFor="cert-bca-corp-id"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    KlikBCA Bisnis Corporate ID / Company Code *
                  </label>
                  <input
                    id="cert-bca-corp-id"
                    type="text"
                    required
                    value={bcaCorporateId}
                    onChange={(e) => setBcaCorporateId(e.target.value)}
                    placeholder="e.g., KLIKBCA-CORP-901"
                    className="w-full px-3 py-2 text-xs font-mono uppercase bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label
                    htmlFor="cert-bca-va-number"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Verified BCA Virtual Account Number (8–20 digits) *
                  </label>
                  <input
                    id="cert-bca-va-number"
                    type="text"
                    required
                    value={virtualAccountNumber}
                    onChange={(e) => setVirtualAccountNumber(e.target.value.replace(/[^0-9]/g, ''))}
                    placeholder="e.g., 3901081299441201"
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>
            )}

            {/* Custom Business Store Brand Logo Upload */}
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                {customBrandLogoDataUrl ? (
                  <img
                    src={customBrandLogoDataUrl}
                    alt="Store brand logo preview"
                    className="w-12 h-12 rounded-lg object-contain bg-white border border-slate-200 p-1 shrink-0"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-lg bg-white border border-slate-200 flex items-center justify-center text-slate-400 shrink-0">
                    <Building2 className="w-5 h-5" aria-hidden="true" />
                  </div>
                )}
                <div>
                  <p className="text-xs font-semibold text-slate-900">
                    Custom Store Brand Logo (Optional Counter Card Header)
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Displayed above your merchant QR preview and inside downloadable counter cards.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg cursor-pointer">
                  <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Upload Brand Logo</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/svg+xml"
                    onChange={(e) => void handleUploadBrandLogo(e)}
                    className="sr-only"
                  />
                </label>
                {customBrandLogoDataUrl && (
                  <button
                    type="button"
                    onClick={() => setCustomBrandLogoDataUrl('')}
                    className="px-2.5 py-1.5 text-xs text-rose-700 hover:bg-rose-50 rounded-lg cursor-pointer"
                  >
                    Remove
                  </button>
                )}
              </div>
            </div>

            <div className="flex items-center justify-end gap-3">
              <button
                type="submit"
                disabled={savingCert}
                data-testid="save-merchant-cert-btn"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-lg cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                {savingCert ? 'Verifying & Saving...' : 'Save Certified Merchant Credentials'}
              </button>
            </div>
          </form>
        )}
      </section>

      {/* QR CONFIGURATION & PREVIEW */}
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
                Quick-Pay QR strictly enforces Business Owner payment certification; Product-Link QR encodes store links.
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
                    <option value="certified_merchant_qr">
                      Certified Merchant QR (EMVCo QRIS / Uploaded QRIS / KlikBCA VA)
                    </option>
                    {hasWhatsApp && (
                      <option value="whatsapp_pay_link">
                        WhatsApp Certified Merchant Confirmation Link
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
                  Encoded QR Payload / Certified String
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
                {mode === 'quick_pay' ? 'Certified Quick-Pay' : 'Product Link'}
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
              data-testid="qr-certification-blocker"
              className="p-5 rounded-lg bg-rose-50 border border-rose-200 text-xs font-medium text-rose-800 space-y-2 leading-relaxed"
            >
              <p className="font-semibold">Payment QR Blocked</p>
              <p>{descriptor.error}</p>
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
              {descriptor.customBrandLogoDataUrl && (
                <img
                  src={descriptor.customBrandLogoDataUrl}
                  alt={`${activeStore.storeName} brand logo`}
                  className="h-10 w-auto object-contain rounded"
                />
              )}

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

              {descriptor.certificationBadge && (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded">
                  <ShieldCheck className="w-3 h-3" aria-hidden="true" />
                  {descriptor.certificationBadge}
                </span>
              )}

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
    </div>
  );
}
