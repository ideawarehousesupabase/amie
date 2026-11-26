import { useState } from 'react';
import { Alert, Badge, Button, Card, EmptyState } from '../../components/ui';
import { PRIORITY_TIERS } from '../../engine/prioritise';
import { RETEST_RULES } from '../../engine/retest';
import { specText } from '../../engine/spec';
import type { PriorityInfo } from '../../engine/types';
import { fmt } from '../../engine/util';
import type { RecordResultDoc } from '../../services/types';
import type { TabProps } from '../AssessmentPage';
import ResultDetailModal from './ResultDetailModal';

const TIER_TONES: Record<PriorityInfo['tier'], 'red' | 'amber' | 'blue' | 'green'> = { 1: 'red', 2: 'amber', 3: 'blue', 4: 'green' };

export default function PriorityTab({ ws, runNow, running }: TabProps) {
  const [tier, setTier] = useState<PriorityInfo['tier'] | 0>(0);
  const [detail, setDetail] = useState<RecordResultDoc | null>(null);
  const run = ws.summary;
  if (!run) {
    return (
      <Card>
        <EmptyState title="No prioritisation yet" action={ws.canEdit ? <Button onClick={runNow} loading={running}>Run assessment</Button> : undefined}>
          Rankings are recalculated every time the assessment is run, so they follow changes to inputs and limits.
        </EmptyState>
      </Card>
    );
  }
  const exposed = ws.results.filter((r) => r.trace.status !== 'excluded');

  if (run.mode === 'risk') {
    const ranked = [...exposed].sort((a, b) => (a.risk?.rank ?? 0) - (b.risk?.rank ?? 0));
    return (
      <div className="stack">
        <Alert tone="warning" title="Ranked for QA-led investigation">
          In Risk / Investigation Mode, exposed records are ranked by how close their original results lie to the specification limits. No corrected values or retest set are derived. {run.retestSummary}
        </Alert>
        <Card title="Investigation ranking" flush>
          {ranked.length === 0 ? (
            <EmptyState title="No exposed records" />
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Rank</th>
                    <th>Test</th>
                    <th>Sample / batch</th>
                    <th className="num">Original reported</th>
                    <th className="num">Margin to limit</th>
                    <th>Reason</th>
                    <th>Evidence gaps</th>
                  </tr>
                </thead>
                <tbody>
                  {ranked.map((r) => (
                    <tr key={r.id}>
                      <td className="strong">{r.risk?.rank}</td>
                      <td className="mono strong">{r.testId}</td>
                      <td>
                        {r.sampleId}
                        <span className="sub">{r.batchId ?? 'Batch unknown'}</span>
                      </td>
                      <td className="num">
                        {fmt(r.reported)} {r.resultUnit}
                      </td>
                      <td className="num">{r.risk?.margin == null ? '-' : `${fmt(r.risk.margin)} ${r.resultUnit}`}</td>
                      <td className="small" style={{ maxWidth: 380 }}>
                        {r.risk?.reasonText}
                      </td>
                      <td className="small">
                        <ul className="reason-list">
                          {(r.risk?.gaps ?? []).map((g) => (
                            <li key={g}>{g}</li>
                          ))}
                        </ul>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    );
  }

  const ranked = [...exposed].sort((a, b) => (a.priority?.rank ?? 0) - (b.priority?.rank ?? 0)).filter((r) => !tier || r.priority?.tier === tier);
  return (
    <div className="stack">
      <Card title="Minimum discriminating retest set" subtitle={run.retestSummary}>
        <div className="stack">
          {run.retestSet.length > 0 ? (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Sample</th>
                    <th>Test</th>
                    <th>Batch</th>
                    <th>Rule</th>
                    <th>Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {run.retestSet.map((s) => (
                    <tr key={s.sampleId}>
                      <td className="mono strong">{s.sampleId}</td>
                      <td className="mono">{s.testId}</td>
                      <td className="id">{s.batchId ?? '-'}</td>
                      <td>
                        <Badge tone={s.rule === 'R1' ? 'amber' : 'red'}>{s.rule}</Badge>
                      </td>
                      <td className="small">{s.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Alert tone="success">No physical retest is indicated by the retest rules.</Alert>
          )}
          <details>
            <summary className="small strong" style={{ cursor: 'pointer' }}>
              Retest selection rules ({run.rulesetVersion})
            </summary>
            <ul className="check-details">
              {RETEST_RULES.map((r) => (
                <li key={r.id}>
                  <span className="strong">
                    {r.id} {r.title}:
                  </span>{' '}
                  {r.text}
                </li>
              ))}
            </ul>
          </details>
        </div>
      </Card>

      <Card
        title="Reason-coded review queue"
        subtitle="Ordered by evidence status, then by the distance of the corrected value to the nearest limit in units of its expanded uncertainty"
        actions={
          <select className="select" aria-label="Filter by priority" style={{ width: 230 }} value={tier} onChange={(e) => setTier(Number(e.target.value) as PriorityInfo['tier'] | 0)}>
            <option value={0}>All priorities</option>
            {([1, 2, 3, 4] as const).map((t) => (
              <option key={t} value={t}>
                {PRIORITY_TIERS[t]}
              </option>
            ))}
          </select>
        }
        flush
      >
        {ranked.length === 0 ? (
          <EmptyState title="No results in this priority" />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Rank</th>
                  <th>Priority</th>
                  <th>Test</th>
                  <th>Sample / batch</th>
                  <th className="num">Corrected interval</th>
                  <th>Specification</th>
                  <th>Reasons</th>
                  <th>Retest</th>
                </tr>
              </thead>
              <tbody>
                {ranked.map((r) => {
                  const u = r.calc?.uncertainty;
                  return (
                    <tr key={r.id} className="clickable" onClick={() => setDetail(r)}>
                      <td className="strong">{r.priority?.rank}</td>
                      <td>{r.priority && <Badge tone={TIER_TONES[r.priority.tier]}>{r.priority.tierLabel}</Badge>}</td>
                      <td className="mono strong">{r.testId}</td>
                      <td>
                        {r.sampleId}
                        <span className="sub">{r.batchId}</span>
                      </td>
                      <td className="num">{u ? `${u.lowerText} to ${u.upperText} ${r.resultUnit}` : '-'}</td>
                      <td className="small">{r.spec ? specText(r.spec, r.resultUnit) : '-'}</td>
                      <td className="small" style={{ maxWidth: 440 }}>
                        <ul className="reason-list">
                          {(r.priority?.reasons ?? []).map((x) => (
                            <li key={x}>{x}</li>
                          ))}
                        </ul>
                      </td>
                      <td>{r.retest ? <Badge tone={r.retest.coveredBySample ? 'gray' : 'amber'}>{r.retest.coveredBySample ? 'Covered' : r.retest.rule}</Badge> : <span className="muted">-</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {detail && <ResultDetailModal r={detail} onClose={() => setDetail(null)} />}
    </div>
  );
}
