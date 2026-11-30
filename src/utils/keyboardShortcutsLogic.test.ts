import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getVisibleShortcutsForTabs,
  resolveGlobalKeyboardShortcut,
} from './keyboardShortcutsLogic';

test('resolveGlobalKeyboardShortcut handles Alt+S, Alt+P, Alt+F across platforms including macOS Alt key codes', () => {
  const managerTabs = ['station', 'analytics', 'pos', 'simulator', 'tracking', 'architecture', 'accounts', 'settings'] as const;

  assert.deepEqual(
    resolveGlobalKeyboardShortcut(
      { key: 's', code: 'KeyS', altKey: true },
      { allowedTabs: managerTabs, isTypingInInput: false, isGuideOpen: false }
    ),
    { type: 'navigate', tab: 'station' }
  );

  // macOS Option+P produces 'π' in event.key while event.code remains 'KeyP'
  assert.deepEqual(
    resolveGlobalKeyboardShortcut(
      { key: 'π', code: 'KeyP', altKey: true },
      { allowedTabs: managerTabs, isTypingInInput: false, isGuideOpen: false }
    ),
    { type: 'navigate', tab: 'pos' }
  );

  assert.deepEqual(
    resolveGlobalKeyboardShortcut(
      { key: 'f', code: 'KeyF', altKey: true },
      { allowedTabs: managerTabs, isTypingInInput: true, isGuideOpen: false }
    ),
    { type: 'focus_store_search' }
  );
});

test('resolveGlobalKeyboardShortcut enforces RBAC allowedTabs and never overrides Ctrl/Cmd browser shortcuts', () => {
  const workerTabs = ['pos', 'simulator', 'tracking', 'settings'] as const;

  // Worker cannot jump to Station or Drive
  assert.equal(
    resolveGlobalKeyboardShortcut(
      { key: 's', code: 'KeyS', altKey: true },
      { allowedTabs: workerTabs, isTypingInInput: false, isGuideOpen: false }
    ),
    null
  );
  assert.equal(
    resolveGlobalKeyboardShortcut(
      { key: 'd', code: 'KeyD', altKey: true },
      { allowedTabs: workerTabs, isTypingInInput: false, isGuideOpen: false }
    ),
    null
  );

  // Worker CAN jump to POS
  assert.deepEqual(
    resolveGlobalKeyboardShortcut(
      { key: 'p', code: 'KeyP', altKey: true },
      { allowedTabs: workerTabs, isTypingInInput: false, isGuideOpen: false }
    ),
    { type: 'navigate', tab: 'pos' }
  );

  // Browser Ctrl+S / Cmd+P ignored
  assert.equal(
    resolveGlobalKeyboardShortcut(
      { key: 's', code: 'KeyS', altKey: true, ctrlKey: true },
      { allowedTabs: ['station', 'pos'], isTypingInInput: false, isGuideOpen: false }
    ),
    null
  );

  // '?' ignored while typing in an input, allowed outside inputs
  assert.equal(
    resolveGlobalKeyboardShortcut(
      { key: '?', code: 'Slash', shiftKey: true },
      { allowedTabs: workerTabs, isTypingInInput: true, isGuideOpen: false }
    ),
    null
  );
  assert.deepEqual(
    resolveGlobalKeyboardShortcut(
      { key: '?', code: 'Slash', shiftKey: true },
      { allowedTabs: workerTabs, isTypingInInput: false, isGuideOpen: false }
    ),
    { type: 'toggle_guide' }
  );

  // Escape closes open guide
  assert.deepEqual(
    resolveGlobalKeyboardShortcut(
      { key: 'Escape', code: 'Escape' },
      { allowedTabs: workerTabs, isTypingInInput: false, isGuideOpen: true }
    ),
    { type: 'close_guide' }
  );

  const visibleWorker = getVisibleShortcutsForTabs(workerTabs);
  assert.ok(visibleWorker.some((s) => s.id === 'nav-pos'));
  assert.ok(!visibleWorker.some((s) => s.id === 'nav-station'));
  assert.ok(!visibleWorker.some((s) => s.id === 'nav-drive'));
});
