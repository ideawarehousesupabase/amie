import { useState } from 'react';
import IntervalBar from '../../components/IntervalBar';
import { Alert, Badge, Button, Card, CheckIcon, EmptyState, Stat } from '../../components/ui';
import { specText } from '../../engine/spec';
import { fmt } from '../../engine/util';
import { CLASSIFICATION_LABELS } from '../../engine/spec';
import type { RecordResultDoc } from '../../services/types';
import type { TabProps } from '../AssessmentPage';
import ResultDetailModal, { CLASS_TONES } from './ResultDetailModal';

export default function ResultsTab({ ws, runNow, running }: TabProps) {
  const [detail, setDetail] = useState<RecordResultDoc | null>(null);
  const run = ws.summary;
  if (!run) {
    return (
      <Card>
        <EmptyState title="No results yet" action={ws.canEdit ? <Button onClick={runNow} loading={running}>Run assessment</Button> : undefined}>
          Results are generated from the saved laboratory data when the assessment is run.
        </EmptyState>
      </Card>
    );
  }
  const exposed = ws.results.filter((r) => r.trace.status !== 'excluded');

  if (run.mode === 'risk') {
    return (
      <div className="stack">
        <Alert tone="warning" title="Risk / Investigation Mode: no corrected results are generated">
          {run.risk?.statement}
        </Alert>
        <div className="grid grid-2" style={{ alignItems: 'start' }}>
          <Card title="Evidence available">
            <ul className="checklist">
              {(run.risk?.evidenceAvailable ?? []).map((e) => (
                <li key={e} className="check-item">
                  <CheckIcon state="pass" />
                  <span className="small">{e}</span>
                </li>
              ))}
              {!run.risk?.evidenceAvailable.length && <li className="small muted">None.</li>}
            </ul>
          </Card>
          <Card title="Evidence missing or insufficient" subtitle="Reasons quantitative reconstruction cannot proceed">
            <ul className="checklist">
              {(run.risk?.evidenceMissing ?? []).map((e) => (
                <li key={e} className="check-item">
                  <CheckIcon state="fail" />
                  <span className="small">{e}</span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
        <Card title="Exposed records and exceptions" subtitle="Original results as reported; see Prioritisation for the investigation ranking" flush>
          {exposed.length === 0 ? (
            <EmptyState title="No exposed records" />
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Test</th>
                    <th>Sample / batch</th>
                    <th>Test date</th>
                    <th className="num">Original reported</th>
                    <th>Specification</th>
                    <th>Batch status</th>
                    <th>Evidence gaps</th>
                  </tr>
                </thead>
                <tbody>
                  {exposed.map((r) => (
                    <tr key={r.id}>
                      <td className="mono strong">{r.testId}</td>
                      <td>
                        {r.sampleId}
                        <span className="sub">{r.batchId ?? 'Batch unknown'}</span>
                      </td>
                      <td className="nowrap">{r.testDate}</td>
                      <td className="num">
                        {fmt(r.reported)} {r.resultUnit}
                      </td>
                      <td className="small">{r.spec ? specText(r.spec, r.resultUnit) : <span className="muted">Unavailable</span>}</td>
                      <td>{r.batchStatus ?? '-'}</td>
                      <td className="small">
                        {r.risk?.gaps.length ? (
                          <ul className="reason-list">
                            {r.risk.gaps.map((g) => (
                              <li key={g}>{g}</li>
                            ))}
                          </ul>
                        ) : (
                          <span className="muted">No record-level gap; see case-level evidence above</span>
                        )}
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

  const counts = run.counts;
  return (
    <div className="stack">
      <div className="grid grid-6">
        <Stat label="Results reconstructed" value={counts.reconstructed} tone="teal" />
        <Stat label="Interval within specification" value={counts.within} tone="green" />
        <Stat label="Interval crosses a limit" value={counts.crosses} tone={counts.crosses ? 'amber' : undefined} />
        <Stat label="Interval outside specification" value={counts.outside} tone={counts.outside ? 'red' : undefined} />
        <Stat label="Original conclusion may change" value={counts.conclusionMayChange} tone={counts.conclusionMayChange ? 'red' : undefined} />
        <Stat label="Exceptions" value={counts.exceptions} tone={counts.exceptions ? 'amber' : undefined} />
      </div>
      {run.correlation && (
        <Alert tone="info" title="Shared uncertainty and correlation">
          {run.correlation.statement}
        </Alert>
      )}
      <Card
        title="Original and corrected results"
        subtitle="Corrected interval (coloured) plotted against the specification band (green); grey tick = original reported result. Select a row for the full calculation."
        flush
      >
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Test</th>
                <th>Sample / batch</th>
                <th className="num">Reported</th>
                <th className="num">Recalc. original</th>
                <th className="num">Corrected</th>
                <th className="num">Corrected interval</th>
                <th>Specification</th>
                <th>Comparison</th>
                <th>Interval vs specification</th>
              </tr>
            </thead>
            <tbody>
              {exposed.map((r) => {
                const u = r.calc?.uncertainty;
                return (
                  <tr key={r.id} className="clickable" onClick={() => setDetail(r)}>
                    <td className="mono strong">{r.testId}</td>
                    <td>
                      {r.sampleId}
                      <span className="sub">{r.batchId}</span>
                    </td>
                    <td className="num">
                      {fmt(r.reported)} {r.resultUnit}
                    </td>
                    <td className="num">
                      {r.calc ? (
                        <>
                          {r.calc.recalculatedOriginalText}
                          {!r.calc.provenanceMatch && (
                            <div>
                              <Badge tone="red">Not reproduced</Badge>
                            </div>
                          )}
                        </>
                      ) : (
                        '-'
                      )}
                    </td>
                    <td className="num strong">{r.calc?.correctedText ?? <span className="muted">Not generated</span>}</td>
                    <td className="num">
                      {u ? (
                        <>
                          {u.lowerText} to {u.upperText}
                          <span className="sub">
                            U = {fmt(u.expanded, 3)}, k = {fmt(u.coverageFactor)}
                          </span>
                        </>
                      ) : (
                        '-'
                      )}
                    </td>
                    <td className="small nowrap">{r.spec ? specText(r.spec, r.resultUnit) : '-'}</td>
                    <td>
                      {r.classification ? (
                        <>
                          <Badge tone={CLASS_TONES[r.classification]}>{CLASSIFICATION_LABELS[r.classification]}</Badge>
                          {r.conclusionMayChange && <div className="small error-text mt-8">Original conclusion may change</div>}
                        </>
                      ) : (
                        <Badge tone="amber">Exception</Badge>
                      )}
                    </td>
                    <td>
                      {u && r.spec && r.calc?.corrected != null && r.classification ? (
                        <IntervalBar
                          low={r.spec.low}
                          high={r.spec.high}
                          lower={u.lower}
                          upper={u.upper}
                          value={r.calc.corrected}
                          original={r.reported}
                          classification={r.classification}
                          width={150}
                        />
                      ) : (
                        <span className="small muted" style={{ display: 'block', maxWidth: 260 }}>
                          {r.exceptions[0]?.message ?? '-'}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
      {detail && <ResultDetailModal r={detail} onClose={() => setDetail(null)} />}
    </div>
  );
}
