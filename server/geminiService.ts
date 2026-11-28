import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import type { GeminiModelChoice, GeminiTokenUsageMetrics, StoreBot } from '../src/types';
import { normalizeTokenUsage } from '../src/utils/geminiUsageLogic';
import { flattenStoreProducts, formatIDR, getActivePaymentMethods } from '../src/utils/posLogic';

const ALLOWED_MODELS = new Set<GeminiModelChoice>([
  'gemini-4-hydrogen',
  'gemini-4-neon',
  'gemini-4-carbon',
  'gemini-3.1-flash-lite',
]);

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Add your key in Settings > Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function buildStoreSystemInstruction(store: StoreBot): string {
  const flatProducts = flattenStoreProducts(store);
  const catalogBlock =
    flatProducts.length > 0
      ? flatProducts
          .map(
            (p) =>
              `#${p.indexNumber}. [${p.categoryName}] ${p.name} — ${formatIDR(p.price)} (Stock: ${p.stock}). ${p.description}`
          )
          .join('\n')
      : 'No products configured yet.';

  const activePayments = getActivePaymentMethods(store.paymentMethods)
    .map((m, i) => `${i + 1}. ${m.label} (${m.accountHint})`)
    .join('\n');

  const deliveryBlock = store.requiresShipping
    ? `Physical shipping is REQUIRED. Store location: ${
        store.storeLocationEnabled && store.storeLocation ? store.storeLocation : 'Configured on dispatch'
      }.\nDelivery zones:\n${store.deliveryZones
        .map((z) => `- ${z.label} (${z.distanceRange}): ${formatIDR(z.fee)}, ETA ${z.estimatedEta}`)
        .join('\n')}`
    : 'Digital / service delivery ONLY — DO NOT ask for a shipping address or charge any delivery fee.';

  const channelsBlock = store.channels
    .map((c) => `- ${c.name} (${c.type}): ${c.value}`)
    .join('\n');

  return [
    `You are the official Discord business assistant for "${store.storeName}" (${store.businessType}), powered by TSNChatbot.`,
    `Operating hours: ${store.operatingHours}.`,
    `Greeting style: ${store.greetingMessage}`,
    `Store Catalog (customers can tap cards, type item numbers like "1" or "1 and 2", or use the order menu):`,
    catalogBlock,
    `Accepted Payment Methods (in store owner priority order):\n${activePayments || 'Configured by store owner'}`,
    `Shipping & Delivery Policy:\n${deliveryBlock}`,
    `Official Channels & Marketplaces:\n${channelsBlock || 'Contact store admin'}`,
    `Transaction Error Protocol: If a customer says a transaction failed or errored, tell them to try refreshing the transaction first; if they have already paid, ask them to click the "Report Paid Issue to Admin" button which forwards their Purchased Code and Internet Transaction Journal directly to ${store.supportContactLabel}.`,
    `Package Tracking Protocol: For physical orders, customers can check real-time expedition location (JNE, J&T, SiCepat, AnterAja) directly in web view without downloading any extra app.`,
    `Keep replies friendly, concise (2-5 short sentences or a clean numbered list), accurate to the store catalog, and in the same language the customer uses (English or Indonesian).`,
  ].join('\n\n');
}

export interface ChatTurnInput {
  role: 'user' | 'assistant';
  content: string;
}

