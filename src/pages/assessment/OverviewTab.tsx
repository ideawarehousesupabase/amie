import { useState } from 'react';
import AssessmentFormFields from '../../components/AssessmentFormFields';
import { Button, Card, CheckIcon, KeyValue, ModeBadge } from '../../components/ui';
import { CORRECTION_APPROVAL_LABELS, ISSUE_TYPE_LABELS } from '../../engine/types';
import { formatDate, formatDateTime } from '../../lib/util';
import { displayValue, formFromAssessment, updateAssessmentDetails } from '../../services/assessments';
import { useUser } from '../../state/session';
import { useToast } from '../../state/toast';
import type { TabProps } from '../AssessmentPage';

export default function OverviewTab({ ws, goTo, runNow, running }: TabProps) {
  const user = useUser();
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const a = ws.assessment;
  const unit = a.standard.potencyUnit;
  const acceptedCds = ws.records.filter((r) => r.recordType === 'cds' && r.status === 'accepted').length;
  const acceptedLims = ws.records.filter((r) => r.recordType === 'lims' && r.status === 'accepted').length;
  const reportCurrent = !!a.lastRun && a.reports.some((r) => r.runId === a.lastRun?.runId);

  const steps: { label: string; done: boolean; detail: string; tab?: Parameters<TabProps['goTo']>[0] }[] = [
    { label: 'Assessment details captured', done: true, detail: `Created ${formatDateTime(a.createdAt)} by ${a.createdByName}` },
    {
      label: 'Laboratory data imported',
      done: acceptedCds > 0 && acceptedLims > 0,
      detail: `${acceptedCds} CDS test record(s) and ${acceptedLims} LIMS sample record(s) accepted`,
      tab: 'data',
    },
    {
      label: 'Assessment run on current data',
      done: !!a.lastRun && !ws.stale,
      detail: a.lastRun ? `${ws.stale ? 'Out of date. ' : ''}Last run ${formatDateTime(a.lastRun.runAt)} by ${a.lastRun.runByName}` : 'Not run yet',
      tab: 'gate',
    },
    { label: 'Evidence report generated for the current run', done: reportCurrent, detail: `${a.reports.length} report(s) generated`, tab: 'report' },
    {
      label: 'Submitted for review',
      done: ['awaiting_review', 'signed_off'].includes(a.status),
      detail: a.submittedAt ? `Submitted ${formatDateTime(a.submittedAt)} by ${a.submittedByName} (cycle ${a.reviewCycle})` : 'Not submitted',
      tab: 'review',
    },
    {
      label: 'Reviewed and signed off',
      done: a.status === 'signed_off',
      detail: a.signedOffAt ? `Signed off ${formatDateTime(a.signedOffAt)} by ${a.signedOffByName}` : a.status === 'returned' ? 'Returned for rework' : 'Pending',
      tab: 'review',
    },
  ];

  if (editing) {
    return (
      <Card title="Edit assessment details" subtitle="Changes are recorded in the audit trail. Re-run the assessment afterwards.">
        <AssessmentFormFields
          initial={formFromAssessment(a)}
          submitLabel="Save changes"
          onCancel={() => setEditing(false)}
          onSubmit={async (form) => {
            await updateAssessmentDetails(user, a, form);
            toast.success('Assessment details saved.');
            setEditing(false);
            await ws.reload();
          }}
        />
      </Card>
    );
  }

  const c = a.correction;
  return (
    <div className="grid grid-2" style={{ alignItems: 'start' }}>
      <div className="stack">
        <Card title="Workflow" subtitle="Progress of this assessment">
          <ul className="steps">
            {steps.map((s) => (
              <li key={s.label}>
                <CheckIcon state={s.done ? 'pass' : 'todo'} />
                <div>
                  <div className="strong">
                    {s.tab ? (
                      <a
                        href="#"
                        onClick={(e) => {
                          e.preventDefault();
                          goTo(s.tab!);
                        }}
                      >
                        {s.label}
                      </a>
                    ) : (
                      s.label
                    )}
                  </div>
                  <div className="small muted">{s.detail}</div>
                </div>
              </li>
            ))}
          </ul>
          {ws.canEdit && (
            <div className="row mt-16">
              <Button variant="secondary" onClick={() => goTo('data')}>
                Manage laboratory data
              </Button>
              <Button onClick={runNow} loading={running} disabled={acceptedCds === 0}>
                {a.lastRun ? 'Re-run assessment' : 'Run assessment'}
              </Button>
            </div>
          )}
        </Card>

        {a.lastRun && (
          <Card title="Last run" actions={<ModeBadge mode={a.lastRun.mode} />}>
            <KeyValue
              items={[
                ['Run', <span key="r" className="mono small">{a.lastRun.runId}</span>],
                ['Executed', `${formatDateTime(a.lastRun.runAt)} by ${a.lastRun.runByName}`],
                ['Ruleset', a.lastRun.rulesetVersion],
                ['Records traced', `${a.lastRun.counts.records} (${a.lastRun.counts.included} exposed, ${a.lastRun.counts.flagged} flagged, ${a.lastRun.counts.excluded} excluded)`],
                [
                  'Reconstruction',
                  a.lastRun.mode === 'quantitative'
                    ? `${a.lastRun.counts.reconstructed} reconstructed: ${a.lastRun.counts.within} within, ${a.lastRun.counts.crosses} crossing, ${a.lastRun.counts.outside} outside; ${a.lastRun.counts.exceptions} exception(s)`
                    : 'Not performed (Risk / Investigation Mode)',
                ],
                ['Retest recommendation', a.lastRun.mode === 'quantitative' ? `${a.lastRun.counts.retest} sample(s)` : '-'],
                ['Input hash', <span key="h" className="mono small wrap-anywhere">{a.lastRun.inputHash}</span>],
              ]}
            />
          </Card>
        )}
      </div>

      <Card title="Assessment details" actions={ws.canEdit ? <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>Edit details</Button> : undefined}>
        <div className="stack">
          <KeyValue
            items={[
              ['Issue type', ISSUE_TYPE_LABELS[a.issueType]],
              ['Issue details', a.issueDescription],
              ['Date identified', formatDate(a.discoveredDate)],
              ['Reference standard', a.standard.name],
              ['Lot', <span key="l" className="mono">{a.standard.lotId}</span>],
              ['Originally assigned potency', `${displayValue(a.enteredValues?.originalPotency, a.standard.originalPotency)} ${unit}`],
              ['Validity period', `${formatDate(a.standard.validFrom)} to ${formatDate(a.standard.validTo)}`],
              ['Affected period', a.affectedFrom || a.affectedTo ? `${formatDate(a.affectedFrom || a.standard.validFrom)} to ${formatDate(a.affectedTo || a.standard.validTo)}` : 'Same as validity period'],
            ]}
          />
          <div className="form-section-title mt-8">Correction information</div>
          <KeyValue
            items={[
              ['Corrected potency', c.correctedPotency === null ? 'Not recorded' : `${displayValue(a.enteredValues?.correctedPotency, c.correctedPotency)} ${unit}`],
              ['Approval status', CORRECTION_APPROVAL_LABELS[c.approvalStatus]],
              ['Approval reference', c.approvalReference],
              ['Approved by', c.approvedBy],
              ['Approval date', c.approvalDate ? formatDate(c.approvalDate) : ''],
              ['Expanded uncertainty', c.expandedUncertainty === null ? 'Not recorded' : `U = ${displayValue(a.enteredValues?.expandedUncertainty, c.expandedUncertainty)} ${unit} (k = ${displayValue(a.enteredValues?.coverageFactor, c.coverageFactor)})`],
              ['Uncertainty source', c.uncertaintySource],
            ]}
          />
        </div>
      </Card>
    </div>
  );
}
