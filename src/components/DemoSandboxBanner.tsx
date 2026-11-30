import { useState } from 'react';
import { ArrowLeftRight, Check, Compass, Copy } from 'lucide-react';
import type { AccountCategory, ExploreDemoCredentials } from '../types';

interface DemoSandboxBannerProps {
  demoCredentials: ExploreDemoCredentials;
  activeCategory: AccountCategory;
  onSwitchRole: (targetRole: 'business_owner' | 'worker') => void;
}

export function DemoSandboxBanner({
  demoCredentials,
  activeCategory,
  onSwitchRole,
}: DemoSandboxBannerProps) {
  const [copiedKey, setCopiedKey] = useState<string>('');

  const handleCopy = (key: string, text: string) => {
    void navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? '' : prev));
    }, 1800);
  };

  const isViewingOwner = activeCategory === 'business_owner';
  const nextRole: 'business_owner' | 'worker' = isViewingOwner
    ? 'worker'
    : 'business_owner';

  return (
    <section
      data-testid="demo-sandbox-banner"
      aria-label="Temporary demo sandbox credentials and role switcher"
      className="bg-white border border-indigo-200 rounded-xl p-4 sm:p-5 mb-6 space-y-3"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
            <Compass className="w-4 h-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900">
              Temporary Demo Sandbox · {demoCredentials.storeName}
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Viewing as{' '}
              <span className="font-semibold text-slate-900">
                {isViewingOwner ? 'Business Owner' : 'Store Staff (Bound Worker)'}
              </span>{' '}
              · Store ID{' '}
              <span className="font-mono text-slate-800">{demoCredentials.storeId}</span>{' '}
              · NIB &amp; email verification bypassed for 2 hours
            </p>
          </div>
        </div>

        <button
          type="button"
          data-testid="switch-demo-role-btn"
          onClick={() => onSwitchRole(nextRole)}
          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          {isViewingOwner ? 'Switch to Store Staff View' : 'Switch to Business Owner View'}
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-slate-100">
        {/* Business Owner Credential Summary */}
        <div
          className={`p-3 rounded-lg border text-xs ${
            isViewingOwner
              ? 'border-indigo-300 bg-indigo-50/40'
              : 'border-slate-200 bg-slate-50/60'
          }`}
        >
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <span className="font-semibold text-slate-900">
              Business Owner Credentials
            </span>
            <span className="text-[11px] font-medium text-indigo-700">
              {isViewingOwner ? 'Active View' : 'Full Store Control'}
            </span>
          </div>
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[11px] text-slate-700 truncate">
                {demoCredentials.businessOwner.email}
              </span>
              <button
                type="button"
                aria-label="Copy demo Business Owner email"
                onClick={() =>
                  handleCopy('owner-email', demoCredentials.businessOwner.email)
                }
                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:text-slate-900 bg-white border border-slate-200 rounded shrink-0 cursor-pointer"
              >
                {copiedKey === 'owner-email' ? (
                  <Check className="w-3 h-3 text-emerald-600" aria-hidden="true" />
                ) : (
                  <Copy className="w-3 h-3" aria-hidden="true" />
                )}
                {copiedKey === 'owner-email' ? 'Copied' : 'Email'}
              </button>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[11px] text-slate-700 truncate">
                {demoCredentials.businessOwner.password}
              </span>
              <button
                type="button"
                aria-label="Copy demo Business Owner password"
                onClick={() =>
                  handleCopy('owner-pass', demoCredentials.businessOwner.password)
                }
                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:text-slate-900 bg-white border border-slate-200 rounded shrink-0 cursor-pointer"
              >
                {copiedKey === 'owner-pass' ? (
                  <Check className="w-3 h-3 text-emerald-600" aria-hidden="true" />
                ) : (
                  <Copy className="w-3 h-3" aria-hidden="true" />
                )}
                {copiedKey === 'owner-pass' ? 'Copied' : 'Pass'}
              </button>
            </div>
          </div>
        </div>

        {/* Store Staff Credential Summary */}
        <div
          className={`p-3 rounded-lg border text-xs ${
            !isViewingOwner
              ? 'border-emerald-300 bg-emerald-50/40'
              : 'border-slate-200 bg-slate-50/60'
          }`}
        >
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <span className="font-semibold text-slate-900">
              Store Staff Credentials
            </span>
            <span className="text-[11px] font-medium text-emerald-700">
              {!isViewingOwner ? 'Active View' : 'POS, Simulator & Tracking'}
            </span>
          </div>
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[11px] text-slate-700 truncate">
                {demoCredentials.storeStaff.email}
              </span>
              <button
                type="button"
                aria-label="Copy demo Store Staff email"
                onClick={() =>
                  handleCopy('staff-email', demoCredentials.storeStaff.email)
                }
                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:text-slate-900 bg-white border border-slate-200 rounded shrink-0 cursor-pointer"
              >
                {copiedKey === 'staff-email' ? (
                  <Check className="w-3 h-3 text-emerald-600" aria-hidden="true" />
                ) : (
                  <Copy className="w-3 h-3" aria-hidden="true" />
                )}
                {copiedKey === 'staff-email' ? 'Copied' : 'Email'}
              </button>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[11px] text-slate-700 truncate">
                {demoCredentials.storeStaff.password}
              </span>
              <button
                type="button"
                aria-label="Copy demo Store Staff password"
                onClick={() =>
                  handleCopy('staff-pass', demoCredentials.storeStaff.password)
                }
                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:text-slate-900 bg-white border border-slate-200 rounded shrink-0 cursor-pointer"
              >
                {copiedKey === 'staff-pass' ? (
                  <Check className="w-3 h-3 text-emerald-600" aria-hidden="true" />
                ) : (
                  <Copy className="w-3 h-3" aria-hidden="true" />
                )}
                {copiedKey === 'staff-pass' ? 'Copied' : 'Pass'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
