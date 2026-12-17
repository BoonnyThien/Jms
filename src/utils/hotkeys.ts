import type {
  EditableStep,
  HotkeyBindings,
  HotkeyConflict,
} from '../types/macro';

const MODIFIER_KEYS = new Set([
  'Control',
  'Shift',
  'Alt',
  'Meta',
  'OS',
  'AltGraph',
]);

const CODE_SYMBOL_MAP: Record<string, string> = {
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backquote: '`',
};

function normalizeMainKey(event: KeyboardEvent): string | null {
  const key = event.key;
  if (!key || MODIFIER_KEYS.has(key)) return null;

  if (/^F([1-9]|1[0-9]|2[0-4])$/i.test(key)) {
    return key.toUpperCase();
  }
  if (key === ' ') return 'Space';
  if (key === 'Escape' || key === 'Esc') return 'Escape';
  if (key === 'Enter' || key === 'Return') return 'Enter';
  if (key === 'Tab') return 'Tab';
  if (key === 'Backspace') return 'Backspace';
  if (key === 'Delete' || key === 'Del') return 'Delete';
  if (key === 'Insert') return 'Insert';
  if (key === 'Home') return 'Home';
  if (key === 'End') return 'End';
  if (key === 'PageUp') return 'PageUp';
  if (key === 'PageDown') return 'PageDown';
  if (
    key === 'ArrowUp' ||
    key === 'ArrowDown' ||
    key === 'ArrowLeft' ||
    key === 'ArrowRight'
  ) {
    return key;
  }

  const code = event.code;
  if (code.startsWith('Key') && code.length === 4) {
    return code.slice(3).toUpperCase();
  }
  if (code.startsWith('Digit') && code.length === 6) {
    return code.slice(5);
  }
  if (code in CODE_SYMBOL_MAP) {
    return CODE_SYMBOL_MAP[code];
  }

  if (key.length === 1) {
    const upper = key.toUpperCase();
    if (/^[A-Z0-9]$/.test(upper)) return upper;
    if ('-=[]\\;\',./`'.includes(key)) return key;
  }

  return key.length > 1 ? key : null;
}

/**
 * Convert a DOM KeyboardEvent into a normalized shortcut/key combo string
 * such as "Enter", "Tab", "F8", "Ctrl+A", or "Shift+Enter".
 */
export function keyboardEventToAccelerator(event: KeyboardEvent): string | null {
  const mainKey = normalizeMainKey(event);
  if (!mainKey) return null;

  const parts: string[] = [];
  if (event.ctrlKey) parts.push('Ctrl');
  if (event.altKey) parts.push('Alt');
  if (event.shiftKey) parts.push('Shift');
  if (event.metaKey) parts.push('Super');
  parts.push(mainKey);

  return parts.join('+');
}

export function isNoneKeyCombo(combo: string | undefined | null): boolean {
  const trimmed = (combo ?? '').trim().toLowerCase();
  return trimmed === '' || trimmed === 'none' || trimmed === 'không';
}

export function normalizeAccelerator(combo: string): string {
  const trimmed = combo.trim();
  if (!trimmed || isNoneKeyCombo(trimmed)) return '';

  const mods: string[] = [];
  let main = '';

  for (const rawPart of trimmed.split('+')) {
    const token = rawPart.trim();
    if (!token) continue;
    const lower = token.toLowerCase();
    if (lower === 'ctrl' || lower === 'control' || lower === 'cmdorctrl') {
      if (!mods.includes('ctrl')) mods.push('ctrl');
    } else if (lower === 'alt' || lower === 'option') {
      if (!mods.includes('alt')) mods.push('alt');
    } else if (lower === 'shift') {
      if (!mods.includes('shift')) mods.push('shift');
    } else if (lower === 'super' || lower === 'win' || lower === 'meta') {
      if (!mods.includes('super')) mods.push('super');
    } else {
      const aliasMap: Record<string, string> = {
        return: 'enter',
        esc: 'escape',
        bksp: 'backspace',
        del: 'delete',
        up: 'arrowup',
        down: 'arrowdown',
        left: 'arrowleft',
        right: 'arrowright',
      };
      main = aliasMap[lower] ?? lower;
    }
  }

  if (!main) return '';
  mods.sort();
  return [...mods, main].join('+');
}

