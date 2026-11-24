import { resolveInputs } from './calc';
import { methodLabel, variableUncertaintyErrors } from './methods';
import { indexLims } from './trace';
import type { EngineInput, GateCheck, GateDetail, GateResult, MethodVersion, TraceEntry } from './types';
import { ISSUE_TYPE_LABELS } from './types';
import { sameUnit } from './units';
import { capDetails, fmt, norm } from './util';

/**
 * Data Sufficiency Gate. Quantitative Reconstruction Mode is allowed only when
 * every check passes; otherwise the case routes to Risk / Investigation Mode
 * with the failed checks as the stated reasons.
 */

const cap = (d: GateDetail[]): GateDetail[] => capDetails(d, (message) => ({ message }));

function check(id: GateCheck['id'], label: string, details: GateDetail[], passSummary: string, failSummary: string): GateCheck {
  const pass = details.length === 0;
  return { id, label, status: pass ? 'pass' : 'fail', summary: pass ? passSummary : failSummary, details: cap(details) };
}

export function evaluateGate(input: EngineInput, trace: TraceEntry[]): GateResult {
  const a = input.assessment;
  const unit = a.standard.potencyUnit;
  const exposed = trace.filter((t) => t.status !== 'excluded');
  const cdsById = new Map(input.cds.map((r) => [r.id, r] as const));
  const limsBySample = indexLims(input.lims);
  const methodsByDoc = new Map(input.methods.map((m) => [m.docId, m] as const));
  const checks: GateCheck[] = [];

  // 1. Issue scope
  checks.push(
    check(
      'issue_scope',
      'Supported issue type',
      a.issueType === 'potency_reassignment'
        ? []
        : [{ message: `Issue type is '${ISSUE_TYPE_LABELS[a.issueType]}'.` }],
      'Reference-standard potency re-assignment is supported for quantitative reconstruction.',
      'Quantitative reconstruction in this release is limited to reference-standard potency correction.',
    ),
  );

  // 2. Exposed population
  const flaggedCount = exposed.filter((t) => t.status === 'flagged').length;
  checks.push(
    check(
      'exposed_population',
      'Exposed records identified',
      exposed.length ? [] : [{ message: `No accepted test used lot '${a.standard.lotId}' within the validity period.` }],
      `${exposed.length} exposed record(s): ${exposed.length - flaggedCount} confirmed, ${flaggedCount} flagged for investigation.`,
      'No exposed records were identified for the affected lot.',
    ),
  );

  // 3. Approved correction value
  const c = a.correction;
  const corrDetails: GateDetail[] = [];
  if (a.standard.originalPotency === null || !(a.standard.originalPotency > 0)) {
    corrDetails.push({ message: 'The originally assigned potency is not recorded.' });
  }
  if (!unit.trim()) corrDetails.push({ message: 'The potency unit is not recorded.' });
  if (c.correctedPotency === null) corrDetails.push({ message: 'No corrected potency value is recorded.' });
  else if (!(c.correctedPotency > 0)) corrDetails.push({ message: 'The corrected potency must be greater than zero.' });
  if (c.approvalStatus !== 'approved') {
    corrDetails.push({
      message: `The correction value is ${c.approvalStatus === 'pending' ? 'pending approval' : 'not available'}; an approved value is required.`,
    });
  }
  if (!c.approvalReference.trim()) corrDetails.push({ message: 'No approval reference is recorded for the correction value.' });
  checks.push(
    check(
      'correction_value',
      'Approved reference-standard correction value',
      corrDetails,
      `Approved corrected potency ${fmt(c.correctedPotency)} ${unit} (originally ${fmt(a.standard.originalPotency)} ${unit}); reference ${c.approvalReference}.`,
      'An approved corrected potency value is not available.',
    ),
  );

  // 4. Method version in force
  const methodDetails: GateDetail[] = [];
  const usedMethods = new Map<string, { method: MethodVersion; count: number }>();
  for (const t of exposed) {
    const m = t.methodVersionDocId ? methodsByDoc.get(t.methodVersionDocId) : undefined;
    if (!m) {
      const reason = t.reasons.find((r) => /METHOD|VERSION/.test(r.code));
      methodDetails.push({ recordId: t.recordId, testId: t.testId, message: `${t.testId}: ${reason?.message ?? 'no approved method version in force.'}` });
      continue;
    }
    const entry = usedMethods.get(m.docId) ?? { method: m, count: 0 };
    entry.count++;
    usedMethods.set(m.docId, entry);
  }
  const usedText = [...usedMethods.values()].map((u) => `${methodLabel(u.method)} (${u.count})`).join(', ');
  checks.push(
    check(
      'method_version',
      'Applicable calculation method and version',
      exposed.length ? methodDetails : [{ message: 'No exposed records to evaluate.' }],
      `Approved method version in force for every exposed record: ${usedText}.`,
      'One or more exposed records have no approved method version in force on the test date.',
    ),
  );

  // 5 + 6. Calculation inputs and units
  const inputDetails: GateDetail[] = [];
  const unitDetails: GateDetail[] = [];
  let evaluated = 0;
  for (const t of exposed) {
    const m = t.methodVersionDocId ? methodsByDoc.get(t.methodVersionDocId) : undefined;
    const rec = cdsById.get(t.recordId);
    if (!m || !rec) continue;
    evaluated++;
    const lims = limsBySample.get(norm(rec.sampleId)) ?? null;
    const res = resolveInputs(a, rec, lims, m);
    const missing = res.problems.filter((p) => p.check === 'inputs').map((p) => p.message);
    if (missing.length) inputDetails.push({ recordId: t.recordId, testId: t.testId, message: `${t.testId}: ${missing.join('; ')}` });
    const units = res.problems.filter((p) => p.check === 'units').map((p) => p.message);
    if (!sameUnit(rec.resultUnit, m.resultUnit)) {
      units.push(`result unit '${rec.resultUnit}' differs from the method result unit '${m.resultUnit}'`);
    }
    if (lims && !sameUnit(lims.specUnit, m.resultUnit)) {
      units.push(`specification unit '${lims.specUnit}' differs from the method result unit '${m.resultUnit}'`);
    }
    if (units.length) unitDetails.push({ recordId: t.recordId, testId: t.testId, message: `${t.testId}: ${units.join('; ')}` });
  }
  const notEvaluated = exposed.length - evaluated;
  const notEvaluatedDetail: GateDetail[] = notEvaluated
    ? [{ message: `Not evaluated for ${notEvaluated} record(s) without an approved method version.` }]
    : [];
  checks.push(
    check(
      'calculation_inputs',
      'Required calculation inputs',
      exposed.length ? [...inputDetails, ...notEvaluatedDetail] : [{ message: 'No exposed records to evaluate.' }],
      `All inputs required by the method equation are present for ${evaluated} record(s).`,
      'Required calculation inputs are missing, conflicting or could not be confirmed.',
    ),
  );
  checks.push(
    check(
      'units',
      'Correct units',
      exposed.length ? [...unitDetails, ...notEvaluatedDetail] : [{ message: 'No exposed records to evaluate.' }],
      'All inputs, results and specifications use the method units or a defined conversion.',
      'Unit mismatches were found or could not be confirmed.',
    ),
  );

  // 7. Specification limits
  const specDetails: GateDetail[] = [];
  const specVersions = new Set<string>();
  for (const t of exposed) {
    const rec = cdsById.get(t.recordId);
    const lims = rec ? limsBySample.get(norm(rec.sampleId)) : undefined;
    if (!lims) {
      specDetails.push({ recordId: t.recordId, testId: t.testId, message: `${t.testId}: no LIMS specification record for sample '${t.sampleId}'.` });
      continue;
    }
    if ((lims.specLow === null && lims.specHigh === null) || !lims.specVersion) {
      specDetails.push({ recordId: t.recordId, testId: t.testId, message: `${t.testId}: specification limits or version missing.` });
      continue;
    }
    specVersions.add(lims.specVersion);
  }
  checks.push(
    check(
      'specification',
      'Applicable specification limits',
      exposed.length ? specDetails : [{ message: 'No exposed records to evaluate.' }],
      `Specification limits available for every exposed record (version${specVersions.size === 1 ? '' : 's'} ${[...specVersions].join(', ')}).`,
      'Specification limits are missing for one or more exposed records.',
    ),
  );

  // 8. Uncertainty information
  const uDetails: GateDetail[] = [];
  if (c.expandedUncertainty === null || !(c.expandedUncertainty >= 0)) {
    uDetails.push({ message: 'The expanded uncertainty of the corrected potency is not recorded.' });
  }
  if (c.coverageFactor === null || !(c.coverageFactor > 0)) {
    uDetails.push({ message: 'The coverage factor of the potency uncertainty is not recorded.' });
  }
  for (const { method } of usedMethods.values()) {
    if (method.coverageFactor === null || !(method.coverageFactor > 0)) {
      uDetails.push({ message: `${methodLabel(method)}: coverage factor for the expanded uncertainty is not defined.` });
    }
    for (const v of method.variables) {
      for (const e of variableUncertaintyErrors(v)) uDetails.push({ message: `${methodLabel(method)}: ${e}` });
    }
  }
  checks.push(
    check(
      'uncertainty',
      'Required uncertainty information',
      uDetails,
      `Potency uncertainty U = ${fmt(c.expandedUncertainty)} ${unit} (k = ${fmt(c.coverageFactor)}); uncertainty models complete${usedText ? ` for ${usedText}` : ''}.`,
      'Uncertainty information required for the corrected interval is incomplete.',
    ),
  );

  const failed = checks.filter((ch) => ch.status === 'fail');
  return {
    mode: failed.length ? 'risk' : 'quantitative',
    checks,
    reasons: failed.length
      ? failed.map((ch) => `${ch.label}: ${ch.summary}`)
      : ['All evidence required for quantitative reconstruction is available.'],
  };
}
