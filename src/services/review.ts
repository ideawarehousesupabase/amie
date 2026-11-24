import { getRepo } from '../data';
import { AppError, nowIso, uuid } from '../lib/util';
import { logAudit } from './audit';
import { confirmPassword } from './auth';
import { assertCanEdit, assertRole } from './permissions';
import { COLLECTIONS, type AssessmentDoc, type ReviewAction, type ReviewEntry, type SessionUser } from './types';

export const SIGN_OFF_STATEMENT =
  'I have reviewed this retrospective impact assessment, including its data validation, Data Sufficiency Gate decision, ' +
  'dependency tracing, calculations, uncertainty analysis and specification comparisons, and approve it as a complete ' +
  "and accurate record. This approval is not a batch disposition decision, which remains within the customer's quality management system.";

async function addEntry(
  user: SessionUser,
  a: AssessmentDoc,
  action: ReviewAction,
  comment: string,
  cycle: number,
  extra: Partial<Pick<ReviewEntry, 'recordId' | 'testId' | 'correctionRequested'>> = {},
): Promise<ReviewEntry> {
  const entry: ReviewEntry = {
    id: `rev_${uuid()}`,
    assessmentId: a.id,
    action,
    comment: comment.trim(),
    recordId: extra.recordId ?? null,
    testId: extra.testId ?? null,
    correctionRequested: extra.correctionRequested ?? false,
    runId: a.lastRun?.runId ?? null,
    cycle,
    userId: user.id,
    userName: user.name,
    userRole: user.role,
    timestamp: nowIso(),
  };
  await getRepo().insert(COLLECTIONS.reviewHistory, entry.id, entry, { serverTime: true });
  return entry;
}

export async function listReviewHistory(assessmentId: string): Promise<ReviewEntry[]> {
  const rows = await getRepo().whereEq<ReviewEntry>(COLLECTIONS.reviewHistory, [['assessmentId', assessmentId]]);
  return rows.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}

/** Reasons the assessment cannot be submitted yet (empty when it can). */
export function submissionBlockers(a: AssessmentDoc, currentInputHash: string | null): string[] {
  const blockers: string[] = [];
  if (!a.lastRun) blockers.push('Run the assessment.');
  else {
    if (currentInputHash !== null && currentInputHash !== a.lastRun.inputHash) {
      blockers.push('Inputs have changed since the last run; run the assessment again.');
    }
    if (!a.reports.some((r) => r.runId === a.lastRun?.runId)) blockers.push('Generate the evidence report for the current run.');
  }
  if (a.status !== 'processing' && a.status !== 'returned') blockers.push('Only assessments in Processing or Returned for Rework can be submitted.');
  return blockers;
}

export async function submitForReview(user: SessionUser, a: AssessmentDoc, note: string, currentInputHash: string): Promise<AssessmentDoc> {
  assertCanEdit(user, a);
  const blockers = submissionBlockers(a, currentInputHash);
  if (blockers.length) throw new AppError(blockers.join(' '));
  const cycle = a.reviewCycle + 1;
  const now = nowIso();
  const patch = {
    status: 'awaiting_review' as const,
    reviewCycle: cycle,
    submittedAt: now,
    submittedBy: user.id,
    submittedByName: user.name,
    updatedAt: now,
    updatedBy: user.id,
    updatedByName: user.name,
  };
  await getRepo().update(COLLECTIONS.assessments, a.id, patch);
  const updated = { ...a, ...patch };
  await addEntry(user, updated, 'submitted', note, cycle);
  await logAudit(user, 'review.submitted', `Submitted for review (cycle ${cycle})`, {
    assessmentId: a.id,
    entityType: 'assessment',
    entityId: a.id,
    details: { runId: a.lastRun?.runId, note: note.trim() },
  });
  return updated;
}

function assertReviewable(user: SessionUser, a: AssessmentDoc): void {
  assertRole(user, 'reviewer');
  if (a.status !== 'awaiting_review') throw new AppError('The assessment is not awaiting review.');
  if (a.createdBy === user.id || a.submittedBy === user.id) {
    throw new AppError('You cannot review or approve an assessment you prepared.');
  }
}

export async function addReviewComment(
  user: SessionUser,
  a: AssessmentDoc,
  comment: string,
  target: { recordId: string; testId: string } | null,
  correctionRequested: boolean,
): Promise<ReviewEntry> {
  assertReviewable(user, a);
  if (!comment.trim()) throw new AppError('Enter a comment.');
  const entry = await addEntry(user, a, 'comment', comment, a.reviewCycle, {
    recordId: target?.recordId ?? null,
    testId: target?.testId ?? null,
    correctionRequested,
  });
  await logAudit(user, 'review.comment', `${correctionRequested ? 'Correction requested' : 'Comment'}${target ? ` on ${target.testId}` : ''}: ${comment.trim()}`, {
    assessmentId: a.id,
    entityType: 'review',
    entityId: entry.id,
    details: { recordId: target?.recordId ?? null, correctionRequested },
  });
  return entry;
}

export async function returnForRework(user: SessionUser, a: AssessmentDoc, comment: string): Promise<AssessmentDoc> {
  assertReviewable(user, a);
  if (!comment.trim()) throw new AppError('Explain what needs to be corrected before returning the assessment.');
  const now = nowIso();
  const patch = { status: 'returned' as const, updatedAt: now, updatedBy: user.id, updatedByName: user.name };
  await getRepo().update(COLLECTIONS.assessments, a.id, patch);
  await addEntry(user, a, 'returned', comment, a.reviewCycle, { correctionRequested: true });
  await logAudit(user, 'review.returned', `Returned for rework: ${comment.trim()}`, {
    assessmentId: a.id,
    entityType: 'assessment',
    entityId: a.id,
  });
  return { ...a, ...patch };
}

export async function approveAssessment(user: SessionUser, a: AssessmentDoc, password: string, comment: string): Promise<AssessmentDoc> {
  assertReviewable(user, a);
  if (!password) throw new AppError('Enter your password to apply your electronic signature.');
  if (!(await confirmPassword(user, password))) throw new AppError('Password incorrect: the signature was not applied.');
  const now = nowIso();
  const patch = {
    status: 'signed_off' as const,
    signedOffAt: now,
    signedOffBy: user.id,
    signedOffByName: user.name,
    signOffStatement: SIGN_OFF_STATEMENT,
    updatedAt: now,
    updatedBy: user.id,
    updatedByName: user.name,
  };
  await getRepo().update(COLLECTIONS.assessments, a.id, patch);
  await addEntry(user, a, 'approved', comment || 'Approved and signed off.', a.reviewCycle);
  await logAudit(user, 'review.approved', `Approved and signed off (run ${a.lastRun?.runId ?? '-'})`, {
    assessmentId: a.id,
    entityType: 'assessment',
    entityId: a.id,
    details: { runId: a.lastRun?.runId ?? null, statement: SIGN_OFF_STATEMENT },
  });
  return { ...a, ...patch };
}
