import { ExpressionError, evaluate, evaluateWithGradient, parseExpression, type ExprNode } from './expression';
import { methodLabel } from './methods';
import { applyRounding } from './rounding';
import type {
  AssessmentParams,
  CalcDetail,
  CdsRecord,
  LimsRecord,
  MethodVersion,
  Reason,
  ResolvedInput,
  UncertaintyComponent,
} from './types';
import { convertUnit } from './units';
import { nearlyEqual } from './util';

/**
 * Version-specific measurement reconstruction and GUM uncertainty propagation.
 * Every value used comes from the record, the approved method version or the
 * assessment's approved correction; missing information is reported, never assumed.
 */

const astCache = new Map<string, ExprNode>();

export function getAst(equation: string): ExprNode {
  let ast = astCache.get(equation);
  if (!ast) {
    ast = parseExpression(equation);
    astCache.set(equation, ast);
  }
  return ast;
}

export interface InputProblem {
  check: 'inputs' | 'units';
  message: string;
}

export interface InputResolution {
  inputs: ResolvedInput[];
  problems: InputProblem[];
  /** Potency values expressed in the method's potency unit. */
  originalPotency: number | null;
  correctedPotency: number | null;
  /** Factor from the assessment's potency unit to the method's potency unit. */
  potencyFactor: number;
}

export function resolveInputs(
  a: AssessmentParams,
  rec: CdsRecord,
  lims: LimsRecord | null,
  m: MethodVersion,
): InputResolution {
  const problems: InputProblem[] = [];
  const inputs: ResolvedInput[] = [];
  let originalPotency: number | null = null;
  let correctedPotency: number | null = null;
  let potencyFactor = 1;

  const potencyVar = m.variables.find((v) => v.kind === 'potency');
  if (potencyVar) {
    const conv = convertUnit(1, a.standard.potencyUnit, potencyVar.unit);
    if (!conv.ok) {
      problems.push({ check: 'units', message: `potency ${conv.message} (${methodLabel(m)} expects ${potencyVar.unit})` });
    } else {
      potencyFactor = conv.factor;
      if (a.standard.originalPotency !== null) originalPotency = a.standard.originalPotency * conv.factor;
      if (a.correction.correctedPotency !== null) correctedPotency = a.correction.correctedPotency * conv.factor;
    }
  }

  for (const v of m.variables) {
    if (v.kind === 'input') {
      const fromCds = rec.variables[v.name];
      const fromLims = lims?.variables[v.name];
      const chosen = fromCds ?? fromLims;
      if (!chosen) {
        problems.push({ check: 'inputs', message: `missing '${v.name}'` });
        continue;
      }
      const conv = convertUnit(chosen.value, chosen.unit, v.unit);
      if (!conv.ok) {
        problems.push({ check: 'units', message: `'${v.name}': ${conv.message}` });
        continue;
      }
      if (fromCds && fromLims) {
        const other = convertUnit(fromLims.value, fromLims.unit, v.unit);
        if (!other.ok || !nearlyEqual(other.value, conv.value)) {
          problems.push({
            check: 'inputs',
            message: `conflicting values for '${v.name}' (CDS ${fromCds.value} ${fromCds.unit}, LIMS ${fromLims.value} ${fromLims.unit})`,
          });
          continue;
        }
      }
      inputs.push({
        name: v.name,
        kind: v.kind,
        source: fromCds ? 'cds' : 'lims',
        rawValue: chosen.value,
        rawUnit: chosen.unit,
        value: conv.value,
        unit: v.unit,
        factor: conv.factor,
      });
    } else if (v.kind === 'constant') {
      if (v.value === null || !Number.isFinite(v.value)) {
        problems.push({ check: 'inputs', message: `constant '${v.name}' has no approved value` });
        continue;
      }
      inputs.push({ name: v.name, kind: v.kind, source: 'method', rawValue: v.value, rawUnit: v.unit, value: v.value, unit: v.unit, factor: 1 });
    } else if (v.kind === 'potency') {
      if (correctedPotency !== null && a.correction.correctedPotency !== null) {
        inputs.push({
          name: v.name,
          kind: v.kind,
          source: 'assessment',
          rawValue: a.correction.correctedPotency,
          rawUnit: a.standard.potencyUnit,
          value: correctedPotency,
          unit: v.unit,
          factor: potencyFactor,
        });
      }
    } else if (originalPotency !== null && a.standard.originalPotency !== null) {
      inputs.push({
        name: v.name,
        kind: v.kind,
        source: 'assessment',
        rawValue: a.standard.originalPotency,
        rawUnit: a.standard.potencyUnit,
        value: originalPotency,
        unit: v.unit,
        factor: potencyFactor,
      });
    }
  }
  return { inputs, problems, originalPotency, correctedPotency, potencyFactor };
}

const message = (e: unknown): string => (e instanceof ExpressionError || e instanceof Error ? e.message : String(e));

