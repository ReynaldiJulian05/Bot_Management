import { useMemo, useState } from 'react';
import { History } from 'lucide-react';
import type {
  SystemActivityFilterGroup,
  SystemActivityLogEntry,
} from '../types';
import {
  ACTIVITY_CATEGORY_META,
  filterActivityLogs,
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
];

export function SystemActivityLogPanel({
  logs,
  selectedStoreFilter,
}: SystemActivityLogPanelProps) {
  const [activeGroup, setActiveGroup] = useState<SystemActivityFilterGroup>('all');

  const filteredLogs = useMemo(
    () =>
      filterActivityLogs(logs, {
        group: activeGroup,
        storeId: selectedStoreFilter,
      }),
    [logs, activeGroup, selectedStoreFilter]
  );

  return (
    <div
      data-testid="station-system-activity-log"
      className="flex flex-col h-full bg-white"
    >
      {/* Column Header + Category Filter */}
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

        <div
          role="group"
          aria-label="Filter system activity by category"
          className="inline-flex items-center gap-0.5 p-0.5 bg-slate-100 border border-slate-200 rounded-md"
        >
          {FILTER_GROUPS.map((group) => (
            <button
              key={group.id}
              type="button"
              onClick={() => setActiveGroup(group.id)}
              className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeGroup === group.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {group.label}
            </button>
          ))}
        </div>
      </div>

      {/* Chronological Audit Feed */}
      {filteredLogs.length === 0 ? (
        <div className="p-8 text-center">
          <p className="text-sm font-medium text-slate-900">
            No administrative actions recorded for this filter
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Register a store bot, update bot health status, or modify a webhook to inspect live audit records.
          </p>
        </div>
      ) : (
        <div
          data-testid="system-activity-log-list"
          className="divide-y divide-slate-200 max-h-[420px] overflow-y-auto"
        >
          {filteredLogs.map((entry) => {
            const meta = ACTIVITY_CATEGORY_META[entry.category];
            return (
              <div key={entry.id} className="px-6 py-3.5 space-y-1.5">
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
                    </div>
                    <p className="text-xs text-slate-700 mt-1 leading-relaxed">
                      {entry.detail}
                    </p>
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
