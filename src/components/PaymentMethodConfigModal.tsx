import { useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  CreditCard,
  ImagePlus,
  QrCode,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import type {
  MerchantCertificationMode,
  MerchantPaymentCertification,
  PaymentMethodConfig,
  StoreBot,
} from '../types';
import { saveMerchantPaymentCertificationApi } from '../services/accountService';
import {
  evaluatePaymentMethodChecklist,
  inferCertificationModeFromPaymentMethod,
  validateQrImageFileConstraints,
  type BankingChecklistManualAttestations,
} from '../utils/paymentChecklistLogic';
import { createSampleCertifiedEmvCoQris } from '../utils/posQrLogic';

interface PaymentMethodConfigModalProps {
  activeStore: StoreBot;
  targetMethod: PaymentMethodConfig;
  canCertify: boolean;
  sessionToken?: string | null;
  onUpdateStore: (updated: StoreBot) => void;
  onMerchantCertificationSaved?: (
    storeId: string,
    certification: MerchantPaymentCertification
  ) => void;
  onClose: () => void;
}

export function PaymentMethodConfigModal({
  activeStore,
  targetMethod,
  canCertify,
  sessionToken,
  onUpdateStore,
  onMerchantCertificationSaved,
  onClose,
}: PaymentMethodConfigModalProps) {
  const existingCert = activeStore.merchantPaymentCertification;

  // Store PaymentMethodConfig row state
  const [methodLabel, setMethodLabel] = useState(targetMethod.label);
  const [accountHint, setAccountHint] = useState(targetMethod.accountHint);
  const [subtitle, setSubtitle] = useState(targetMethod.subtitle);
  const [methodEnabled, setMethodEnabled] = useState(targetMethod.enabled);

  // Official Merchant Banking Credentials state
  const [mode, setMode] = useState<MerchantCertificationMode>(() =>
    inferCertificationModeFromPaymentMethod(targetMethod.id, existingCert)
  );
  const [acquirerName, setAcquirerName] = useState(
    existingCert?.acquirerName ?? (targetMethod.id === 'bca' ? 'Bank BCA (KlikBCA Bisnis)' : 'BCA / QRIS ASPI')
  );
  const [merchantName, setMerchantName] = useState(
    existingCert?.merchantName ?? activeStore.storeName.slice(0, 25)
  );
  const [merchantCity, setMerchantCity] = useState(existingCert?.merchantCity ?? 'Jakarta Pusat');
  const [nmid, setNmid] = useState(existingCert?.nmid ?? '');
  const [bcaCorporateId, setBcaCorporateId] = useState(existingCert?.bcaCorporateId ?? '');
  const [virtualAccountNumber, setVirtualAccountNumber] = useState(
    existingCert?.virtualAccountNumber ?? ''
  );
  const [settlementAccountLast4, setSettlementAccountLast4] = useState(
    existingCert?.settlementAccountLast4 ?? ''
  );
  const [settlementHolderName, setSettlementHolderName] = useState(
    existingCert?.settlementHolderName ?? ''
  );
  const [nibOrNpwp, setNibOrNpwp] = useState(existingCert?.nibOrNpwp ?? '');
  const [counterLabel, setCounterLabel] = useState(
    existingCert?.counterLabel ?? 'Main Checkout Counter'
  );
  const [emvcoStaticPayload, setEmvcoStaticPayload] = useState(
    existingCert?.emvcoStaticPayload ?? ''
  );
  const [uploadedQrImageDataUrl, setUploadedQrImageDataUrl] = useState(
    existingCert?.uploadedQrImageDataUrl ?? ''
  );
  const [customBrandLogoDataUrl, setCustomBrandLogoDataUrl] = useState(
    existingCert?.customBrandLogoDataUrl ?? ''
  );

  const [attestations, setAttestations] = useState<BankingChecklistManualAttestations>(() => ({
    officialPortalMatched: Boolean(existingCert?.certifiedAt),
    noPlaceholderData: Boolean(existingCert?.certifiedAt),
    settlementReconciled: Boolean(existingCert?.certifiedAt),
  }));

  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [guideTab, setGuideTab] = useState<'valid' | 'invalid'>('valid');
  const [invalidScenario, setInvalidScenario] = useState<
    'cropped_nmid' | 'placeholder_crc' | 'personal_p2p'
  >('cropped_nmid');

  const draftCertification = useMemo(
    () => ({
      mode,
      acquirerName,
      merchantName,
      merchantCity,
      nmid: nmid.trim() || undefined,
      bcaCorporateId: bcaCorporateId.trim() || undefined,
      virtualAccountNumber: virtualAccountNumber.replace(/\s+/g, '') || undefined,
      settlementAccountLast4,
      settlementHolderName,
      nibOrNpwp: nibOrNpwp.trim() || undefined,
      uploadedQrImageDataUrl: uploadedQrImageDataUrl.trim() || undefined,
      customBrandLogoDataUrl: customBrandLogoDataUrl.trim() || undefined,
      emvcoStaticPayload: emvcoStaticPayload.trim() || undefined,
      counterLabel: counterLabel.trim() || undefined,
    }),
    [
      acquirerName,
      bcaCorporateId,
      counterLabel,
      customBrandLogoDataUrl,
      emvcoStaticPayload,
      merchantCity,
      merchantName,
      mode,
      nibOrNpwp,
      nmid,
      settlementAccountLast4,
      settlementHolderName,
      uploadedQrImageDataUrl,
      virtualAccountNumber,
    ]
  );

  const checklist = useMemo(
    () => evaluatePaymentMethodChecklist(draftCertification, attestations),
    [draftCertification, attestations]
  );

  const handleImageFileSelect = (
    e: ChangeEvent<HTMLInputElement>,
    target: 'qr' | 'logo'
  ) => {
    setErrorMsg('');
    const file = e.target.files?.[0];
    if (!file) return;
    const check = validateQrImageFileConstraints({
      type: file.type,
      size: file.size,
      name: file.name,
    });
    if (!check.valid) {
      setErrorMsg(check.error || 'Invalid image file.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result ?? '');
      if (!dataUrl) return;
      if (target === 'qr') {
        setUploadedQrImageDataUrl(dataUrl);
      } else {
        setCustomBrandLogoDataUrl(dataUrl);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleLoadSampleEmvco = () => {
    const cleanNmid =
      nmid.trim().toUpperCase().length >= 8
        ? nmid.trim().toUpperCase()
        : 'ID1020030040056';
    const sample = createSampleCertifiedEmvCoQris({
      nmid: cleanNmid,
      merchantName: merchantName.trim() || activeStore.storeName,
      merchantCity: merchantCity.trim() || 'Jakarta Pusat',
    });
    if (!nmid.trim()) setNmid(cleanNmid);
    setEmvcoStaticPayload(sample);
    setErrorMsg('');
  };

  const applyPaymentMethodUpdateToStore = (
    updatedCert?: MerchantPaymentCertification
  ) => {
    const nextMethods = activeStore.paymentMethods.map((m) =>
      m.id === targetMethod.id
        ? {
            ...m,
            label: methodLabel.trim() || m.label,
            accountHint: accountHint.trim() || m.accountHint,
            subtitle: subtitle.trim() || m.subtitle,
            enabled: methodEnabled,
          }
        : m
    );
    onUpdateStore({
      ...activeStore,
      paymentMethods: nextMethods,
      ...(updatedCert ? { merchantPaymentCertification: updatedCert } : {}),
    });
  };

  const handleSaveAndCertify = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (!canCertify) {
      applyPaymentMethodUpdateToStore();
      onClose();
      return;
    }

    if (!checklist.readyToCertify) {
      setErrorMsg(
        `Complete all automated checks (${checklist.autoPassedCount}/4) and check all 3 official KlikBCA Bisnis / QRIS owner attestations (${checklist.manualCheckedCount}/3) before saving.`
      );
      return;
    }

    setSaving(true);
    try {
      let savedCert: MerchantPaymentCertification;
      if (sessionToken) {
        savedCert = await saveMerchantPaymentCertificationApi({
          sessionToken,
          storeId: activeStore.id,
          certification: draftCertification,
        });
      } else {
        savedCert = {
          ...draftCertification,
          certifiedByUid: existingCert?.certifiedByUid ?? activeStore.ownerUid,
          certifiedByName: existingCert?.certifiedByName ?? activeStore.ownerName,
          certifiedAt: new Date().toISOString(),
        };
      }

      applyPaymentMethodUpdateToStore(savedCert);
      onMerchantCertificationSaved?.(activeStore.id, savedCert);
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Failed to validate and save merchant payment configuration.'
      );
    } finally {
      setSaving(false);
    }
  };

  const completedTotal = checklist.autoPassedCount + checklist.manualCheckedCount;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="payment-method-config-title"
      data-testid="payment-method-config-modal"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl shadow-xl overflow-hidden my-auto max-h-[92vh] flex flex-col">
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4 bg-white shrink-0">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
              <CreditCard className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <h2
                id="payment-method-config-title"
                className="text-base font-semibold text-slate-900"
              >
                Payment Method Configuration · {targetMethod.label}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {activeStore.storeName} ({activeStore.id}) · Aligned with{' '}
                <span className="font-mono text-slate-700">bca.co.id / KlikBCA Bisnis</span> &amp; Bank Indonesia ASPI QRIS standards
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close payment method configuration modal"
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSaveAndCertify} className="overflow-y-auto flex-1">
          <div className="p-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left 7 cols: Method Settings & Certified Merchant Credentials */}
            <div className="lg:col-span-7 space-y-5">
              {/* Checkout Method Display Row */}
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs font-semibold text-slate-900">
                    Checkout Sheet Method Settings
                  </span>
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={methodEnabled}
                      onChange={(e) => setMethodEnabled(e.target.checked)}
                      className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    Enabled at Checkout
                  </label>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="pm-cfg-label"
                      className="block text-[11px] font-medium text-slate-700 mb-1"
                    >
                      Display Name
                    </label>
                    <input
                      id="pm-cfg-label"
                      type="text"
                      required
                      value={methodLabel}
                      onChange={(e) => setMethodLabel(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="pm-cfg-hint"
                      className="block text-[11px] font-medium text-slate-700 mb-1"
                    >
                      Account / Routing Hint
                    </label>
                    <input
                      id="pm-cfg-hint"
                      type="text"
                      value={accountHint}
                      onChange={(e) => setAccountHint(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                </div>
                <div>
                  <label
                    htmlFor="pm-cfg-subtitle"
                    className="block text-[11px] font-medium text-slate-700 mb-1"
                  >
                    Customer Checkout Instruction Subtitle
                  </label>
                  <input
                    id="pm-cfg-subtitle"
                    type="text"
                    value={subtitle}
                    onChange={(e) => setSubtitle(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              {!canCertify && (
                <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
                  Bound Worker accounts cannot modify certified bank credentials or QRIS payloads. Ask your Business Owner to update certified merchant banking details.
                </div>
              )}

              {/* Certified Official Banking Standard Section */}
              <div className="space-y-4">
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500 flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5 text-indigo-600" aria-hidden="true" />
                    Official Merchant Certification Standard
                  </h3>
                  <div className="mt-2 grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <button
                      type="button"
                      disabled={!canCertify}
                      data-testid="cert-mode-emvco"
                      onClick={() => setMode('qris_emvco_payload')}
                      className={`p-2.5 rounded-lg border text-left text-xs transition-colors cursor-pointer disabled:opacity-60 ${
                        mode === 'qris_emvco_payload'
                          ? 'border-indigo-600 bg-indigo-50 text-indigo-950 font-semibold'
                          : 'border-slate-200 bg-white text-slate-700'
                      }`}
                    >
                      EMVCo QRIS MPM
                      <span className="block text-[10px] font-normal text-slate-500 mt-0.5">
                        ASPI TLV Tag 00–63 + CRC16
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={!canCertify}
                      data-testid="cert-mode-uploaded"
                      onClick={() => setMode('qris_uploaded_image')}
                      className={`p-2.5 rounded-lg border text-left text-xs transition-colors cursor-pointer disabled:opacity-60 ${
                        mode === 'qris_uploaded_image'
                          ? 'border-indigo-600 bg-indigo-50 text-indigo-950 font-semibold'
                          : 'border-slate-200 bg-white text-slate-700'
                      }`}
                    >
                      Official QRIS Image
                      <span className="block text-[10px] font-normal text-slate-500 mt-0.5">
                        PNG/JPG upload + NMID
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={!canCertify}
                      data-testid="cert-mode-klikbca"
                      onClick={() => setMode('bca_klikbca_va')}
                      className={`p-2.5 rounded-lg border text-left text-xs transition-colors cursor-pointer disabled:opacity-60 ${
                        mode === 'bca_klikbca_va'
                          ? 'border-indigo-600 bg-indigo-50 text-indigo-950 font-semibold'
                          : 'border-slate-200 bg-white text-slate-700'
                      }`}
                    >
                      KlikBCA Bisnis VA
                      <span className="block text-[10px] font-normal text-slate-500 mt-0.5">
                        Corporate ID + Numeric VA
                      </span>
                    </button>
                  </div>
                </div>

                {/* Common Registered Identity Fields */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label
                      htmlFor="pm-acquirer"
                      className="block text-[11px] font-medium text-slate-700 mb-1"
                    >
                      Acquirer / Bank *
                    </label>
                    <input
                      id="pm-acquirer"
                      type="text"
                      disabled={!canCertify}
                      value={acquirerName}
                      onChange={(e) => setAcquirerName(e.target.value)}
                      placeholder="Bank BCA / Merchant BCA"
                      className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500 disabled:bg-slate-100"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="pm-merchant-name"
                      className="block text-[11px] font-medium text-slate-700 mb-1"
                    >
                      Registered Merchant Name *
                    </label>
                    <input
                      id="pm-merchant-name"
                      type="text"
                      disabled={!canCertify}
                      value={merchantName}
                      onChange={(e) => setMerchantName(e.target.value)}
                      placeholder="PT TSN GADGET JAYA"
                      className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500 disabled:bg-slate-100"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="pm-merchant-city"
                      className="block text-[11px] font-medium text-slate-700 mb-1"
                    >
                      Merchant City (Tag 60) *
                    </label>
                    <input
                      id="pm-merchant-city"
                      type="text"
                      disabled={!canCertify}
                      value={merchantCity}
                      onChange={(e) => setMerchantCity(e.target.value)}
                      placeholder="Jakarta Pusat"
                      className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500 disabled:bg-slate-100"
                    />
                  </div>
                </div>

                {/* Mode-specific Credentials */}
                {mode === 'qris_emvco_payload' && (
                  <div className="space-y-2.5 p-3.5 rounded-lg bg-slate-50 border border-slate-200">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="pm-emvco-payload"
                        className="text-[11px] font-semibold text-slate-800"
                      >
                        Official EMVCo QRIS MPM Payload String (Tags 00–63) *
                      </label>
                      {canCertify && (
                        <button
                          type="button"
                          data-testid="load-sample-emvco-btn"
                          onClick={handleLoadSampleEmvco}
                          className="text-[11px] font-medium text-indigo-600 hover:text-indigo-800 cursor-pointer"
                        >
                          Generate Valid Sample TLV
                        </button>
                      )}
                    </div>
                    <textarea
                      id="pm-emvco-payload"
                      rows={3}
                      disabled={!canCertify}
                      value={emvcoStaticPayload}
                      onChange={(e) => setEmvcoStaticPayload(e.target.value)}
                      placeholder="00020101021126590013ID.CO.BCA.WWW..."
                      className="w-full px-3 py-2 text-[11px] font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500 disabled:bg-slate-100"
                    />
                    <div>
                      <label
                        htmlFor="pm-emvco-nmid"
                        className="block text-[11px] font-medium text-slate-700 mb-1"
                      >
                        NMID Printed on QRIS Card (Optional for EMVCo, Recommended)
                      </label>
                      <input
                        id="pm-emvco-nmid"
                        type="text"
                        disabled={!canCertify}
                        value={nmid}
                        onChange={(e) => setNmid(e.target.value)}
                        placeholder="ID1020030040056"
                        className="w-full px-3 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500 disabled:bg-slate-100"
                      />
                    </div>
                  </div>
                )}

                {mode === 'qris_uploaded_image' && (
                  <div className="space-y-3 p-3.5 rounded-lg bg-slate-50 border border-slate-200">
                    <div>
                      <label
                        htmlFor="pm-uploaded-nmid"
                        className="block text-[11px] font-medium text-slate-700 mb-1"
                      >
                        Official ASPI / Merchant BCA NMID (8+ chars) *
                      </label>
                      <input
                        id="pm-uploaded-nmid"
                        type="text"
                        disabled={!canCertify}
                        value={nmid}
                        onChange={(e) => setNmid(e.target.value)}
                        placeholder="ID1020030040056"
                        className="w-full px-3 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500 disabled:bg-slate-100"
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      <label className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium text-indigo-700 bg-white border border-indigo-200 hover:bg-indigo-50 rounded-lg cursor-pointer">
                        <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                        Upload Official QRIS PNG/JPG
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          disabled={!canCertify}
                          onChange={(e) => handleImageFileSelect(e, 'qr')}
                          className="sr-only"
                        />
                      </label>
                      {uploadedQrImageDataUrl && (
                        <div className="flex items-center gap-2">
                          <img
                            src={uploadedQrImageDataUrl}
                            alt="Uploaded Official QRIS"
                            className="w-12 h-12 rounded border border-slate-200 object-contain bg-white"
                          />
                          <span className="text-[11px] font-medium text-emerald-700">
                            QRIS image attached
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {mode === 'bca_klikbca_va' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-lg bg-slate-50 border border-slate-200">
                    <div>
                      <label
                        htmlFor="pm-bca-corp-id"
                        className="block text-[11px] font-medium text-slate-700 mb-1"
                      >
                        KlikBCA Bisnis Corporate ID *
                      </label>
                      <input
                        id="pm-bca-corp-id"
                        type="text"
                        disabled={!canCertify}
                        value={bcaCorporateId}
                        onChange={(e) => setBcaCorporateId(e.target.value)}
                        placeholder="TSNTECH99"
                        className="w-full px-3 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500 disabled:bg-slate-100"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="pm-bca-va"
                        className="block text-[11px] font-medium text-slate-700 mb-1"
                      >
                        BCA Virtual Account Number (8–20 digits) *
                      </label>
                      <input
                        id="pm-bca-va"
                        type="text"
                        disabled={!canCertify}
                        value={virtualAccountNumber}
                        onChange={(e) => setVirtualAccountNumber(e.target.value)}
                        placeholder="39010812345678"
                        className="w-full px-3 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500 disabled:bg-slate-100"
                      />
                    </div>
                  </div>
                )}

                {/* Settlement Bank Verification & Branding */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label
                      htmlFor="pm-settlement-holder"
                      className="block text-[11px] font-medium text-slate-700 mb-1"
                    >
                      Settlement Account Holder Name *
                    </label>
                    <input
                      id="pm-settlement-holder"
                      type="text"
                      disabled={!canCertify}
                      value={settlementHolderName}
                      onChange={(e) => setSettlementHolderName(e.target.value)}
                      placeholder="PT TSN Teknologi Nusantara"
                      className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500 disabled:bg-slate-100"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="pm-settlement-last4"
                      className="block text-[11px] font-medium text-slate-700 mb-1"
                    >
                      Last 4 Account Digits *
                    </label>
                    <input
                      id="pm-settlement-last4"
                      type="text"
                      maxLength={4}
                      disabled={!canCertify}
                      value={settlementAccountLast4}
                      onChange={(e) =>
                        setSettlementAccountLast4(e.target.value.replace(/\D/g, '').slice(0, 4))
                      }
                      placeholder="8842"
                      className="w-full px-3 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500 disabled:bg-slate-100"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="pm-counter-label"
                      className="block text-[11px] font-medium text-slate-700 mb-1"
                    >
                      Counter / Terminal Label
                    </label>
                    <input
                      id="pm-counter-label"
                      type="text"
                      disabled={!canCertify}
                      value={counterLabel}
                      onChange={(e) => setCounterLabel(e.target.value)}
                      placeholder="Cashier Desk A"
                      className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500 disabled:bg-slate-100"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="pm-nib-npwp"
                      className="block text-[11px] font-medium text-slate-700 mb-1"
                    >
                      NIB / NPWP (Optional)
                    </label>
                    <input
                      id="pm-nib-npwp"
                      type="text"
                      disabled={!canCertify}
                      value={nibOrNpwp}
                      onChange={(e) => setNibOrNpwp(e.target.value)}
                      placeholder="9120301849102"
                      className="w-full px-3 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500 disabled:bg-slate-100"
                    />
                  </div>
                </div>

                {/* Custom Brand Logo Upload */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="flex items-center gap-2.5">
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer">
                      <ImagePlus className="w-3.5 h-3.5 text-indigo-600" aria-hidden="true" />
                      Upload Brand Logo Badge
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        disabled={!canCertify}
                        onChange={(e) => handleImageFileSelect(e, 'logo')}
                        className="sr-only"
                      />
                    </label>
                    {customBrandLogoDataUrl && (
                      <div className="flex items-center gap-2">
                        <img
                          src={customBrandLogoDataUrl}
                          alt="Custom Store Logo"
                          className="w-7 h-7 rounded border border-slate-200 object-contain bg-white"
                        />
                        {canCertify && (
                          <button
                            type="button"
                            onClick={() => setCustomBrandLogoDataUrl('')}
                            className="text-[11px] text-rose-600 hover:underline cursor-pointer"
                          >
                            Remove
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Right 5 cols: Interactive Official Banking Compliance Checklist */}
            <aside
              data-testid="payment-banking-checklist"
              className="lg:col-span-5 bg-slate-50 border border-slate-200 rounded-xl p-5 space-y-4"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-indigo-600 shrink-0" aria-hidden="true" />
                  <h3 className="text-sm font-semibold text-slate-900">
                    Official Banking Compliance Checklist
                  </h3>
                </div>
                <span className="text-xs font-mono tabular-nums font-semibold text-indigo-700 whitespace-nowrap">
                  {completedTotal}/{checklist.totalChecksCount} verified
                </span>
              </div>

              <p className="text-[11px] text-slate-600 leading-relaxed">
                Blocks placeholder or unverified merchant data before your store can generate Quick-Pay QR codes under KlikBCA Bisnis &amp; ASPI QRIS standards.
              </p>

              {/* Interactive Visual QR Layout Compliance Guide */}
              <div
                data-testid="qr-visual-compliance-guide"
                className="bg-white border border-slate-200 rounded-lg p-3.5 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                    Visual QR Layout Guide
                  </span>
                  <div
                    role="group"
                    aria-label="Compare valid and invalid QR layouts"
                    className="inline-flex items-center gap-0.5 p-0.5 bg-slate-100 border border-slate-200 rounded-md"
                  >
                    <button
                      type="button"
                      data-testid="qr-guide-valid-tab"
                      onClick={() => setGuideTab('valid')}
                      className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        guideTab === 'valid'
                          ? 'bg-white text-emerald-800 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Valid Layout
                    </button>
                    <button
                      type="button"
                      data-testid="qr-guide-invalid-tab"
                      onClick={() => setGuideTab('invalid')}
                      className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        guideTab === 'invalid'
                          ? 'bg-white text-rose-800 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Invalid Examples
                    </button>
                  </div>
                </div>

                {guideTab === 'valid' ? (
                  <div
                    data-testid="qr-guide-valid-panel"
                    className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center"
                  >
                    <div className="sm:col-span-5 flex flex-col items-center justify-center p-2.5 rounded-lg border border-emerald-200 bg-emerald-50/40">
                      <svg
                        viewBox="0 0 120 132"
                        className="w-24 h-28 bg-white rounded border border-slate-200 p-1.5"
                        aria-label="Valid Official QRIS and KlikBCA Merchant Layout Diagram"
                      >
                        <rect x="6" y="4" width="108" height="14" rx="2" fill="#0F172A" />
                        <text
                          x="60"
                          y="13.5"
                          textAnchor="middle"
                          fontSize="6.5"
                          fontWeight="700"
                          fill="#FFFFFF"
                        >
                          QRIS · MERCHANT BCA
                        </text>
                        {/* 3 crisp corner finder patterns + quiet zone */}
                        <rect x="14" y="24" width="22" height="22" fill="none" stroke="#0F172A" strokeWidth="4" />
                        <rect x="20" y="30" width="10" height="10" fill="#0F172A" />
                        <rect x="84" y="24" width="22" height="22" fill="none" stroke="#0F172A" strokeWidth="4" />
                        <rect x="90" y="30" width="10" height="10" fill="#0F172A" />
                        <rect x="14" y="74" width="22" height="22" fill="none" stroke="#0F172A" strokeWidth="4" />
                        <rect x="20" y="80" width="10" height="10" fill="#0F172A" />
                        {/* Crisp data modules */}
                        <rect x="44" y="26" width="8" height="8" fill="#0F172A" />
                        <rect x="58" y="26" width="8" height="8" fill="#0F172A" />
                        <rect x="44" y="40" width="16" height="8" fill="#0F172A" />
                        <rect x="68" y="40" width="8" height="16" fill="#0F172A" />
                        <rect x="16" y="54" width="16" height="8" fill="#0F172A" />
                        <rect x="40" y="54" width="20" height="12" fill="#0F172A" />
                        <rect x="84" y="54" width="20" height="8" fill="#0F172A" />
                        <rect x="44" y="74" width="12" height="8" fill="#0F172A" />
                        <rect x="66" y="74" width="18" height="8" fill="#0F172A" />
                        <rect x="44" y="88" width="24" height="8" fill="#0F172A" />
                        <rect x="82" y="82" width="20" height="14" fill="#0F172A" />
                        {/* Official NMID & CRC footer */}
                        <text x="60" y="110" textAnchor="middle" fontSize="6" fontFamily="monospace" fill="#047857">
                          NMID: ID1020030040056
                        </text>
                        <text x="60" y="122" textAnchor="middle" fontSize="5.5" fontFamily="monospace" fill="#475569">
                          TAG 59/60 · CRC16 OK
                        </text>
                      </svg>
                    </div>
                    <div className="sm:col-span-7 space-y-1.5 text-[11px] text-slate-700">
                      <p className="font-semibold text-emerald-800 flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
                        Compliant ASPI QRIS / KlikBCA Card
                      </p>
                      <ul className="space-y-1 text-[11px] text-slate-600 leading-snug">
                        <li>• Intact white quiet zone &amp; all 3 dark corner finder squares.</li>
                        <li>• Printed official NMID (Tag 51) or KlikBCA Corporate ID + VA.</li>
                        <li>• Matching Merchant Name (Tag 59), City (Tag 60), &amp; valid CRC-16 (Tag 63).</li>
                      </ul>
                    </div>
                  </div>
                ) : (
                  <div data-testid="qr-guide-invalid-panel" className="space-y-2.5">
                    <div className="grid grid-cols-3 gap-1.5">
                      {(
                        [
                          { id: 'cropped_nmid', label: 'Missing NMID' },
                          { id: 'placeholder_crc', label: 'Fake / Bad CRC' },
                          { id: 'personal_p2p', label: 'Personal P2P' },
                        ] as const
                      ).map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          data-testid={`qr-invalid-scenario-${item.id}`}
                          onClick={() => setInvalidScenario(item.id)}
                          className={`px-2 py-1 text-[10px] font-medium rounded border cursor-pointer transition-colors ${
                            invalidScenario === item.id
                              ? 'bg-rose-50 text-rose-800 border-rose-300 font-semibold'
                              : 'bg-slate-50 text-slate-600 border-slate-200 hover:text-slate-900'
                          }`}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
                      <div className="sm:col-span-5 flex flex-col items-center justify-center p-2.5 rounded-lg border border-rose-200 bg-rose-50/40">
                        {invalidScenario === 'cropped_nmid' && (
                          <svg
                            viewBox="0 0 120 132"
                            className="w-24 h-28 bg-white rounded border border-rose-200 p-1"
                            aria-label="Invalid Cropped QR with Missing NMID"
                          >
                            <rect x="2" y="2" width="116" height="128" fill="none" stroke="#E11D48" strokeDasharray="4 3" strokeWidth="1.5" />
                            {/* Top-left clipped off corner */}
                            <rect x="2" y="16" width="18" height="18" fill="none" stroke="#64748B" strokeWidth="3" />
                            <rect x="86" y="16" width="22" height="22" fill="none" stroke="#0F172A" strokeWidth="4" />
                            {/* Missing bottom-left finder */}
                            <text x="26" y="88" textAnchor="middle" fontSize="6" fontFamily="monospace" fill="#E11D48">
                              CUT OFF
                            </text>
                            <rect x="44" y="42" width="44" height="24" fill="#CBD5E1" />
                            <text x="60" y="110" textAnchor="middle" fontSize="6" fontFamily="monospace" fill="#E11D48">
                              NMID: MISSING
                            </text>
                            <line x1="16" y1="22" x2="104" y2="102" stroke="#E11D48" strokeWidth="2.5" />
                          </svg>
                        )}
                        {invalidScenario === 'placeholder_crc' && (
                          <svg
                            viewBox="0 0 120 132"
                            className="w-24 h-28 bg-white rounded border border-rose-200 p-1"
                            aria-label="Invalid Placeholder Credentials and Failed CRC-16"
                          >
                            <rect x="8" y="6" width="104" height="14" rx="2" fill="#9F1239" />
                            <text x="60" y="15.5" textAnchor="middle" fontSize="6" fontWeight="700" fill="#FFFFFF">
                              TEST / DEMO 0000
                            </text>
                            <rect x="16" y="28" width="20" height="20" fill="none" stroke="#64748B" strokeWidth="3" />
                            <rect x="84" y="28" width="20" height="20" fill="none" stroke="#64748B" strokeWidth="3" />
                            <rect x="44" y="42" width="32" height="24" fill="none" stroke="#E11D48" strokeDasharray="3 2" strokeWidth="1.5" />
                            <text x="60" y="56" textAnchor="middle" fontSize="6" fontFamily="monospace" fill="#E11D48">
                              XXXX1234
                            </text>
                            <text x="60" y="108" textAnchor="middle" fontSize="6" fontFamily="monospace" fill="#E11D48">
                              CRC16: FFFF (BAD)
                            </text>
                            <text x="60" y="121" textAnchor="middle" fontSize="5.5" fontFamily="monospace" fill="#9F1239">
                              BLOCKED BY SYSTEM
                            </text>
                          </svg>
                        )}
                        {invalidScenario === 'personal_p2p' && (
                          <svg
                            viewBox="0 0 120 132"
                            className="w-24 h-28 bg-white rounded border border-rose-200 p-1"
                            aria-label="Invalid Personal P2P Wallet Transfer QR"
                          >
                            <rect x="8" y="6" width="104" height="14" rx="2" fill="#475569" />
                            <text x="60" y="15.5" textAnchor="middle" fontSize="6" fontWeight="700" fill="#FFFFFF">
                              PERSONAL WALLET QR
                            </text>
                            <rect x="18" y="28" width="18" height="18" fill="none" stroke="#334155" strokeWidth="3" />
                            <rect x="84" y="28" width="18" height="18" fill="none" stroke="#334155" strokeWidth="3" />
                            <rect x="18" y="72" width="18" height="18" fill="none" stroke="#334155" strokeWidth="3" />
                            <circle cx="60" cy="59" r="11" fill="#F1F5F9" stroke="#E11D48" strokeWidth="1.5" />
                            <text x="60" y="61" textAnchor="middle" fontSize="5.5" fontWeight="700" fill="#E11D48">
                              NO P2P
                            </text>
                            <text x="60" y="108" textAnchor="middle" fontSize="6" fontFamily="monospace" fill="#E11D48">
                              NO TAG 26 / 51
                            </text>
                            <text x="60" y="121" textAnchor="middle" fontSize="5.5" fontFamily="monospace" fill="#9F1239">
                              UNVERIFIED MERCHANT
                            </text>
                          </svg>
                        )}
                      </div>

                      <div className="sm:col-span-7 space-y-1 text-[11px] text-slate-700">
                        <p className="font-semibold text-rose-800 flex items-center gap-1">
                          <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" aria-hidden="true" />
                          {invalidScenario === 'cropped_nmid'
                            ? 'Rejected: Cropped Finder / Missing NMID'
                            : invalidScenario === 'placeholder_crc'
                              ? 'Rejected: Placeholder Digits / Bad CRC-16'
                              : 'Rejected: Personal P2P Transfer QR'}
                        </p>
                        <p className="text-[11px] text-slate-600 leading-snug">
                          {invalidScenario === 'cropped_nmid'
                            ? 'Cropping the white quiet zone or finder squares breaks mobile banking cameras, and missing NMID prevents ASPI merchant audit.'
                            : invalidScenario === 'placeholder_crc'
                              ? 'Dummy sequences (0000, 1234, TEST) or corrupted EMVCo Tag 63 CRC-16 checksums are automatically blocked before saving.'
                              : 'Personal wallet transfer screenshots lack Merchant Tag 26/51 & KlikBCA settlement binding, causing failed payment reconciliation.'}
                        </p>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Automated Verification Checks */}
              <div className="space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Live Credential Checks ({checklist.autoPassedCount}/4)
                </p>
                <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
                  {checklist.autoChecks.map((check) => (
                    <div key={check.id} className="p-3 space-y-1">
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs font-medium text-slate-900 flex items-center gap-1.5">
                          {check.passed ? (
                            <CheckCircle2
                              className="w-3.5 h-3.5 text-emerald-600 shrink-0"
                              aria-hidden="true"
                            />
                          ) : (
                            <AlertTriangle
                              className="w-3.5 h-3.5 text-amber-600 shrink-0"
                              aria-hidden="true"
                            />
                          )}
                          {check.label}
                        </span>
                        <span
                          className={`text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                            check.passed ? 'text-emerald-700' : 'text-amber-700'
                          }`}
                        >
                          {check.passed ? 'Pass' : 'Action Needed'}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 leading-relaxed pl-5">
                        {check.detail}
                      </p>
                      <p className="text-[10px] font-mono text-slate-400 pl-5">
                        Standard: {check.standardRef}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Interactive Owner Attestation Checkboxes */}
              <div className="space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Business Owner Attestations ({checklist.manualCheckedCount}/3)
                </p>
                <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
                  {checklist.manualItems.map((item) => (
                    <label
                      key={item.key}
                      className="p-3 flex items-start gap-2.5 cursor-pointer hover:bg-slate-50/70"
                    >
                      <input
                        type="checkbox"
                        disabled={!canCertify}
                        data-testid={`checklist-attest-${item.key}`}
                        checked={item.checked}
                        onChange={(e) =>
                          setAttestations((prev) => ({
                            ...prev,
                            [item.key]: e.target.checked,
                          }))
                        }
                        className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-slate-900">{item.label}</p>
                        <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                          {item.guidance}
                        </p>
                      </div>
                    </label>
                  ))}
                </div>
              </div>
            </aside>
          </div>

          {errorMsg && (
            <div className="mx-6 mb-4 p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs font-medium text-rose-800">
              {errorMsg}
            </div>
          )}

          {/* Footer Action Bar */}
          <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-2 text-xs text-slate-600">
              <QrCode className="w-4 h-4 text-indigo-600 shrink-0" aria-hidden="true" />
              <span>
                {checklist.readyToCertify
                  ? 'All banking checks & owner attestations satisfied.'
                  : 'Complete highlighted checks & attestations to certify QR generation.'}
              </span>
            </div>

            <div className="flex items-center gap-2.5 ml-auto">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                data-testid="save-payment-config-modal-btn"
                className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-lg cursor-pointer whitespace-nowrap"
              >
                {saving
                  ? 'Certifying...'
                  : canCertify
                    ? 'Save Payment Config & Certify Merchant'
                    : 'Save Checkout Method Settings'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
