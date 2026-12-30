/** Quote a CSV cell, and stop spreadsheet apps from running it as a formula. */
export function csvSafeCell(value: unknown): string {
  const str = String(value ?? '');
  const escaped = /^[=+\-@]/.test(str) ? `'${str}` : str;
  return `"${escaped.replace(/"/g, '""')}"`;
}
