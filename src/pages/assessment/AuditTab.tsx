import { Card, EmptyState } from '../../components/ui';
import { formatDateTime } from '../../lib/util';
import { AUDIT_ACTION_LABELS } from '../../services/audit';
import { ROLE_LABELS } from '../../services/types';
import type { TabProps } from '../AssessmentPage';

export default function AuditTab({ ws }: TabProps) {
  return (
    <Card title="Assessment audit trail" subtitle="Append-only: entries are added for every change, upload, calculation, report and review decision" flush>
      {ws.audit.length === 0 ? (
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
              </tr>
            </thead>
            <tbody>
              {ws.audit.map((e) => (
                <tr key={e.id}>
                  <td className="nowrap small">{formatDateTime(e.timestamp)}</td>
                  <td>
                    {e.userName}
                    <div className="small muted">{e.userRole ? ROLE_LABELS[e.userRole] : ''}</div>
                  </td>
                  <td className="nowrap">{AUDIT_ACTION_LABELS[e.action] ?? e.action}</td>
                  <td className="small wrap-anywhere">
                    {e.summary}
                    {e.action === 'assessment.updated' && e.details.changes ? (
                      <ul className="reason-list mt-8">
                        {Object.entries(e.details.changes as Record<string, { before: unknown; after: unknown }>).map(([k, v]) => (
                          <li key={k}>
                            <span className="mono">{k}</span>: {JSON.stringify(v.before)} to {JSON.stringify(v.after)}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {e.action === 'record.updated' && e.details.changes ? (
                      <ul className="reason-list mt-8">
                        {Object.entries(e.details.changes as Record<string, { before: unknown; after: unknown }>).map(([k, v]) => (
                          <li key={k}>
                            <span className="mono">{k}</span>: {JSON.stringify(v.before)} to {JSON.stringify(v.after)}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
