import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  Film,
  Image as ImageIcon,
  MapPin,
  RefreshCw,
  Send,
  ShoppingBag,
  Trash2,
} from 'lucide-react';
import type {
  ChatMessage,
  DriveArchiveFile,
  OrderLineItem,
  OrderRecord,
  StoreBot,
} from '../types';
import {
  buildBotFolderPaths,
  buildDriveFileName,
  classifyCustomerIntent,
  formatDateStamp,
  resolveRootCategoryForRecord,
} from '../utils/driveNaming';
import {
  calculateMultiCourierOngkir,
  formatDistrictLabel,
  INDONESIAN_DISTRICTS,
} from '../utils/ongkirLogic';
import {
  buildTransactionJournalReport,
  buildWhatsAppUrl,
  calculateOrderTotals,
  flattenStoreProducts,
  formatIDR,
  getActivePaymentMethods,
  parseChatProductSelection,
  sanitizeSafeExternalUrl,
} from '../utils/posLogic';
import { buildDeterministicStoreReply } from '../utils/storeBotReplyLogic';
import { ProductImage } from './ProductImage';

interface DiscordSimulatorViewProps {
  stores: StoreBot[];
  activeStore: StoreBot;
  sessionToken: string | null;
  onSelectStore: (storeId: string) => void;
  onOrderCreated: (order: OrderRecord) => void;
  onArchiveCreated: (file: DriveArchiveFile) => void;
  onOpenTracking: (courier: string, awb: string) => void;
}

