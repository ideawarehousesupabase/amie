import type { RecordResult, RetestEntry } from './types';
import { norm } from './util';

/**
 * Minimum discriminating retest set (ruleset AMIE-RS-1). The rules are shown
 * in the application and evidence report so reviewers can challenge them.
 */

export const RETEST_RULES = [
  {
    id: 'R1',
    title: 'Indeterminate interval',
    text: 'Every result whose corrected interval crosses a specification limit. Reconstruction cannot establish conformance, so a physical retest is needed to discriminate.',
  },
  {
    id: 'R2',
    title: 'Shared-correction confirmation',
    text: 'Where corrected intervals lie wholly outside the specification although the original results conformed, the one result closest to the limit. These results share the same potency correction (a fully correlated component), so one confirmatory retest verifies the correction for the group.',
  },
  {
    id: 'R3',
    title: 'One retest per sample',
    text: 'Selections are collapsed to unique samples; results from an already selected sample are covered by that retest.',
  },
] as const;

export function selectRetests(records: RecordResult[]): { set: RetestEntry[]; summary: string } {
  const byRank = [...records].sort((a, b) => (a.priority?.rank ?? 0) - (b.priority?.rank ?? 0));
  const picks: { r: RecordResult; rule: 'R1' | 'R2'; reason: string }[] = [];

  for (const r of byRank) {
    if (r.classification === 'crosses') {
      picks.push({
        r,
        rule: 'R1',
        reason: `Corrected interval crosses the ${r.side} specification limit; reconstruction alone cannot establish conformance.`,
      });
    }
  }
  const changed = byRank.filter((r) => r.classification === 'outside' && r.originalConforms === true);
  if (changed.length) {
    const closest = [...changed].sort(
      (a, b) =>
        Math.abs(a.priority?.normalizedMargin ?? a.priority?.margin ?? 0) -
        Math.abs(b.priority?.normalizedMargin ?? b.priority?.margin ?? 0),
    )[0];
    picks.push({
      r: closest,
      rule: 'R2',
      reason: `Closest to the limit of the ${changed.length} result(s) whose corrected interval lies outside the specification although the original result conformed; one confirmatory retest verifies the shared potency correction.`,
    });
  }
  picks.sort((a, b) => (a.r.priority?.rank ?? 0) - (b.r.priority?.rank ?? 0));

  const set: RetestEntry[] = [];
  const bySample = new Map<string, string>();
  for (const p of picks) {
    const sampleKey = norm(p.r.sampleId);
    const covering = bySample.get(sampleKey);
    if (covering !== undefined) {
      p.r.retest = { rule: p.rule, reason: `Covered by the retest of sample '${covering}'.`, coveredBySample: covering };
      continue;
    }
    bySample.set(sampleKey, p.r.sampleId);
    p.r.retest = { rule: p.rule, reason: p.reason, coveredBySample: null };
    set.push({ recordId: p.r.recordId, testId: p.r.testId, sampleId: p.r.sampleId, batchId: p.r.batchId, rule: p.rule, reason: p.reason });
  }

  const reconstructed = records.filter((r) => r.calc?.corrected != null).length;
  const r1 = set.filter((s) => s.rule === 'R1').length;
  const r2 = set.filter((s) => s.rule === 'R2').length;
  const summary = set.length
    ? `Retest ${set.length} sample(s) out of ${reconstructed} reconstructed result(s): ${r1} indeterminate interval(s) (R1) and ${r2} shared-correction confirmation(s) (R2).`
    : reconstructed
      ? `No physical retest is indicated by the retest rules: no corrected interval crosses a specification limit and no conclusion change was found across ${reconstructed} reconstructed result(s).`
      : 'No reconstructed results are available, so no retest set can be derived.';
  return { set, summary };
}
