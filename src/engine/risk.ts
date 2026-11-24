import { signedMargin, specText } from './spec';
import type { GateResult, RecordResult, RiskSummary } from './types';
import { cmp, fmt } from './util';

/**
 * Risk / Investigation Mode. When the gate cannot support reconstruction, the
 * exposed records are characterised and ranked for QA-led investigation using
 * only reported data; no corrected number is generated.
 */

export function characteriseRisk(gate: GateResult, exposed: RecordResult[]): RiskSummary {
  const recordDetails = new Map<string, string[]>();
  for (const ch of gate.checks) {
    if (ch.status !== 'fail') continue;
    for (const d of ch.details) {
      if (!d.recordId) continue;
      recordDetails.set(d.recordId, [...(recordDetails.get(d.recordId) ?? []), `${ch.label}: ${d.message}`]);
    }
  }

  const scored = exposed.map((r) => ({ r, margin: r.spec ? signedMargin(r.reported, r.spec) : null }));
  scored.sort((a, b) => {
    if ((a.margin === null) !== (b.margin === null)) return a.margin === null ? 1 : -1;
    return (a.margin ?? 0) - (b.margin ?? 0) || cmp(a.r.testId, b.r.testId);
  });
  scored.forEach(({ r, margin }, i) => {
    const traceGaps = r.trace.reasons.filter((x) => x.code !== 'EXPOSED').map((x) => x.message);
    const gateGaps = (recordDetails.get(r.recordId) ?? []).filter(
      (g) => !traceGaps.some((t) => g.includes(t.replace(/\.$/, ''))),
    );
    const gaps = [...traceGaps, ...gateGaps];
    const unit = r.resultUnit;
    const parts: string[] = [];
    if (r.spec && margin !== null) {
      parts.push(
        margin >= 0
          ? `Original result ${fmt(r.reported)} ${unit} lies ${fmt(margin)} ${unit} inside the nearest limit (specification ${specText(r.spec, unit)}).`
          : `Original result ${fmt(r.reported)} ${unit} lies ${fmt(-margin)} ${unit} outside the specification (${specText(r.spec, unit)}).`,
      );
    } else {
      parts.push(`Original result ${fmt(r.reported)} ${unit}; specification limits unavailable, so proximity cannot be assessed.`);
    }
    if (r.batchStatus) parts.push(`Batch status: ${r.batchStatus}.`);
    parts.push('No corrected value is generated in Risk / Investigation Mode.');
    r.risk = { rank: i + 1, margin, gaps, reasonText: parts.join(' ') };
  });

  const passed = gate.checks.filter((c) => c.status === 'pass');
  const failed = gate.checks.filter((c) => c.status === 'fail');
  return {
    evidenceAvailable: passed.map((c) => `${c.label}: ${c.summary}`),
    evidenceMissing: failed.map((c) => `${c.label}: ${c.summary}`),
    statement: `Quantitative reconstruction was not performed because ${failed.length} evidence requirement(s) are not met. ${exposed.length} exposed record(s) are listed for QA-led investigation, ranked by the proximity of their original results to the specification limits; no corrected results are generated.`,
  };
}
