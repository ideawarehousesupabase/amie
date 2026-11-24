/** Small deterministic helpers shared by the engine modules. */

export const norm = (s: string | null | undefined): string => (s ?? '').trim().toLowerCase();

/** Locale-independent string comparison (deterministic across environments). */
export const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function nearlyEqual(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
}

/** Compact number formatting for messages (up to `sig` significant digits). */
export function fmt(x: number | null | undefined, sig = 6): string {
  if (x === null || x === undefined || !Number.isFinite(x)) return 'n/a';
  if (x === 0) return '0';
  return String(Number(x.toPrecision(sig)));
}

export const MAX_DETAILS = 200;

export function capDetails<T extends { message: string }>(items: T[], make: (message: string) => T): T[] {
  if (items.length <= MAX_DETAILS) return items;
  return [...items.slice(0, MAX_DETAILS), make(`...and ${items.length - MAX_DETAILS} more`)];
}
