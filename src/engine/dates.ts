/**
 * ISO 8601 date handling. Only unambiguous ISO dates are accepted
 * (YYYY-MM-DD, optionally followed by a time); DD/MM/YYYY and MM/DD/YYYY
 * are rejected because they cannot be told apart reliably.
 */

const DATE_RE =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

export interface ParsedDate {
  date: string;
  timestamp: string;
}

export function parseIsoDate(input: string): ParsedDate | null {
  const s = (input ?? '').trim();
  const m = DATE_RE.exec(s);
  if (!m) return null;
  const [, y, mo, d, hh, mm, ss] = m;
  const month = Number(mo);
  const day = Number(d);
  if (month < 1 || month > 12) return null;
  const daysInMonth = new Date(Date.UTC(Number(y), month, 0)).getUTCDate();
  if (day < 1 || day > daysInMonth) return null;
  if (hh !== undefined && (Number(hh) > 23 || Number(mm) > 59 || (ss !== undefined && Number(ss) > 59))) {
    return null;
  }
  return { date: `${y}-${mo}-${d}`, timestamp: s };
}

export function isIsoDate(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test((s ?? '').trim()) && parseIsoDate(s) !== null;
}

export function inRange(date: string, from: string, to: string): boolean {
  return (!from || date >= from) && (!to || date <= to);
}

/** Today's date in the user's local calendar (YYYY-MM-DD), not UTC. */
export function localIsoToday(now: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}
