export const CODE_LENGTH = 12;

/**
 * Format user input or pasted text into 12-digit-per-line code blocks.
 * Automatically inserts a newline when typing reaches the 12th digit of the active line,
 * or splits pasted multi-code digit strings into 12-digit lines.
 */
export function formatCodeTextareaInput(
  nextRaw: string,
  prevRaw: string,
): string {
  const isDeleting = nextRaw.length < prevRaw.length;
  const hadTrailingNewline = /\r?\n$/.test(nextRaw);
  const rawLines = nextRaw.split(/\r?\n/);
  const formattedLines: string[] = [];

  for (let i = 0; i < rawLines.length; i += 1) {
    const digitsOnly = rawLines[i].replace(/\D/g, '');
    if (digitsOnly.length === 0) {
      if (i < rawLines.length - 1) {
        formattedLines.push('');
      }
      continue;
    }

    for (let offset = 0; offset < digitsOnly.length; offset += CODE_LENGTH) {
      formattedLines.push(digitsOnly.slice(offset, offset + CODE_LENGTH));
    }
  }

  let result = formattedLines.join('\n');
  const lastLine = formattedLines[formattedLines.length - 1] ?? '';

  if (
    hadTrailingNewline ||
    (!isDeleting && lastLine.length === CODE_LENGTH && formattedLines.length > 0)
  ) {
    if (!result.endsWith('\n')) {
      result += '\n';
    }
  }

  return result;
}

/**
 * Parse textarea content into normalized digit lines (chunked at 12 digits max per entry).
 */
export function parseCodeLines(raw: string): string[] {
  const lines: string[] = [];
  for (const rawLine of raw.split(/\r?\n/)) {
    const digitsOnly = rawLine.replace(/\D/g, '');
    if (!digitsOnly) continue;
    for (let offset = 0; offset < digitsOnly.length; offset += CODE_LENGTH) {
      lines.push(digitsOnly.slice(offset, offset + CODE_LENGTH));
    }
  }
  return lines;
}

export function isValidTwelveDigitCode(code: string): boolean {
  return /^\d{12}$/.test(code);
}