export async function runStoreChat(params: {
  store: StoreBot;
  history: ChatTurnInput[];
  message: string;
  model: GeminiModelChoice;
  enableHighThinking?: boolean;
}): Promise<{
  text: string;
  modelUsed: GeminiModelChoice;
  thinkingUsed: boolean;
  usage: GeminiTokenUsageMetrics;
}> {
  const ai = getGeminiClient();

  const useHighThinking = Boolean(params.enableHighThinking) || params.model === 'gemini-4-carbon';
  const chosenModel: GeminiModelChoice = useHighThinking
    ? 'gemini-4-carbon'
    : ALLOWED_MODELS.has(params.model)
      ? params.model
      : 'gemini-4-hydrogen';

  const systemInstruction = buildStoreSystemInstruction(params.store);

  const formattedHistory = params.history.slice(-16).map((turn) => ({
    role: turn.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: turn.content }],
  }));

  const contents = [
    ...formattedHistory,
    { role: 'user', parts: [{ text: params.message }] },
  ];

  const config: Record<string, unknown> = {
    systemInstruction,
  };

  if (useHighThinking) {
    // High thinking on gemini-4-carbon: set ThinkingLevel.HIGH and do NOT set maxOutputTokens
    config.thinkingConfig = {
      thinkingLevel: ThinkingLevel.HIGH,
    };
  }

  const response = await ai.models.generateContent({
    model: chosenModel,
    contents,
    config,
  });

  const text = (response.text ?? '').trim();
  if (!text) {
    throw new Error('Gemini returned an empty response.');
  }

  const inputChars =
    systemInstruction.length +
    params.message.length +
    params.history.slice(-16).reduce((acc, turn) => acc + turn.content.length, 0);
  const usage = normalizeTokenUsage(response.usageMetadata, inputChars, text.length);

  return {
    text,
    modelUsed: chosenModel,
    thinkingUsed: useHighThinking,
    usage,
  };
}

export async function analyzeMediaWithNeon(params: {
  base64Data: string;
  mimeType: string;
  prompt: string;
  storeName: string;
  mediaKind: 'image' | 'video';
}): Promise<{
  analysis: string;
  modelUsed: 'gemini-4-neon';
  usage: GeminiTokenUsageMetrics;
}> {
  const ai = getGeminiClient();

  const defaultPrompt =
    params.mediaKind === 'video'
      ? `Analyze this customer/merchant video for ${params.storeName}. Identify key visual details, timestamps or events, product condition or unboxing verification, and actionable next steps for customer support.`
      : `Analyze this uploaded image for ${params.storeName}. If it is a payment receipt or transfer proof, extract payment method, amount, timestamp, and reference ID. If it is a product photo or damage report, describe key specs, condition, and suggested catalog or support action.`;

  const response = await ai.models.generateContent({
    model: 'gemini-4-neon',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: params.mimeType,
            data: params.base64Data,
          },
        },
        {
          text: params.prompt.trim() || defaultPrompt,
        },
      ],
    },
  });

  const analysis = (response.text ?? '').trim();
  if (!analysis) {
    throw new Error('Gemini 4 Neon returned an empty media analysis.');
  }

  const promptText = params.prompt.trim() || defaultPrompt;
  const mediaFallbackChars =
    promptText.length + (params.mediaKind === 'video' ? 4800 : 1600);
  const usage = normalizeTokenUsage(
    response.usageMetadata,
    mediaFallbackChars,
    analysis.length
  );

  return {
    analysis,
    modelUsed: 'gemini-4-neon',
    usage,
  };
}

export async function runHighThinkingAdvisor(params: {
  question: string;
  storeSummary: string;
}): Promise<{
  answer: string;
  modelUsed: 'gemini-4-carbon';
  usage: GeminiTokenUsageMetrics;
}> {
  const ai = getGeminiClient();

  const response = await ai.models.generateContent({
    model: 'gemini-4-carbon',
    contents: `Fleet Context:\n${params.storeSummary}\n\nVendor Architecture / Operations Question:\n${params.question}`,
    config: {
      systemInstruction:
        'You are the Lead Systems Architect for TSNChatbot, a multi-tenant white-label Discord bot vendor platform. Provide concrete, production-ready technical advice covering Discord Developer Portal setup (OAuth2, Scopes, Intents, Public Key, Interactions), Node.js multi-tenant token security, sharding, and Google Drive Service Account log pipelines. Use clear headings and practical steps.',
      thinkingConfig: {
        thinkingLevel: ThinkingLevel.HIGH,
      },
    },
  });

  const answer = (response.text ?? '').trim();
  if (!answer) {
    throw new Error('Gemini 4 Carbon returned an empty architectural response.');
  }

  const usage = normalizeTokenUsage(
    response.usageMetadata,
    params.question.length + params.storeSummary.length + 400,
    answer.length
  );

  return {
    answer,
    modelUsed: 'gemini-4-carbon',
    usage,
  };
}
