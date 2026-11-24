import { resolveMethodVersion } from './methods';
import type { EngineInput, LimsRecord, Reason, TraceEntry } from './types';
import { cmp, norm } from './util';

/**
 * Temporal-aware reverse dependency tracing. A test is exposed when it used
 * the affected reference-standard lot within the standard's validity period
 * (and the affected period, when one is defined). Exposed tests whose sample,
 * batch or method relationship cannot be confirmed are flagged.
 */

export function indexLims(lims: LimsRecord[]): Map<string, LimsRecord> {
  const map = new Map<string, LimsRecord>();
  for (const l of lims) map.set(norm(l.sampleId), l);
  return map;
}

export function traceExposure(input: EngineInput): TraceEntry[] {
  const { assessment } = input;
  const { lotId, validFrom, validTo } = assessment.standard;
  const { affectedFrom, affectedTo } = assessment;
  const hasAffected = !!(affectedFrom || affectedTo);
  const limsBySample = indexLims(input.lims);
  const quarantined = new Set(input.quarantinedLimsSampleIds.map(norm));

  const entries = input.cds.map((rec): TraceEntry => {
    const lims = limsBySample.get(norm(rec.sampleId)) ?? null;
    const base = {
      recordId: rec.id,
      testId: rec.testId,
      sampleId: rec.sampleId,
      testDate: rec.testDate,
      standardLot: rec.standardLot,
      batchId: lims?.batchId ?? null,
      product: lims?.product ?? null,
    };
    const excluded = (reason: Reason): TraceEntry => ({
      ...base,
      status: 'excluded',
      reasons: [reason],
      methodVersionDocId: null,
    });

    if (norm(rec.standardLot) !== norm(lotId)) {
      return excluded({
        code: 'DIFFERENT_LOT',
        message: `Test used reference-standard lot '${rec.standardLot}', not the affected lot '${lotId}'.`,
      });
    }
    if ((validFrom && rec.testDate < validFrom) || (validTo && rec.testDate > validTo)) {
      return excluded({
        code: 'OUTSIDE_VALIDITY_PERIOD',
        message: `Test date ${rec.testDate} is outside the standard's validity period (${validFrom} to ${validTo}).`,
      });
    }
    if ((affectedFrom && rec.testDate < affectedFrom) || (affectedTo && rec.testDate > affectedTo)) {
      return excluded({
        code: 'OUTSIDE_AFFECTED_PERIOD',
        message: `Test date ${rec.testDate} is outside the affected period (${affectedFrom || validFrom} to ${affectedTo || validTo}).`,
      });
    }

    const reasons: Reason[] = [
      {
        code: 'EXPOSED',
        message: `Used affected lot '${lotId}' on ${rec.testDate}, within the validity period${hasAffected ? ' and the affected period' : ''}.`,
      },
    ];
    let flagged = false;
    if (!lims) {
      flagged = true;
      reasons.push(
        quarantined.has(norm(rec.sampleId))
          ? {
              code: 'AMBIGUOUS_SAMPLE_RELATIONSHIP',
              message: `The LIMS record for sample '${rec.sampleId}' is quarantined (invalid or duplicated), so its batch cannot be confirmed.`,
            }
          : {
              code: 'MISSING_SAMPLE_RELATIONSHIP',
              message: `No LIMS record links sample '${rec.sampleId}' to a batch.`,
            },
      );
    }
    const resolution = resolveMethodVersion(input.methods, rec.methodId, rec.testDate);
    let methodVersionDocId: string | null = null;
    if (resolution.ok) methodVersionDocId = resolution.version.docId;
    else {
      flagged = true;
      reasons.push({ code: resolution.code, message: `${resolution.message}.` });
    }
    return { ...base, status: flagged ? 'flagged' : 'included', reasons, methodVersionDocId };
  });

  return entries.sort((a, b) => cmp(a.testDate, b.testDate) || cmp(a.testId, b.testId));
}