export function DiscordSimulatorView({
  stores,
  activeStore,
  sessionToken,
  onSelectStore,
  onOrderCreated,
  onArchiveCreated,
  onOpenTracking,
}: DiscordSimulatorViewProps) {
  const [customerName, setCustomerName] = useState('Budi Santoso');
  const [customerId, setCustomerId] = useState('CUST4821');

  const [messagesByStore, setMessagesByStore] = useState<Record<string, ChatMessage[]>>({});
  const [chatInput, setChatInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [chatError, setChatError] = useState('');

  // Order cart + Play Store checkout state
  const [cartItems, setCartItems] = useState<OrderLineItem[]>([]);
  const [shippingPricingMode, setShippingPricingMode] = useState<'zone' | 'ongkir'>('ongkir');
  const [selectedZoneId, setSelectedZoneId] = useState<string>(
    activeStore.deliveryZones[0]?.id ?? ''
  );
  const [destDistrictId, setDestDistrictId] = useState<string>('bdg-bandung-wetan');
  const [packageWeightKg, setPackageWeightKg] = useState<string>('1');
  const [dimLengthCm, setDimLengthCm] = useState<string>('');
  const [dimWidthCm, setDimWidthCm] = useState<string>('');
  const [dimHeightCm, setDimHeightCm] = useState<string>('');
  const [selectedCourierQuoteId, setSelectedCourierQuoteId] = useState<string>('jne-reg');

  const [shippingAddress, setShippingAddress] = useState(
    'Jl. Sudirman Kav. 21, Jakarta Selatan'
  );
  const [selectedPaymentId, setSelectedPaymentId] = useState<string>('');
  const [activeOrderError, setActiveOrderError] = useState<OrderRecord | null>(null);
  const [lastCompletedOrder, setLastCompletedOrder] = useState<OrderRecord | null>(null);
  const [lastSyncedFileName, setLastSyncedFileName] = useState<string>('');
  const [copiedDisputeJournal, setCopiedDisputeJournal] = useState(false);

  const threadEndRef = useRef<HTMLDivElement>(null);

  const numberedProducts = flattenStoreProducts(activeStore);
  const activePayments = getActivePaymentMethods(activeStore.paymentMethods);
  const effectivePaymentId = activePayments.some((p) => p.id === selectedPaymentId)
    ? selectedPaymentId
    : activePayments[0]?.id ?? '';

  const effectiveZoneId = activeStore.deliveryZones.some((z) => z.id === selectedZoneId)
    ? selectedZoneId
    : activeStore.deliveryZones[0]?.id ?? '';

  const ongkirEstimate = calculateMultiCourierOngkir({
    originDistrictId: activeStore.originDistrictId ?? 'jkt-sawah-besar',
    destinationDistrictId: destDistrictId,
    weightKg: Math.max(0.1, Number.parseFloat(packageWeightKg) || 1),
    lengthCm: Number.parseFloat(dimLengthCm) || undefined,
    widthCm: Number.parseFloat(dimWidthCm) || undefined,
    heightCm: Number.parseFloat(dimHeightCm) || undefined,
    sortBy: 'cheapest',
  });
  const selectedOngkirQuote =
    ongkirEstimate.quotes.find((q) => q.id === selectedCourierQuoteId) ??
    ongkirEstimate.quotes[0];

  const ongkirOverride =
    shippingPricingMode === 'ongkir' && selectedOngkirQuote
      ? {
          fee: selectedOngkirQuote.totalFeeIDR,
          label: `${selectedOngkirQuote.serviceName} (${ongkirEstimate.origin.kecamatan} → ${ongkirEstimate.destination.kecamatan}, ${selectedOngkirQuote.chargeableWeightKg} kg)`,
        }
      : null;

  const totals = calculateOrderTotals(cartItems, activeStore, effectiveZoneId, ongkirOverride);

  const currentMessages: ChatMessage[] = messagesByStore[activeStore.id] ?? [
    {
      id: `welcome-${activeStore.id}`,
      role: 'assistant',
      authorName: activeStore.discordConfig.botHandle,
      content: activeStore.greetingMessage,
      timestamp: 'Now',
      embedType: 'catalog',
    },
  ];

  useEffect(() => {
    setCartItems([]);
    setActiveOrderError(null);
    setLastCompletedOrder(null);
    setChatError('');
  }, [activeStore.id]);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [currentMessages.length]);

  const appendMessage = (storeId: string, msg: ChatMessage) => {
    setMessagesByStore((prev) => {
      const existing = prev[storeId] ?? [
        {
          id: `welcome-${storeId}`,
          role: 'assistant',
          authorName: activeStore.discordConfig.botHandle,
          content: activeStore.greetingMessage,
          timestamp: 'Now',
          embedType: 'catalog',
        },
      ];
      return {
        ...prev,
        [storeId]: [...existing, msg],
      };
    });
  };

  const syncRecordToBackend = async (
    recordType: 'order' | 'log' | 'chat',
    intentSourceText: string,
    payload: Record<string, unknown>
  ): Promise<DriveArchiveFile> => {
    const dateStamp = formatDateStamp(new Date());
    const specificIntent = classifyCustomerIntent(intentSourceText);
    const { fileName, recordId } = buildDriveFileName({
      storeName: activeStore.storeName,
      dateStamp,
      customerId,
      customerName,
      specificIntent,
      recordType,
    });
    const rootCategory = resolveRootCategoryForRecord(recordType);
    const folderPath = buildBotFolderPaths(activeStore.id)[rootCategory];

    const record: DriveArchiveFile = {
      id: `arc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      fileName,
      rootCategory,
      folderPath,
      storeId: activeStore.id,
      storeName: activeStore.storeName,
      customerId,
      customerName,
      intentTag: specificIntent,
      recordType,
      recordId,
      createdAt: new Date().toISOString(),
      syncStatus: 'saved_local_mirror',
      payload,
    };

    try {
      const res = await fetch('/api/drive/sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
        },
        body: JSON.stringify(record),
      });
      if (res.ok) {
        const data = await res.json();
        record.syncStatus = data.syncStatus ?? 'saved_local_mirror';
        record.driveWebViewLink = data.driveWebViewLink;
      }
    } catch {
      // Keep local archive entry intact even if network call fails
    }

    setLastSyncedFileName(`${folderPath}${fileName}`);
    onArchiveCreated(record);
    return record;
  };

  const toggleCartProduct = (productId: string) => {
    const prod = numberedProducts.find((p) => p.id === productId);
    if (!prod) return;

    setCartItems((prev) => {
      const exists = prev.find((item) => item.productId === productId);
      if (exists) {
        return prev.filter((item) => item.productId !== productId);
      }
      return [
        ...prev,
        {
          productId: prod.id,
          productName: prod.name,
          categoryName: prod.categoryName,
          unitPrice: prod.price,
          quantity: 1,
        },
      ];
    });
  };

  const addProductsToCart = (productIds: string[]) => {
    setCartItems((prev) => {
      const next = [...prev];
      for (const pid of productIds) {
        const prod = numberedProducts.find((p) => p.id === pid);
        if (!prod) continue;
        const existingIdx = next.findIndex((i) => i.productId === pid);
        if (existingIdx >= 0) {
          next[existingIdx] = { ...next[existingIdx], quantity: next[existingIdx].quantity + 1 };
        } else {
          next.push({
            productId: prod.id,
            productName: prod.name,
            categoryName: prod.categoryName,
            unitPrice: prod.price,
            quantity: 1,
          });
        }
      }
      return next;
    });
  };

  const sendChatText = async (overrideText?: string) => {
    const text = (overrideText ?? chatInput).trim();
    if (!text || isSending) return;

    setChatInput('');
    setChatError('');

    const intent = classifyCustomerIntent(text);
    const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      authorName: customerName || 'Customer',
      content: text,
      timestamp: nowTime,
      intentTag: intent,
    };
    appendMessage(activeStore.id, userMsg);

    // Check if customer typed product numbers like "1", "1, 2", or "buy 1 and 2"
    const parsedProducts = parseChatProductSelection(text, numberedProducts);
    if (parsedProducts.length > 0) {
      addProductsToCart(parsedProducts.map((p) => p.id));
    }

    setIsSending(true);
    try {
      const replyText = buildDeterministicStoreReply({
        store: activeStore,
        message: text,
        parsedProducts,
      });

      const botMsg: ChatMessage = {
        id: `bot-${Date.now()}`,
        role: 'assistant',
        authorName: activeStore.discordConfig.botHandle,
        content: replyText,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        intentTag: intent,
      };
      appendMessage(activeStore.id, botMsg);

      await syncRecordToBackend('chat', text, {
        parsedProducts: parsedProducts.map((p) => p.name),
        exchange: [
          { role: 'user', author: customerName, content: text },
          { role: 'assistant', author: activeStore.discordConfig.botHandle, content: replyText },
        ],
      });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Unable to process bot message.';
      setChatError(errMsg);
    } finally {
      setIsSending(false);
    }
  };

  const handleChatSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendChatText();
  };

  const handleMediaUpload = async (
    e: ChangeEvent<HTMLInputElement>,
    kind: 'image' | 'video'
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (file.size > 18 * 1024 * 1024) {
      setChatError('Media file exceeds 18MB preview upload limit. Use a smaller image or short clip.');
      return;
    }

    setChatError('');

    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const dataUrl = String(reader.result ?? '');
        if (!dataUrl) throw new Error('Unable to read uploaded file.');

        const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        appendMessage(activeStore.id, {
          id: `media-user-${Date.now()}`,
          role: 'user',
          authorName: customerName,
          content:
            kind === 'video'
              ? `Uploaded video "${file.name}" for unboxing or support inspection.`
              : `Uploaded photo "${file.name}" for receipt or product verification.`,
          timestamp: nowTime,
          attachment: {
            name: file.name,
            mimeType: file.type,
            kind,
            previewUrl: dataUrl,
          },
        });

        const acknowledgement = `Received ${kind} "${file.name}" for ${activeStore.storeName}. Attachment metadata has been archived to store logs for admin review.`;

        appendMessage(activeStore.id, {
          id: `media-bot-${Date.now()}`,
          role: 'assistant',
          authorName: activeStore.discordConfig.botHandle,
          content: acknowledgement,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          intentTag: kind === 'video' ? 'complaint' : 'order-detail',
        });

        await syncRecordToBackend(
          'chat',
          kind === 'video' ? 'complaint video attachment' : 'order payment proof photo',
          {
            mediaFileName: file.name,
            mediaType: file.type || (kind === 'video' ? 'video/mp4' : 'image/jpeg'),
            acknowledgement,
          }
        );
      } catch (err) {
        setChatError(err instanceof Error ? err.message : 'Unable to attach media file.');
      }
    };
    reader.readAsDataURL(file);
  };

  const handleCheckout = async (simulateError: boolean) => {
    if (cartItems.length === 0) return;
    const paymentMethod = activePayments.find((p) => p.id === effectivePaymentId);
    if (!paymentMethod) return;

    const dateStamp = formatDateStamp(new Date());
    const { fileName, recordId } = buildDriveFileName({
      storeName: activeStore.storeName,
      dateStamp,
      customerId,
      customerName,
      specificIntent: simulateError ? 'payment-dispute' : 'order-detail',
      recordType: 'order',
    });

    const randomCode = Math.floor(100000 + Math.random() * 899999);
    const order: OrderRecord = {
      orderId: recordId,
      purchaseCode: `TSN-TRX-${randomCode}`,
      transactionJournalId: `ITJ-${dateStamp}-${String(randomCode).slice(0, 5)}`,
      storeId: activeStore.id,
      storeName: activeStore.storeName,
      customerId,
      customerName,
      items: cartItems,
      subtotal: totals.subtotal,
      deliveryFee: totals.deliveryFee,
      total: totals.total,
      requiresShipping: totals.requiresShipping,
      shippingAddress: totals.requiresShipping ? shippingAddress : undefined,
      deliveryZoneLabel: totals.requiresShipping ? totals.selectedZoneLabel : undefined,
      courierCode: totals.requiresShipping
        ? shippingPricingMode === 'ongkir' && selectedOngkirQuote
          ? selectedOngkirQuote.courierCode === 'JNT_CARGO'
            ? 'JNT'
            : selectedOngkirQuote.courierCode
          : 'JNE'
        : undefined,
      waybillNumber: totals.requiresShipping ? `JNE01288${String(randomCode)}` : undefined,
      paymentMethodLabel: paymentMethod.label,
      status: simulateError ? 'error' : 'paid',
      createdAt: new Date().toISOString(),
      driveFileName: fileName,
    };

    if (simulateError) {
      setActiveOrderError(order);
      setLastCompletedOrder(null);
      appendMessage(activeStore.id, {
        id: `err-${Date.now()}`,
        role: 'assistant',
        authorName: activeStore.discordConfig.botHandle,
        content: `Transaction ${order.purchaseCode} encountered a gateway timeout (${paymentMethod.label}). Click "Refresh Transaction" to re-check status, or if you have already paid, use "Report Paid Issue to Admin" with Transaction Journal ${order.transactionJournalId}.`,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        embedType: 'error-recovery',
        relatedOrderId: order.orderId,
      });

      await syncRecordToBackend('log', 'payment error transaction dispute', {
        event: 'PAYMENT_GATEWAY_TIMEOUT',
        order,
      });
    } else {
      setActiveOrderError(null);
      setLastCompletedOrder(order);
      onOrderCreated(order);

      appendMessage(activeStore.id, {
        id: `receipt-${Date.now()}`,
        role: 'assistant',
        authorName: activeStore.discordConfig.botHandle,
        content: `Payment confirmed via ${paymentMethod.label}! Order ${order.orderId} (Purchased Code: ${order.purchaseCode}, Total: ${formatIDR(order.total)})${
          order.waybillNumber
            ? ` has been assigned waybill ${order.waybillNumber} (${order.courierCode}).`
            : ' is ready for instant digital fulfillment (no shipping required).'
        }`,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        embedType: 'order-receipt',
        relatedOrderId: order.orderId,
      });

      await syncRecordToBackend('order', 'order checkout receipt', {
        order,
      });
      setCartItems([]);
    }
  };

  const handleRefreshFailedOrder = async () => {
    if (!activeOrderError) return;
    const recovered: OrderRecord = { ...activeOrderError, status: 'paid' };
    setActiveOrderError(null);
    setLastCompletedOrder(recovered);
    onOrderCreated(recovered);
    setCartItems([]);

    appendMessage(activeStore.id, {
      id: `recovered-${Date.now()}`,
      role: 'assistant',
      authorName: activeStore.discordConfig.botHandle,
      content: `Transaction refreshed successfully! Order ${recovered.orderId} (${recovered.purchaseCode}) is now confirmed PAID.`,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    });

    await syncRecordToBackend('order', 'order detail refreshed settlement', {
      order: recovered,
      recoveredFromError: true,
    });
  };

  return (
    <div className="space-y-6">
      {/* Header Controls */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900">
            Live Discord Bot Simulator
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Test automated catalog replies, tap or type product numbers, attach receipt photos or unboxing videos, and verify Play Store-style checkout without external API keys.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <label htmlFor="sim-store-select" className="text-xs font-medium text-slate-600">
              Store Bot:
            </label>
            <select
              id="sim-store-select"
              value={activeStore.id}
              onChange={(e) => onSelectStore(e.target.value)}
              className="px-3 py-2 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-900"
            >
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.id} — {s.storeName}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Main Split Workspace: Left Discord Channel + Right Interactive POS Checkout */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* LEFT: Authentic Discord Channel Viewport */}
        <section className="xl:col-span-7 bg-[#313338] text-slate-100 rounded-xl border border-slate-800 overflow-hidden flex flex-col min-h-[680px]">
          {/* Discord Channel Top Header */}
          <div className="px-5 py-3.5 bg-[#2B2D31] border-b border-white/10 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-white">
                # order-desk-{activeStore.id}
              </p>
              <p className="text-xs text-slate-300">
                {activeStore.discordConfig.botHandle} · {activeStore.storeName}
              </p>
            </div>
            <div className="flex items-center gap-2 text-xs">
              <label htmlFor="sim-customer-name" className="sr-only">
                Simulated customer name
              </label>
              <input
                id="sim-customer-name"
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                className="w-32 px-2 py-1 text-xs bg-[#1E1F22] border border-white/10 rounded text-slate-100"
                title="Customer Display Name (used in Drive filename)"
              />
              <label htmlFor="sim-customer-id" className="sr-only">
                Simulated customer ID
              </label>
              <input
                id="sim-customer-id"
                type="text"
                value={customerId}
                onChange={(e) => setCustomerId(e.target.value)}
                className="w-24 px-2 py-1 text-xs font-mono bg-[#1E1F22] border border-white/10 rounded text-slate-200"
                title="Customer ID (used in Drive filename & 101/102/103 record ID)"
              />
            </div>
          </div>

          {/* Scrollable Discord Messages Thread */}
          <div className="flex-1 p-5 space-y-5 overflow-y-auto max-h-[500px]">
            {currentMessages.map((msg) => (
              <div key={msg.id} className="flex items-start gap-3">
                <div
                  className={`w-9 h-9 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${
                    msg.role === 'assistant'
                      ? 'bg-[#5865F2] text-white'
                      : 'bg-slate-600 text-white'
                  }`}
                >
                  {msg.role === 'assistant' ? 'TSN' : msg.authorName.slice(0, 2).toUpperCase()}
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-baseline gap-2">
                    <span className="text-sm font-semibold text-white">{msg.authorName}</span>
                    {msg.role === 'assistant' && (
                      <span className="text-[11px] font-mono text-indigo-300">APP</span>
                    )}
                    <span className="text-[11px] text-slate-400">{msg.timestamp}</span>
                  </div>

                  <p className="mt-1 text-sm text-slate-100 whitespace-pre-wrap leading-relaxed">
                    {msg.content}
                  </p>

                  {/* Media attachment preview */}
                  {msg.attachment && (
                    <div className="mt-2.5 max-w-xs border border-white/10 rounded-lg overflow-hidden bg-[#2B2D31]">
                      {msg.attachment.kind === 'video' ? (
                        <video
                          src={msg.attachment.previewUrl}
                          controls
                          className="w-full max-h-48 object-cover"
                        />
                      ) : (
                        <img
                          src={msg.attachment.previewUrl}
                          alt={msg.attachment.name}
                          className="w-full max-h-48 object-cover"
                        />
                      )}
                      <p className="px-2.5 py-1.5 text-[11px] font-mono text-slate-300 truncate">
                        {msg.attachment.name}
                      </p>
                    </div>
                  )}

                  {/* Interactive Discord Catalog Embed on Welcome Message */}
                  {msg.embedType === 'catalog' && (
                    <div className="mt-3 bg-[#2B2D31] border border-white/10 rounded-lg p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-semibold text-white">
                          {activeStore.storeName} — Tap any product or type item numbers (e.g. &ldquo;1, 2&rdquo;)
                        </p>
                        <span className="text-[11px] font-mono text-slate-300">
                          {numberedProducts.length} items
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {numberedProducts.map((prod) => {
                          const isSelected = cartItems.some((c) => c.productId === prod.id);
                          return (
                            <button
                              key={prod.id}
                              type="button"
                              onClick={() => toggleCartProduct(prod.id)}
                              className={`text-left p-2.5 rounded-lg border transition-colors flex items-start gap-2.5 cursor-pointer ${
                                isSelected
                                  ? 'bg-[#5865F2]/25 border-[#5865F2]'
                                  : 'bg-[#1E1F22] border-white/10 hover:border-white/25'
                              }`}
                            >
                              <ProductImage
                                src={prod.imageUrl}
                                alt={prod.name}
                                className="w-12 h-12 rounded object-cover shrink-0"
                              />
                              <div className="min-w-0 flex-1">
                                <p className="text-xs font-semibold text-white line-clamp-1">
                                  #{prod.indexNumber} {prod.name}
                                </p>
                                <p className="text-[11px] text-slate-300 mt-0.5 line-clamp-1">
                                  {prod.categoryName}
                                </p>
                                <p className="text-xs font-mono font-semibold text-emerald-300 mt-1 tabular-nums">
                                  {formatIDR(prod.price)}
                                </p>
                              </div>
                            </button>
                          );
                        })}
                      </div>

                      {/* Embedded WhatsApp & Official Marketplaces */}
                      {activeStore.channels.length > 0 && (
                        <div className="pt-2 border-t border-white/10 flex flex-wrap items-center gap-2">
                          {activeStore.channels.map((ch) => {
                            const href =
                              ch.type === 'whatsapp'
                                ? buildWhatsAppUrl(ch.value)
                                : sanitizeSafeExternalUrl(ch.value);
                            if (!href) return null;
                            return (
                              <a
                                key={ch.id}
                                href={href}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-100 bg-[#1E1F22] hover:bg-[#3F4147] border border-white/10 rounded-md"
                              >
                                <span
                                  className="w-4 h-4 rounded text-[9px] font-bold flex items-center justify-center text-white"
                                  style={{ backgroundColor: ch.accentHex }}
                                >
                                  {ch.logoBadge}
                                </span>
                                <span>{ch.name}</span>
                                <ExternalLink className="w-3 h-3 text-slate-400" aria-hidden="true" />
                              </a>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))}

            <div ref={threadEndRef} />
          </div>

          {/* Quick Prompt Bar */}
          <div className="px-4 py-2.5 bg-[#2B2D31] border-t border-white/10 flex flex-wrap gap-2">
            {[
              'What are your operating hours?',
              'What products do you sell?',
              'buy 1 and 2',
              'How do I check my JNE package location?',
            ].map((prompt) => (
              <button
                key={prompt}
                type="button"
                onClick={() => void sendChatText(prompt)}
                className="px-2.5 py-1 text-xs text-slate-200 bg-[#1E1F22] hover:bg-[#3F4147] border border-white/10 rounded-md transition-colors cursor-pointer"
              >
                {prompt}
              </button>
            ))}
          </div>

          {/* Error Notice */}
          {chatError && (
            <div className="px-4 py-2 bg-rose-950/80 border-t border-rose-500/40 text-xs text-rose-200 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{chatError}</span>
            </div>
          )}

          {/* Chat Input + Multimodal Photo/Video Upload Bar */}
          <form
            onSubmit={handleChatSubmit}
            className="p-3.5 bg-[#2B2D31] border-t border-white/10 flex items-center gap-2"
          >
            <label
              title="Attach receipt or product photo"
              className="p-2 text-slate-300 hover:text-white bg-[#1E1F22] hover:bg-[#3F4147] border border-white/10 rounded-lg cursor-pointer shrink-0"
            >
              <ImageIcon className="w-4 h-4" aria-hidden="true" />
              <span className="sr-only">Attach receipt or product photo</span>
              <input
                type="file"
                accept="image/*"
                onChange={(e) => void handleMediaUpload(e, 'image')}
                className="sr-only"
              />
            </label>

            <label
              title="Attach unboxing or support video"
              className="p-2 text-slate-300 hover:text-white bg-[#1E1F22] hover:bg-[#3F4147] border border-white/10 rounded-lg cursor-pointer shrink-0"
            >
              <Film className="w-4 h-4" aria-hidden="true" />
              <span className="sr-only">Attach unboxing or support video</span>
              <input
                type="file"
                accept="video/*"
                onChange={(e) => void handleMediaUpload(e, 'video')}
                className="sr-only"
              />
            </label>

            <input
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder={`Message #order-desk-${activeStore.id} (ask anything or type "1, 2")...`}
              aria-label="Discord simulator message input"
              className="flex-1 px-3.5 py-2 text-sm bg-[#383A40] text-white placeholder:text-slate-400 rounded-lg border border-transparent focus:outline-none focus:border-indigo-400"
            />

            <button
              type="submit"
              disabled={isSending || !chatInput.trim()}
              aria-label="Send message"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#5865F2] hover:bg-[#4752C4] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" aria-hidden="true" />
              Send
            </button>
          </form>
        </section>

        {/* RIGHT: Interactive Order Menu + Play Store-Style Checkout & Error Recovery */}
        <div className="xl:col-span-5 space-y-5">
          {/* Multi-Select Product Picker (Mode 3) */}
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShoppingBag className="w-4 h-4 text-indigo-600" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-slate-900">
                  Interactive Order Selector &amp; Play Store Checkout
                </h2>
              </div>
              <span className="text-xs font-mono text-slate-500 tabular-nums">
                {cartItems.length} selected
              </span>
            </div>

            {/* Product Multi-Select Checklist */}
            <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
              {numberedProducts.map((prod) => {
                const checked = cartItems.some((c) => c.productId === prod.id);
                return (
                  <label
                    key={prod.id}
                    className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs cursor-pointer transition-colors ${
                      checked
                        ? 'bg-indigo-50/70 border-indigo-300 text-slate-900'
                        : 'bg-white border-slate-200 hover:bg-slate-50 text-slate-700'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleCartProduct(prod.id)}
                        className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      />
                      <span className="font-mono text-slate-500">#{prod.indexNumber}</span>
                      <span className="font-medium truncate">{prod.name}</span>
                    </span>
                    <span className="font-mono font-semibold text-slate-900 tabular-nums shrink-0">
                      {formatIDR(prod.price)}
                    </span>
                  </label>
                );
              })}
            </div>

            {/* Optional Shipping Location & Delivery Fee Section */}
            {totals.requiresShipping ? (
              <div className="pt-3 border-t border-slate-200 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                    <MapPin className="w-3.5 h-3.5 text-indigo-600" aria-hidden="true" />
                    <span>Delivery &amp; Ongkir Calculation</span>
                  </div>
                  <div
                    role="group"
                    aria-label="Delivery fee pricing mode"
                    className="inline-flex items-center gap-0.5 p-0.5 bg-slate-100 border border-slate-200 rounded-md"
                  >
                    <button
                      type="button"
                      onClick={() => setShippingPricingMode('ongkir')}
                      className={`px-2 py-0.5 text-[11px] font-medium rounded cursor-pointer ${
                        shippingPricingMode === 'ongkir'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600'
                      }`}
                    >
                      Cek Ongkir
                    </button>
                    <button
                      type="button"
                      onClick={() => setShippingPricingMode('zone')}
                      className={`px-2 py-0.5 text-[11px] font-medium rounded cursor-pointer ${
                        shippingPricingMode === 'zone'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600'
                      }`}
                    >
                      Store Zone
                    </button>
                  </div>
                </div>

                <input
                  type="text"
                  value={shippingAddress}
                  onChange={(e) => setShippingAddress(e.target.value)}
                  placeholder="Enter delivery destination address..."
                  aria-label="Shipping destination address"
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                />

                {shippingPricingMode === 'ongkir' ? (
                  <div className="space-y-2.5 bg-slate-50 border border-slate-200 rounded-lg p-3">
                    <div className="flex items-center justify-between text-[11px] text-slate-600">
                      <span>Origin: {ongkirEstimate.origin.kecamatan}, {ongkirEstimate.origin.city}</span>
                      <span className="font-mono">{ongkirEstimate.distanceKm} km</span>
                    </div>

                    <div>
                      <label htmlFor="sim-dest-district" className="block text-[11px] font-medium text-slate-600 mb-1">
                        Destination Kecamatan
                      </label>
                      <select
                        id="sim-dest-district"
                        value={destDistrictId}
                        onChange={(e) => setDestDistrictId(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                      >
                        {INDONESIAN_DISTRICTS.map((d) => (
                          <option key={d.id} value={d.id}>
                            {formatDistrictLabel(d)}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="grid grid-cols-4 gap-2">
                      <div>
                        <label htmlFor="sim-weight-kg" className="block text-[10px] font-medium text-slate-600 mb-0.5">
                          Weight (kg)
                        </label>
                        <input
                          id="sim-weight-kg"
                          type="number"
                          min="0.1"
                          step="0.1"
                          value={packageWeightKg}
                          onChange={(e) => setPackageWeightKg(e.target.value)}
                          className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-200 rounded-md"
                        />
                      </div>
                      <div>
                        <label htmlFor="sim-dim-l" className="block text-[10px] font-medium text-slate-600 mb-0.5">
                          P (cm)
                        </label>
                        <input
                          id="sim-dim-l"
                          type="number"
                          min="0"
                          placeholder="—"
                          value={dimLengthCm}
                          onChange={(e) => setDimLengthCm(e.target.value)}
                          className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-200 rounded-md"
                        />
                      </div>
                      <div>
                        <label htmlFor="sim-dim-w" className="block text-[10px] font-medium text-slate-600 mb-0.5">
                          L (cm)
                        </label>
                        <input
                          id="sim-dim-w"
                          type="number"
                          min="0"
                          placeholder="—"
                          value={dimWidthCm}
                          onChange={(e) => setDimWidthCm(e.target.value)}
                          className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-200 rounded-md"
                        />
                      </div>
                      <div>
                        <label htmlFor="sim-dim-h" className="block text-[10px] font-medium text-slate-600 mb-0.5">
                          T (cm)
                        </label>
                        <input
                          id="sim-dim-h"
                          type="number"
                          min="0"
                          placeholder="—"
                          value={dimHeightCm}
                          onChange={(e) => setDimHeightCm(e.target.value)}
                          className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-200 rounded-md"
                        />
                      </div>
                    </div>

                    <div>
                      <label htmlFor="sim-ongkir-courier" className="block text-[11px] font-medium text-slate-600 mb-1">
                        Expedition Tariff (Billed {ongkirEstimate.standardChargeableKg} kg · Vol {ongkirEstimate.volumetricWeightStandardKg} kg)
                      </label>
                      <select
                        id="sim-ongkir-courier"
                        value={selectedOngkirQuote?.id ?? ''}
                        onChange={(e) => setSelectedCourierQuoteId(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                      >
                        {ongkirEstimate.quotes.map((q) => (
                          <option key={q.id} value={q.id}>
                            {q.serviceName} ({q.estimatedEtaLabel}) — {formatIDR(q.totalFeeIDR)}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                ) : (
                  <div>
                    <label htmlFor="sim-zone-select" className="block text-[11px] font-medium text-slate-600 mb-1">
                      Store Distance Range Tier
                    </label>
                    <select
                      id="sim-zone-select"
                      value={effectiveZoneId}
                      onChange={(e) => setSelectedZoneId(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                    >
                      {activeStore.deliveryZones.map((zone) => (
                        <option key={zone.id} value={zone.id}>
                          {zone.label} ({zone.distanceRange}) — {formatIDR(zone.fee)}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            ) : (
              <div className="pt-3 border-t border-slate-200 text-xs text-slate-600">
                Digital / instant fulfillment store — shipping location and delivery fee are automatically omitted.
              </div>
            )}

            {/* Play Store-Style Payment Method Selector */}
            <div className="pt-3 border-t border-slate-200 space-y-2">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                  <CreditCard className="w-3.5 h-3.5 text-indigo-600" aria-hidden="true" />
                  Payment Method (Store Priority)
                </span>
                <span className="text-[11px] text-slate-500">
                  {activePayments.length} enabled
                </span>
              </div>

              <div className="space-y-1.5">
                {activePayments.map((method) => {
                  const selected = method.id === effectivePaymentId;
                  return (
                    <button
                      key={method.id}
                      type="button"
                      onClick={() => setSelectedPaymentId(method.id)}
                      className={`w-full text-left px-3 py-2.5 rounded-lg border flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                        selected
                          ? 'bg-indigo-50/70 border-indigo-500'
                          : 'bg-white border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 truncate">
                          {method.label}
                        </p>
                        <p className="text-[11px] text-slate-500 truncate">{method.subtitle}</p>
                      </div>
                      <span
                        className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                          selected
                            ? 'bg-indigo-600 border-indigo-600 text-white'
                            : 'border-slate-300'
                        }`}
                      >
                        {selected && <Check className="w-2.5 h-2.5" aria-hidden="true" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Order Totals Summary */}
            <div className="pt-3 border-t border-slate-200 space-y-1.5 text-xs">
              <div className="flex justify-between text-slate-600">
                <span>Subtotal ({cartItems.length} items)</span>
                <span className="font-mono tabular-nums">{formatIDR(totals.subtotal)}</span>
              </div>
              {totals.requiresShipping && (
                <div className="flex justify-between text-slate-600">
                  <span>Delivery Fee</span>
                  <span className="font-mono tabular-nums">{formatIDR(totals.deliveryFee)}</span>
                </div>
              )}
              <div className="flex justify-between text-sm font-semibold text-slate-900 pt-1">
                <span>Total Due</span>
                <span className="font-mono tabular-nums">{formatIDR(totals.total)}</span>
              </div>
            </div>

            {/* Checkout Action Buttons */}
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                disabled={cartItems.length === 0 || activePayments.length === 0}
                onClick={() => void handleCheckout(false)}
                className="flex-1 px-4 py-2.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                Pay &amp; Complete Order
              </button>
              <button
                type="button"
                disabled={cartItems.length === 0 || activePayments.length === 0}
                onClick={() => void handleCheckout(true)}
                className="px-3.5 py-2.5 text-xs font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                Test Payment Error
              </button>
              {cartItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCartItems([])}
                  aria-label="Clear cart"
                  className="p-2.5 text-slate-500 hover:text-rose-600 border border-slate-200 rounded-lg cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </section>

          {/* Transaction Error Recovery & Admin Escalation Card */}
          {activeOrderError && (() => {
            const report = buildTransactionJournalReport(activeOrderError, activeStore);
            return (
              <section
                aria-label="Transaction error recovery"
                className="bg-rose-50 border border-rose-200 rounded-xl p-5 space-y-3"
              >
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 text-rose-700 mt-0.5 shrink-0" aria-hidden="true" />
                  <div>
                    <h3 className="text-sm font-semibold text-rose-900">
                      Transaction Error Detected
                    </h3>
                    <p className="text-xs text-rose-800 mt-1 leading-relaxed">
                      If the transaction errored, try refreshing first. If you have already paid, please report it to us and include your Purchased Code &amp; Internet Transaction Journal below.
                    </p>
                  </div>
                </div>

                <div className="bg-white border border-rose-200 rounded-lg p-3 text-xs font-mono text-slate-800 space-y-1">
                  <p>Order ID: {activeOrderError.orderId}</p>
                  <p>Purchased Code: {activeOrderError.purchaseCode}</p>
                  <p>Internet Transaction Journal: {activeOrderError.transactionJournalId}</p>
                  <p>Amount: {formatIDR(activeOrderError.total)}</p>
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void handleRefreshFailedOrder()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-900 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                    Refresh Transaction
                  </button>

                  <a
                    href={report.redirectUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-rose-700 hover:bg-rose-800 rounded-lg"
                  >
                    Report Paid Issue to {activeStore.supportContactLabel}
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  </a>

                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(report.summaryText);
                      setCopiedDisputeJournal(true);
                      setTimeout(() => setCopiedDisputeJournal(false), 2000);
                    }}
                    className="px-3 py-2 text-xs font-medium text-rose-800 hover:underline cursor-pointer"
                  >
                    {copiedDisputeJournal ? 'Copied Journal' : 'Copy Journal Text'}
                  </button>
                </div>
              </section>
            );
          })()}

          {/* Order Confirmation & Direct Expedition Tracking Card */}
          {lastCompletedOrder && (
            <section className="bg-emerald-50 border border-emerald-200 rounded-xl p-5 space-y-2.5">
              <div className="flex items-center gap-2 text-emerald-900">
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />
                <h3 className="text-sm font-semibold">Order Archived to Cloud Ledger</h3>
              </div>
              <div className="text-xs font-mono text-emerald-950 space-y-1">
                <p>Order ID: {lastCompletedOrder.orderId}</p>
                <p>Purchased Code: {lastCompletedOrder.purchaseCode}</p>
                <p>Journal: {lastCompletedOrder.transactionJournalId}</p>
                <p className="break-all text-[11px] text-emerald-800">
                  File: {lastCompletedOrder.driveFileName}
                </p>
              </div>
              {lastCompletedOrder.waybillNumber && (
                <button
                  type="button"
                  onClick={() =>
                    onOpenTracking(
                      lastCompletedOrder.courierCode ?? 'JNE',
                      lastCompletedOrder.waybillNumber ?? ''
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-900 bg-white border border-emerald-300 hover:bg-emerald-100 rounded-lg cursor-pointer"
                >
                  Track Package {lastCompletedOrder.waybillNumber} (No App Required)
                </button>
              )}
            </section>
          )}

          {/* Latest Drive File Sync Footer Notice */}
          {lastSyncedFileName && (
            <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 text-xs text-slate-600 flex items-start gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-indigo-600 mt-0.5 shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <span className="font-medium text-slate-900">Last Drive Archive Record:</span>
                <p className="font-mono text-[11px] text-slate-600 break-all mt-0.5">
                  {lastSyncedFileName}
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
