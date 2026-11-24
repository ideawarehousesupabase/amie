import type { Classification, SpecInfo } from './types';
import { fmt } from './util';

export const CLASSIFICATION_LABELS: Record<Classification, string> = {
  within: 'Interval within specification',
  crosses: 'Interval crosses a limit',
  outside: 'Interval outside specification',
};

/**
 * Specification sensitivity analysis. Results are described in neutral
 * evidentiary language; AMIE never declares a batch approved or rejected.
 * Limits are treated as inclusive.
 */

export function conforms(value: number, spec: SpecInfo): boolean {
  return (spec.low === null || value >= spec.low) && (spec.high === null || value <= spec.high);
}

/** Distance from `value` to the nearest limit: positive inside, negative outside. */
export function signedMargin(value: number, spec: SpecInfo): number | null {
  const margins: number[] = [];
  if (spec.low !== null) margins.push(value - spec.low);
  if (spec.high !== null) margins.push(spec.high - value);
  return margins.length ? Math.min(...margins) : null;
}

export function classifyInterval(
  lower: number,
  upper: number,
  spec: SpecInfo,
): { classification: Classification; side: 'lower' | 'upper' | null } {
  if (spec.low !== null && upper < spec.low) return { classification: 'outside', side: 'lower' };
  if (spec.high !== null && lower > spec.high) return { classification: 'outside', side: 'upper' };
  const lowOk = spec.low === null || lower >= spec.low;
  const highOk = spec.high === null || upper <= spec.high;
  if (lowOk && highOk) return { classification: 'within', side: null };
  return { classification: 'crosses', side: !lowOk ? 'lower' : 'upper' };
}

export function specText(spec: SpecInfo, unit: string): string {
  if (spec.low !== null && spec.high !== null) return `${fmt(spec.low)} to ${fmt(spec.high)} ${unit}`;
  if (spec.low !== null) return `not less than ${fmt(spec.low)} ${unit}`;
  return `not more than ${fmt(spec.high)} ${unit}`;
}

export function describeInterval(
  classification: Classification,
  side: 'lower' | 'upper' | null,
  lowerText: string,
  upperText: string,
  spec: SpecInfo,
  unit: string,
): string {
  const interval = `Corrected interval ${lowerText} to ${upperText} ${unit}`;
  const limit = side === 'lower' ? spec.low : spec.high;
  if (classification === 'within') return `${interval} lies within the specification (${specText(spec, unit)}).`;
  if (classification === 'crosses') return `${interval} crosses the ${side} specification limit (${fmt(limit)} ${unit}).`;
  return `${interval} lies entirely ${side === 'lower' ? 'below' : 'above'} the ${side} specification limit (${fmt(limit)} ${unit}).`;
}
