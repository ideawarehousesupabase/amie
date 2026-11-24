import { isIsoDate } from './dates';
import { ExpressionError, FUNCTIONS, expressionVariables, parseExpression } from './expression';
import { IDENTIFIER_RE } from './importValidation';
import type { MethodVariable, MethodVersion } from './types';

/**
 * Calculation method registry rules. Equations and parameters are supplied
 * and approved by the client; this module only checks they are complete and
 * selects the version in force on a test date.
 */

export type MethodDraft = Omit<MethodVersion, 'docId' | 'status' | 'version'>;

export const METHOD_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;

export function methodLabel(m: Pick<MethodVersion, 'methodId' | 'version'>): string {
  return `${m.methodId} v${m.version}`;
}

export const sameMethodId = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Variables referenced by an equation, or an error message. */
export function equationVariables(equation: string): { ok: true; names: string[] } | { ok: false; error: string } {
  try {
    return { ok: true, names: expressionVariables(parseExpression(equation)) };
  } catch (e) {
    return { ok: false, error: e instanceof ExpressionError ? e.message : String(e) };
  }
}

export function validateMethodDefinition(def: MethodDraft): string[] {
  const errors: string[] = [];
  if (!METHOD_ID_RE.test(def.methodId.trim())) {
    errors.push('Method ID is required (letters, digits, dot, dash or underscore; up to 40 characters).');
  }
  if (!def.methodName.trim()) errors.push('Method name is required.');
  if (!def.sourceDocument.trim()) errors.push('Source document reference (approved procedure) is required.');
  if (!isIsoDate(def.effectiveFrom)) errors.push('Effective-from date is required (YYYY-MM-DD).');
  if (def.effectiveTo) {
    if (!isIsoDate(def.effectiveTo)) errors.push('Effective-to date must be a valid date (YYYY-MM-DD).');
    else if (isIsoDate(def.effectiveFrom) && def.effectiveTo < def.effectiveFrom) {
      errors.push('Effective-to date is before the effective-from date.');
    }
  }
  if (!def.resultUnit.trim()) errors.push('Result unit is required.');
  if (!(def.coverageFactor !== null && Number.isFinite(def.coverageFactor) && def.coverageFactor > 0)) {
    errors.push('Coverage factor k for the expanded uncertainty is required and must be greater than zero.');
  }
  const r = def.rounding;
  if (!r || !Number.isInteger(r.digits) || r.digits < 0 || r.digits > 10) {
    errors.push('Rounding digits must be a whole number between 0 and 10.');
  } else if (r.mode === 'significant' && r.digits < 1) {
    errors.push('Significant-figure rounding needs at least 1 digit.');
  }

  const parsed = equationVariables(def.equation);
  if (!parsed.ok) {
    errors.push(`Equation: ${parsed.error}`);
  }
  const used = parsed.ok ? new Set(parsed.names) : new Set<string>();
  const names = new Set<string>();
  for (const v of def.variables) {
    const label = v.name || '(unnamed)';
    if (!IDENTIFIER_RE.test(v.name)) {
      errors.push(`Variable '${label}': name must start with a letter or underscore and contain only letters, digits and underscores.`);
      continue;
    }
    if ((FUNCTIONS as readonly string[]).includes(v.name)) errors.push(`Variable '${v.name}' clashes with a function name.`);
    if (names.has(v.name)) errors.push(`Variable '${v.name}' is defined more than once.`);
    names.add(v.name);
    if (parsed.ok && !used.has(v.name)) errors.push(`Variable '${v.name}' is defined but not used in the equation.`);
    if (!v.unit.trim()) errors.push(`Variable '${v.name}': unit is required (use 1 for dimensionless).`);
    errors.push(...variableUncertaintyErrors(v));
  }
  if (parsed.ok) {
    for (const n of parsed.names) {
      if (!names.has(n)) errors.push(`Equation uses '${n}', which is not defined as a variable.`);
    }
  }
  const potency = def.variables.filter((v) => v.kind === 'potency');
  if (potency.length !== 1) {
    errors.push('Exactly one variable must be the reference-standard potency (applied).');
  }
  const original = def.variables.filter((v) => v.kind === 'original_potency');
  if (original.length > 1) errors.push('At most one variable may be the originally assigned potency.');
  if (potency.length === 1 && original.length === 1 && original[0].unit.trim() !== potency[0].unit.trim()) {
    errors.push('The originally assigned potency must use the same unit as the applied potency.');
  }
  return errors;
}

export function variableUncertaintyErrors(v: MethodVariable): string[] {
  const errors: string[] = [];
  if (v.kind === 'constant' && !(v.value !== null && Number.isFinite(v.value))) {
    errors.push(`Constant '${v.name}': approved value is required.`);
  }
  if (v.kind === 'input' || v.kind === 'constant') {
    if (!v.uncertaintyType) errors.push(`Variable '${v.name}': uncertainty type (absolute or relative) is required.`);
    if (!(v.uncertaintyValue !== null && Number.isFinite(v.uncertaintyValue) && v.uncertaintyValue >= 0)) {
      errors.push(`Variable '${v.name}': standard uncertainty is required and must be zero or greater.`);
    }
  }
  return errors;
}

export type MethodResolution =
  | { ok: true; version: MethodVersion }
  | {
      ok: false;
      code: 'NO_METHOD' | 'NO_VERSION_IN_FORCE' | 'AMBIGUOUS_VERSION' | 'VERSION_NOT_APPROVED';
      message: string;
      version: MethodVersion | null;
    };

/**
 * Select the method version in force on `testDate`. A newer version
 * supersedes an older one from its effective-from date. Rejected registry
 * entries are ignored; a version that is in force but still pending approval
 * blocks reconstruction (an older version is never substituted).
 */
export function resolveMethodVersion(methods: MethodVersion[], methodId: string, testDate: string): MethodResolution {
  const candidates = methods.filter((m) => sameMethodId(m.methodId, methodId) && m.status !== 'rejected');
  if (!candidates.length) {
    return { ok: false, code: 'NO_METHOD', message: `Method '${methodId}' is not in the calculation method registry`, version: null };
  }
  const inForce = candidates.filter(
    (m) => m.effectiveFrom <= testDate && (!m.effectiveTo || testDate <= m.effectiveTo),
  );
  if (!inForce.length) {
    return {
      ok: false,
      code: 'NO_VERSION_IN_FORCE',
      message: `No version of method '${methodId}' is effective on ${testDate}`,
      version: null,
    };
  }
  const latestFrom = inForce.reduce((acc, m) => (m.effectiveFrom > acc ? m.effectiveFrom : acc), '');
  const top = inForce.filter((m) => m.effectiveFrom === latestFrom);
  if (top.length > 1) {
    return {
      ok: false,
      code: 'AMBIGUOUS_VERSION',
      message: `Versions ${top.map((m) => `v${m.version}`).join(' and ')} of '${methodId}' both take effect on ${latestFrom}`,
      version: null,
    };
  }
  const version = top[0];
  if (version.status !== 'approved') {
    return {
      ok: false,
      code: 'VERSION_NOT_APPROVED',
      message: `${methodLabel(version)} (in force on ${testDate}) is pending approval in the registry`,
      version,
    };
  }
  return { ok: true, version };
}
