import type { WorkspaceNavTab } from '../types';

export type GlobalShortcutAction =
  | { type: 'navigate'; tab: WorkspaceNavTab }
  | { type: 'focus_store_search' }
  | { type: 'focus_global_search' }
  | { type: 'toggle_guide' }
  | { type: 'close_guide' };

export interface KeyboardShortcutDescriptor {
  id: string;
  keysLabel: string;
  keyToken: string;
  requiresAlt: boolean;
  category: 'Navigation' | 'Focus & Quick Help';
  description: string;
  action: GlobalShortcutAction;
}

export const GLOBAL_KEYBOARD_SHORTCUTS: KeyboardShortcutDescriptor[] = [
  {
    id: 'nav-station',
    keysLabel: 'Alt + S',
    keyToken: 's',
    requiresAlt: true,
    category: 'Navigation',
    description: 'Jump to Main Station dashboard',
    action: { type: 'navigate', tab: 'station' },
  },
  {
    id: 'nav-pos',
    keysLabel: 'Alt + P',
    keyToken: 'p',
    requiresAlt: true,
    category: 'Navigation',
    description: 'Open Store POS & Catalog',
    action: { type: 'navigate', tab: 'pos' },
  },
  {
    id: 'nav-analytics',
    keysLabel: 'Alt + A',
    keyToken: 'a',
    requiresAlt: true,
    category: 'Navigation',
    description: 'Open Store Analytics',
    action: { type: 'navigate', tab: 'analytics' },
  },
  {
    id: 'nav-simulator',
    keysLabel: 'Alt + B',
    keyToken: 'b',
    requiresAlt: true,
    category: 'Navigation',
    description: 'Open Discord Bot Simulator',
    action: { type: 'navigate', tab: 'simulator' },
  },
  {
    id: 'nav-tracking',
    keysLabel: 'Alt + T',
    keyToken: 't',
    requiresAlt: true,
    category: 'Navigation',
    description: 'Open Expedition Tracker',
    action: { type: 'navigate', tab: 'tracking' },
  },
  {
    id: 'nav-drive',
    keysLabel: 'Alt + D',
    keyToken: 'd',
    requiresAlt: true,
    category: 'Navigation',
    description: 'Open Google Drive Cloud Ledger',
    action: { type: 'navigate', tab: 'drive' },
  },
  {
    id: 'nav-architecture',
    keysLabel: 'Alt + G',
    keyToken: 'g',
    requiresAlt: true,
    category: 'Navigation',
    description: 'Open Discord Setup & Guide',
    action: { type: 'navigate', tab: 'architecture' },
  },
  {
    id: 'nav-accounts',
    keysLabel: 'Alt + U',
    keyToken: 'u',
    requiresAlt: true,
    category: 'Navigation',
    description: 'Open Account Management',
    action: { type: 'navigate', tab: 'accounts' },
  },
  {
    id: 'nav-settings',
    keysLabel: 'Alt + ,',
    keyToken: ',',
    requiresAlt: true,
    category: 'Navigation',
    description: 'Open Account Settings',
    action: { type: 'navigate', tab: 'settings' },
  },
  {
    id: 'focus-store-search',
    keysLabel: 'Alt + F',
    keyToken: 'f',
    requiresAlt: true,
    category: 'Focus & Quick Help',
    description: 'Focus store search filter input',
    action: { type: 'focus_store_search' },
  },
  {
    id: 'focus-global-search',
    keysLabel: 'Alt + K',
    keyToken: 'k',
    requiresAlt: true,
    category: 'Focus & Quick Help',
    description: 'Focus Main Station global search',
    action: { type: 'focus_global_search' },
  },
  {
    id: 'toggle-guide',
    keysLabel: 'Alt + H',
    keyToken: 'h',
    requiresAlt: true,
    category: 'Focus & Quick Help',
    description: 'Toggle Keyboard Shortcuts Guide',
    action: { type: 'toggle_guide' },
  },
];

function extractShortcutToken(event: { key?: string; code?: string }): string {
  const code = (event.code ?? '').trim();
  if (/^Key[A-Z]$/.test(code)) {
    return code.slice(3).toLowerCase();
  }
  if (code === 'Comma') {
    return ',';
  }
  return (event.key ?? '').trim().toLowerCase();
}

export function getVisibleShortcutsForTabs(
  allowedTabs: ReadonlyArray<WorkspaceNavTab>
): KeyboardShortcutDescriptor[] {
  const allowedSet = new Set(allowedTabs);
  return GLOBAL_KEYBOARD_SHORTCUTS.filter((item) => {
    if (item.action.type === 'navigate') {
      return allowedSet.has(item.action.tab);
    }
    if (item.action.type === 'focus_global_search') {
      return allowedSet.has('station');
    }
    return true;
  });
}

export function resolveGlobalKeyboardShortcut(
  event: {
    key?: string;
    code?: string;
    altKey?: boolean;
    ctrlKey?: boolean;
    metaKey?: boolean;
    shiftKey?: boolean;
  },
  options: {
    allowedTabs: ReadonlyArray<WorkspaceNavTab>;
    isTypingInInput: boolean;
    isGuideOpen: boolean;
  }
): GlobalShortcutAction | null {
  if (event.ctrlKey || event.metaKey) {
    return null;
  }

  const keyLower = (event.key ?? '').trim().toLowerCase();

  if (keyLower === 'escape' && options.isGuideOpen) {
    return { type: 'close_guide' };
  }

  // '?' opens or toggles guide only when not typing in form fields
  if (!event.altKey && (event.key === '?' || (event.shiftKey && event.code === 'Slash'))) {
    if (!options.isTypingInInput) {
      return { type: 'toggle_guide' };
    }
    return null;
  }

  if (!event.altKey) {
    return null;
  }

  const token = extractShortcutToken(event);
  const allowedSet = new Set(options.allowedTabs);

  const matched = GLOBAL_KEYBOARD_SHORTCUTS.find(
    (item) => item.requiresAlt && item.keyToken === token
  );
  if (!matched) {
    return null;
  }

  if (matched.action.type === 'navigate' && !allowedSet.has(matched.action.tab)) {
    return null;
  }

  if (matched.action.type === 'focus_global_search' && !allowedSet.has('station')) {
    return null;
  }

  return matched.action;
}
