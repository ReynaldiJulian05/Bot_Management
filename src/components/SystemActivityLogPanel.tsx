import { useMemo, useState } from 'react';
import { Download, History, ShieldAlert } from 'lucide-react';
import type {
  SystemActivityFilterGroup,
  SystemActivityLogEntry,
} from '../types';
import {
  ACTIVITY_CATEGORY_META,
  SYSTEM_ACTIVITY_DROPDOWN_OPTIONS,
  buildSystemActivityCsvFilename,
  buildSystemActivityLogCsv,
  filterActivityLogs,
  type SystemActivityDropdownFilter,
} from '../utils/stationDashboardLogic';

interface SystemActivityLogPanelProps {
  logs: SystemActivityLogEntry[];
  selectedStoreFilter: string;
}

const FILTER_GROUPS: { id: SystemActivityFilterGroup; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'stores', label: 'Stores' },
  { id: 'status', label: 'Bot Status' },
  { id: 'webhooks', label: 'Webhooks' },
  { id: 'security', label: 'Security & Logins' },
];

export function SystemActivityLogPanel({
  logs,
  selectedStoreFilter,
}: SystemActivityLogPanelProps) {
  const [activeGroup, setActiveGroup] = useState<SystemActivityFilterGroup>('all');
  const [categoryDropdown, setCategoryDropdown] =
    useState<SystemActivityDropdownFilter>('all');
  const [suspiciousOnly, setSuspiciousOnly] = useState(false);
  const [exportStatus, setExportStatus] = useState('');

  const handleGroupClick = (groupId: SystemActivityFilterGroup) => {
    setActiveGroup(groupId);
    setCategoryDropdown('all');
  };

  const handleDropdownChange = (value: SystemActivityDropdownFilter) => {
    setCategoryDropdown(value);
    if (value !== 'all') {
      setActiveGroup('all');
    }
  };

  const filteredLogs = useMemo(
    () =>
      filterActivityLogs(logs, {
        group: activeGroup,
        storeId: selectedStoreFilter,
        suspiciousOnly,
        categoryFilter: categoryDropdown,
      }),
    [logs, activeGroup, selectedStoreFilter, suspiciousOnly, categoryDropdown]
  );

  const handleExportCsv = () => {
    if (filteredLogs.length === 0) return;

    const csvContent = buildSystemActivityLogCsv(filteredLogs);
    const filename = buildSystemActivityCsvFilename({
      storeId: selectedStoreFilter,
      group: activeGroup,
      categoryFilter: categoryDropdown,
    });

    // Prefix UTF-8 BOM so Excel / Google Sheets renders Unicode cleanly
    const blob = new Blob([`\uFEFF${csvContent}`], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    setExportStatus(
      `Exported ${filteredLogs.length} audit ${
        filteredLogs.length === 1 ? 'record' : 'records'
      } to ${filename}.`
    );
  };

  return (
    <div
      data-testid="station-system-activity-log"
      className="flex flex-col h-full bg-white"
    >
      {/* Column Header + Category Dropdown + Segmented Filter + Suspicious Toggle + CSV Audit Export */}
      <div className="px-6 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2">
          <History className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden="true" />
          <span className="font-semibold text-slate-800">System Activity Log</span>
          <span aria-hidden="true" className="text-slate-300">
            ·
          </span>
          <span className="font-mono tabular-nums text-slate-500">
            {filteredLogs.length} {filteredLogs.length === 1 ? 'action' : 'actions'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="system-activity-category-dropdown" className="sr-only">
            Filter system activity by category
          </label>
          <select
            id="system-activity-category-dropdown"
            data-testid="activity-category-dropdown"
            value={categoryDropdown}
            onChange={(e) =>
              handleDropdownChange(e.target.value as SystemActivityDropdownFilter)
            }
            aria-label="Filter system activity by category dropdown"
            className="px-2.5 py-1.5 text-[11px] font-medium bg-white border border-slate-200 rounded-md text-slate-700 focus:outline-none focus:border-indigo-500 cursor-pointer"
          >
            {SYSTEM_ACTIVITY_DROPDOWN_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <div
            role="group"
            aria-label="Filter system activity by group"
            className="inline-flex flex-wrap items-center gap-0.5 p-0.5 bg-slate-100 border border-slate-200 rounded-md"
          >
            {FILTER_GROUPS.map((group) => (
              <button
                key={group.id}
                type="button"
                onClick={() => handleGroupClick(group.id)}
                className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeGroup === group.id && categoryDropdown === 'all'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {group.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            data-testid="toggle-suspicious-activity-btn"
            aria-pressed={suspiciousOnly}
            onClick={() => setSuspiciousOnly((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium border rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              suspiciousOnly
                ? 'text-rose-800 bg-rose-50 border-rose-300'
                : 'text-slate-600 bg-white hover:bg-slate-50 border-slate-200'
            }`}
          >
            <ShieldAlert className="w-3 h-3" aria-hidden="true" />
            Suspicious Only
          </button>

          <button
            type="button"
            disabled={filteredLogs.length === 0}
            onClick={handleExportCsv}
            data-testid="export-activity-csv-btn"
            aria-label="Export filtered System Activity Log as CSV"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 disabled:opacity-45 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3 h-3" aria-hidden="true" />
            Export CSV
          </button>
        </div>
      </div>

      {exportStatus && (
        <div
          role="status"
          className="px-6 py-2 bg-emerald-50 border-b border-emerald-200 flex items-center justify-between gap-2 text-[11px] font-medium text-emerald-800"
        >
          <span className="truncate">{exportStatus}</span>
          <button
            type="button"
            onClick={() => setExportStatus('')}
            className="text-emerald-700 hover:text-emerald-900 underline shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Chronological Audit Feed */}
      {filteredLogs.length === 0 ? (
        <div className="p-8 text-center">
          <p className="text-sm font-medium text-slate-900">
            No administrative actions recorded for this filter
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Register a store bot, verify logins, update bot health status, or modify a webhook to inspect live audit records.
          </p>
        </div>
      ) : (
        <div
          data-testid="system-activity-log-list"
          className="divide-y divide-slate-200 max-h-[420px] overflow-y-auto"
        >
          {filteredLogs.map((entry) => {
            const meta = ACTIVITY_CATEGORY_META[entry.category];
            const isFlagged =
              Boolean(entry.suspiciousLogin) ||
              entry.category === 'login_suspicious' ||
              entry.category === 'login_blocked' ||
              (entry.riskScore ?? 0) >= 35;

            return (
              <div
                key={entry.id}
                className={`px-6 py-3.5 space-y-1.5 ${
                  isFlagged ? 'bg-rose-50/40' : ''
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                      <span className={`font-semibold ${meta.textClass}`}>
                        {meta.label}
                      </span>
                      <span aria-hidden="true" className="text-slate-300">
                        ·
                      </span>
                      <span className="font-semibold text-slate-900">{entry.title}</span>
                      {entry.storeId && (
                        <>
                          <span aria-hidden="true" className="text-slate-300">
                            ·
                          </span>
                          <span className="font-mono text-slate-600">{entry.storeId}</span>
                        </>
                      )}
                      {typeof entry.riskScore === 'number' && (
                        <>
                          <span aria-hidden="true" className="text-slate-300">
                            ·
                          </span>
                          <span
                            className={`font-mono tabular-nums font-semibold ${
                              entry.riskScore >= 70
                                ? 'text-rose-700'
                                : entry.riskScore >= 35
                                  ? 'text-amber-700'
                                  : 'text-emerald-700'
                            }`}
                          >
                            Risk {entry.riskScore}/100
                          </span>
                        </>
                      )}
                    </div>
                    <p className="text-xs text-slate-700 mt-1 leading-relaxed">
                      {entry.detail}
                    </p>
                    {(entry.ipAddress || entry.geoLocation || entry.deviceFingerprint) && (
                      <p className="text-[11px] font-mono tabular-nums text-slate-500 mt-1.5 break-words">
                        {[
                          entry.ipAddress ? `IP ${entry.ipAddress}` : '',
                          entry.geoLocation?.displayLabel ?? '',
                          entry.deviceFingerprint
                            ? `${entry.deviceFingerprint.browser} / ${entry.deviceFingerprint.os}`
                            : '',
                          entry.deviceFingerprint?.fingerprintId ?? '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    )}
                    {isFlagged && entry.riskReasons && entry.riskReasons.length > 0 && (
                      <p className="text-[11px] text-rose-700 font-medium mt-1">
                        Alert: {entry.riskReasons.join(' · ')}
                      </p>
                    )}
                  </div>

                  <div className="text-right shrink-0">
                    <p className="text-[11px] font-mono tabular-nums text-slate-500 whitespace-nowrap">
                      {entry.timestamp.slice(11, 19)} UTC
                    </p>
                    <p className="text-[11px] text-slate-400 mt-0.5 whitespace-nowrap">
                      {entry.actor}
                    </p>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
