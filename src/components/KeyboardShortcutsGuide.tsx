import { Info, Keyboard, X } from 'lucide-react';
import type { WorkspaceNavTab } from '../types';
import {
  getVisibleShortcutsForTabs,
  type GlobalShortcutAction,
} from '../utils/keyboardShortcutsLogic';

interface KeyboardShortcutsGuideProps {
  isOpen: boolean;
  allowedTabs: ReadonlyArray<WorkspaceNavTab>;
  onToggle: () => void;
  onClose: () => void;
  onTriggerShortcut: (action: GlobalShortcutAction) => void;
}

export function KeyboardShortcutsGuide({
  isOpen,
  allowedTabs,
  onToggle,
  onClose,
  onTriggerShortcut,
}: KeyboardShortcutsGuideProps) {
  const shortcuts = getVisibleShortcutsForTabs(allowedTabs);
  const navShortcuts = shortcuts.filter((s) => s.category === 'Navigation');
  const focusShortcuts = shortcuts.filter((s) => s.category === 'Focus & Quick Help');

  return (
    <>
      {/* Floating bottom-right Information / Guide trigger button */}
      <button
        type="button"
        onClick={onToggle}
        data-testid="keyboard-shortcuts-guide-btn"
        aria-expanded={isOpen}
        aria-label="Keyboard shortcuts and quick navigation guide (Alt+H or ?)"
        title="Keyboard Shortcuts Guide (Alt+H or ?)"
        className={`fixed bottom-4 right-4 z-40 w-9 h-9 rounded-full border shadow-sm flex items-center justify-center transition-colors cursor-pointer ${
          isOpen
            ? 'bg-indigo-600 text-white border-indigo-600'
            : 'bg-white text-slate-600 border-slate-200 hover:text-indigo-600 hover:border-indigo-300'
        }`}
      >
        <Info className="w-4 h-4" aria-hidden="true" />
      </button>

      {/* Keyboard Shortcuts Reference Dialog */}
      {isOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/35 flex items-end sm:items-center justify-center p-4"
          onClick={onClose}
          role="dialog"
          aria-modal="true"
          aria-labelledby="keyboard-shortcuts-guide-title"
          data-testid="keyboard-shortcuts-dialog"
        >
          <div
            className="bg-white border border-slate-200 rounded-xl shadow-lg w-full max-w-md overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50/70">
              <div className="flex items-center gap-2">
                <Keyboard className="w-4 h-4 text-indigo-600" aria-hidden="true" />
                <h2
                  id="keyboard-shortcuts-guide-title"
                  className="text-sm font-semibold text-slate-900"
                >
                  Keyboard Shortcuts Guide
                </h2>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close keyboard shortcuts guide"
                data-testid="close-keyboard-shortcuts-btn"
                className="p-1 text-slate-400 hover:text-slate-700 rounded-md cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
              <div className="space-y-1.5">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Navigation
                </p>
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg bg-white">
                  {navShortcuts.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onTriggerShortcut(item.action);
                        onClose();
                      }}
                      className="w-full px-3 py-2 flex items-center justify-between gap-3 text-left hover:bg-slate-50 transition-colors cursor-pointer"
                    >
                      <span className="text-xs text-slate-700">{item.description}</span>
                      <kbd className="font-mono text-[11px] font-semibold text-slate-800 bg-slate-100 border border-slate-200 rounded px-2 py-0.5 whitespace-nowrap shrink-0">
                        {item.keysLabel}
                      </kbd>
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Focus &amp; Quick Help
                </p>
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg bg-white">
                  {focusShortcuts.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        if (item.action.type !== 'toggle_guide') {
                          onTriggerShortcut(item.action);
                          onClose();
                        }
                      }}
                      className="w-full px-3 py-2 flex items-center justify-between gap-3 text-left hover:bg-slate-50 transition-colors cursor-pointer"
                    >
                      <span className="text-xs text-slate-700">{item.description}</span>
                      <kbd className="font-mono text-[11px] font-semibold text-slate-800 bg-slate-100 border border-slate-200 rounded px-2 py-0.5 whitespace-nowrap shrink-0">
                        {item.keysLabel}
                      </kbd>
                    </button>
                  ))}
                  <div className="px-3 py-2 flex items-center justify-between gap-3">
                    <span className="text-xs text-slate-700">
                      Quick open or close this guide (outside inputs)
                    </span>
                    <kbd className="font-mono text-[11px] font-semibold text-slate-800 bg-slate-100 border border-slate-200 rounded px-2 py-0.5 whitespace-nowrap shrink-0">
                      ? / Esc
                    </kbd>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