/**
 * Format a key combo into a clean interactive chip label like "↵ Enter" or "Ctrl+V".
 */
export function formatKeyChipLabel(combo: string | undefined | null): string {
  if (isNoneKeyCombo(combo)) return 'Không';
  const parts = (combo ?? '')
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return 'Không';

  const last = parts[parts.length - 1];
  const prettyMap: Record<string, string> = {
    Enter: '↵ Enter',
    Tab: '⇥ Tab',
    Space: '␣ Space',
    Escape: 'Esc',
    Backspace: '⌫ Backspace',
    Delete: 'Del',
    ArrowUp: '↑',
    ArrowDown: '↓',
    ArrowLeft: '←',
    ArrowRight: '→',
  };
  const prettyLast = prettyMap[last] ?? last;
  if (parts.length === 1) return prettyLast;
  return [...parts.slice(0, -1), prettyLast].join('+');
}

/**
 * Check whether a DOM KeyboardEvent matches an accelerator string.
 */
export function matchesAccelerator(
  event: KeyboardEvent,
  accelerator: string,
): boolean {
  const target = normalizeAccelerator(accelerator);
  if (!target) return false;

  const pressed = keyboardEventToAccelerator(event);
  if (!pressed) return false;

  return normalizeAccelerator(pressed) === target;
}

/**
 * Detect whether the Play/Pause hotkey (or other global shortcuts) matches keys emitted
 * inside macro steps (`key_press`, `paste_next_code` Ctrl+V, or `afterPasteKey`).
 */
export function detectHotkeyMacroConflicts(
  hotkeys: HotkeyBindings,
  steps: EditableStep[],
): HotkeyConflict[] {
  const conflicts: HotkeyConflict[] = [];
  const playAcc = normalizeAccelerator(hotkeys.playPause);
  if (!playAcc) return conflicts;

  steps.forEach((step, idx) => {
    if (step.action === 'key_press') {
      const stepAcc = normalizeAccelerator(step.keyCombo || 'Enter');
      if (stepAcc && stepAcc === playAcc) {
        conflicts.push({
          hotkeyField: 'playPause',
          hotkey: hotkeys.playPause,
          stepIndex: idx + 1,
          stepLabel: step.name || `Bước #${idx + 1}`,
          reason: `Bước #${idx + 1} nhấn "${step.keyCombo || 'Enter'}" trùng với phím tắt Phát (${hotkeys.playPause})`,
        });
      }
    } else if (step.action === 'paste_next_code') {
      if (step.pasteMode !== 'type_text' && playAcc === 'ctrl+v') {
        conflicts.push({
          hotkeyField: 'playPause',
          hotkey: hotkeys.playPause,
          stepIndex: idx + 1,
          stepLabel: step.name || `Bước #${idx + 1}`,
          reason: `Bước #${idx + 1} dùng Ctrl+V trùng với phím tắt Phát (${hotkeys.playPause})`,
        });
      }
      if (!isNoneKeyCombo(step.afterPasteKey)) {
        const afterAcc = normalizeAccelerator(step.afterPasteKey);
        if (afterAcc && afterAcc === playAcc) {
          conflicts.push({
            hotkeyField: 'playPause',
            hotkey: hotkeys.playPause,
            stepIndex: idx + 1,
            stepLabel: step.name || `Bước #${idx + 1}`,
            reason: `Bước #${idx + 1} (Sau khi dán: ${step.afterPasteKey}) trùng với phím tắt Phát (${hotkeys.playPause})`,
          });
        }
      }
    }
  });

  return conflicts;
}
