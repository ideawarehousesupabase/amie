/**
 * Unit handling. Only well-defined SI-style conversions are applied
 * (mass, volume, mass/volume). Any other unit label must match exactly
 * (ignoring case and spaces); nothing is converted by assumption.
 */

const MASS_IN_MG: Record<string, number> = {
  kg: 1e6,
  g: 1e3,
  mg: 1,
  'µg': 1e-3,
  ug: 1e-3,
  mcg: 1e-3,
  ng: 1e-6,
};

const VOLUME_IN_ML: Record<string, number> = {
  l: 1e3,
  ml: 1,
  'µl': 1e-3,
  ul: 1e-3,
};

const DIMENSIONLESS = new Set(['1', '-', 'none', 'unitless', 'dimensionless']);

export function normalizeUnit(unit: string): string {
  return (unit ?? '')
    .trim()
    .replace(/μ/g, 'µ') // Greek mu -> micro sign
    .replace(/\s+/g, '')
    .toLowerCase();
}

function scale(u: string): { family: string; factor: number } | null {
  if (DIMENSIONLESS.has(u)) return { family: 'dimensionless', factor: 1 };
  if (u in MASS_IN_MG) return { family: 'mass', factor: MASS_IN_MG[u] };
  if (u in VOLUME_IN_ML) return { family: 'volume', factor: VOLUME_IN_ML[u] };
  const parts = u.split('/');
  if (parts.length === 2 && parts[0] in MASS_IN_MG && parts[1] in VOLUME_IN_ML) {
    return { family: 'mass/volume', factor: MASS_IN_MG[parts[0]] / VOLUME_IN_ML[parts[1]] };
  }
  return null;
}

export type Conversion =
  | { ok: true; factor: number; value: number }
  | { ok: false; message: string };

export function convertUnit(value: number, from: string, to: string): Conversion {
  const f = normalizeUnit(from);
  const t = normalizeUnit(to);
  if (f === t) return { ok: true, factor: 1, value };
  const a = scale(f);
  const b = scale(t);
  if (a && b && a.family === b.family) {
    const factor = a.factor / b.factor;
    return { ok: true, factor, value: value * factor };
  }
  return {
    ok: false,
    message: `unit '${from || '(none)'}' cannot be converted to '${to || '(none)'}'`,
  };
}

/** True when the two labels denote the same unit (no conversion needed). */
export function sameUnit(a: string, b: string): boolean {
  const c = convertUnit(1, a, b);
  return c.ok && c.factor === 1;
}

export function isConvertible(from: string, to: string): boolean {
  return convertUnit(1, from, to).ok;
}
