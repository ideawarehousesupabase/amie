import { signedMargin } from './spec';
import type { PriorityInfo, RecordResult } from './types';
import { cmp, fmt } from './util';

/**
 * Reason-coded prioritisation. Results are ordered by evidence status and by
 * the corrected value's distance to the nearest specification limit expressed
 * in units of its expanded uncertainty (smaller = closer = higher priority).
 */

export const PRIORITY_TIERS: Record<PriorityInfo['tier'], string> = {
  1: 'Interval outside specification',
  2: 'Interval crosses a limit',
  3: 'Evidence incomplete',
  4: 'Interval within specification',
};

export function assignPriorities(records: RecordResult[]): void {
  interface Scored {
    r: RecordResult;
    tier: PriorityInfo['tier'];
    margin: number | null;
    normalized: number | null;
  }
  const scored: Scored[] = records.map((r) => {
    const u = r.calc?.uncertainty;
    if (r.calc?.corrected != null && u && r.spec && r.classification) {
      const margin = signedMargin(r.calc.corrected, r.spec);
      const normalized = margin !== null && u.expanded > 0 ? margin / u.expanded : null;
      const tier = r.classification === 'outside' ? 1 : r.classification === 'crosses' ? 2 : 4;
      return { r, tier, margin, normalized };
    }
    return { r, tier: 3, margin: r.spec ? signedMargin(r.reported, r.spec) : null, normalized: null };
  });

  const key = (s: Scored): number => s.normalized ?? (s.margin ?? Number.MAX_VALUE) * 1e6;
  scored.sort((a, b) => a.tier - b.tier || key(a) - key(b) || cmp(a.r.testId, b.r.testId));

  scored.forEach((s, i) => {
    const r = s.r;
    const unit = r.resultUnit;
    const reasons: string[] = [];
    if (s.tier === 3) {
      reasons.push(...r.exceptions.map((e) => e.message));
      reasons.push('Evidence incomplete: no corrected value is available, so the result is listed for investigation.');
      if (s.margin !== null) {
        reasons.push(`Original reported result ${fmt(r.reported)} ${unit} is ${fmt(s.margin)} ${unit} from the nearest specification limit.`);
      }
    } else {
      if (r.classificationReason) reasons.push(r.classificationReason);
      reasons.push(
        r.originalConforms
          ? `Original reported result ${fmt(r.reported)} ${unit} conformed to the specification${r.conclusionMayChange ? '; the original conclusion may change' : ''}.`
          : `Original reported result ${fmt(r.reported)} ${unit} was already outside the specification.`,
      );
      if (s.margin !== null) {
        const u = r.calc?.uncertainty;
        reasons.push(
          `Corrected value is ${fmt(s.margin)} ${unit} from the nearest limit${
            s.normalized !== null && u ? ` (${fmt(s.normalized, 3)} x expanded uncertainty U = ${fmt(u.expanded, 3)} ${unit})` : ''
          }.`,
        );
      }
      reasons.push('Evidence complete: approved method version, inputs, specification and uncertainty verified.');
    }
    r.priority = {
      rank: i + 1,
      tier: s.tier,
      tierLabel: PRIORITY_TIERS[s.tier],
      margin: s.margin,
      normalizedMargin: s.normalized,
      reasons,
    };
  });
}
