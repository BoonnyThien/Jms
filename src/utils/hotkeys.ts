const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta']);

function normalizeMainKey(event: KeyboardEvent): string | null {
  const key = event.key;
  if (!key || MODIFIER_KEYS.has(key)) return null;

  if (/^F([1-9]|1[0-9]|2[0-4])$/i.test(key)) {
    return key.toUpperCase();
  }
  if (key === ' ') return 'Space';
  if (key === 'Escape') return 'Escape';
  if (key === 'Enter') return 'Enter';
  if (key === 'Tab') return 'Tab';
  if (key.length === 1) {
    const upper = key.toUpperCase();
    if (/^[A-Z0-9]$/.test(upper)) return upper;
  }

  const code = event.code;
  if (code.startsWith('Key') && code.length === 4) {
    return code.slice(3).toUpperCase();
  }
  if (code.startsWith('Digit') && code.length === 6) {
    return code.slice(5);
  }

  return key.length > 1 ? key : null;
}

/**
 * Convert a DOM KeyboardEvent into a Tauri global shortcut accelerator string
 * such as "F8", "Ctrl+Shift+P", or "Alt+1".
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

/**
 * Check whether a DOM KeyboardEvent matches an accelerator string (used in Web Preview mode).
 */
export function matchesAccelerator(
  event: KeyboardEvent,
  accelerator: string,
): boolean {
  const trimmed = accelerator.trim();
  if (!trimmed) return false;

  const pressed = keyboardEventToAccelerator(event);
  if (!pressed) return false;

  return pressed.toLowerCase() === trimmed.toLowerCase();
}
