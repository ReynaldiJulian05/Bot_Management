import { useState, type FormEvent } from 'react';
import {
  Brain,
  Check,
  Code2,
  Copy,
  KeyRound,
  Layers,
  Link2,
  Loader2,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import type { StoreBot } from '../types';
import {
  buildDiscordInviteUrl,
  calculateDiscordPermissionBitfield,
  DISCORD_PERMISSION_FLAGS,
} from '../utils/posLogic';

interface ArchitectureGuideViewProps {
  stores: StoreBot[];
  activeStore: StoreBot;
  sessionToken: string | null;
  onSelectStore: (storeId: string) => void;
  onUpdateStore: (updated: StoreBot) => void;
}

const MULTI_TENANT_SNIPPET = `import { Client, GatewayIntentBits, Events } from 'discord.js';
import crypto from 'node:crypto';

/**
 * TSNChatbot Multi-Tenant Bot Manager (Node.js)
 * Runs isolated discord.js clients per store tenant with encrypted token storage.
 */
export interface TenantStoreRuntime {
  storeId: string;
  applicationId: string;
  publicKey: string;
  encryptedToken: { iv: string; tag: string; data: string };
}

export class MultiTenantBotManager {
  private clients = new Map<string, Client>();

  private decryptToken(enc: TenantStoreRuntime['encryptedToken']): string {
    const key = Buffer.from(process.env.TOKEN_ENCRYPTION_KEY!, 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(enc.iv, 'hex'));
    decipher.setAuthTag(Buffer.from(enc.tag, 'hex'));
    return Buffer.concat([
      decipher.update(Buffer.from(enc.data, 'hex')),
      decipher.final(),
    ]).toString('utf8');
  }

  public async bootStoreBot(tenant: TenantStoreRuntime, loadStoreConfig: (id: string) => Promise<any>) {
    if (this.clients.has(tenant.storeId)) {
      await this.clients.get(tenant.storeId)!.destroy();
    }

    const client = new Client({
      intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent, // Enable in Discord Portal > Bot > Privileged Gateway Intents
      ],
    });

    client.on(Events.MessageCreate, async (message) => {
      if (message.author.bot) return;
      // Dynamically fetch this specific store's catalog, payment order, and hours
      const storeConfig = await loadStoreConfig(tenant.storeId);
      // Forward to Gemini AI + Drive archive service (Logs/<storeId>/)
      await handleStoreMessage(message, storeConfig);
    });

    client.on(Events.Error, (err) => {
      // Crash isolation: log to Logs/<storeId>/...102.json without taking down other store bots
      console.error(\`[Tenant \${tenant.storeId}] Client error:\`, err.message);
    });

    await client.login(this.decryptToken(tenant.encryptedToken));
    this.clients.set(tenant.storeId, client);
  }
}`;

export function ArchitectureGuideView({
  stores,
  activeStore,
  sessionToken,
  onSelectStore,
  onUpdateStore,
}: ArchitectureGuideViewProps) {
  const [tokenInput, setTokenInput] = useState('');
  const [savingToken, setSavingToken] = useState(false);
  const [tokenStatusMessage, setTokenStatusMessage] = useState('');
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  // High-thinking Gemini 4 Carbon Architecture Advisor state
  const [advisorQuestion, setAdvisorQuestion] = useState('');
  const [advisorAnswer, setAdvisorAnswer] = useState('');
  const [advisorLoading, setAdvisorLoading] = useState(false);
  const [advisorError, setAdvisorError] = useState('');

  const dc = activeStore.discordConfig;
  const permissionBitfield = calculateDiscordPermissionBitfield(dc.selectedPermissions);
  const inviteUrl = buildDiscordInviteUrl(
    dc.oauthClientId || dc.applicationId,
    dc.selectedScopes,
    dc.selectedPermissions
  );

  const updateDiscordConfig = (patch: Partial<StoreBot['discordConfig']>) => {
    onUpdateStore({
      ...activeStore,
      discordConfig: {
        ...activeStore.discordConfig,
        ...patch,
      },
    });
  };

  const toggleScope = (scope: string) => {
    const exists = dc.selectedScopes.includes(scope);
    const next = exists
      ? dc.selectedScopes.filter((s) => s !== scope)
      : [...dc.selectedScopes, scope];
    updateDiscordConfig({ selectedScopes: next });
  };

  const togglePermission = (permKey: string) => {
    const exists = dc.selectedPermissions.includes(permKey);
    const next = exists
      ? dc.selectedPermissions.filter((k) => k !== permKey)
      : [...dc.selectedPermissions, permKey];
    updateDiscordConfig({ selectedPermissions: next });
  };

  const handleSaveTokenToVault = async (e: FormEvent) => {
    e.preventDefault();
    if (!tokenInput.trim()) return;

    setSavingToken(true);
    setTokenStatusMessage('');
    try {
      const res = await fetch(`/api/bots/${encodeURIComponent(activeStore.id)}/token`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
        },
        body: JSON.stringify({ token: tokenInput.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to encrypt bot token.');
      }

      updateDiscordConfig({
        tokenConfigured: true,
        tokenFingerprint: data.fingerprint,
      });
      setTokenInput('');
      setTokenStatusMessage(
        `Encrypted with AES-256-GCM on server (fingerprint: ${data.fingerprint}). Plaintext discarded from browser.`
      );
    } catch (err) {
      setTokenStatusMessage(
        err instanceof Error ? err.message : 'Unable to save token.'
      );
    } finally {
      setSavingToken(false);
    }
  };

  const handleAskArchitect = async (e: FormEvent) => {
    e.preventDefault();
    if (!advisorQuestion.trim() || advisorLoading) return;

    setAdvisorLoading(true);
    setAdvisorError('');
    try {
      const fleetSummary = stores
        .map(
          (s) =>
            `${s.id} (${s.storeName} - ${s.businessType}): shipping=${s.requiresShipping}, status=${s.status}, intents=${JSON.stringify(
              s.discordConfig.intents
            )}`
        )
        .join('\n');

      const res = await fetch('/api/advisor', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
        },
        body: JSON.stringify({
          question: advisorQuestion.trim(),
          storeSummary: fleetSummary,
          storeId: activeStore.id,
          storeName: activeStore.storeName,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Gemini 4 Carbon advisor failed.');
      }
      setAdvisorAnswer(data.answer);
    } catch (err) {
      setAdvisorError(err instanceof Error ? err.message : 'Advisor request failed.');
    } finally {
      setAdvisorLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900">
            Multi-Tenant Architecture &amp; Discord Developer Setup
          </h1>
          <p className="mt-1 text-sm text-slate-600 max-w-3xl">
            Configure each store&apos;s Discord Application ID, Public Key, encrypted Bot Token, Gateway Intents, and OAuth2 Invite URL — plus full white-label deployment guidelines.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <label htmlFor="arch-store-select" className="text-xs font-medium text-slate-600">
            Configure Tenant:
          </label>
          <select
            id="arch-store-select"
            value={activeStore.id}
            onChange={(e) => onSelectStore(e.target.value)}
            className="px-3 py-2 text-sm font-medium bg-white border border-slate-200 rounded-lg"
          >
            {stores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.id} — {s.storeName}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* SECTION 1: Per-Store Discord Credentials + OAuth2 Invite URL Generator */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Credentials & Encrypted Token Vault */}
        <section className="xl:col-span-6 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-indigo-600" aria-hidden="true" />
            <h2 className="text-base font-semibold text-slate-900">
              1. Discord Application Credentials ({activeStore.id})
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="dc-app-id" className="block text-xs font-medium text-slate-700 mb-1">
                Application ID (General Info)
              </label>
              <input
                id="dc-app-id"
                type="text"
                value={dc.applicationId}
                onChange={(e) =>
                  updateDiscordConfig({
                    applicationId: e.target.value,
                    oauthClientId: e.target.value,
                  })
                }
                className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
              />
            </div>
            <div>
              <label htmlFor="dc-handle" className="block text-xs font-medium text-slate-700 mb-1">
                Bot Username Handle
              </label>
              <input
                id="dc-handle"
                type="text"
                value={dc.botHandle}
                onChange={(e) => updateDiscordConfig({ botHandle: e.target.value })}
                className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
              />
            </div>
          </div>

          <div>
            <label htmlFor="dc-public-key" className="block text-xs font-medium text-slate-700 mb-1">
              General Public Key (Ed25519 Signature Verification for Slash Commands)
            </label>
            <input
              id="dc-public-key"
              type="text"
              value={dc.publicKey}
              onChange={(e) => updateDiscordConfig({ publicKey: e.target.value })}
              placeholder="64-character hex public key from Discord Developer Portal > General Information"
              className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div>
            <p className="text-xs font-medium text-slate-700 mb-1">
              Interactions Endpoint URL (Paste in General Information if using HTTP Slash Interactions)
            </p>
            <code className="block w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-700 break-all">
              {`${typeof window !== 'undefined' ? window.location.origin : 'https://your-domain.com'}/api/discord/interactions/${activeStore.id}`}
            </code>
          </div>

          {/* Server-Side Encrypted Bot Token Vault */}
          <form onSubmit={handleSaveTokenToVault} className="pt-4 border-t border-slate-200 space-y-2.5">
            <div className="flex items-center justify-between">
              <label htmlFor="dc-bot-token" className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-emerald-600" aria-hidden="true" />
                Bot Token (AES-256-GCM Server Vault)
              </label>
              <span className="text-xs font-mono text-slate-500">
                Current: {dc.tokenConfigured ? dc.tokenFingerprint : 'Not configured'}
              </span>
            </div>
            <div className="flex gap-2">
              <input
                id="dc-bot-token"
                type="password"
                autoComplete="off"
                value={tokenInput}
                onChange={(e) => setTokenInput(e.target.value)}
                placeholder="Paste Bot Token from Discord Portal > Bot > Reset Token..."
                className="flex-1 px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
              />
              <button
                type="submit"
                disabled={savingToken || !tokenInput.trim()}
                className="px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-45 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                {savingToken ? 'Encrypting...' : 'Store Token'}
              </button>
            </div>
            {tokenStatusMessage && (
              <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-md px-3 py-2">
                {tokenStatusMessage}
              </p>
            )}
          </form>

          {/* Privileged Gateway Intents & Installation Settings */}
          <div className="pt-4 border-t border-slate-200 space-y-3">
            <p className="text-xs font-semibold text-slate-900">
              Privileged Gateway Intents (Discord Portal → Bot Tab)
            </p>
            <div className="space-y-2">
              {(
                [
                  {
                    key: 'messageContent',
                    label: 'MESSAGE CONTENT INTENT (Required)',
                    desc: 'Allows the bot to read customer messages like "What are your operating hours?" and "buy 1 and 2".',
                  },
                  {
                    key: 'guildMembers',
                    label: 'SERVER MEMBERS INTENT (Recommended)',
                    desc: 'Resolves customer Discord username and ID cleanly for Drive filenames.',
                  },
                  {
                    key: 'guildPresences',
                    label: 'PRESENCE INTENT (Optional — keep OFF)',
                    desc: 'Not required for retail POS bots; keeping it off lowers gateway memory load.',
                  },
                ] as const
              ).map((intent) => (
                <label key={intent.key} className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={dc.intents[intent.key]}
                    onChange={(e) =>
                      updateDiscordConfig({
                        intents: { ...dc.intents, [intent.key]: e.target.checked },
                      })
                    }
                    className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <span className="text-xs text-slate-700">
                    <strong className="text-slate-900">{intent.label}</strong> — {intent.desc}
                  </span>
                </label>
              ))}
            </div>
          </div>
        </section>

        {/* Right: Interactive OAuth2 Invite Link & Permission Bitfield Builder */}
        <section className="xl:col-span-6 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Link2 className="w-4 h-4 text-indigo-600" aria-hidden="true" />
              <h2 className="text-base font-semibold text-slate-900">
                2. OAuth2 &amp; Installation Invite Builder
              </h2>
            </div>
            <span className="text-xs font-mono text-slate-500 tabular-nums">
              Bitfield: {permissionBitfield}
            </span>
          </div>

          {/* Installation Context */}
          <div>
            <p className="text-xs font-medium text-slate-700 mb-2">
              Installation Tab Setting (Discord Portal → Installation)
            </p>
            <div className="inline-flex gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg">
              {(
                [
                  { id: 'guild', label: 'Guild Install (Recommended for Store Servers)' },
                  { id: 'both', label: 'Guild + User Install' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => updateDiscordConfig({ installType: opt.id })}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                    dc.installType === opt.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* OAuth2 Scopes */}
          <div>
            <p className="text-xs font-medium text-slate-700 mb-2">
              OAuth2 Scopes (Check both in OAuth2 → URL Generator)
            </p>
            <div className="flex flex-wrap gap-3">
              {['bot', 'applications.commands'].map((scope) => (
                <label
                  key={scope}
                  className="inline-flex items-center gap-2 px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-mono cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={dc.selectedScopes.includes(scope)}
                    onChange={() => toggleScope(scope)}
                    className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <span>{scope}</span>
                </label>
              ))}
            </div>
          </div>

          {/* Bot Permissions Checkboxes */}
          <div>
            <p className="text-xs font-medium text-slate-700 mb-2">
              Bot Permissions (Least-Privilege POS Set)
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {Object.entries(DISCORD_PERMISSION_FLAGS).map(([key, flag]) => (
                <label
                  key={key}
                  className="flex items-start gap-2 p-2.5 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={dc.selectedPermissions.includes(key)}
                    onChange={() => togglePermission(key)}
                    className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <div>
                    <p className="text-xs font-medium text-slate-900">{flag.label}</p>
                    <p className="text-[11px] text-slate-500">{flag.description}</p>
                  </div>
                </label>
              ))}
            </div>
          </div>

          {/* Generated Invite URL Output */}
          <div className="pt-3 border-t border-slate-200 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-900">
                Generated Store Bot Invite URL
              </span>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(inviteUrl);
                  setCopiedInvite(true);
                  setTimeout(() => setCopiedInvite(false), 2000);
                }}
                className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-700 cursor-pointer"
              >
                {copiedInvite ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedInvite ? 'Copied Invite URL' : 'Copy Invite Link'}
              </button>
            </div>
            <div className="p-3 bg-slate-900 text-indigo-200 text-xs font-mono rounded-lg break-all select-all">
              {inviteUrl}
            </div>
          </div>
        </section>
      </div>

      {/* SECTION 2: Complete Discord Developer Portal Walkthrough + Multi-Tenant Architecture Blueprint */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <Layers className="w-4 h-4 text-indigo-600" aria-hidden="true" />
              White-Label Multi-Tenant Architecture &amp; Discord Portal Walkthrough
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              How TSNChatbot runs unlimited independent store bots from one Node.js control plane without mixing catalogs, tokens, or Drive logs.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              navigator.clipboard?.writeText(MULTI_TENANT_SNIPPET);
              setCopiedCode(true);
              setTimeout(() => setCopiedCode(false), 2000);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
          >
            {copiedCode ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            {copiedCode ? 'Copied Manager Code' : 'Copy MultiTenantBotManager.ts'}
          </button>
        </div>

        <div className="p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-6 space-y-5 text-xs text-slate-700 leading-relaxed">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 mb-1.5">
                01. Discord Developer Portal Settings (Per Client Store)
              </h3>
              <ul className="space-y-2 list-disc list-inside">
                <li>
                  <strong className="text-slate-900">General Information:</strong> Copy the <strong>Application ID</strong> (used as OAuth2 Client ID) and <strong>Public Key</strong> (used to verify Ed25519 headers on HTTP slash-command webhooks). Set custom bot avatar and store name here for white-label branding.
                </li>
                <li>
                  <strong className="text-slate-900">Bot Tab:</strong> Click <em>Reset Token</em>, copy it once, and store it inside the AES-256-GCM server token vault (never commit tokens to Git or client code). Keep <strong>Public Bot</strong> OFF if the bot belongs exclusively to one paying client store, and enable <strong>MESSAGE CONTENT INTENT</strong> so customers can type natural questions or product numbers.
                </li>
                <li>
                  <strong className="text-slate-900">Installation Tab:</strong> Set <em>Install Link</em> to <strong>Discord Provided Link</strong> with <strong>Guild Install</strong> enabled, scopes <span className="font-mono">bot</span> + <span className="font-mono">applications.commands</span>, and the least-privilege permission bitfield calculated above.
                </li>
                <li>
                  <strong className="text-slate-900">OAuth2 Tab:</strong> Use <em>OAuth2 → URL Generator</em> only to invite the bot into the client&apos;s server. You do <strong>not</strong> need OAuth2 Redirect URIs unless business owners log in via Discord OAuth on your web portal.
                </li>
              </ul>
            </div>

            <div>
              <h3 className="text-sm font-semibold text-slate-900 mb-1.5">
                02. Multi-Tenant Isolation Strategy
              </h3>
              <ul className="space-y-2 list-disc list-inside">
                <li>
                  <strong className="text-slate-900">Tenant Registry &amp; Config Loader:</strong> Key every store by immutable <span className="font-mono">storeId</span> (<span className="font-mono">bot1</span>, <span className="font-mono">bot2</span>, <span className="font-mono">botN</span>). Each bot instance fetches its own catalog, Play Store payment order, shipping flag, and Gemini system prompt dynamically.
                </li>
                <li>
                  <strong className="text-slate-900">Encrypted Token Vault:</strong> Encrypt every store&apos;s Discord token with AES-256-GCM using a 32-byte master secret in <span className="font-mono">process.env.TOKEN_ENCRYPTION_KEY</span>. Decrypt strictly in memory during <span className="font-mono">client.login()</span>.
                </li>
                <li>
                  <strong className="text-slate-900">Fault Isolation &amp; Scaling:</strong> Wrap each tenant&apos;s event handler in try/catch + per-tenant rate limiter and write errors to <span className="font-mono">Logs/&lt;storeId&gt;/...102.json</span>. At 50+ bots, partition tenants across worker processes via Redis/PubSub so one busy store never throttles another.
                </li>
              </ul>
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="flex items-center gap-2 text-xs font-mono text-slate-500 mb-2">
              <Code2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>MultiTenantBotManager.ts (Production Blueprint)</span>
            </div>
            <pre className="p-4 bg-slate-900 text-slate-100 text-xs font-mono rounded-lg overflow-x-auto max-h-[420px] leading-relaxed">
              {MULTI_TENANT_SNIPPET}
            </pre>
          </div>
        </div>
      </section>

      {/* SECTION 3: Gemini 4 Carbon (High Thinking) Deep Architecture & Diagnostics Advisor */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <Brain className="w-4 h-4 text-indigo-600" aria-hidden="true" />
              Deep Reasoning Bot Architect (Gemini 4 Carbon · ThinkingLevel.HIGH)
            </h2>
            <p className="text-xs text-slate-600 mt-1">
              Ask complex multi-tenant architecture, Discord Gateway sharding, rate-limit, payment reconciliation, or Google Drive pipeline questions.
            </p>
          </div>
        </div>

        <form onSubmit={handleAskArchitect} className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="text"
            value={advisorQuestion}
            onChange={(e) => setAdvisorQuestion(e.target.value)}
            placeholder="e.g., How should I shard 100 client store bots and handle Discord rate limits safely?"
            aria-label="Ask Gemini 4 Carbon architecture question"
            className="flex-1 px-3.5 py-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
          />
          <button
            type="submit"
            disabled={advisorLoading || !advisorQuestion.trim()}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-45 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
          >
            {advisorLoading ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <Terminal className="w-4 h-4" aria-hidden="true" />
            )}
            Analyze with High Thinking
          </button>
        </form>

        <div className="flex flex-wrap gap-2">
          {[
            'How do I securely rotate bot tokens for 20 stores without downtime?',
            'When should a white-label bot use HTTP Interactions vs WebSocket Gateway?',
            'How do I prevent duplicate Google Drive folders under high chat concurrency?',
          ].map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => setAdvisorQuestion(preset)}
              className="px-2.5 py-1 text-xs text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
            >
              {preset}
            </button>
          ))}
        </div>

        {advisorError && (
          <p className="text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
            {advisorError}
          </p>
        )}

        {advisorAnswer && (
          <div className="p-5 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-800 whitespace-pre-wrap leading-relaxed">
            {advisorAnswer}
          </div>
        )}
      </section>
    </div>
  );
}
