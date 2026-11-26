import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert, Card, EmptyState, Loading } from '../components/ui';
import { errorMessage, formatDateTime } from '../lib/util';
import { AUDIT_ACTION_LABELS, listRecentAudit } from '../services/audit';
import { ROLE_LABELS, type AuditEntry } from '../services/types';

export default function AuditPage() {
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [action, setAction] = useState('');
  const [search, setSearch] = useState('');

  useEffect(() => {
    listRecentAudit(500)
      .then(setEntries)
      .catch((e) => setError(errorMessage(e)));
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (entries ?? []).filter(
      (e) => (!action || e.action === action) && (!q || [e.summary, e.userName, e.assessmentId ?? '', e.entityId].some((s) => s.toLowerCase().includes(q))),
    );
  }, [entries, action, search]);

  const actions = useMemo(() => [...new Set((entries ?? []).map((e) => e.action))].sort(), [entries]);

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Audit trail</h1>
          <div className="page-subtitle">
            Append-only record of user activity: entries are only ever added, never edited or deleted. Showing the latest 500 entries.
          </div>
        </div>
      </div>
      {error && <Alert tone="error" title="The audit trail could not be loaded">{error}</Alert>}
      {!entries && !error && <Loading />}
      {entries && (
        <Card
          flush
          actions={
            <>
              <select className="select" aria-label="Filter by action" style={{ width: 220 }} value={action} onChange={(e) => setAction(e.target.value)}>
                <option value="">All actions</option>
                {actions.map((a) => (
                  <option key={a} value={a}>
                    {AUDIT_ACTION_LABELS[a] ?? a}
                  </option>
                ))}
              </select>
              <input className="input" aria-label="Search the audit trail" style={{ width: 260 }} placeholder="Search summary, user or assessment" value={search} onChange={(e) => setSearch(e.target.value)} />
            </>
          }
          title={`${filtered.length} entr${filtered.length === 1 ? 'y' : 'ies'}`}
        >
          {filtered.length === 0 ? (
            <EmptyState title="No audit entries" />
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>User</th>
                    <th>Action</th>
                    <th>Details</th>
                    <th>Assessment</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((e) => (
                    <tr key={e.id}>
                      <td className="nowrap small">{formatDateTime(e.timestamp)}</td>
                      <td>
                        <div>{e.userName}</div>
                        <div className="small muted">{e.userRole ? ROLE_LABELS[e.userRole] : '-'}</div>
                      </td>
                      <td className="nowrap">{AUDIT_ACTION_LABELS[e.action] ?? e.action}</td>
                      <td className="wrap-anywhere">{e.summary}</td>
                      <td className="nowrap">{e.assessmentId ? <Link to={`/assessments/${e.assessmentId}?tab=audit`}>{e.assessmentId}</Link> : '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
