import { getRepo } from '../data';
import { nowIso, uuid } from '../lib/util';
import { COLLECTIONS, type AuditEntry, type SessionUser } from './types';

/**
 * Append-only audit trail. The application only ever inserts audit entries;
 * there is no update or delete path (and firestore.rules denies both).
 */

export const AUDIT_ACTION_LABELS: Record<string, string> = {
  'user.registered': 'Account registered',
  'user.login': 'Signed in',
  'user.login_failed': 'Failed sign-in',
  'user.logout': 'Signed out',
  'assessment.created': 'Assessment created',
  'assessment.updated': 'Assessment details changed',
  'import.csv': 'CSV imported',
  'import.csv_rejected': 'CSV rejected',
  'record.manual_created': 'Record entered manually',
  'record.updated': 'Record corrected',
  'record.quarantined': 'Record quarantined',
  'record.released': 'Record revalidated',
  'run.executed': 'Assessment run',
  'report.generated': 'Evidence report generated',
  'review.submitted': 'Submitted for review',
  'review.comment': 'Review comment',
  'review.returned': 'Returned for rework',
  'review.approved': 'Approved and signed off',
  'method.version_created': 'Method version created',
  'method.version_approved': 'Method version approved',
  'method.version_rejected': 'Method version rejected',
};

export async function logAudit(
  actor: SessionUser | null,
  action: string,
  summary: string,
  opts: { assessmentId?: string | null; entityType: string; entityId: string; details?: Record<string, unknown> },
): Promise<void> {
  const timestamp = nowIso();
  const entry: AuditEntry = {
    id: `aud_${timestamp.replace(/[-:.TZ]/g, '')}_${uuid().slice(0, 8)}`,
    timestamp,
    userId: actor?.id ?? null,
    userName: actor?.name ?? 'Unknown user',
    userRole: actor?.role ?? null,
    action,
    summary,
    assessmentId: opts.assessmentId ?? null,
    entityType: opts.entityType,
    entityId: opts.entityId,
    details: opts.details ?? {},
  };
  await getRepo().insert(COLLECTIONS.auditLogs, entry.id, entry, { serverTime: true });
}

export async function listAuditForAssessment(assessmentId: string): Promise<AuditEntry[]> {
  const rows = await getRepo().whereEq<AuditEntry>(COLLECTIONS.auditLogs, [['assessmentId', assessmentId]]);
  return rows.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
}

export async function listRecentAudit(max = 300): Promise<AuditEntry[]> {
  return getRepo().recent<AuditEntry>(COLLECTIONS.auditLogs, 'timestamp', max);
}

/** Field-level differences for audit details (before/after). */
export function diff(before: Record<string, unknown>, after: Record<string, unknown>): Record<string, { before: unknown; after: unknown }> {
  const out: Record<string, { before: unknown; after: unknown }> = {};
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const a = JSON.stringify(before[key] ?? null);
    const b = JSON.stringify(after[key] ?? null);
    if (a !== b) out[key] = { before: before[key] ?? null, after: after[key] ?? null };
  }
  return out;
}
