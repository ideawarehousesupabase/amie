import { describe, expect, it, vi } from 'vitest';
import * as audit from '../../src/services/audit';
import { AUDIT_ACTION_LABELS, diff, listAuditForAssessment, listRecentAudit, logAudit } from '../../src/services/audit';
import { assertCanEdit, assertRole, canEditAssessment, canReview } from '../../src/services/permissions';
import type { AssessmentDoc, SessionUser } from '../../src/services/types';
import { freshRepo, scenario } from '../helpers/scenario';

const analyst: SessionUser = { id: 'u_a', name: 'Ana', email: 'a@x.test', role: 'analyst' };
const reviewer: SessionUser = { id: 'u_r', name: 'Rob', email: 'r@x.test', role: 'reviewer' };
const doc = (over: Partial<AssessmentDoc> = {}) => ({ createdBy: 'u_a', status: 'draft', ...over }) as AssessmentDoc;

describe('audit trail', () => {
  it('stores who, what, when (client and server time) and details', async () => {
    freshRepo();
    await logAudit(analyst, 'assessment.created', 'Created X', { assessmentId: 'AMIE-1', entityType: 'assessment', entityId: 'AMIE-1', details: { a: 1 } });
    await logAudit(null, 'user.login_failed', 'Failed', { entityType: 'user', entityId: 'u_x' });
    const [entry] = await listAuditForAssessment('AMIE-1');
    expect(entry).toMatchObject({ userId: 'u_a', userName: 'Ana', userRole: 'analyst', action: 'assessment.created', details: { a: 1 } });
    expect(entry.id).toMatch(/^aud_\d{17}_[0-9a-f]{8}$/);
    expect(entry.serverTime).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    const recent = await listRecentAudit(1);
    expect(recent).toHaveLength(1);
    expect((await listRecentAudit(10)).find((e) => e.action === 'user.login_failed')).toMatchObject({ userId: null, userName: 'Unknown user', assessmentId: null });
  });

  it('is append-only: the module exposes no update or delete operation and a workflow never rewrites entries', async () => {
    expect(Object.keys(audit).filter((k) => /update|delete|remove|edit/i.test(k))).toEqual([]);
    const { repo } = await scenario();
    const update = vi.spyOn(repo, 'update');
    const set = vi.spyOn(repo, 'set');
    const { analyst: a, assessment } = await scenario();
    void a;
    void assessment;
    expect([...update.mock.calls, ...set.mock.calls].filter((c) => c[0] === 'auditLogs')).toEqual([]);
  });

  it('describes field-level differences', () => {
    expect(diff({ a: 1, b: 'x', c: [1] }, { a: 1, b: 'y', d: true })).toEqual({
      b: { before: 'x', after: 'y' },
      c: { before: [1], after: null },
      d: { before: null, after: true },
    });
  });

  it('has a readable label for every action the application records', () => {
    for (const action of ['import.csv', 'run.executed', 'report.generated', 'review.approved', 'method.version_rejected', 'record.released']) {
      expect(AUDIT_ACTION_LABELS[action]).toBeTruthy();
    }
  });
});

describe('permissions', () => {
  it('asserts roles', () => {
    expect(() => assertRole(null, 'analyst')).toThrow('You must be signed in.');
    expect(() => assertRole(reviewer, 'analyst')).toThrow('This action is restricted to the Analyst role.');
    expect(() => assertRole(analyst, 'reviewer')).toThrow('This action is restricted to the Reviewer / Approver role.');
    expect(() => assertRole(analyst, 'analyst')).not.toThrow();
  });

  it('lets only the preparing analyst edit, and only in Draft, Processing or Returned', () => {
    for (const status of ['draft', 'processing', 'returned'] as const) expect(canEditAssessment(analyst, doc({ status }))).toBe(true);
    for (const status of ['awaiting_review', 'signed_off'] as const) expect(canEditAssessment(analyst, doc({ status }))).toBe(false);
    expect(canEditAssessment({ ...analyst, id: 'u_other' }, doc())).toBe(false);
    expect(canEditAssessment(reviewer, doc())).toBe(false);
    expect(canEditAssessment(null, doc())).toBe(false);
    expect(() => assertCanEdit({ ...analyst, id: 'u_other' }, doc())).toThrow(/Only the analyst who created/);
    expect(() => assertCanEdit(analyst, doc({ status: 'awaiting_review' }))).toThrow(/locked until the reviewer/);
    expect(() => assertCanEdit(analyst, doc({ status: 'signed_off' }))).toThrow(/signed off and is locked/);
  });

  it('lets a reviewer review only submitted work they did not prepare', () => {
    expect(canReview(reviewer, doc({ status: 'awaiting_review' }))).toBe(true);
    expect(canReview(reviewer, doc({ status: 'processing' }))).toBe(false);
    expect(canReview(reviewer, doc({ status: 'awaiting_review', createdBy: 'u_r' }))).toBe(false);
    expect(canReview(analyst, doc({ status: 'awaiting_review' }))).toBe(false);
    expect(canReview(null, doc({ status: 'awaiting_review' }))).toBe(false);
  });
});
