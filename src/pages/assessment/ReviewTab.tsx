import { useState } from 'react';
import { Alert, Badge, Button, Card, CheckIcon, Field, KeyValue, Modal } from '../../components/ui';
import { errorMessage, formatDateTime } from '../../lib/util';
import { canReview } from '../../services/permissions';
import { SIGN_OFF_STATEMENT, addReviewComment, approveAssessment, returnForRework, submissionBlockers, submitForReview } from '../../services/review';
import { REVIEW_ACTION_LABELS, ROLE_LABELS, STATUS_LABELS } from '../../services/types';
import { QUEUE_CHANGED_EVENT } from '../../components/Layout';
import { useUser } from '../../state/session';
import { useToast } from '../../state/toast';
import type { TabProps } from '../AssessmentPage';

export default function ReviewTab({ ws, goTo }: TabProps) {
  const user = useUser();
  const toast = useToast();
  const a = ws.assessment;
  const [note, setNote] = useState('');
  const [comment, setComment] = useState('');
  const [target, setTarget] = useState('');
  const [correction, setCorrection] = useState(false);
  const [returning, setReturning] = useState(false);
  const [returnText, setReturnText] = useState('');
  const [approving, setApproving] = useState(false);
  const [approveComment, setApproveComment] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isOwner = user.role === 'analyst' && a.createdBy === user.id;
  const blockers = submissionBlockers(a, ws.currentHash);
  const reviewer = canReview(user, a);
  const exposed = ws.results.filter((r) => r.trace.status !== 'excluded');
  const lastReturn = [...ws.review].reverse().find((r) => r.action === 'returned');

  const act = async (key: string, fn: () => Promise<unknown>, success: string) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
      toast.success(success);
      window.dispatchEvent(new Event(QUEUE_CHANGED_EVENT));
      await ws.reload();
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="grid grid-2" style={{ alignItems: 'start' }}>
      <div className="stack">
        {error && !approving && !returning && <Alert tone="error">{error}</Alert>}

        {a.status === 'signed_off' && (
          <Card title="Signed off" actions={<Badge tone="green">Approved</Badge>}>
            <KeyValue
              items={[
                ['Signed off by', a.signedOffByName],
                ['Signed off at', formatDateTime(a.signedOffAt)],
                ['Run approved', <span key="r" className="mono small">{a.lastRun?.runId}</span>],
                ['Signature meaning', a.signOffStatement],
              ]}
            />
            <div className="small muted mt-8">The final batch disposition decision remains within the customer's QMS.</div>
          </Card>
        )}

        {isOwner && (a.status === 'processing' || a.status === 'returned' || a.status === 'draft') && (
          <Card title="Submit for review" subtitle="A Reviewer / Approver examines the assessment and either returns it or signs it off">
            <div className="stack">
              {a.status === 'returned' && lastReturn && (
                <Alert tone="error" title={`Returned for rework by ${lastReturn.userName}`}>
                  {lastReturn.comment}
                </Alert>
              )}
              <ul className="checklist">
                {[
                  ['Assessment run on the current data', !!a.lastRun && !ws.stale],
                  ['Evidence report generated for the current run', !!a.lastRun && a.reports.some((r) => r.runId === a.lastRun?.runId)],
                ].map(([label, ok]) => (
                  <li key={String(label)} className="check-item">
                    <CheckIcon state={ok ? 'pass' : 'todo'} />
                    <span>{label}</span>
                  </li>
                ))}
              </ul>
              {blockers.length > 0 && (
                <Alert tone="info">
                  <ul>
                    {blockers.map((b) => (
                      <li key={b}>{b}</li>
                    ))}
                  </ul>
                </Alert>
              )}
              <Field label="Note to the reviewer (optional)">
                <textarea className="textarea" value={note} onChange={(e) => setNote(e.target.value)} />
              </Field>
              <div className="row">
                <Button
                  disabled={blockers.length > 0 || !ws.currentHash}
                  loading={busy === 'submit'}
                  onClick={() =>
                    act('submit', () => submitForReview(user, a, note, ws.currentHash ?? ''), 'Assessment submitted for review.').then((ok) => ok && setNote(''))
                  }
                >
                  Submit for review
                </Button>
                {!a.reports.some((r) => r.runId === a.lastRun?.runId) && a.lastRun && (
                  <Button variant="secondary" onClick={() => goTo('report')}>
                    Go to evidence report
                  </Button>
                )}
              </div>
            </div>
          </Card>
        )}

        {isOwner && a.status === 'awaiting_review' && (
          <Alert tone="info" title="Awaiting review">
            Submitted {formatDateTime(a.submittedAt)}. The assessment is locked until a Reviewer / Approver returns it or signs it off.
          </Alert>
        )}

        {reviewer && (
          <Card title="Quality review" subtitle="Examine the gate decision, tracing, results, uncertainty and specification comparisons before deciding">
            <div className="stack">
              <Field label="Comment">
                <textarea className="textarea" value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Observation or requested correction" />
              </Field>
              <div className="form-grid">
                <Field label="Related record (optional)">
                  <select className="select" value={target} onChange={(e) => setTarget(e.target.value)}>
                    <option value="">Whole assessment</option>
                    {exposed.map((r) => (
                      <option key={r.recordId} value={r.recordId}>
                        {r.testId} ({r.sampleId})
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Type">
                  <label className="checkbox" style={{ marginTop: 8 }}>
                    <input type="checkbox" checked={correction} onChange={(e) => setCorrection(e.target.checked)} />
                    Correction requested
                  </label>
                </Field>
              </div>
              <div className="row">
                <Button
                  variant="secondary"
                  disabled={!comment.trim()}
                  loading={busy === 'comment'}
                  onClick={() => {
                    const r = exposed.find((x) => x.recordId === target);
                    void act(
                      'comment',
                      () => addReviewComment(user, a, comment, r ? { recordId: r.recordId, testId: r.testId } : null, correction),
                      'Comment added.',
                    ).then((ok) => {
                      if (ok) {
                        setComment('');
                        setCorrection(false);
                        setTarget('');
                      }
                    });
                  }}
                >
                  Add comment
                </Button>
                <Button variant="danger" onClick={() => setReturning(true)}>
                  Return for rework
                </Button>
                <Button variant="success" onClick={() => setApproving(true)}>
                  Approve and sign off
                </Button>
              </div>
            </div>
          </Card>
        )}

        {user.role === 'reviewer' && !reviewer && a.status !== 'signed_off' && (
          <Alert tone="info">
            {a.status === 'awaiting_review'
              ? 'You prepared this assessment, so you cannot review it.'
              : `This assessment is ${STATUS_LABELS[a.status].toLowerCase()} and is not awaiting review.`}
          </Alert>
        )}
      </div>

      <Card title="Review and approval history" subtitle={`Review cycle ${a.reviewCycle}`}>
        {ws.review.length === 0 ? (
          <div className="small muted">No review activity yet.</div>
        ) : (
          <ul className="timeline">
            {[...ws.review].reverse().map((e) => (
              <li key={e.id} className={e.action}>
                <div className="row">
                  <span className="strong">{REVIEW_ACTION_LABELS[e.action]}</span>
                  {e.correctionRequested && e.action === 'comment' && <Badge tone="red">Correction requested</Badge>}
                  {e.testId && <Badge tone="blue">{e.testId}</Badge>}
                </div>
                {e.comment && <div className="small" style={{ whiteSpace: 'pre-wrap' }}>{e.comment}</div>}
                <div className="meta">
                  {formatDateTime(e.timestamp)} · {e.userName} ({ROLE_LABELS[e.userRole]}) · cycle {e.cycle}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {returning && (
        <Modal
          title="Return for rework"
          onClose={() => setReturning(false)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setReturning(false)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                disabled={!returnText.trim()}
                loading={busy === 'return'}
                onClick={() =>
                  act('return', () => returnForRework(user, a, returnText), 'Assessment returned to the analyst.').then((ok) => {
                    if (ok) {
                      setReturning(false);
                      setReturnText('');
                    }
                  })
                }
              >
                Return to analyst
              </Button>
            </>
          }
        >
          <div className="stack">
            {error && <Alert tone="error">{error}</Alert>}
            <Field label="What needs to be corrected?" required>
              <textarea className="textarea" value={returnText} onChange={(e) => setReturnText(e.target.value)} />
            </Field>
          </div>
        </Modal>
      )}
      {approving && (
        <Modal
          title="Approve and sign off"
          onClose={() => setApproving(false)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setApproving(false)}>
                Cancel
              </Button>
              <Button
                variant="success"
                disabled={!password}
                loading={busy === 'approve'}
                onClick={() =>
                  act('approve', () => approveAssessment(user, a, password, approveComment), 'Assessment approved and signed off.').then((ok) => {
                    setPassword('');
                    if (ok) setApproving(false);
                  })
                }
              >
                Apply electronic signature
              </Button>
            </>
          }
        >
          <div className="stack">
            <Alert tone="info" title="Signature meaning">
              {SIGN_OFF_STATEMENT}
            </Alert>
            {error && <Alert tone="error">{error}</Alert>}
            <Field label="Approval comment (optional)">
              <textarea className="textarea" value={approveComment} onChange={(e) => setApproveComment(e.target.value)} />
            </Field>
            <Field label={`Password for ${user.email}`} required hint="Re-enter your password to apply your electronic signature.">
              <input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
          </div>
        </Modal>
      )}
    </div>
  );
}
