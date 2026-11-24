import { calculateRecord, resolveInputs } from './calc';
import { evaluateGate } from './gate';
import { methodLabel } from './methods';
import { assignPriorities } from './prioritise';
import { selectRetests } from './retest';
import { characteriseRisk } from './risk';
import { classifyInterval, conforms, describeInterval } from './spec';
import { indexLims, traceExposure } from './trace';
import type { CorrelationSummary, EngineInput, RecordResult, RunOutput } from './types';
import { fmt, norm } from './util';

export const RULESET_VERSION = 'AMIE-RS-1.0.0';

/**
 * Run the complete deterministic assessment:
 * trace -> Data Sufficiency Gate -> reconstruction + uncertainty +
 * specification analysis + prioritisation + retest set (Quantitative Mode),
 * or risk characterisation (Risk / Investigation Mode).
 */
export function runEngine(input: EngineInput): RunOutput {
  const trace = traceExposure(input);
  const gate = evaluateGate(input, trace);
  const cdsById = new Map(input.cds.map((r) => [r.id, r] as const));
  const limsBySample = indexLims(input.lims);
  const methodsByDoc = new Map(input.methods.map((m) => [m.docId, m] as const));

  const records: RecordResult[] = trace.map((t) => {
    const rec = cdsById.get(t.recordId)!;
    const lims = limsBySample.get(norm(rec.sampleId)) ?? null;
    const method = t.methodVersionDocId ? methodsByDoc.get(t.methodVersionDocId) ?? null : null;
    const spec = lims ? { low: lims.specLow, high: lims.specHigh, version: lims.specVersion, unit: lims.specUnit } : null;
    return {
      recordId: t.recordId,
      testId: t.testId,
      sampleId: t.sampleId,
      testDate: t.testDate,
      standardLot: t.standardLot,
      batchId: t.batchId,
      product: t.product,
      batchStatus: lims?.batchStatus || null,
      trace: { status: t.status, reasons: t.reasons },
      methodVersionDocId: t.methodVersionDocId,
      methodLabel: method ? methodLabel(method) : null,
      reported: rec.reportedResult,
      resultUnit: rec.resultUnit,
      spec,
      calc: null,
      classification: null,
      side: null,
      classificationReason: null,
      originalConforms: spec ? conforms(rec.reportedResult, spec) : null,
      conclusionMayChange: false,
      exceptions: [],
      priority: null,
      retest: null,
      risk: null,
    };
  });
  const exposed = records.filter((r) => r.trace.status !== 'excluded');

  let correlation: CorrelationSummary | null = null;
  let retestSet: RunOutput['retestSet'] = [];
  let retestSummary = '';
  let risk: RunOutput['risk'] = null;

  if (gate.mode === 'quantitative') {
    for (const r of exposed) {
      const rec = cdsById.get(r.recordId)!;
      const method = methodsByDoc.get(r.methodVersionDocId!)!;
      const lims = limsBySample.get(norm(rec.sampleId)) ?? null;
      const res = resolveInputs(input.assessment, rec, lims, method);
      const { calc, exceptions } = calculateRecord(input.assessment, rec, method, res);
      r.calc = calc;
      r.exceptions = exceptions;
      const u = calc?.uncertainty;
      if (calc?.corrected != null && u && r.spec) {
        const { classification, side } = classifyInterval(u.lower, u.upper, r.spec);
        r.classification = classification;
        r.side = side;
        r.classificationReason = describeInterval(classification, side, u.lowerText, u.upperText, r.spec, r.resultUnit);
        r.conclusionMayChange = r.originalConforms === true && classification !== 'within';
      }
    }
    assignPriorities(exposed);
    const retest = selectRetests(exposed);
    retestSet = retest.set;
    retestSummary = retest.summary;
    correlation = correlationSummary(exposed);
  } else {
    risk = characteriseRisk(gate, exposed);
    retestSummary = 'Retest scoping requires Quantitative Reconstruction Mode; exposed records are ranked for investigation instead.';
  }

  const count = (pred: (r: RecordResult) => boolean): number => records.filter(pred).length;
  return {
    rulesetVersion: RULESET_VERSION,
    mode: gate.mode,
    gate,
    records,
    correlation,
    retestSet,
    retestSummary,
    risk,
    counts: {
      records: records.length,
      included: count((r) => r.trace.status === 'included'),
      excluded: count((r) => r.trace.status === 'excluded'),
      flagged: count((r) => r.trace.status === 'flagged'),
      reconstructed: count((r) => r.calc?.corrected != null),
      exceptions: count((r) => r.exceptions.length > 0),
      within: count((r) => r.classification === 'within'),
      crosses: count((r) => r.classification === 'crosses'),
      outside: count((r) => r.classification === 'outside'),
      conclusionMayChange: count((r) => r.conclusionMayChange),
      retest: retestSet.length,
    },
    methodsUsed: [...new Set(exposed.map((r) => r.methodVersionDocId).filter((x): x is string => !!x))].sort(),
  };
}

/**
 * Between-result correlation induced by shared components: the reference-standard
 * potency (common to every result) and approved constants of the same method version.
 * cov(y_i, y_j) = sum over shared components of (c_i u)(c_j u); r = cov / (u_i u_j).
 */
function correlationSummary(records: RecordResult[]): CorrelationSummary | null {
  const withU = records.filter((r) => r.calc?.uncertainty && r.calc.uncertainty.combined > 0);
  if (!withU.length) return null;
  const sharedNames = new Set<string>();
  const vectors = withU.map((r) => {
    const u = r.calc!.uncertainty!;
    const shared = new Map<string, number>();
    for (const c of u.components) {
      if (!c.shared || c.standardUncertainty === 0) continue;
      sharedNames.add(c.name);
      const keyName = c.kind === 'potency' ? '__potency__' : `${r.methodVersionDocId}::${c.name}`;
      shared.set(keyName, c.sensitivity * c.standardUncertainty);
    }
    return { combined: u.combined, shared };
  });
  const potency = withU[0].calc!.uncertainty!.components.find((c) => c.kind === 'potency');
  const potencyText = potency ? ` (u = ${fmt(potency.standardUncertainty, 3)} ${potency.unit})` : '';
  if (withU.length < 2) {
    return {
      resultCount: 1,
      pairCount: 0,
      minR: null,
      maxR: null,
      sharedComponents: [...sharedNames].sort(),
      statement: `One reconstructed result; the reference-standard potency uncertainty${potencyText} is a shared component that would be fully correlated with any other result from this lot.`,
    };
  }
  let minR = Infinity;
  let maxR = -Infinity;
  let pairs = 0;
  for (let i = 0; i < vectors.length; i++) {
    for (let j = i + 1; j < vectors.length; j++) {
      let cov = 0;
      for (const [k, vi] of vectors[i].shared) {
        const vj = vectors[j].shared.get(k);
        if (vj !== undefined) cov += vi * vj;
      }
      const r = cov / (vectors[i].combined * vectors[j].combined);
      if (r < minR) minR = r;
      if (r > maxR) maxR = r;
      pairs++;
    }
  }
  return {
    resultCount: withU.length,
    pairCount: pairs,
    minR,
    maxR,
    sharedComponents: [...sharedNames].sort(),
    statement: `All ${withU.length} reconstructed results share the reference-standard potency uncertainty${potencyText}, a fully correlated component. The pairwise correlation between corrected results ${
      fmt(minR, 3) === fmt(maxR, 3) ? `is ${fmt(minR, 3)}` : `ranges from ${fmt(minR, 3)} to ${fmt(maxR, 3)}`
    }; the results are not independent evidence and averaging them does not reduce the shared component.`,
  };
}