export function calculateRecord(
  a: AssessmentParams,
  rec: CdsRecord,
  m: MethodVersion,
  res: InputResolution,
): { calc: CalcDetail | null; exceptions: Reason[] } {
  const exceptions: Reason[] = [];
  const potencyVar = m.variables.find((v) => v.kind === 'potency');
  if (!potencyVar || res.originalPotency === null || res.correctedPotency === null) {
    exceptions.push({ code: 'NO_POTENCY', message: 'Original or corrected potency is unavailable for this method.' });
    return { calc: null, exceptions };
  }
  let ast: ExprNode;
  try {
    ast = getAst(m.equation);
  } catch (e) {
    exceptions.push({ code: 'EQUATION_ERROR', message: `Equation of ${methodLabel(m)} cannot be parsed: ${message(e)}` });
    return { calc: null, exceptions };
  }

  const base: Record<string, number> = {};
  for (const i of res.inputs) base[i.name] = i.value;
  const originalValues = { ...base, [potencyVar.name]: res.originalPotency };
  const correctedValues = { ...base, [potencyVar.name]: res.correctedPotency };

  let recalculated: number;
  try {
    recalculated = evaluate(ast, originalValues);
  } catch (e) {
    exceptions.push({ code: 'EVALUATION_ERROR', message: `Equation could not be evaluated: ${message(e)}` });
    return { calc: null, exceptions };
  }
  const originalRounded = applyRounding(recalculated, m.rounding);
  const reportedRounded = applyRounding(rec.reportedResult, m.rounding);
  const provenanceMatch = originalRounded.text === reportedRounded.text;

  const calc: CalcDetail = {
    equation: m.equation,
    inputs: res.inputs,
    originalPotency: res.originalPotency,
    correctedPotency: res.correctedPotency,
    recalculatedOriginal: recalculated,
    recalculatedOriginalText: originalRounded.text,
    reportedText: reportedRounded.text,
    provenanceMatch,
    corrected: null,
    correctedText: null,
    uncertainty: null,
  };
  if (!provenanceMatch) {
    exceptions.push({
      code: 'PROVENANCE_MISMATCH',
      message: `Recalculating with the original potency gives ${originalRounded.text} ${rec.resultUnit}, which does not reproduce the reported result ${reportedRounded.text} ${rec.resultUnit} under ${methodLabel(m)}. No corrected value is generated for this record.`,
    });
    return { calc, exceptions };
  }

  const names = m.variables.map((v) => v.name);
  let evaluation: { value: number; gradient: Record<string, number> };
  try {
    evaluation = evaluateWithGradient(ast, correctedValues, names);
  } catch (e) {
    exceptions.push({ code: 'EVALUATION_ERROR', message: `Corrected result could not be evaluated: ${message(e)}` });
    return { calc, exceptions };
  }
  calc.corrected = evaluation.value;
  calc.correctedText = applyRounding(evaluation.value, m.rounding).text;

  const components: UncertaintyComponent[] = m.variables.map((v) => {
    const value = correctedValues[v.name];
    let u = 0;
    if (v.kind === 'input' || v.kind === 'constant') {
      const uv = v.uncertaintyValue ?? 0;
      u = v.uncertaintyType === 'absolute' ? uv : (Math.abs(value) * uv) / 100;
    } else if (v.kind === 'potency') {
      const U = a.correction.expandedUncertainty ?? 0;
      const k = a.correction.coverageFactor ?? 1;
      u = (U / k) * res.potencyFactor;
    }
    const c = evaluation.gradient[v.name] ?? 0;
    return {
      name: v.name,
      kind: v.kind,
      value,
      unit: v.unit,
      standardUncertainty: u,
      sensitivity: c,
      contribution: Math.abs(c * u),
      percent: 0,
      shared: v.kind !== 'input',
    };
  });
  const variance = components.reduce((s, c) => s + c.contribution ** 2, 0);
  const sharedVariance = components.filter((c) => c.shared).reduce((s, c) => s + c.contribution ** 2, 0);
  for (const c of components) c.percent = variance > 0 ? (c.contribution ** 2 / variance) * 100 : 0;
  const combined = Math.sqrt(variance);
  const k = m.coverageFactor ?? NaN;
  const expanded = k * combined;
  const lower = evaluation.value - expanded;
  const upper = evaluation.value + expanded;
  calc.uncertainty = {
    combined,
    coverageFactor: k,
    expanded,
    lower,
    upper,
    lowerText: applyRounding(lower, m.rounding).text,
    upperText: applyRounding(upper, m.rounding).text,
    shared: Math.sqrt(sharedVariance),
    independent: Math.sqrt(Math.max(0, variance - sharedVariance)),
    sharedPercent: variance > 0 ? (sharedVariance / variance) * 100 : 0,
    components,
  };
  return { calc, exceptions };
}
