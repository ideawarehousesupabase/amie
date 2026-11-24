import { AppError } from '../lib/util';
import { EDITABLE_STATUSES, ROLE_LABELS, type AssessmentDoc, type Role, type SessionUser } from './types';

/** Role and workflow rules, enforced in every service call (not only in the UI). */

export function assertRole(user: SessionUser | null, role: Role): asserts user is SessionUser {
  if (!user) throw new AppError('You must be signed in.');
  if (user.role !== role) throw new AppError(`This action is restricted to the ${ROLE_LABELS[role]} role.`);
}

export function canEditAssessment(user: SessionUser | null, a: AssessmentDoc): boolean {
  return !!user && user.role === 'analyst' && a.createdBy === user.id && EDITABLE_STATUSES.includes(a.status);
}

export function assertCanEdit(user: SessionUser | null, a: AssessmentDoc): asserts user is SessionUser {
  assertRole(user, 'analyst');
  if (a.createdBy !== user.id) throw new AppError('Only the analyst who created this assessment can change it.');
  if (!EDITABLE_STATUSES.includes(a.status)) {
    throw new AppError(
      a.status === 'awaiting_review'
        ? 'The assessment is awaiting review and is locked until the reviewer returns or signs it off.'
        : 'The assessment has been signed off and is locked.',
    );
  }
}

export function canReview(user: SessionUser | null, a: AssessmentDoc): boolean {
  return !!user && user.role === 'reviewer' && a.status === 'awaiting_review' && a.createdBy !== user.id;
}
