import { useState } from 'react';
import { Badge, Button, Card, CheckIcon, EmptyState, Stat } from '../../components/ui';
import { MODE_LABELS, type TraceStatus } from '../../engine/types';
import { formatDateTime } from '../../lib/util';
import type { TabProps } from '../AssessmentPage';

const TRACE_TONES: Record<TraceStatus, 'green' | 'gray' | 'amber'> = { included: 'green', excluded: 'gray', flagged: 'amber' };
const TRACE_LABELS: Record<TraceStatus, string> = { included: 'Exposed', excluded: 'Excluded', flagged: 'Flagged' };

export default function GateTab({ ws, runNow, running }: TabProps) {
  const [filter, setFilter] = useState<TraceStatus | 'all'>('all');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const run = ws.summary;
  if (!run) {
    return (
      <Card>
        <EmptyState
          title="The assessment has not been run yet"
          action={ws.canEdit ? <Button onClick={runNow} loading={running}>Run assessment</Button> : undefined}
        >
          Running the assessment traces the exposed records and evaluates the Data Sufficiency Gate using the saved data.
        </EmptyState>
      </Card>
    );
  }
  const traced = ws.results.filter((r) => filter === 'all' || r.trace.status === filter);
  const quant = run.mode === 'quantitative';

  return (
    <div className="stack">
      <div className={`decision ${run.mode}`}>
        <div style={{ flex: 1 }}>
          <div className="small muted">Data Sufficiency Gate decision</div>
          <div className="decision-title">{MODE_LABELS[run.mode]}</div>
          <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
            {run.gate.reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </div>
        <div className="small muted right">
          Run {formatDateTime(run.runAt)}
          <div>by {run.runByName}</div>
          <div>{run.rulesetVersion}</div>
        </div>
      </div>

      <div className="mode-compare">
        <div className={`mode-box quantitative ${quant ? 'active' : ''}`}>
          <h4>Quantitative Reconstruction Mode {quant && <Badge tone="teal">Selected</Badge>}</h4>
          <ul>
            <li>Every evidence check below is met</li>
            <li>Recalculates each exposed result with the method version in force on its test date</li>
            <li>Corrected interval with correlation-aware uncertainty</li>
            <li>Specification comparison, ranked queue and minimum retest set</li>
          </ul>
        </div>
        <div className={`mode-box risk ${!quant ? 'active' : ''}`}>
          <h4>Risk / Investigation Mode {!quant && <Badge tone="amber">Selected</Badge>}</h4>
          <ul>
            <li>Used when any evidence check is not met</li>
            <li>No corrected numerical result is generated</li>
            <li>Evidence-sufficiency summary of available and missing information</li>
            <li>Exposed records ranked for QA-led investigation</li>
          </ul>
        </div>
      </div>

      <Card title="Evidence checklist" subtitle="All checks must pass for Quantitative Reconstruction Mode">
        <ul className="checklist">
          {run.gate.checks.map((c) => {
            const open = expanded[c.id] ?? c.status === 'fail';
            return (
              <li key={c.id} className="check-item">
                <CheckIcon state={c.status} />
                <div style={{ flex: 1 }}>
                  <div className="row between">
                    <span className="strong">{c.label}</span>
                    {c.details.length > 0 && (
                      <Button variant="ghost" size="sm" onClick={() => setExpanded((e) => ({ ...e, [c.id]: !open }))}>
                        {open ? 'Hide' : 'Show'} details ({c.details.length})
                      </Button>
                    )}
                  </div>
                  <div className="small">{c.summary}</div>
                  {open && c.details.length > 0 && (
                    <ul className="check-details">
                      {c.details.map((d, i) => (
                        <li key={i}>{d.message}</li>
                      ))}
                    </ul>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </Card>

      <Card
        title="Historical dependency tracing"
        subtitle="Exposure is based on the reference-standard lot, test dates, the standard's validity period, method-effective dates and sample-batch relationships"
        actions={
          <select className="select" aria-label="Filter traced records" style={{ width: 170 }} value={filter} onChange={(e) => setFilter(e.target.value as TraceStatus | 'all')}>
            <option value="all">All traced records</option>
            <option value="included">Exposed</option>
            <option value="flagged">Flagged for investigation</option>
            <option value="excluded">Excluded</option>
          </select>
        }
        flush
      >
        <div className="card-body">
          <div className="grid grid-4">
            <Stat label="Accepted test records traced" value={run.counts.records} />
            <Stat label="Exposed (confirmed)" value={run.counts.included} tone="teal" />
            <Stat label="Flagged for investigation" value={run.counts.flagged} tone={run.counts.flagged ? 'amber' : undefined} />
            <Stat label="Excluded" value={run.counts.excluded} />
          </div>
        </div>
        {traced.length === 0 ? (
          <EmptyState title="No records in this category" />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Test</th>
                  <th>Sample</th>
                  <th>Batch</th>
                  <th>Test date</th>
                  <th>Lot</th>
                  <th>Method version</th>
                  <th>Status</th>
                  <th>Reason</th>
                </tr>
              </thead>
              <tbody>
                {traced.map((r) => (
                  <tr key={r.id}>
                    <td className="mono strong">{r.testId}</td>
                    <td className="id">{r.sampleId}</td>
                    <td className="id">{r.batchId ?? <span className="muted">-</span>}</td>
                    <td className="nowrap">{r.testDate}</td>
                    <td className="mono small">{r.standardLot}</td>
                    <td className="mono small">{r.methodLabel ?? '-'}</td>
                    <td>
                      <Badge tone={TRACE_TONES[r.trace.status]}>{TRACE_LABELS[r.trace.status]}</Badge>
                    </td>
                    <td className="small">
                      <ul className="reason-list">
                        {r.trace.reasons.map((x) => (
                          <li key={x.code + x.message}>{x.message}</li>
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
