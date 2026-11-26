import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Alert, Button, Card, EmptyState, Loading, ModeBadge, Stat, StatusBadge } from '../components/ui';
import { errorMessage, formatDateTime } from '../lib/util';
import { listAssessments } from '../services/assessments';
import { AUDIT_ACTION_LABELS, listRecentAudit } from '../services/audit';
import { STATUS_LABELS, type AssessmentDoc, type AssessmentStatus, type AuditEntry } from '../services/types';
import { useUser } from '../state/session';

const STATUSES: AssessmentStatus[] = ['draft', 'processing', 'awaiting_review', 'returned', 'signed_off'];

export default function AssessmentsPage() {
  const user = useUser();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const status = (params.get('status') as AssessmentStatus | null) ?? null;
  const [items, setItems] = useState<AssessmentDoc[] | null>(null);
  const [activity, setActivity] = useState<AuditEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  useEffect(() => {
    let cancelled = false;
    setError(null);
    Promise.all([listAssessments(), listRecentAudit(8).catch(() => [] as AuditEntry[])])
      .then(([list, recent]) => {
        if (cancelled) return;
        setItems(list);
        setActivity(recent);
      })
      .catch((e) => !cancelled && setError(errorMessage(e)));
    return () => {
      cancelled = true;
    };
  }, []);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const a of items ?? []) c[a.status] = (c[a.status] ?? 0) + 1;
    return c;
  }, [items]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (items ?? []).filter(
      (a) =>
        (!status || a.status === status) &&
        (!q || [a.id, a.title, a.standard.lotId, a.standard.name, a.createdByName].some((s) => s.toLowerCase().includes(q))),
    );
  }, [items, status, search]);

  const setStatus = (s: AssessmentStatus | null) => {
    const next = new URLSearchParams(params);
    if (s) next.set('status', s);
    else next.delete('status');
    setParams(next);
  };

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">{status === 'awaiting_review' && user.role === 'reviewer' ? 'Review queue' : 'Assessments'}</h1>
          <div className="page-subtitle">
            Retrospective impact assessments for reference-standard issues. Every assessment is saved in Firebase and can be reopened at any time.
          </div>
        </div>
        {user.role === 'analyst' && <Button onClick={() => navigate('/assessments/new')}>New assessment</Button>}
      </div>

      {error && <Alert tone="error" title="Assessments could not be loaded">{error}</Alert>}
      {!items && !error && <Loading />}

      {items && (
        <div className="stack">
          <div className="grid grid-6">
            <Stat label="All assessments" value={items.length} onClick={() => setStatus(null)} active={!status} />
            {STATUSES.map((s) => (
              <Stat
                key={s}
                label={STATUS_LABELS[s]}
                value={counts[s] ?? 0}
                onClick={() => setStatus(s)}
                active={status === s}
                tone={s === 'awaiting_review' ? 'amber' : s === 'returned' ? 'red' : s === 'signed_off' ? 'green' : undefined}
              />
            ))}
          </div>

          <Card
            title={status ? STATUS_LABELS[status] : 'All assessments'}
            actions={
              <input className="input" aria-label="Search assessments" style={{ width: 280 }} placeholder="Search ID, title, lot or analyst" value={search} onChange={(e) => setSearch(e.target.value)} />
            }
            flush
          >
            {filtered.length === 0 ? (
              <EmptyState
                title={items.length ? 'No assessments match the current filter' : 'No assessments yet'}
                action={
                  !items.length && user.role === 'analyst' ? <Button onClick={() => navigate('/assessments/new')}>Create the first assessment</Button> : undefined
                }
              >
                {!items.length && user.role === 'reviewer' ? 'Assessments appear here once analysts create them.' : null}
              </EmptyState>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Assessment</th>
                      <th>Reference standard</th>
                      <th>Status</th>
                      <th>Routing mode</th>
                      <th>Prepared by</th>
                      <th>Last updated</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((a) => (
                      <tr key={a.id} className="clickable" onClick={() => navigate(`/assessments/${a.id}`)}>
                        <td>
                          <Link to={`/assessments/${a.id}`} className="strong mono" onClick={(e) => e.stopPropagation()}>
                            {a.id}
                          </Link>
                          <div>{a.title}</div>
                        </td>
                        <td>
                          <div>{a.standard.name}</div>
                          <div className="small muted">Lot {a.standard.lotId}</div>
                        </td>
                        <td>
                          <StatusBadge status={a.status} />
                        </td>
                        <td>
                          <ModeBadge mode={a.mode} />
                        </td>
                        <td>{a.createdByName}</td>
                        <td className="nowrap small">{formatDateTime(a.updatedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card title="Recent activity" subtitle="Latest entries from the append-only audit trail" actions={<Link to="/audit" className="small">View audit trail</Link>}>
            {activity.length === 0 ? (
              <div className="muted small">No activity recorded yet.</div>
            ) : (
              <ul className="timeline">
                {activity.map((e) => (
                  <li key={e.id}>
                    <div className="small">
                      <span className="strong">{AUDIT_ACTION_LABELS[e.action] ?? e.action}</span> · {e.summary}
                    </div>
                    <div className="meta">
                      {formatDateTime(e.timestamp)} · {e.userName}
                      {e.assessmentId && (
                        <>
                          {' · '}
                          <Link to={`/assessments/${e.assessmentId}`}>{e.assessmentId}</Link>
                        </>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
